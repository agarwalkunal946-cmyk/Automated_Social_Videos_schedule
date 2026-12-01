from __future__ import annotations

import asyncio
import base64
import json
import os
import re
import shutil
import subprocess
import tempfile
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app import social


ROOT_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT_DIR / "data"
UPLOAD_DIR = DATA_DIR / "uploads"
CLIP_DIR = DATA_DIR / "clips"
POSTS_FILE = DATA_DIR / "posts.json"
MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024
ALLOWED_EXTENSIONS = {".mp4", ".mov", ".webm", ".m4v"}
load_dotenv(ROOT_DIR / ".env")
DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
CLIP_DIR.mkdir(parents=True, exist_ok=True)

async def publish_worker() -> None:
    while True:
        await asyncio.sleep(15)
        now = datetime.now(timezone.utc)
        async with storage_lock:
            posts = read_posts()
            due = [
                dict(post)
                for post in posts
                if post.get("status") == "scheduled"
                and post.get("scheduled_at")
                and datetime.fromisoformat(post["scheduled_at"]).astimezone(timezone.utc) <= now
            ]
        for due_post in due:
            post_id = due_post.get("id", "")
            clip_path = CLIP_DIR / f"{post_id}.mp4"
            platform_results = due_post.setdefault("platform_results", {})
            if not clip_path.is_file():
                for platform in due_post.get("platforms", []):
                    if platform_results.get(platform, {}).get("status") in {"published", "scheduled", "failed"}:
                        continue
                    platform_results[platform] = {"status": "failed", "error": "Rendered clip file is missing."}
            else:
                for platform in due_post.get("platforms", []):
                    if platform == "youtube" or platform_results.get(platform, {}).get("status") in {"published", "scheduled", "failed"}:
                        continue
                    try:
                        platform_results[platform] = await social.publish_due(platform, due_post, clip_path)
                    except Exception as error:
                        platform_results[platform] = {"status": "failed", "error": str(error)[:400]}
            async with storage_lock:
                current = read_posts()
                post = next((item for item in current if item.get("id") == post_id), None)
                if not post or post.get("status") != "scheduled":
                    continue
                post["platform_results"] = platform_results
                states = [platform_results.get(key, {}).get("status") for key in post.get("platforms", [])]
                if states and all(state in {"published", "scheduled"} for state in states):
                    post["status"] = "published"
                    post["published_at"] = utc_now()
                elif any(state == "failed" for state in states):
                    post["status"] = "failed"
                post["updated_at"] = utc_now()
                write_posts(current)


@asynccontextmanager
async def lifespan(_: FastAPI):
    worker = asyncio.create_task(publish_worker())
    try:
        yield
    finally:
        worker.cancel()
        try:
            await worker
        except asyncio.CancelledError:
            pass


app = FastAPI(title="Clipflow API", version="0.2.0", lifespan=lifespan)
app.include_router(social.router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

storage_lock = asyncio.Lock()


class GenerateRequest(BaseModel):
    file_id: str
    prompt: str = Field(default="", max_length=2000)
    platforms: list[str] = Field(default_factory=lambda: ["instagram", "youtube"])
    clip_count: int = Field(default=6, ge=1, le=6)


class UpdatePostRequest(BaseModel):
    status: str | None = None
    scheduled_at: datetime | None = None
    copy: dict[str, str] | None = None


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def read_posts() -> list[dict[str, Any]]:
    if not POSTS_FILE.exists():
        return []
    try:
        value = json.loads(POSTS_FILE.read_text(encoding="utf-8"))
        return value if isinstance(value, list) else []
    except (json.JSONDecodeError, OSError):
        return []


def write_posts(posts: list[dict[str, Any]]) -> None:
    temporary = POSTS_FILE.with_suffix(".tmp")
    temporary.write_text(json.dumps(posts, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(POSTS_FILE)


def find_video(file_id: str) -> Path | None:
    for suffix in ALLOWED_EXTENSIONS:
        candidate = UPLOAD_DIR / f"{file_id}{suffix}"
        if candidate.is_file():
            return candidate
    return None


def parse_model_json(text: str) -> dict[str, Any]:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.IGNORECASE)
    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("Claude response did not contain JSON.")
    parsed = json.loads(cleaned[start : end + 1])
    if not isinstance(parsed, dict):
        raise ValueError("Claude response was not a JSON object.")
    return parsed


def transcribe_video_sync(video_path: Path) -> tuple[list[dict[str, Any]], float]:
    """Transcribe speech locally; Claude receives the words and timestamps, not the raw video."""
    try:
        from faster_whisper import WhisperModel
    except ImportError as error:
        raise HTTPException(
            status_code=503,
            detail="Automatic transcription is not installed. Install the backend requirements, then try again.",
        ) from error

    try:
        model = WhisperModel(os.getenv("WHISPER_MODEL", "base"), device="cpu", compute_type="int8")
        segments, _ = model.transcribe(str(video_path), beam_size=5, vad_filter=True)
        transcript = [
            {"start": round(float(segment.start), 2), "end": round(float(segment.end), 2), "text": segment.text.strip()}
            for segment in segments
            if segment.text.strip()
        ]
    except Exception as error:
        raise HTTPException(status_code=422, detail=f"Could not transcribe this video: {error}") from error
    if not transcript:
        raise HTTPException(status_code=422, detail="No speech was detected. Use a video with clear speech.")
    return transcript, transcript[-1]["end"]


def ffprobe_duration(video_path: Path) -> float:
    if not shutil.which("ffprobe"):
        raise HTTPException(status_code=503, detail="Install FFmpeg (including ffprobe) before rendering clips.")
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(video_path)],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    try:
        duration = float(result.stdout.strip())
    except ValueError as error:
        raise HTTPException(status_code=422, detail="Could not read the video's duration.") from error
    if result.returncode or duration <= 0:
        raise HTTPException(status_code=422, detail="Could not read the video's duration.")
    return duration


def srt_time(seconds: float) -> str:
    milliseconds = max(0, round(seconds * 1000))
    hours, remainder = divmod(milliseconds, 3_600_000)
    minutes, remainder = divmod(remainder, 60_000)
    whole_seconds, millis = divmod(remainder, 1000)
    return f"{hours:02}:{minutes:02}:{whole_seconds:02},{millis:03}"


def subtitles_for_clip(transcript: list[dict[str, Any]], start: float, end: float) -> str:
    entries: list[str] = []
    for segment in transcript:
        segment_start = max(float(segment["start"]), start)
        segment_end = min(float(segment["end"]), end)
        text = str(segment.get("text", "")).replace("\n", " ").strip()
        if text and segment_end > segment_start:
            entries.append(f"{len(entries) + 1}\n{srt_time(segment_start - start)} --> {srt_time(segment_end - start)}\n{text}\n")
    return "\n".join(entries)


def render_clip(
    video_path: Path,
    output_path: Path,
    transcript: list[dict[str, Any]],
    start: float,
    end: float,
    settings: dict[str, Any],
) -> None:
    if not shutil.which("ffmpeg"):
        raise HTTPException(status_code=503, detail="Install FFmpeg before rendering clips.")
    duration = end - start
    with tempfile.TemporaryDirectory(prefix="render-", dir=CLIP_DIR) as temp_dir:
        subtitle_path = Path(temp_dir) / "captions.srt"
        subtitle_path.write_text(subtitles_for_clip(transcript, start, end), encoding="utf-8")
        escaped_srt = str(subtitle_path).replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'").replace(",", "\\,")
        width, height = {"9:16": (1080, 1920), "16:9": (1920, 1080), "1:1": (1080, 1080)}[settings["aspect_ratio"]]
        background = settings["background"]
        if background == "blurred":
            filters = (
                f"[0:v]split=2[bg][fg];[bg]scale={width}:{height}:force_original_aspect_ratio=increase,"
                f"crop={width}:{height},boxblur=24:10[bg];"
                f"[fg]scale={width}:{height}:force_original_aspect_ratio=decrease[fg];"
                "[bg][fg]overlay=(W-w)/2:(H-h)/2"
            )
        elif background == "crop":
            filters = f"[0:v]scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}"
        else:
            filters = f"[0:v]scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:black"

        if settings["subtitles"]:
            subtitle_colors = {"white": "&H00FFFFFF", "yellow": "&H0000FFFF", "black": "&H00000000"}
            alignment = {"bottom": (2, 110), "center": (5, 0), "top": (8, 90)}[settings["subtitle_position"]]
            primary = subtitle_colors[settings["subtitle_color"]]
            outline = subtitle_colors[settings["subtitle_outline"]]
            size_scale = {"small": 0.018, "medium": 0.026, "large": 0.036}[settings["subtitle_size"]]
            font_size = max(20, round(height * size_scale))
            filters += (
                f",subtitles='{escaped_srt}':force_style='FontName=Arial,FontSize={font_size},PrimaryColour={primary},"
                f"OutlineColour={outline},BorderStyle=1,Outline=2,Shadow=1,Alignment={alignment[0]},MarginV={alignment[1]}'"
            )
        filters += "[v]"
        command = [
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{start:.3f}", "-i", str(video_path),
            "-t", f"{duration:.3f}", "-filter_complex", filters, "-map", "[v]", "-map", "0:a?",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-c:a", "aac", "-b:a", "128k",
            "-movflags", "+faststart", str(output_path),
        ]
        result = subprocess.run(command, capture_output=True, text=True, timeout=900, check=False)
    if result.returncode != 0 or not output_path.is_file():
        output_path.unlink(missing_ok=True)
        reason = result.stderr.strip().splitlines()[-1] if result.stderr.strip() else "Unknown FFmpeg error."
        raise HTTPException(status_code=422, detail=f"Could not render clip: {reason[:300]}")


def sample_video_frames(video_path: Path, duration: float) -> list[dict[str, Any]]:
    """Give Claude a few representative stills so visual edit requests have context."""
    count = min(6, max(2, int(duration // 30)))
    timestamps = [duration * fraction for fraction in [i / (count + 1) for i in range(1, count + 1)]]
    frames: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory(prefix="frames-", dir=CLIP_DIR) as temp_dir:
        for index, seconds in enumerate(timestamps):
            frame_path = Path(temp_dir) / f"frame-{index}.jpg"
            result = subprocess.run(
                ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{seconds:.2f}", "-i", str(video_path),
                 "-frames:v", "1", "-vf", "scale=768:768:force_original_aspect_ratio=decrease", "-q:v", "6", str(frame_path)],
                capture_output=True,
                text=True,
                timeout=45,
                check=False,
            )
            if result.returncode == 0 and frame_path.is_file():
                frames.append({"seconds": round(seconds, 1), "data": base64.b64encode(frame_path.read_bytes()).decode("ascii")})
    return frames


async def claude_edit_plan(
    prompt: str,
    platforms: list[str],
    transcript: list[dict[str, Any]],
    max_clips: int,
    video_duration: float,
    frames: list[dict[str, Any]],
) -> dict[str, Any]:
    api_key = os.getenv("ANTHROPIC_API_KEY")
    if not api_key:
        raise HTTPException(status_code=503, detail="Add your Anthropic API key to backend/.env, then restart FastAPI.")

    model = os.getenv("ANTHROPIC_MODEL", "claude-sonnet-4-6")
    user_message = f"""Act as a video editor. Follow the user's creative direction to plan real edits for this video.
User's editing prompt: {prompt or 'Create 3 distinct, engaging short clips from the strongest complete moments. Use a 9:16 vertical canvas, keep the full picture visible on a blurred background, and add readable English subtitles.'}
Available platform keys: {', '.join(platforms)}
Video duration in seconds: {video_duration:.2f}
Return up to {max_clips} clips. If the user asks for a specific number, use that number when the source has enough distinct material; otherwise make 3. Do not repeat or pad weak moments.
Timestamped transcript (seconds):\n{json.dumps(transcript, ensure_ascii=False)[:70_000]}

Return only valid JSON in this schema:
{{"settings":{{"aspect_ratio":"9:16","background":"blurred","subtitles":true,"subtitle_color":"white","subtitle_outline":"black","subtitle_position":"bottom","subtitle_size":"medium","warnings":[]}},"clips":[{{"title":"short title","hook":"opening line from the actual dialogue","start_seconds":12.3,"end_seconds":42.5,"reason":"why this moment fits the user's prompt","copy":{{"platform-key":"platform-specific post text"}}}}]}}
Choose settings from these supported options: aspect_ratio is 9:16, 16:9, or 1:1; background is blurred, crop, or fit; subtitles is true/false; subtitle_color is white, yellow, or black; subtitle_outline is black or white; subtitle_position is bottom, center, or top; subtitle_size is small, medium, or large. Use the user's requested settings when clear; otherwise use the defaults shown in the schema. Put requested effects this editor cannot do (for example, adding new music or generated footage) in warnings instead of claiming they were applied.
If the user does not request a duration, prefer 20–45 seconds when the source has enough material; shorter clips are okay when needed to preserve one complete thought. Use only timestamps inside the source video. Keep selections continuous and self-contained, respect requested duration where possible, preserve the original spoken words, and choose dialogue supported by the transcript. Use the sampled images to understand visual context and follow visual framing requests where supported settings allow. Write platform copy without adding unsupported factual claims."""

    content_blocks: list[dict[str, Any]] = [{"type": "text", "text": user_message}]
    for frame in frames:
        content_blocks.extend([
            {"type": "text", "text": f"Video frame sampled at approximately {frame['seconds']} seconds:"},
            {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": frame["data"]}},
        ])

    async with httpx.AsyncClient(timeout=60) as client:
        response = await client.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json={
                "model": model,
                "max_tokens": 3000,
                "messages": [{"role": "user", "content": content_blocks}],
            },
        )
    if response.is_error:
        raise HTTPException(status_code=502, detail=f"Claude API returned {response.status_code}. Check the backend API key and model setting.")
    content = response.json().get("content", [])
    text = "\n".join(block.get("text", "") for block in content if block.get("type") == "text")
    try:
        data = parse_model_json(text)
        clips = data.get("clips")
        if not isinstance(clips, list) or not clips or len(clips) > max_clips:
            raise ValueError("Claude did not return a usable clip plan.")
        settings = data.get("settings") if isinstance(data.get("settings"), dict) else {}
        return {"clips": clips, "settings": settings}
    except (ValueError, json.JSONDecodeError) as error:
        raise HTTPException(status_code=502, detail=f"Could not read Claude's draft response: {error}") from error


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "service": "clipflow-api"}


@app.get("/api/config")
async def config() -> dict[str, Any]:
    return {
        "mode": "claude-video-edit" if os.getenv("ANTHROPIC_API_KEY") else "demo",
        "claude_configured": bool(os.getenv("ANTHROPIC_API_KEY")),
        "transcription_configured": _faster_whisper_available(),
        "local_transcription_available": _faster_whisper_available(),
        "video_rendering_available": shutil.which("ffmpeg") is not None and shutil.which("ffprobe") is not None,
        "publishing_configured": any(
            all(os.getenv(key, "").strip() for key in pair)
            for pair in (("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"),
                         ("X_CLIENT_ID", "X_CLIENT_SECRET"),
                         ("LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"))
        ),
        "message": "Social publishing needs your platform developer credentials and account sign-in.",
    }


def _faster_whisper_available() -> bool:
    try:
        from importlib.util import find_spec
        return find_spec("faster_whisper") is not None
    except (ImportError, ValueError):
        return False


@app.post("/api/upload")
async def upload_video(video: UploadFile = File(...)) -> dict[str, Any]:
    original_name = Path(video.filename or "video").name
    suffix = Path(original_name).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=415, detail="Use an MP4, MOV, WEBM, or M4V video.")

    file_id = uuid.uuid4().hex
    destination = UPLOAD_DIR / f"{file_id}{suffix}"
    total = 0
    try:
        with destination.open("wb") as output:
            while chunk := await video.read(1024 * 1024):
                total += len(chunk)
                if total > MAX_UPLOAD_BYTES:
                    raise HTTPException(status_code=413, detail="Video exceeds the 2 GB upload limit.")
                output.write(chunk)
        (UPLOAD_DIR / f"{file_id}.meta.json").write_text(
            json.dumps({"filename": original_name, "size_bytes": total}), encoding="utf-8"
        )
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    finally:
        await video.close()

    return {
        "file_id": file_id,
        "filename": original_name,
        "size_bytes": total,
        "media_url": f"/api/media/{file_id}",
    }


@app.get("/api/media/{file_id}")
async def get_media(file_id: str) -> FileResponse:
    if not re.fullmatch(r"[a-f0-9]{32}", file_id):
        raise HTTPException(status_code=404, detail="Video not found.")
    video_path = find_video(file_id)
    if video_path is None:
        raise HTTPException(status_code=404, detail="Video not found.")
    return FileResponse(video_path)


@app.get("/api/clips/{clip_id}")
async def get_clip(clip_id: str) -> FileResponse:
    if not re.fullmatch(r"[a-f0-9]{32}", clip_id):
        raise HTTPException(status_code=404, detail="Clip not found.")
    clip_path = CLIP_DIR / f"{clip_id}.mp4"
    if not clip_path.is_file():
        raise HTTPException(status_code=404, detail="Clip not found.")
    return FileResponse(clip_path, media_type="video/mp4", filename=f"{clip_id}.mp4", content_disposition_type="inline")


@app.get("/api/posts")
async def list_posts() -> list[dict[str, Any]]:
    async with storage_lock:
        return read_posts()


@app.get("/api/reports/weekly")
async def weekly_report() -> dict[str, Any]:
    async with storage_lock:
        posts = read_posts()
    published = [post for post in posts if post.get("status") == "published"]
    return {
        "period_days": 7,
        "published_posts": len(published),
        "platforms": {
            platform: sum(1 for post in published if post.get("platform_results", {}).get(platform, {}).get("status") == "published")
            for platform in ("youtube", "x", "linkedin")
        },
        "analytics_available": False,
        "message": "Publishing status is tracked. View and engagement counts require each platform's analytics permission.",
    }


@app.post("/api/generate")
async def generate_drafts(request: GenerateRequest) -> dict[str, Any]:
    if not re.fullmatch(r"[a-f0-9]{32}", request.file_id):
        raise HTTPException(status_code=400, detail="Upload a video before generating drafts.")
    video_path = find_video(request.file_id)
    if video_path is None:
        raise HTTPException(status_code=404, detail="Uploaded video was not found. Please upload it again.")
    supported = [platform for platform in request.platforms if platform in {"instagram", "youtube", "linkedin", "x"}]
    if not supported:
        raise HTTPException(status_code=400, detail="Choose at least one supported platform.")
    if not os.getenv("ANTHROPIC_API_KEY"):
        raise HTTPException(status_code=503, detail="Add your Anthropic API key to backend/.env, then restart FastAPI.")
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        raise HTTPException(status_code=503, detail="Install FFmpeg and ffprobe before making video clips.")

    transcript, _ = await asyncio.to_thread(transcribe_video_sync, video_path)
    video_duration = await asyncio.to_thread(ffprobe_duration, video_path)
    frames = await asyncio.to_thread(sample_video_frames, video_path, video_duration)
    plan = await claude_edit_plan(request.prompt, supported, transcript, request.clip_count, video_duration, frames)
    clips = plan["clips"]
    raw_settings = plan["settings"]
    settings = {
        "aspect_ratio": raw_settings.get("aspect_ratio") if raw_settings.get("aspect_ratio") in {"9:16", "16:9", "1:1"} else "9:16",
        "background": raw_settings.get("background") if raw_settings.get("background") in {"blurred", "crop", "fit"} else "blurred",
        "subtitles": raw_settings.get("subtitles") if isinstance(raw_settings.get("subtitles"), bool) else True,
        "subtitle_color": raw_settings.get("subtitle_color") if raw_settings.get("subtitle_color") in {"white", "yellow", "black"} else "white",
        "subtitle_outline": raw_settings.get("subtitle_outline") if raw_settings.get("subtitle_outline") in {"black", "white"} else "black",
        "subtitle_position": raw_settings.get("subtitle_position") if raw_settings.get("subtitle_position") in {"bottom", "center", "top"} else "bottom",
        "subtitle_size": raw_settings.get("subtitle_size") if raw_settings.get("subtitle_size") in {"small", "medium", "large"} else "medium",
    }
    warnings = [str(item)[:180] for item in raw_settings.get("warnings", []) if isinstance(item, str)] if isinstance(raw_settings.get("warnings"), list) else []
    validated: list[tuple[dict[str, Any], float, float]] = []
    for item in clips:
        try:
            start = max(0.0, float(item["start_seconds"]))
            end = min(video_duration, float(item["end_seconds"]))
        except (KeyError, TypeError, ValueError) as error:
            raise HTTPException(status_code=502, detail="Claude returned clip times that could not be read.") from error
        if end <= start or end - start < 3:
            raise HTTPException(status_code=502, detail="Claude returned a clip with an invalid time range. Try again with a clearer prompt.")
        validated.append((item, start, end))

    now = utc_now()
    metadata_path = UPLOAD_DIR / f"{request.file_id}.meta.json"
    try:
        source_name = json.loads(metadata_path.read_text(encoding="utf-8")).get("filename", video_path.name)
    except (OSError, json.JSONDecodeError):
        source_name = video_path.name
    posts: list[dict[str, Any]] = []
    created_clip_paths: list[Path] = []
    try:
        for model_draft, start, end in validated:
            post_id = uuid.uuid4().hex
            clip_path = CLIP_DIR / f"{post_id}.mp4"
            await asyncio.to_thread(render_clip, video_path, clip_path, transcript, start, end, settings)
            created_clip_paths.append(clip_path)
            title = str(model_draft.get("title") or "Video highlight")[:140]
            hook = str(model_draft.get("hook") or "")[:240]
            reason = str(model_draft.get("reason") or "Selected from your prompt and transcript.")[:300]
            model_copy = model_draft.get("copy") if isinstance(model_draft.get("copy"), dict) else {}
            copy = {platform: str(model_copy.get(platform) or "")[:5000] for platform in supported}
            post = {
                "id": post_id,
                "source_id": request.file_id,
                "source": source_name,
                "title": title,
                "hook": hook,
                "reason": reason,
                "platforms": supported,
                "copy": copy,
                "start": srt_time(start).replace(",", "."),
                "end": srt_time(end).replace(",", "."),
                "duration": f"{round(end - start)} sec",
                "clip_url": f"/api/clips/{post_id}",
                "clip_rendered": True,
                "edit_settings": settings,
                "status": "review",
                "scheduled_at": None,
                "created_at": now,
                "demo": False,
            }
            posts.append(post)
    except Exception:
        for path in created_clip_paths:
            path.unlink(missing_ok=True)
        raise

    async with storage_lock:
        existing = read_posts()
        write_posts(posts + existing)
    return {"posts": posts, "mode": "claude-video-edit", "warnings": warnings}


@app.patch("/api/posts/{post_id}")
async def update_post(post_id: str, request: UpdatePostRequest) -> dict[str, Any]:
    normalized_schedule: datetime | None = None
    async with storage_lock:
        posts = read_posts()
        post = next((item for item in posts if item.get("id") == post_id), None)
        if post is None:
            raise HTTPException(status_code=404, detail="Draft not found.")
        if request.copy is not None:
            allowed = set(post.get("platforms", []))
            post["copy"] = {**post.get("copy", {}), **{key: value[:5000] for key, value in request.copy.items() if key in allowed}}
        if request.status == "scheduled":
            if post.get("status") != "approved":
                raise HTTPException(status_code=409, detail="Approve this draft before scheduling it.")
            if request.scheduled_at is None:
                raise HTTPException(status_code=400, detail="A publish date and time are required.")
            scheduled_at = request.scheduled_at
            if scheduled_at.tzinfo is None:
                scheduled_at = scheduled_at.replace(tzinfo=timezone.utc)
            scheduled_at = scheduled_at.astimezone(timezone.utc)
            if scheduled_at <= datetime.now(timezone.utc):
                raise HTTPException(status_code=400, detail="Choose a future date and time.")
            normalized_schedule = scheduled_at
        elif request.status is not None:
            if request.status not in {"review", "approved"}:
                raise HTTPException(status_code=400, detail="Status must be review, approved, or scheduled.")
            # A future YouTube release has already been sent to YouTube itself and cannot
            # safely be unscheduled from this local queue yet.
            if request.status == "approved" and post.get("platform_results", {}).get("youtube", {}).get("status") == "scheduled":
                raise HTTPException(status_code=409, detail="This YouTube video is already scheduled on YouTube. Change its release time in YouTube Studio.")
            post["status"] = request.status
            if request.status == "approved":
                post["scheduled_at"] = None
                post["platform_results"] = {}
        post["updated_at"] = utc_now()
        write_posts(posts)

    if normalized_schedule is None:
        return post

    platforms = list(post.get("platforms", []))
    await social.ensure_schedulable(platforms)
    results: dict[str, dict[str, str]] = {}
    if "youtube" in platforms:
        clip_path = CLIP_DIR / f"{post_id}.mp4"
        if not clip_path.is_file():
            raise HTTPException(status_code=404, detail="Rendered clip is missing. Create the clip again before scheduling.")
        try:
            results["youtube"] = await social.schedule_youtube(post, clip_path, normalized_schedule.isoformat())
        except HTTPException:
            raise
        except Exception as error:
            raise HTTPException(status_code=502, detail=f"YouTube could not schedule this clip: {str(error)[:250]}") from error
    for platform in platforms:
        if platform != "youtube":
            results[platform] = {"status": "queued"}

    async with storage_lock:
        posts = read_posts()
        current = next((item for item in posts if item.get("id") == post_id), None)
        if current is None:
            raise HTTPException(status_code=404, detail="Draft not found.")
        current["status"] = "scheduled"
        current["scheduled_at"] = normalized_schedule.isoformat()
        current["platform_results"] = results
        current["updated_at"] = utc_now()
        write_posts(posts)
        return current


@app.delete("/api/posts/{post_id}")
async def delete_post(post_id: str) -> dict[str, bool]:
    async with storage_lock:
        posts = read_posts()
        updated = [item for item in posts if item.get("id") != post_id]
        if len(updated) == len(posts):
            raise HTTPException(status_code=404, detail="Draft not found.")
        write_posts(updated)
    return {"deleted": True}
