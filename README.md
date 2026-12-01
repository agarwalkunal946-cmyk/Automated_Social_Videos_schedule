# Clipflow — React + FastAPI video clips

Upload one video, write an edit prompt, and have Claude plan the clip cuts and supported visual settings for review.

## Run it on your Mac

Install FFmpeg once:

```bash
brew install ffmpeg
```

In Terminal 1, install and start the backend. Python 3.11 or 3.12 is recommended for the local speech-to-text package.

If Python 3.12 is missing, install it with `brew install python@3.12`.

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Open `backend/.env` in a text editor, add the Anthropic API key after `ANTHROPIC_API_KEY=`, then start FastAPI:

```bash
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Keep the API key in `backend/.env`. Do not paste it into this chat, the React app, or a public GitHub repository. A Claude chat subscription and Claude API access are separate; the API key needs API billing enabled.

In Terminal 2, start the React website:

```bash
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5173`.

## Use the video editor

1. Open **Create content** and upload an MP4, MOV, WEBM, or M4V video.
2. Type a prompt, for example: `Make 2 square clips about the funniest moments. Use yellow subtitles near the top and keep the full frame visible.`
3. Click **Edit video**. The first run downloads the Whisper speech model, so it may take longer.
4. Play each rendered clip in the **Approval queue** and approve or discard it.

## What each part does

- **React** shows the upload, prompt, and clip review screens.
- **FastAPI / Python** receives the video and keeps the Anthropic key private.
- **Whisper running locally** turns the video's speech into words with timestamps. It does not need a second AI API key.
- **Claude API** receives your prompt, the transcript, and a few sampled video frames. It chooses clip start/end times, supported edit settings, and post text for selected platforms. The full source video stays local; transcript text and sampled frames go to Anthropic's API.
- **FFmpeg** follows Claude's plan and renders the selected edits. Supported prompt settings are 9:16, 16:9, or square; blurred, cropped, or fitted background; subtitles on/off, color, outline, and top/center/bottom position. The uploaded source is left untouched.

Set `WHISPER_MODEL=tiny`, `base`, or `small` in `backend/.env` to trade transcription speed against accuracy. Change `ANTHROPIC_MODEL` if your Anthropic account does not have access to the configured model.

## Still separate work

This code creates and previews real clips. Prompts that request unsupported effects (such as adding music, generated footage, or cinematic transitions) are reported as not applied. Social account sign-in, automatic publishing/scheduling, Google Drive import, and real weekly analytics are not connected yet. The current schedule and report screens are prototypes; they do not publish or fetch live performance data.
