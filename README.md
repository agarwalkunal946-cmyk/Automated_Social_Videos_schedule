# Automated Social Videos Schedule

Upload a video, describe the edit you want, and review the rendered clips. React runs the website; FastAPI receives the video; local Whisper transcribes it; Claude plans the edits; FFmpeg renders them.

## Before you start (Mac and Windows)

Install these once:

- **Git** to download the project.
- **Python 3.11 or 3.12** for the backend and local transcription. [Python downloads](https://www.python.org/downloads/).
- **Node.js 22.12 or newer** for the React website. [Download Node.js](https://nodejs.org/en/download/). Vite's current minimum is Node 20.19 or 22.12.
- **FFmpeg and ffprobe** for rendering clips. Download FFmpeg from [ffmpeg.org](https://ffmpeg.org/download.html); on Windows, use the linked Windows builds and add the `bin` folder to PATH.
- An **Anthropic API key** with API billing or credits. The Claude chat subscription by itself does not provide API usage.

Download the project once:

```text
git clone https://github.com/agarwalkunal946-cmyk/Automated_Social_Videos_schedule.git
cd Automated_Social_Videos_schedule
```

## Run on Mac

Install FFmpeg with Homebrew:

```bash
brew install ffmpeg
```

If Python 3.12 is missing, install it with `brew install python@3.12`.

In Terminal 1, set up the backend:

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Open `backend/.env` and put your key after `ANTHROPIC_API_KEY=`. Then, still in Terminal 1, start FastAPI:

```bash
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

In Terminal 2, from the project folder, start React:

```bash
cd frontend
npm install
npm run dev -- --host 127.0.0.1
```

## Run on Windows (PowerShell)

Install Python, Node.js and FFmpeg first. For FFmpeg, download a Windows build from the [official FFmpeg download page](https://ffmpeg.org/download.html), unzip it, and add its `bin` folder to your Windows **Path**. Close and reopen PowerShell after changing Path.

In PowerShell, from the project folder, set up the backend:

```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
notepad .env
```

In Notepad, put your key after `ANTHROPIC_API_KEY=` and save. Then, still in the backend folder, start FastAPI:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Open a second PowerShell window, go to the project folder, and start React:

```powershell
cd frontend
npm install
npm run dev -- --host 127.0.0.1
```

If you installed Python 3.11 instead of 3.12, replace `3.12` with `3.11` in the virtual-environment command.

## Open and use the app

- Website: [http://127.0.0.1:5173](http://127.0.0.1:5173)
- Backend status and API page: [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs)

In the website, choose **Create content**, upload an MP4, MOV, WEBM or M4V, and type your editing prompt. For example: `Make 2 square clips about the funniest moments. Use yellow subtitles near the top and keep the full frame visible.` Click **Edit video**, then play the results in the **Approval queue**. The first run downloads the Whisper speech model and can take longer.

## What happens to the video

- Whisper transcribes the speech on your computer and adds timestamps.
- The backend sends your prompt, transcript and a few sampled frames to the Claude API. The full video file stays on your computer.
- Claude chooses clip times and supported settings. FFmpeg applies the edit and makes the MP4 clips.
- Supported prompt settings include clip moments/count/duration, 9:16/16:9/square, blurred/cropped/fitted background, and subtitles on/off with color, size, outline and position.
- If a prompt asks for an unsupported effect, such as new music, generated footage or cinematic transitions, the app reports that it was not applied. Review the result before using it.

Keep the API key in `backend/.env`; do not add it to React code or commit it to GitHub. `.env`, the local Python environment and uploaded videos are excluded from Git. You can choose `WHISPER_MODEL=tiny`, `base` or `small` in `backend/.env` to trade transcription speed against accuracy.

Social account connections, automatic publishing/scheduling, Google Drive import and real weekly analytics are not connected yet. Those screens are prototypes and do not publish posts or fetch live statistics.
