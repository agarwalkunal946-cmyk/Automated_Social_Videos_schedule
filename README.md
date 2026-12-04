# Clipflow — Automated Social Videos Schedule

Upload one video, describe the edit in plain words, and Clipflow cuts it into short clips with burned-in captions, writes a caption for each platform, and schedules the clips to your social accounts.

Everything runs on your own computer. Editing uses a **free local AI** (Ollama), so there is **no paid AI service and no AI API key**.

| Feature | Status |
| --- | --- |
| Upload a video, AI picks the best moments, clips with captions (9:16 / 1:1 / 16:9) | ✅ Works |
| Review queue: watch clips, edit captions, approve, delete | ✅ Works |
| Calendar, publishing slots, auto-schedule | ✅ Works |
| **YouTube** publishing (free) | ✅ Works after you connect your channel |
| **LinkedIn** publishing to your profile (free) | ✅ Works after you connect your account |
| **X (Twitter)** publishing | 🔒 Built, shows *Coming soon* until switched on (paid per post) |
| **Instagram** Reels publishing | 🔒 Built, shows *Coming soon* until switched on |
| Views and likes analytics | ❌ Not built yet. Reports show publishing status only |

How it works: **React** runs the website, **FastAPI** (Python) runs the backend, **Whisper** turns speech into text, **Ollama** (free local AI) picks the clips and writes captions, and **FFmpeg** renders the videos.

---

## 1. Install the tools (one time)

You need:

| Tool | Why | Version |
| --- | --- | --- |
| Git | download the project | any |
| Python | backend, speech-to-text | **3.11 or 3.12** |
| Node.js | website | **20.19+ or 22.12+** |
| FFmpeg (with ffprobe) | cutting and rendering video | any recent |
| Ollama | free local AI editor | any recent (optional but recommended) |

### Mac

Install [Homebrew](https://brew.sh) first if you don't have it, then in Terminal:

```bash
brew install git python@3.12 node ffmpeg ollama
brew services start ollama
ollama pull qwen2.5:3b
```

`brew services start ollama` keeps the AI running in the background, including after a restart. `ollama pull` downloads the free model (about 2 GB).

### Windows

Open **PowerShell** and run:

```powershell
winget install -e --id Git.Git
winget install -e --id Python.Python.3.12
winget install -e --id OpenJS.NodeJS.LTS
winget install -e --id Gyan.FFmpeg
winget install -e --id Ollama.Ollama
```

**Close PowerShell and open it again** so the new commands are found, then download the AI model:

```powershell
ollama pull qwen2.5:3b
```

No `winget`? Download them from the official sites instead: [Git](https://git-scm.com/download/win), [Python](https://www.python.org/downloads/) (tick **Add python.exe to PATH**), [Node.js](https://nodejs.org/en/download/), [FFmpeg](https://ffmpeg.org/download.html) (unzip it and add its `bin` folder to your **Path**), and [Ollama](https://ollama.com/download).

Check everything is installed (Mac or Windows):

```text
git --version
python --version        (Mac: python3.12 --version)
node --version
ffmpeg -version
ollama --version
```

---

## 2. Download and set up the project (one time)

### Mac (Terminal)

```bash
git clone https://github.com/agarwalkunal946-cmyk/Automated_Social_Videos_schedule.git
cd Automated_Social_Videos_schedule

cd backend
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
cp .env.example .env

cd ../frontend
npm install
```

### Windows (PowerShell)

```powershell
git clone https://github.com/agarwalkunal946-cmyk/Automated_Social_Videos_schedule.git
cd Automated_Social_Videos_schedule

cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env

cd ..\frontend
npm install
```

If you installed Python 3.11, use `python3.11` (Mac) or `py -3.11` (Windows) instead.

---

## 3. Start the app (every time)

You need **two terminal windows**, one for the backend and one for the website. Keep both open while you use the app.

### Mac

Terminal 1, the backend:

```bash
cd Automated_Social_Videos_schedule/backend
.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Terminal 2, the website:

```bash
cd Automated_Social_Videos_schedule/frontend
npm run dev
```

### Windows

PowerShell 1, the backend:

```powershell
cd Automated_Social_Videos_schedule\backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

PowerShell 2, the website:

```powershell
cd Automated_Social_Videos_schedule\frontend
npm run dev
```

Then open **http://127.0.0.1:5173** in your browser. You can check the backend's API page at http://127.0.0.1:8000/docs.

These commands call Python inside `.venv` directly, so you don't need to "activate" anything first.

---

## 4. Make your first clips

1. Open **Studio** (or press `N`) and click the drop box, or drag a video onto it. MP4, MOV, WEBM and M4V files up to 2 GB work. Use a video where someone speaks clearly: the AI finds moments by listening.
2. Describe the edit, or pick a recipe like *Viral hooks*. Example:
   `Find the 3 most useful moments. Start each clip right on the main point and keep each clip under 45 seconds.`
3. Choose the number of clips, the format (9:16 for Shorts), and the caption color and position.
4. Under **Publish to**, tick the platforms you've connected (YouTube, LinkedIn).
5. Click **Edit video with AI**. The right panel shows each step live. A 5-minute video takes about 2–3 minutes. The very first run also downloads the speech model.
6. In the **Review queue**, watch each clip, edit the caption for each platform, and click **Approve**.
7. Click **Next free slot**, or **Pick time…** to choose a date and time.

The top-right badge shows which editor is active: **Local AI · qwen2.5:3b** when Ollama is running, or **Built-in editor** when it isn't. The built-in editor still makes clips and captions, just less cleverly.

---

## 5. Connect YouTube (free)

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and sign in with the Google account that owns your channel.
2. Create a project (for example `Clipflow`).
3. **APIs & Services → Library**: search **YouTube Data API v3** and click **Enable**.
4. **Google Auth Platform** (the OAuth consent screen): click **Get started**, enter an app name and your email, and choose **External** as the audience.
5. **Audience → Test users**: add your channel's Gmail address.
6. **Clients → Create client**:
   - Application type: **Web application**
   - Authorised JavaScript origins: leave empty
   - Authorised redirect URI: `http://localhost:8000/api/social/youtube/callback`
7. Copy the **Client ID** and **Client secret** into `backend/.env`:
   ```
   GOOGLE_CLIENT_ID=your-client-id
   GOOGLE_CLIENT_SECRET=your-client-secret
   ```
8. Restart the backend (press `Ctrl + C` in its terminal and start it again).
9. In the website, open **Accounts → YouTube → Connect**. Google shows "Google hasn't verified this app": click **Advanced → Go to Clipflow**. It's your own app. Then click **Allow**.
10. Once it works, go back to **Google Auth Platform → Audience** and click **Publish app**. In Testing mode Google signs you out every 7 days.

When you schedule a clip, the app uploads it to YouTube right away as **private** with a release time. YouTube publishes it at that time, even if your computer is off.

Tip: in YouTube Studio, open **Settings → Channel → Advanced settings** and set your channel's audience (for example "not made for kids"), so uploads don't wait on that question.

---

## 6. Connect LinkedIn (free)

1. Go to [LinkedIn Developers → Create app](https://www.linkedin.com/developers/apps/new).
2. Fill in the app name and upload any square logo.
3. **LinkedIn Page**: a personal profile isn't allowed here. Type `Default` and choose **Default Company Page for Individual Developer**. If that option isn't offered, create a free LinkedIn Page for yourself and pick it. This can't be changed later, but posts still go to **your personal profile**.
4. Accept the terms and click **Create app**.
5. **Products** tab: click **Request access** on these two products only. Both are free and granted right away:
   - **Share on LinkedIn**
   - **Sign In with LinkedIn using OpenID Connect**
6. **Auth** tab:
   - Under **Authorized redirect URLs**, add `http://localhost:8000/api/social/linkedin/callback`
   - Check that **OAuth 2.0 scopes** lists `openid`, `profile` and `w_member_social`
   - Copy the **Client ID** and **Primary Client Secret** into `backend/.env`:
     ```
     LINKEDIN_CLIENT_ID=your-client-id
     LINKEDIN_CLIENT_SECRET=your-client-secret
     ```
7. Restart the backend, then open **Accounts → LinkedIn → Connect** and click **Allow**.

If you chose LinkedIn's default developer page, the **Verify** button on the Settings tab says "You are not authorized to verify this app". That's expected and you can ignore it.

LinkedIn posts are published by the backend at the scheduled minute, so **keep your computer awake and the backend running** at that time. LinkedIn sign-ins last about 60 days. After that, click Connect again.

---

## 7. Instagram and X (built, switched off for now)

The code for both is complete, but their Connect buttons show **Coming soon** until you switch them on. Studio only creates captions for platforms that are on, and scheduling skips the rest.

The switch is in `backend/.env`:

```
ENABLED_PLATFORMS=youtube,linkedin
```

To turn one on, add it to that list (for example `ENABLED_PLATFORMS=youtube,linkedin,instagram,x`), fill in its keys, and restart the backend.

### Instagram (free)

Clips are posted as **Reels**. The video is uploaded straight from your computer, so it doesn't need a public link. Instagram's API can't schedule posts, so the backend posts at the scheduled minute: keep your computer awake and the backend running.

1. In the Instagram app, open **Settings and activity → Account type and tools → Switch to professional account** and choose **Creator** or **Business**.
2. Link the Instagram account to a **Facebook Page** (Facebook Page → **Settings → Linked accounts → Instagram**, or Instagram's **Accounts Center**). Create a free Page first if you don't have one.
3. At [Meta for Developers](https://developers.facebook.com/apps/), create an app of type **Business**. Add the **Instagram** use case and choose **API setup with Facebook login**.
4. Add this valid OAuth redirect URI: `http://localhost:8000/api/social/instagram/callback`
5. Make sure the app can request `instagram_basic`, `instagram_content_publish`, `pages_show_list`, `pages_read_engagement` and `business_management`. Keep the app in **Development** mode: as the app's admin you can post to your own account without Meta's App Review.
6. Copy the **App ID** and **App secret** (App settings → Basic) into `backend/.env`:
   ```
   INSTAGRAM_APP_ID=your-app-id
   INSTAGRAM_APP_SECRET=your-app-secret
   ```
   If Meta's dashboard gives you a **Facebook Login for Business configuration ID**, also set `INSTAGRAM_CONFIG_ID` to it.
7. Add `instagram` to `ENABLED_PLATFORMS`, restart the backend, then open **Accounts → Instagram → Connect** and allow access.

Instagram sign-ins last about 60 days. Instagram's API can't delete posts, so after **Delete everywhere** you delete Instagram copies yourself in the app.

### X / Twitter (paid)

X charges about **$0.015 per post**, or $0.20 if the post contains a link. The app removes links from X captions to keep the lower price.

1. At [console.x.com](https://console.x.com/), create an app. Under **User authentication settings**, choose **Read and write** and **Web App**.
2. Add the callback `http://127.0.0.1:8000/api/social/x/callback`. X doesn't accept `localhost`.
3. Copy the **OAuth 2.0 Client ID** and **Client Secret**, and add credits under **Billing**.
4. In `backend/.env`, set:
   ```
   X_CLIENT_ID=your-client-id
   X_CLIENT_SECRET=your-client-secret
   X_PAID_POSTING_ENABLED=true
   ```
5. Add `x` to `ENABLED_PLATFORMS`, restart the backend, then open **Accounts → X → Connect**.

### Callback URLs

| Platform | Callback URL |
| --- | --- |
| YouTube | `http://localhost:8000/api/social/youtube/callback` |
| LinkedIn | `http://localhost:8000/api/social/linkedin/callback` |
| Instagram | `http://localhost:8000/api/social/instagram/callback` |
| X | `http://127.0.0.1:8000/api/social/x/callback` |

---

## 8. Scheduling, auto-schedule and deleting

- **Calendar → Publishing slots**: pick the days and times you want to post (default: every day at 10:00 and 18:00).
- Turn on **Auto-schedule new clips**: new edits skip review and fill the next free slots, one clip per slot. Each platform a clip targets must be connected, otherwise the clips wait in the Review queue.
- **Auto-schedule approved** in the Review queue does the same for clips you've already approved.
- **Delete a clip** (Review queue → Delete): if the clip is already on YouTube or LinkedIn, you can choose **Delete everywhere** or **App only**. Deleting from YouTube needs the "manage your YouTube videos" permission. If you connected YouTube before this was added, disconnect and connect YouTube once.
- **Delete an uploaded video** (Studio → Your uploads → 🗑️ → click again to confirm) frees disk space. Clips you already made from it are kept.

---

## 9. Settings (`backend/.env`)

| Setting | What it does | Default |
| --- | --- | --- |
| `AI_PROVIDER` | `auto` (Ollama if running, else built-in), `ollama`, or `builtin` | `auto` |
| `OLLAMA_MODEL` | Free AI model. `qwen2.5:7b` writes better captions (about 4.7 GB) | `qwen2.5:3b` |
| `WHISPER_MODEL` | Speech-to-text size: `tiny` (fast), `base`, `small` (accurate) | `base` |
| `ENABLED_PLATFORMS` | Platforms whose Connect button and posting are on | `youtube,linkedin` |
| `GOOGLE_CLIENT_ID` / `_SECRET` | YouTube app keys | empty |
| `LINKEDIN_CLIENT_ID` / `_SECRET` | LinkedIn app keys | empty |
| `INSTAGRAM_APP_ID` / `_SECRET` | Meta app keys for Instagram | empty |
| `INSTAGRAM_CONFIG_ID` | Only if your Meta app uses Facebook Login for Business configurations | empty |
| `META_GRAPH_VERSION` | Meta Graph API version | `v24.0` |
| `X_CLIENT_ID` / `_SECRET`, `X_PAID_POSTING_ENABLED` | X app keys and paid-posting switch | empty / `false` |
| `PUBLIC_BASE_URL` | Backend address used in sign-in callbacks | `http://localhost:8000` |
| `FRONTEND_URL` | Where you return after signing in | `http://127.0.0.1:5173` |
| `LINKEDIN_API_VERSION` | LinkedIn API version (`YYYYMM`). Update it when LinkedIn retires old versions | `202611` |

Restart the backend after changing `.env`. **Never share these keys** in chat, screenshots or GitHub. `.env` is already excluded from Git.

---

## 10. Troubleshooting

| Problem | Fix |
| --- | --- |
| `command not found: uvicorn`, or Python errors after you moved or renamed the project folder | Use the start commands in section 3, which call `.venv` Python directly. If it still fails, rebuild the environment. Mac: `rm -rf .venv && python3.12 -m venv .venv && .venv/bin/python -m pip install -r requirements.txt`. Windows: `Remove-Item -Recurse -Force .venv` then repeat the setup commands in section 2 |
| Website says **backend is offline** | Start the backend (section 3) and keep its terminal open |
| `address already in use` / port 8000 or 5173 busy | The app is already running in another window. Close that one, or use the open one |
| Clicking the drop box does nothing | Refresh the page (`Cmd + R` / `Ctrl + R`) and try again, or drag the file onto the box |
| "No speech was detected" | Use a video where someone talks clearly |
| Top-right badge says **Built-in editor** | Ollama isn't running. Mac: `brew services start ollama`. Windows: open the Ollama app. Then `ollama pull qwen2.5:3b` |
| Google `redirect_uri_mismatch` | The redirect URI must be exactly `http://localhost:8000/api/social/youtube/callback`. Google can take a few minutes to apply changes |
| Google "Access blocked" | Add your Gmail under **Audience → Test users** |
| LinkedIn `unauthorized_scope_error` | Add both products (Share on LinkedIn, Sign In with LinkedIn using OpenID Connect) |
| Button says "Add app keys first" | Keys missing from `backend/.env`, or the backend wasn't restarted |
| A scheduled LinkedIn post didn't go out | The computer was asleep or the backend was closed at that time. Check the Review queue for the error and schedule it again |

---

## Where your data lives

Everything stays in `backend/data/` on your computer: uploaded videos, rendered clips, the post queue, and your social sign-ins (encrypted). None of it is uploaded to GitHub. Videos leave your computer only when they're published to the platform you chose.
