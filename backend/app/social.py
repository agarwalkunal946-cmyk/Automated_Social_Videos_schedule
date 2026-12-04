from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import re
import secrets
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import RedirectResponse


ROOT_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT_DIR / "data"
TOKENS_FILE = DATA_DIR / "social_accounts.enc"
TOKEN_KEY_FILE = DATA_DIR / "social_token.key"
router = APIRouter(prefix="/api/social", tags=["social accounts"])
_flow_states: dict[str, dict[str, Any]] = {}
_token_lock = asyncio.Lock()


def _fernet() -> Fernet:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if not TOKEN_KEY_FILE.exists():
        temporary = TOKEN_KEY_FILE.with_suffix(".tmp")
        temporary.write_bytes(Fernet.generate_key())
        try:
            temporary.chmod(0o600)
        except OSError:
            pass
        temporary.replace(TOKEN_KEY_FILE)
        try:
            TOKEN_KEY_FILE.chmod(0o600)
        except OSError:
            pass
    return Fernet(TOKEN_KEY_FILE.read_bytes())


def _read_accounts() -> dict[str, dict[str, Any]]:
    if not TOKENS_FILE.exists():
        return {}
    try:
        decrypted = _fernet().decrypt(TOKENS_FILE.read_bytes())
        value = json.loads(decrypted)
        return value if isinstance(value, dict) else {}
    except (InvalidToken, OSError, json.JSONDecodeError):
        return {}


def _write_accounts(accounts: dict[str, dict[str, Any]]) -> None:
    temporary = TOKENS_FILE.with_suffix(".tmp")
    temporary.write_bytes(_fernet().encrypt(json.dumps(accounts).encode("utf-8")))
    try:
        temporary.chmod(0o600)
    except OSError:
        pass
    temporary.replace(TOKENS_FILE)


OAUTH_PROVIDERS = ("youtube", "x", "linkedin")
ALL_PLATFORMS = ("youtube", "linkedin", "x", "instagram")
NAMES = {"youtube": "YouTube", "linkedin": "LinkedIn", "x": "X", "instagram": "Instagram"}


def enabled_platforms() -> set[str]:
    """Platforms whose Connect button and publishing are switched on (Instagram sign-in isn't built yet)."""
    raw = os.getenv("ENABLED_PLATFORMS", "youtube,linkedin")
    return {item.strip().lower() for item in raw.split(",") if item.strip()} & set(OAUTH_PROVIDERS)


def _base_url() -> str:
    return os.getenv("PUBLIC_BASE_URL", "http://localhost:8000").rstrip("/")


def _frontend_url() -> str:
    # Send people back to the same address they opened, so browser-saved settings carry over.
    return os.getenv("FRONTEND_URL", "http://127.0.0.1:5173").rstrip("/")


def _redirect_uri(provider: str) -> str:
    base = _base_url()
    if provider == "x":
        # X rejects "localhost" callbacks; its docs require 127.0.0.1 for local apps.
        base = os.getenv("X_CALLBACK_BASE_URL", "").strip().rstrip("/") or base.replace("://localhost", "://127.0.0.1")
    return f"{base}/api/social/{provider}/callback"


def _credentials(provider: str) -> tuple[str, str]:
    names = {
        "youtube": ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"),
        "x": ("X_CLIENT_ID", "X_CLIENT_SECRET"),
        "linkedin": ("LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"),
    }
    key_names = names[provider]
    client_id, client_secret = (os.getenv(name, "").strip() for name in key_names)
    if not client_id or not client_secret:
        raise HTTPException(
            status_code=503,
            detail=f"First add {key_names[0]} and {key_names[1]} to backend/.env, then restart the backend.",
        )
    return client_id, client_secret


def _new_state(provider: str, **extra: str) -> str:
    now = time.time()
    for key, value in list(_flow_states.items()):
        if value["created"] < now - 900:
            _flow_states.pop(key, None)
    state = secrets.token_urlsafe(32)
    _flow_states[state] = {"provider": provider, "created": now, **extra}
    return state


def _consume_state(state: str, provider: str) -> dict[str, Any]:
    flow = _flow_states.pop(state, None)
    if not flow or flow.get("provider") != provider or time.time() - flow["created"] > 900:
        raise HTTPException(status_code=400, detail="Sign-in expired or did not match. Click Connect and try again.")
    return flow


def _scopes(provider: str) -> str:
    if provider == "youtube":
        # youtube.force-ssl is what YouTube requires to delete a video.
        return ("https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl "
                "https://www.googleapis.com/auth/userinfo.profile")
    if provider == "x":
        return "tweet.read tweet.write users.read media.write offline.access"
    return "openid profile w_member_social"


YOUTUBE_DELETE_SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl"


def _can_delete(provider: str, token: dict[str, Any] | None) -> bool:
    if not token:
        return False
    if provider == "youtube":
        return YOUTUBE_DELETE_SCOPE in str(token.get("scope", "")).split()
    return provider == "linkedin"


def _public_status(accounts: dict[str, dict[str, Any]]) -> dict[str, Any]:
    x_allowed = os.getenv("X_PAID_POSTING_ENABLED", "false").lower() == "true"
    enabled = enabled_platforms()
    required = {
        "youtube": ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"),
        "x": ("X_CLIENT_ID", "X_CLIENT_SECRET"),
        "linkedin": ("LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"),
    }

    def note(provider: str) -> str:
        if provider == "instagram":
            return "Coming soon. Instagram posting isn't switched on yet."
        if provider not in enabled:
            return f"Coming soon. {NAMES[provider]} posting is switched off for now."
        if provider == "x" and not x_allowed:
            return "X charges for API post creation. Enable X_PAID_POSTING_ENABLED only after adding billing credits."
        if provider == "linkedin":
            return "LinkedIn sign-in lasts about 60 days. Reconnect here when it expires."
        return ""

    return {
        provider: {
            "enabled": provider in enabled,
            "connected": provider in accounts,
            "configured": provider in required and all(os.getenv(name, "").strip() for name in required[provider]),
            "display_name": accounts.get(provider, {}).get("display_name", ""),
            "can_publish": provider in accounts and provider in enabled and (provider != "x" or x_allowed),
            "callback_url": _redirect_uri(provider),
            "can_delete": _can_delete(provider, accounts.get(provider)),
            "note": note(provider),
        }
        for provider in ALL_PLATFORMS
    }


@router.get("/accounts")
async def accounts_status() -> dict[str, Any]:
    async with _token_lock:
        return _public_status(_read_accounts())


@router.get("/{provider}/connect")
async def connect(provider: str) -> RedirectResponse:
    if provider not in {"youtube", "x", "linkedin"}:
        raise HTTPException(status_code=404, detail="This platform is not supported.")
    if provider not in enabled_platforms():
        raise HTTPException(status_code=403, detail=f"{NAMES[provider]} is switched off for now.")
    client_id, _ = _credentials(provider)
    redirect_uri = _redirect_uri(provider)
    state = _new_state(provider)
    if provider == "youtube":
        params = {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": _scopes(provider),
            "access_type": "offline",
            "prompt": "consent",
            "include_granted_scopes": "true",
            "state": state,
        }
        url = "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(params)
    elif provider == "x":
        verifier = secrets.token_urlsafe(64)[:96]
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        _flow_states[state]["verifier"] = verifier
        params = {
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "scope": _scopes(provider),
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        }
        url = "https://x.com/i/oauth2/authorize?" + urlencode(params)
    else:
        params = {
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "scope": _scopes(provider),
            "state": state,
        }
        url = "https://www.linkedin.com/oauth/v2/authorization?" + urlencode(params)
    return RedirectResponse(url)


async def _exchange_code(provider: str, code: str, flow: dict[str, Any]) -> dict[str, Any]:
    client_id, client_secret = _credentials(provider)
    redirect_uri = _redirect_uri(provider)
    async with httpx.AsyncClient(timeout=60, follow_redirects=True) as client:
        if provider == "youtube":
            response = await client.post(
                "https://oauth2.googleapis.com/token",
                data={"code": code, "client_id": client_id, "client_secret": client_secret,
                      "redirect_uri": redirect_uri, "grant_type": "authorization_code"},
            )
        elif provider == "x":
            response = await client.post(
                "https://api.x.com/2/oauth2/token",
                data={"code": code, "grant_type": "authorization_code", "client_id": client_id,
                      "redirect_uri": redirect_uri, "code_verifier": flow["verifier"]},
                auth=(client_id, client_secret),
            )
        else:
            response = await client.post(
                "https://www.linkedin.com/oauth/v2/accessToken",
                data={"grant_type": "authorization_code", "code": code, "client_id": client_id,
                      "client_secret": client_secret, "redirect_uri": redirect_uri},
            )
        if response.is_error:
            raise HTTPException(status_code=502, detail=f"{provider.title()} sign-in failed. Check the app settings and redirect URL, then retry.")
        token = response.json()
        token["expires_at"] = int(time.time()) + int(token.get("expires_in", 3600))
        token["client_id"] = client_id
        if provider == "youtube":
            token["client_secret"] = client_secret
            profile_response = await client.get(
                "https://www.googleapis.com/oauth2/v2/userinfo",
                headers={"Authorization": f"Bearer {token['access_token']}"},
            )
            profile = profile_response.json() if profile_response.is_success else {}
            token["display_name"] = profile.get("name") or profile.get("email") or "YouTube account"
        elif provider == "x":
            profile_response = await client.get(
                "https://api.x.com/2/users/me", headers={"Authorization": f"Bearer {token['access_token']}"}
            )
            profile = profile_response.json().get("data", {}) if profile_response.is_success else {}
            token["user_id"] = profile.get("id", "")
            token["display_name"] = f"@{profile['username']}" if profile.get("username") else "X account"
            token["client_secret"] = client_secret
        else:
            profile_response = await client.get(
                "https://api.linkedin.com/v2/userinfo", headers={"Authorization": f"Bearer {token['access_token']}"}
            )
            profile = profile_response.json() if profile_response.is_success else {}
            token["person_id"] = profile.get("sub", "")
            token["display_name"] = profile.get("name") or "LinkedIn account"
    return token


@router.get("/{provider}/callback")
async def callback(
    provider: str,
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
) -> RedirectResponse:
    if provider not in {"youtube", "x", "linkedin"}:
        raise HTTPException(status_code=404, detail="This platform is not supported.")
    if error:
        return RedirectResponse(f"{_frontend_url()}/?connect=cancelled")
    flow = _consume_state(state or "", provider)
    if not code:
        raise HTTPException(status_code=400, detail="The platform did not return a sign-in code.")
    token = await _exchange_code(provider, code, flow)
    async with _token_lock:
        all_accounts = _read_accounts()
        previous = all_accounts.get(provider, {})
        if not token.get("refresh_token") and previous.get("refresh_token"):
            token["refresh_token"] = previous["refresh_token"]
        all_accounts[provider] = token
        _write_accounts(all_accounts)
    return RedirectResponse(f"{_frontend_url()}/?connected={provider}")


@router.delete("/{provider}")
async def disconnect(provider: str) -> dict[str, bool]:
    if provider not in {"youtube", "x", "linkedin"}:
        raise HTTPException(status_code=404, detail="This platform is not supported.")
    async with _token_lock:
        values = _read_accounts()
        values.pop(provider, None)
        _write_accounts(values)
    return {"disconnected": True}


async def _token(provider: str) -> dict[str, Any]:
    async with _token_lock:
        accounts = _read_accounts()
        token = accounts.get(provider)
        if not token:
            raise HTTPException(status_code=409, detail=f"Connect {provider.title()} first.")
    if int(token.get("expires_at", 0)) > int(time.time()) + 120:
        return token
    refresh = token.get("refresh_token")
    if not refresh:
        raise HTTPException(status_code=401, detail=f"{provider.title()} sign-in expired. Disconnect and connect it again.")
    if provider == "youtube":
        payload = {"client_id": token["client_id"], "client_secret": token["client_secret"],
                   "refresh_token": refresh, "grant_type": "refresh_token"}
        url = "https://oauth2.googleapis.com/token"
    elif provider == "x":
        payload = {"client_id": token["client_id"], "refresh_token": refresh, "grant_type": "refresh_token"}
        url = "https://api.x.com/2/oauth2/token"
    else:
        return token
    async with httpx.AsyncClient(timeout=30) as client:
        response = await client.post(url, data=payload, auth=(token["client_id"], token.get("client_secret", "")) if provider == "x" else None)
    if response.is_error:
        raise HTTPException(status_code=401, detail=f"Could not refresh {provider.title()} sign-in. Connect it again.")
    updated = {**token, **response.json()}
    updated["expires_at"] = int(time.time()) + int(updated.get("expires_in", 3600))
    async with _token_lock:
        accounts = _read_accounts()
        accounts[provider] = updated
        _write_accounts(accounts)
    return updated


def _safe_error(response: httpx.Response, provider: str) -> None:
    if response.is_error:
        raise RuntimeError(f"{provider} API returned {response.status_code}. Check app access, permissions and account limits.")


async def _youtube_upload(post: dict[str, Any], clip_path: Path, publish_at: str) -> dict[str, str]:
    token = await _token("youtube")
    # YouTube rejects "<" and ">" in titles and descriptions, and empty titles.
    title = re.sub(r"[<>]", "", str(post.get("title") or "")).strip()[:100] or "Video clip"
    description = re.sub(r"[<>]", "", str(post.get("copy", {}).get("youtube", "")))[:5000]
    publish_at = datetime.fromisoformat(publish_at).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    metadata = {
        "snippet": {"title": title, "description": description, "categoryId": "22"},
        "status": {"privacyStatus": "private", "publishAt": publish_at},
    }

    def upload() -> dict[str, str]:
        with httpx.Client(timeout=httpx.Timeout(300, connect=30), follow_redirects=True) as client:
            start = client.post(
                "https://www.googleapis.com/upload/youtube/v3/videos",
                params={"uploadType": "resumable", "part": "snippet,status"},
                headers={"Authorization": f"Bearer {token['access_token']}", "Content-Type": "application/json; charset=UTF-8",
                         "X-Upload-Content-Type": "video/mp4", "X-Upload-Content-Length": str(clip_path.stat().st_size)},
                json=metadata,
            )
            _safe_error(start, "YouTube")
            location = start.headers.get("location")
            if not location:
                raise RuntimeError("YouTube did not return its upload link.")
            def chunks(file_obj):
                while chunk := file_obj.read(8 * 1024 * 1024):
                    yield chunk
            with clip_path.open("rb") as video:
                result = client.put(location, content=chunks(video), headers={"Content-Type": "video/mp4", "Content-Length": str(clip_path.stat().st_size)})
            _safe_error(result, "YouTube")
            payload = result.json()
            video_id = payload.get("id", "")
            return {"status": "scheduled", "external_id": video_id, "url": f"https://youtu.be/{video_id}" if video_id else ""}

    return await asyncio.to_thread(upload)


async def _x_publish(post: dict[str, Any], clip_path: Path) -> dict[str, str]:
    if os.getenv("X_PAID_POSTING_ENABLED", "false").lower() != "true":
        raise RuntimeError("X publishing is disabled. It charges per created post; review X billing and set X_PAID_POSTING_ENABLED=true to enable it.")
    token = await _token("x")
    headers = {"Authorization": f"Bearer {token['access_token']}", "Content-Type": "application/json"}
    async with httpx.AsyncClient(timeout=180) as client:
        init = await client.post("https://api.x.com/2/media/upload/initialize", headers=headers, json={
            "media_category": "tweet_video", "media_type": "video/mp4", "total_bytes": clip_path.stat().st_size,
        })
        _safe_error(init, "X")
        media_id = init.json().get("data", {}).get("id")
        if not media_id:
            raise RuntimeError("X did not return a video upload ID.")
        with clip_path.open("rb") as video:
            part = 0
            while chunk := await asyncio.to_thread(video.read, 3 * 1024 * 1024):
                payload = {"media": base64.b64encode(chunk).decode("ascii"), "segment_index": part}
                appended = await client.post(f"https://api.x.com/2/media/upload/{media_id}/append", headers=headers, json=payload)
                _safe_error(appended, "X media upload")
                part += 1
        finalized = await client.post(f"https://api.x.com/2/media/upload/{media_id}/finalize", headers=headers, json={})
        _safe_error(finalized, "X media upload")
        processing = finalized.json().get("data", {}).get("processing_info") or {}
        deadline = time.monotonic() + 300
        while processing.get("state") in {"pending", "in_progress"} and time.monotonic() < deadline:
            await asyncio.sleep(min(max(int(processing.get("check_after_secs", 2)), 1), 10))
            status_response = await client.get("https://api.x.com/2/media/upload", headers=headers, params={"media_id": media_id})
            _safe_error(status_response, "X media processing")
            processing = status_response.json().get("data", {}).get("processing_info", {})
        if processing.get("state") == "failed":
            raise RuntimeError("X could not process this video. Check the clip format and size.")
        if processing.get("state") in {"pending", "in_progress"}:
            raise RuntimeError("X is still processing this video. It was not posted; check the queue before retrying.")
        copy = str(post.get("copy", {}).get("x", ""))[:280]
        published = await client.post("https://api.x.com/2/tweets", headers=headers, json={
            "text": copy, "media": {"media_ids": [media_id]},
        })
        _safe_error(published, "X")
        post_id = published.json().get("data", {}).get("id", "")
    return {"status": "published", "external_id": post_id, "url": f"https://x.com/i/status/{post_id}" if post_id else ""}


def _linkedin_text(text: str) -> str:
    """LinkedIn reads ( ) [ ] { } < > @ | * _ ~ \\ as markup; unescaped, they can cut a post short."""
    return re.sub(r"([\\|{}@\[\]()<>*_~])", r"\\\1", text)


async def _linkedin_publish(post: dict[str, Any], clip_path: Path) -> dict[str, str]:
    token = await _token("linkedin")
    person_id = token.get("person_id")
    if not person_id:
        raise RuntimeError("LinkedIn did not return your member ID. Disconnect and reconnect LinkedIn.")
    owner = f"urn:li:person:{person_id}"
    version = os.getenv("LINKEDIN_API_VERSION", "202611")
    headers = {"Authorization": f"Bearer {token['access_token']}", "Linkedin-Version": version,
               "X-Restli-Protocol-Version": "2.0.0", "Content-Type": "application/json"}
    async with httpx.AsyncClient(timeout=180) as client:
        initialized = await client.post("https://api.linkedin.com/rest/videos?action=initializeUpload", headers=headers,
            json={"initializeUploadRequest": {"owner": owner, "fileSizeBytes": clip_path.stat().st_size,
                                               "uploadCaptions": False, "uploadThumbnail": False}})
        _safe_error(initialized, "LinkedIn video upload")
        value = initialized.json().get("value", {})
        video_urn = value.get("video")
        instructions = value.get("uploadInstructions", [])
        if not video_urn or not instructions:
            raise RuntimeError("LinkedIn did not provide video upload instructions.")
        uploaded_parts: list[str] = []
        with clip_path.open("rb") as video:
            for instruction in instructions:
                first, last = int(instruction["firstByte"]), int(instruction["lastByte"])
                await asyncio.to_thread(video.seek, first)
                content = await asyncio.to_thread(video.read, last - first + 1)
                put = await client.put(instruction["uploadUrl"], content=content, headers={"Content-Type": "application/octet-stream"})
                _safe_error(put, "LinkedIn video upload")
                etag = put.headers.get("etag") or put.headers.get("ETag")
                if etag:
                    uploaded_parts.append(etag.strip('"'))
        finalized = await client.post("https://api.linkedin.com/rest/videos?action=finalizeUpload", headers=headers,
            json={"finalizeUploadRequest": {"video": video_urn, "uploadToken": value.get("uploadToken", ""),
                                            "uploadedPartIds": uploaded_parts}})
        _safe_error(finalized, "LinkedIn video upload")
        # LinkedIn processes the video before it can appear in a post.
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            check = await client.get(f"https://api.linkedin.com/rest/videos/{quote(video_urn, safe='')}", headers=headers)
            state = check.json().get("status") if check.is_success else None
            if state == "AVAILABLE":
                break
            if state == "PROCESSING_FAILED":
                raise RuntimeError("LinkedIn could not process this video. Check the clip and try again.")
            await asyncio.sleep(4)
        body = {
            "author": owner,
            "commentary": _linkedin_text(str(post.get("copy", {}).get("linkedin", "")))[:3000],
            "visibility": "PUBLIC",
            "distribution": {"feedDistribution": "MAIN_FEED", "targetEntities": [], "thirdPartyDistributionChannels": []},
            "content": {"media": {"title": str(post.get("title", "Video clip"))[:200], "id": video_urn}},
            "lifecycleState": "PUBLISHED",
            "isReshareDisabledByAuthor": False,
        }
        created = await client.post("https://api.linkedin.com/rest/posts", headers=headers, json=body)
        _safe_error(created, "LinkedIn post")
        post_id = created.headers.get("x-restli-id", "")
    return {"status": "published", "external_id": post_id, "url": f"https://www.linkedin.com/feed/update/{post_id}/" if post_id else ""}


async def delete_remote(platform: str, external_id: str) -> None:
    """Delete a video or post this app published. A copy that is already gone counts as deleted."""
    if platform == "youtube":
        token = await _token("youtube")
        if not _can_delete("youtube", token):
            raise HTTPException(
                status_code=403,
                detail="Reconnect YouTube once (Accounts → YouTube → Manage → Disconnect, then Connect) to allow deleting videos.",
            )
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.delete(
                "https://www.googleapis.com/youtube/v3/videos",
                params={"id": external_id},
                headers={"Authorization": f"Bearer {token['access_token']}"},
            )
    elif platform == "linkedin":
        token = await _token("linkedin")
        version = os.getenv("LINKEDIN_API_VERSION", "202611")
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.delete(
                f"https://api.linkedin.com/rest/posts/{quote(external_id, safe='')}",
                headers={"Authorization": f"Bearer {token['access_token']}", "Linkedin-Version": version,
                         "X-Restli-Protocol-Version": "2.0.0"},
            )
    else:
        raise RuntimeError(f"Deleting from {NAMES.get(platform, platform)} isn't supported.")
    if response.status_code == 404:
        return
    _safe_error(response, NAMES[platform])


async def ensure_schedulable(platforms: list[str]) -> None:
    async with _token_lock:
        account_state = _public_status(_read_accounts())
    for platform in platforms:
        if not account_state.get(platform, {}).get("enabled"):
            raise HTTPException(status_code=409, detail=f"{NAMES.get(platform, platform)} posting is switched off for now.")
        if platform not in account_state or not account_state[platform]["connected"]:
            raise HTTPException(status_code=409, detail=f"Connect {NAMES.get(platform, platform)} before scheduling this post.")
        if platform == "x" and not account_state[platform]["can_publish"]:
            raise HTTPException(status_code=402, detail=account_state[platform]["note"])


async def publish_due(platform: str, post: dict[str, Any], clip_path: Path) -> dict[str, str]:
    if platform == "x":
        return await _x_publish(post, clip_path)
    if platform == "linkedin":
        return await _linkedin_publish(post, clip_path)
    raise RuntimeError(f"{platform.title()} is scheduled directly when you save the schedule.")


async def schedule_youtube(post: dict[str, Any], clip_path: Path, publish_at: str) -> dict[str, str]:
    return await _youtube_upload(post, clip_path, publish_at)

