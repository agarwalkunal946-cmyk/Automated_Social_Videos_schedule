from __future__ import annotations

import asyncio
import gc
import hashlib
import hmac
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from app import ai, captions, social


logger = logging.getLogger("clipflow")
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
        try:
            await publish_due_posts()
        except Exception:  # keep the scheduler alive; one bad post must not stop the others
            logger.exception("Publish worker error")


async def publish_due_posts() -> None:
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


def _app_password() -> str:
    return os.getenv("APP_PASSWORD", "").strip()


def _session_token(password: str) -> str:
    """Derived from APP_PASSWORD, so the password itself never travels in URLs."""
    return hmac.new(password.encode("utf-8"), b"clipflow-session-v1", hashlib.sha256).hexdigest()


# Open without the password: the health check, signing in, and the OAuth return trip from a platform
# (that request comes from the platform's redirect and is protected by its one-time state value).
_PUBLIC_API_PATHS = {"/api/health", "/api/auth/login"}
_OAUTH_CALLBACK = re.compile(r"/api/social/[a-z]+/callback")


@app.middleware("http")
async def require_app_password(request: Request, call_next):
    """When APP_PASSWORD is set (hosted use), every API call needs the session token.

    Browser-opened URLs (video tags, sign-in links) cannot send headers, so they pass it as ?token=.
    Without APP_PASSWORD (local use) nothing changes.
    """
    password = _app_password()
    path = request.url.path
    if (
        not password
        or request.method == "OPTIONS"
        or not path.startswith("/api/")
        or path in _PUBLIC_API_PATHS
        or _OAUTH_CALLBACK.fullmatch(path)
    ):
        return await call_next(request)
    header = request.headers.get("authorization", "")
    supplied = header[7:].strip() if header.lower().startswith("bearer ") else request.query_params.get("token", "")
    if supplied and hmac.compare_digest(supplied.encode("utf-8"), _session_token(password).encode("utf-8")):
        return await call_next(request)
    return JSONResponse({"detail": "Password required."}, status_code=401)


# Added after the password check so CORS wraps it: a 401 still reaches the website with CORS headers.
_frontend_origins = {os.getenv("FRONTEND_URL", "").strip().rstrip("/")}
_frontend_origins.update(origin.strip().rstrip("/") for origin in os.getenv("CORS_ORIGINS", "").split(","))
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173", *sorted(origin for origin in _frontend_origins if origin)],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

storage_lock = asyncio.Lock()
# In-memory progress for running edits, so the website can show which step is running.
_progress: dict[str, dict[str, Any]] = {}


def set_progress(job_id: str | None, stage: str, detail: str = "", current: int = 0, total: int = 0) -> None:
    if not job_id:
        return
    now = time.time()
    for key, value in list(_progress.items()):
        if value["updated"] < now - 3600:
            _progress.pop(key, None)
    _progress[job_id] = {"stage": stage, "detail": detail, "current": current, "total": total, "updated": now}


class GenerateRequest(BaseModel):
    file_id: str
    prompt: str = Field(default="", max_length=2000)
    platforms: list[str] = Field(default_factory=lambda: ["youtube"])
    clip_count: int = Field(default=6, ge=1, le=6)
    job_id: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{8,64}$")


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


def _low_memory() -> bool:
    """LOW_MEMORY=true for small hosts (for example a 512 MB free instance): 720p clips, one thread."""
    return os.getenv("LOW_MEMORY", "").strip().lower() in {"1", "true", "yes", "on"}


def transcribe_video_sync(video_path: Path) -> tuple[list[dict[str, Any]], float]:
    """Transcribe speech locally; the editor works from these words and timestamps."""
    try:
        from faster_whisper import WhisperModel
    except ImportError as error:
        raise HTTPException(
            status_code=503,
            detail="Automatic transcription is not installed. Install the backend requirements, then try again.",
        ) from error

    low_memory = _low_memory()
    model = None
    try:
        model = WhisperModel(
            os.getenv("WHISPER_MODEL", "base"), device="cpu", compute_type="int8",
            cpu_threads=1 if low_memory else 0, num_workers=1,
        )
        segments, _ = model.transcribe(str(video_path), beam_size=1 if low_memory else 5, vad_filter=True)
        transcript = [
            {"start": round(float(segment.start), 2), "end": round(float(segment.end), 2), "text": segment.text.strip()}
            for segment in segments
            if segment.text.strip()
        ]
    except Exception as error:
        raise HTTPException(status_code=422, detail=f"Could not transcribe this video: {error}") from error
    finally:
        # Free the speech model before FFmpeg starts rendering, so both never hold memory at once.
        del model
        gc.collect()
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
    low_memory = _low_memory()
    canvases = (
        {"9:16": (720, 1280), "16:9": (1280, 720), "1:1": (720, 720)}
        if low_memory
        else {"9:16": (1080, 1920), "16:9": (1920, 1080), "1:1": (1080, 1080)}
    )
    width, height = canvases[settings["aspect_ratio"]]
    # FFmpeg otherwise starts a thread (and frame buffers) per CPU core it can see on the host.
    threads = ["-threads", "1"] if low_memory else []
    with tempfile.TemporaryDirectory(prefix="render-", dir=CLIP_DIR) as temp_dir:
        background = settings["background"]
        if background == "blurred":
            filters = (
                f"[0:v]split=2[bg][fg];[bg]scale={width}:{height}:force_original_aspect_ratio=increase,"
                f"crop={width}:{height},boxblur=24:10[bg];"
                f"[fg]scale={width}:{height}:force_original_aspect_ratio=decrease[fg];"
                "[bg][fg]overlay=(W-w)/2:(H-h)/2[base]"
            )
        elif background == "crop":
            filters = f"[0:v]scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}[base]"
        else:
            filters = f"[0:v]scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:black[base]"

        # Captions are PNG overlays, so they work even when FFmpeg was built without libass.
        overlays = (
            captions.build_overlays(transcript, start, end, width, height, settings, Path(temp_dir))
            if settings["subtitles"] else []
        )
        previous = "base"
        for index, (_, cap_start, cap_end, y) in enumerate(overlays):
            filters += f";[{previous}][{index + 1}:v]overlay=x=0:y={y}:enable='between(t,{cap_start:.3f},{cap_end:.3f})'[c{index}]"
            previous = f"c{index}"
        filters += f";[{previous}]format=yuv420p[v]"

        command = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]
        if low_memory:
            command += ["-filter_complex_threads", "1"]
        command += [*threads, "-ss", f"{start:.3f}", "-t", f"{duration:.3f}", "-i", str(video_path)]
        for path, *_ in overlays:
            command += ["-i", str(path)]
        command += [
            "-filter_complex", filters, "-map", "[v]", "-map", "0:a?",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", *threads, "-c:a", "aac", "-b:a", "128k",
            "-movflags", "+faststart", str(output_path),
        ]
        result = subprocess.run(command, capture_output=True, text=True, timeout=900, check=False)
    if result.returncode != 0 or not output_path.is_file():
        output_path.unlink(missing_ok=True)
        reason = result.stderr.strip().splitlines()[-1] if result.stderr.strip() else "Unknown FFmpeg error."
        raise HTTPException(status_code=422, detail=f"Could not render clip: {reason[:300]}")


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {"status": "ok", "service": "clipflow-api", "password_required": bool(_app_password())}


class LoginRequest(BaseModel):
    password: str = Field(default="", max_length=200)


@app.post("/api/auth/login")
async def auth_login(request: LoginRequest) -> dict[str, Any]:
    password = _app_password()
    if not password:
        return {"token": "", "password_required": False}
    if not hmac.compare_digest(request.password.strip().encode("utf-8"), password.encode("utf-8")):
        await asyncio.sleep(1.0)  # slows down password guessing
        raise HTTPException(status_code=401, detail="Wrong password.")
    return {"token": _session_token(password), "password_required": True}


@app.get("/api/config")
async def config() -> dict[str, Any]:
    engine = await ai.status()
    return {
        "mode": "free-ai-edit",
        "ai": engine,
        "ai_ready": True,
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
            for platform in ("youtube", "linkedin", "x", "instagram")
        },
        "analytics_available": False,
        "message": "Publishing status is tracked. View and engagement counts require each platform's analytics permission.",
    }


@app.get("/api/progress/{job_id}")
async def get_progress(job_id: str) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{8,64}", job_id):
        raise HTTPException(status_code=404, detail="Job not found.")
    return _progress.get(job_id) or {"stage": "waiting", "detail": "", "current": 0, "total": 0, "updated": time.time()}


@app.post("/api/generate")
async def generate_drafts(request: GenerateRequest) -> dict[str, Any]:
    set_progress(request.job_id, "starting", "Checking your video")
    try:
        result = await _generate_drafts(request)
    except HTTPException as error:
        set_progress(request.job_id, "error", str(error.detail))
        raise
    except Exception:
        set_progress(request.job_id, "error", "Unexpected error while editing the video.")
        raise
    count = len(result["posts"])
    set_progress(request.job_id, "done", f"{count} clips ready", count, count)
    # A hosting proxy can drop this long request even though the edit finished, so the progress
    # record carries the result too: the website and app finish the job from it.
    if request.job_id in _progress:
        _progress[request.job_id].update({
            "post_ids": [post["id"] for post in result["posts"]],
            "warnings": result.get("warnings", []),
        })
    return result


async def _generate_drafts(request: GenerateRequest) -> dict[str, Any]:
    if not re.fullmatch(r"[a-f0-9]{32}", request.file_id):
        raise HTTPException(status_code=400, detail="Upload a video before generating drafts.")
    video_path = find_video(request.file_id)
    if video_path is None:
        raise HTTPException(status_code=404, detail="Uploaded video was not found. Please upload it again.")
    supported = [platform for platform in request.platforms if platform in {"instagram", "youtube", "linkedin", "x"}]
    if not supported:
        raise HTTPException(status_code=400, detail="Choose at least one supported platform.")
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        raise HTTPException(status_code=503, detail="Install FFmpeg and ffprobe before making video clips.")

    set_progress(request.job_id, "transcribing", "Whisper is listening to the speech")
    transcript, _ = await asyncio.to_thread(transcribe_video_sync, video_path)
    video_duration = await asyncio.to_thread(ffprobe_duration, video_path)
    set_progress(request.job_id, "analyzing", "Scoring every sentence for strong, complete moments")
    engine = await ai.status()
    set_progress(request.job_id, "planning", f"{engine['label']} is choosing clips and writing captions")
    try:
        plan = await ai.plan_edit(request.prompt, supported, transcript, request.clip_count, video_duration)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    clips = plan["clips"]
    raw_settings = {**plan["settings"], "warnings": plan["warnings"]}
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
            raise HTTPException(status_code=500, detail="The editor produced clip times that could not be read.") from error
        if end <= start or end - start < 3:
            raise HTTPException(status_code=500, detail="The editor produced a clip with an invalid time range. Try a different prompt.")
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
        for index, (model_draft, start, end) in enumerate(validated):
            post_id = uuid.uuid4().hex
            clip_path = CLIP_DIR / f"{post_id}.mp4"
            set_progress(request.job_id, "rendering", f"Rendering clip {index + 1} of {len(validated)}", index, len(validated))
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
                "engine": plan["engine"],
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
    return {"posts": posts, "mode": "free-ai-edit", "engine": plan["engine"], "warnings": warnings}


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

    enabled = social.enabled_platforms()
    platforms = [platform for platform in post.get("platforms", []) if platform in enabled]
    if not platforms:
        raise HTTPException(status_code=409, detail="This clip only targets platforms that are switched off for now. Edit the video again for YouTube or LinkedIn.")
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
        current["platforms"] = platforms  # switched-off platforms (X, Instagram) are skipped
        current["scheduled_at"] = normalized_schedule.isoformat()
        current["platform_results"] = results
        current["updated_at"] = utc_now()
        write_posts(posts)
        return current


@app.delete("/api/posts/{post_id}")
async def delete_post(post_id: str, everywhere: bool = False) -> dict[str, Any]:
    """Remove a clip from the app and its file. With everywhere=true, also delete it from YouTube/LinkedIn."""
    async with storage_lock:
        post = next((item for item in read_posts() if item.get("id") == post_id), None)
    if post is None:
        raise HTTPException(status_code=404, detail="Clip not found.")

    removed_from: list[str] = []
    manual: list[str] = []  # platforms whose API can't delete (Instagram): the person deletes it there
    if everywhere:
        errors: list[str] = []
        for platform, result in (post.get("platform_results") or {}).items():
            if not result.get("external_id") or result.get("status") not in {"scheduled", "published"}:
                continue
            try:
                await social.delete_remote(platform, result["external_id"])
                removed_from.append(platform)
            except social.ManualDeleteRequired:
                manual.append(platform)
            except HTTPException as error:
                errors.append(str(error.detail))
            except Exception as error:
                errors.append(str(error)[:200])
        if errors:
            # Keep the clip so the person can retry; nothing is half-deleted from the app's side.
            raise HTTPException(status_code=502, detail=f"Not deleted: {' '.join(errors)}")

    async with storage_lock:
        posts = read_posts()
        write_posts([item for item in posts if item.get("id") != post_id])
    (CLIP_DIR / f"{post_id}.mp4").unlink(missing_ok=True)
    return {"deleted": True, "removed_from": removed_from, "manual": manual}


@app.get("/api/uploads")
async def list_uploads() -> list[dict[str, Any]]:
    """Source videos stored on this computer, newest first."""
    async with storage_lock:
        posts = read_posts()
    uploads = []
    for meta_path in UPLOAD_DIR.glob("*.meta.json"):
        file_id = meta_path.name.split(".")[0]
        video = find_video(file_id)
        if video is None:
            continue
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            meta = {}
        uploads.append({
            "file_id": file_id,
            "filename": meta.get("filename", video.name),
            "size_bytes": video.stat().st_size,
            "uploaded_at": datetime.fromtimestamp(video.stat().st_mtime, timezone.utc).isoformat(),
            "clips": sum(1 for post in posts if post.get("source_id") == file_id),
        })
    return sorted(uploads, key=lambda item: item["uploaded_at"], reverse=True)


@app.delete("/api/uploads/{file_id}")
async def delete_upload(file_id: str) -> dict[str, bool]:
    """Delete an uploaded source video. Clips already made from it are separate files and stay."""
    if not re.fullmatch(r"[a-f0-9]{32}", file_id):
        raise HTTPException(status_code=404, detail="Video not found.")
    video = find_video(file_id)
    if video is None:
        raise HTTPException(status_code=404, detail="Video not found.")
    video.unlink(missing_ok=True)
    (UPLOAD_DIR / f"{file_id}.meta.json").unlink(missing_ok=True)
    return {"deleted": True}
