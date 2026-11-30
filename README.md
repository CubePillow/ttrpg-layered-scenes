# TTRPG Layered Scene Builder

Collaborative, layer-based image generation for tabletop role-playing games.
A group describes a scene together, the AI splits it into layers (one prompt per layer),
and players can move, re-prompt or regenerate single layers as the story moves on.

Research focus: **controllability** and layer-by-layer editing.

## Important links

- [Project proposal](https://docs.google.com/document/d/1Lz25EpAJJpKTYKxB1rv7MB7iUOGeFCib-3zZxW-ZP-4/edit): research questions and interaction flow
- [FastSD CPU: Install and Offline Setup](https://docs.google.com/document/d/1yIu7I4X1hpMfRusVPDoD5JyGqKqsgRSXyvXDhRV0Pdw/edit): local CPU image generation with SD-Turbo / SDXL-Turbo, no GPU or internet needed after setup
- [FastSD CPU: Prompts and Settings](https://docs.google.com/document/d/1OmJISs_dD3YFeTmEjd9xWLOZPMlfccUEBaCypkj984A/edit): how to write prompts and which settings to use for Text to Image and Image to Image

## Two ways to start

The repository holds two front ends for the same idea. The team app reuses the prototype's Kaggle launcher and model clients.

| | A. React + FastAPI (team app) | B. Gradio prototype (`prototype/`) |
|---|---|---|
| What it is | The product front end and API, being built | A working thin client for the loop prompt or sketch, picture, layers, edit layers, recomposite |
| Models | none on your computer; the backend connects to a Kaggle GPU session with SDXL-Turbo and Qwen-Image-2.1 when it starts | none on your computer; SDXL-Turbo and Qwen-Image-2.1 run in a Kaggle GPU session the app starts and stops with your own Kaggle account |
| Start | steps 2 to 4 under Setup below | [prototype/README.md](prototype/README.md): `pip install -r prototype/requirements.txt`, then `python prototype/app.py` and open http://127.0.0.1:7870 |
| Needs | Node.js, Python, a phone-verified Kaggle account and API token | Python 3.10+, a phone-verified Kaggle account and API token |

Start with [docs/handoff.md](docs/handoff.md) for the project, the evidence and what to build next, [docs/status.md](docs/status.md) for what works today and [docs/todo.md](docs/todo.md) for open work. The prototype's code arrives in the following pull requests of the stack (see the open issues).

## Requirements

- [Node.js](https://nodejs.org) 20.19 or newer (22.12+ also works); Vite 8 refuses older versions
- [Python](https://python.org) **3.12 or newer**: the pinned `numpy==2.5.4` does not install on Python 3.11 (`No matching distribution found for numpy==2.5.4`)

On a Mac, follow [Quick start on macOS](#quick-start-on-macos) instead of the Setup steps below.

## Quick start on macOS

Tested on macOS with Homebrew, Python 3.13 and Node.js 26. All commands run in Terminal (zsh). The Python environment `.venv` lives in the repository folder, next to `backend/` and `frontend/`, and Git ignores it.

**Once**

```bash
# 1. Tools. On a Mac the plain `python3` is often an older version (check: python3 --version),
#    so the commands below name python3.13 on purpose. There is no `python` command until .venv is active.
brew install python@3.13 node

# 2. The code
git clone https://github.com/CubePillow/ttrpg-layered-scenes.git
cd ttrpg-layered-scenes

# 3. Backend packages, in their own environment
python3.13 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt -r backend/requirements-dev.txt

# 4. Settings: then open backend/.env and put your Gemini key in it (step 5 below; optional)
cp backend/.env.example backend/.env

# 5. Frontend packages
cd frontend && npm install && cd ..
```

Save your Kaggle token as in [step 4](#4-connect-to-kaggle) (the macOS / Linux commands), if you want pictures drawn.

**Every time: two Terminal windows**

Terminal 1, the backend (http://localhost:8000):

```bash
cd ttrpg-layered-scenes          # the folder you cloned into
source .venv/bin/activate
cd backend
uvicorn main:app --reload
# Without starting a Kaggle GPU session (no pictures, no quota used):
# KAGGLE_AUTO_CONNECT=0 uvicorn main:app --reload
```

Terminal 2, the frontend (http://localhost:5173):

```bash
cd ttrpg-layered-scenes/frontend
npm run dev
```

Open http://localhost:5173. Stop either one with `Ctrl+C` in its window.

**Tests**

```bash
source .venv/bin/activate
cd backend && python -m pytest && cd ..
cd frontend && npm test && npm run build && cd ..
```

**If something goes wrong**

| Message | What to do |
|---|---|
| `zsh: command not found: python` | Create the environment with `python3.13 -m venv .venv`; after `source .venv/bin/activate`, `python` works |
| `No matching distribution found for numpy==2.5.4` | The environment was made with Python 3.11 or older. Run `rm -rf .venv && python3.13 -m venv .venv`, then install again |
| `zsh: command not found: uvicorn` or `No module named 'fastapi'` / `'dotenv'` / `'google'` | The environment is not active: `source .venv/bin/activate` (once per Terminal window), and after a pull install again with `pip install -r backend/requirements.txt` |
| `[Errno 48] Address already in use` or `Port 5173 is in use` | The server is still running in another window: stop it with `Ctrl+C` there, or run `lsof -ti tcp:8000 \| xargs kill` (`tcp:5173` for the frontend) |
| Vite stops with a message about the Node.js version | `brew upgrade node` (check: `node --version`) |
| `Backend offline` in the page | Terminal 1 is not running, or stopped with an error: read its last lines |
| `AI summaries are not set up` | Put `GEMINI_API_KEY=...` in `backend/.env` (no quotes needed) and restart the backend |

## Setup

### 1. Clone

```bash
git clone https://github.com/CubePillow/ttrpg-layered-scenes.git
cd ttrpg-layered-scenes
```

### 2. Frontend (React + TypeScript + Vite)

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173

### 3. Backend (FastAPI) – in a second terminal

Save your Kaggle token first ([step 4](#4-connect-to-kaggle)), because the backend connects to Kaggle as soon as it starts. These are the Windows commands; on a Mac see [Quick start on macOS](#quick-start-on-macos). Use Python 3.12 or newer (`py -3.13 -m venv .venv` picks a version on Windows).

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate          # Windows
# source .venv/bin/activate     # macOS / Linux
pip install -r requirements.txt
copy .env.example .env          # Windows  (macOS / Linux: cp .env.example .env)
uvicorn main:app --reload
```

The API runs at http://localhost:8000. Check http://localhost:8000/health
and the interactive API docs at http://localhost:8000/docs.

### 4. Connect to Kaggle

The models run in a Kaggle GPU session, not on your computer. Everyone uses their own Kaggle account.

**Set up your account once**

1. Sign in at https://www.kaggle.com and verify your phone number in [Settings](https://www.kaggle.com/settings). Kaggle needs this for GPU and internet access.
2. In the **API** section of Settings, create a new token.
3. Save the token on your computer. Replace `YOUR_TOKEN` with your token:

   Windows (PowerShell):

   ```powershell
   New-Item -ItemType Directory -Force "$env:USERPROFILE\.kaggle"
   [IO.File]::WriteAllText("$env:USERPROFILE\.kaggle\access_token", "YOUR_TOKEN")
   ```

   macOS / Linux:

   ```bash
   mkdir -p ~/.kaggle
   printf '%s' 'YOUR_TOKEN' > ~/.kaggle/access_token
   chmod 600 ~/.kaggle/access_token
   ```

   If Kaggle gives you a `kaggle.json` file instead, put that file in the same `.kaggle` folder.

Never put your token in the repository or share it in chat.

**Connect**

Start the backend and open http://localhost:5173. The backend joins your running Kaggle session or starts a new one. The status box in the bottom right corner of the page shows the progress, and the backend terminal prints each step with `[kaggle]`.

| Progress | What is happening |
|---|---|
| 5% | Checking your Kaggle account |
| 10–20% | Looking for a running session, or sending the notebook to Kaggle |
| 20–95% | Kaggle is loading the models (estimated from the time passed) |
| 97% | Checking both models |
| **100%** | **SDXL-Turbo and Qwen-Image-2.1 are ready to use** |

A new session usually takes 5 to 12 minutes, and longer when Kaggle has a queue.

To try the draw and layer screens without Kaggle image models, choose **Try demo images** on the draw screen. It uses built-in sample scenes and local layer previews; the backend's Kaggle connection behavior is unchanged.

**GPU quota**

A running session uses your weekly Kaggle GPU quota, including idle time. When you are done, open the status box and press **Stop session**. Otherwise the session stops by itself after 20 idle minutes.

To start the backend without connecting, turn the automatic connection off. You can still press **Connect** in the status box later.

```powershell
$env:KAGGLE_AUTO_CONNECT="0"; uvicorn main:app --reload   # Windows (PowerShell)
```

```bash
KAGGLE_AUTO_CONNECT=0 uvicorn main:app --reload           # macOS / Linux
```

**API**

| Endpoint | What it does | Model |
|---|---|---|
| `GET /health` | Check that the backend is running | – |
| `GET /api/kaggle/status` | Current step, progress and log | – |
| `POST /api/kaggle/connect` | Connect to Kaggle | – |
| `POST /api/kaggle/stop` | End the Kaggle session | – |
| `POST /api/images/generate` | Generate a picture from text | SDXL-Turbo |
| `POST /api/images/from-sketch` | Generate a picture from a sketch and text | SDXL-Turbo |
| `POST /api/images/split` | Split a picture into layers | Qwen-Image-2.1 |
| `POST /api/layers/edit` | Edit one layer with text | Qwen-Image-2.1 |
| `POST /api/prompts/summarize` | Combine the players' contributions into one picture prompt, with any disagreements | Gemini 3.5 Flash-Lite (needs `GEMINI_API_KEY`, see step 5) |
| `POST /pixelize` | Give all layers the same pixel grid and colour palette | – |
| `GET /api/games` | Get all games | – |
| `GET /api/games/{id}` | Get one game and its players | – |
| `POST /api/games` | Create a game | – |
| `PUT /api/games/{id}` | Update a game | – |
| `GET /api/saves` | Get all saves, newest first | – |
| `GET /api/saves/{id}` | Get one save | – |
| `POST /api/saves` | Create a save | – |
| `PUT /api/saves/{id}` | Update a save | – |
| `DELETE /api/saves/{id}` | Delete a save | – |

The image endpoints return `503` until the connection reaches 100%. Try them at http://localhost:8000/docs.

**Troubleshooting**

| Message | What to do |
|---|---|
| `no Kaggle credentials` | Save your token as described above, then restart the backend |
| `Backend offline` | Start the backend (step 3) |
| Stays on `starting` for more than 25 minutes, or `failed` | Open your notebook `profile-studio-serve` at https://www.kaggle.com/code and read its log |

### 5. AI prompt summary (optional, free)

On the drawing page (**Draw this scene** on the story page), the players choose what the painter reads after the fixed look (`BASE_LOOK`): **✦ AI summary** or the **act's text**. Both are kept, so the table can switch back and forth.

- **✦ Summarize with AI** turns what every player wrote in the act into one short prompt; the gamemaster's direction and the end of the earlier acts go along as context.
- The summary is edited right there and saves by itself. **↺ Back to the AI's words** undoes the changes; **✦ Summarize again** asks first when it would replace them.
- When players disagree (a red against a blue dragon), the summary keeps both as `[red / blue]` and shows one button per version, in the colour of the player who wrote it.
- If the act's text changes after the summary, the page says so; nothing switches by itself.

It uses Google's **Gemini 3.5 Flash-Lite** (`gemini-3.5-flash-lite`), which is free of charge on the Gemini API free tier. No billing account is needed; a free key cannot cause charges.

1. Sign in at https://aistudio.google.com/apikey and press **Create API key**.
2. Put it in `backend/.env` (copy `backend/.env.example` first; `.env` is ignored by Git):

   ```bash
   GEMINI_API_KEY=your-key
   ```

3. Restart the backend.

The key stays on the backend; the browser never sees it. Without a key the button says that AI summaries are not set up, and the rest of the game works as before.

Gemini's free models are often overloaded for a moment (`503 UNAVAILABLE`) or slow (`504 DEADLINE_EXCEEDED`), each model on its own. So the backend never waits more than 10 s for one try (the shortest wait Gemini accepts): when a model is busy, slow or out of its free limit, it asks the next free model (`gemini-3.1-flash-lite`, then `gemini-3.5-flash`), and tries busy models again after a short pause while time is left. After 5 s the page tells the players that Gemini is busy and it is still trying. All tries together take at most 30 s. The backend terminal shows each try with `[prompts]`.

Optional settings in `backend/.env`: `GEMINI_MODEL` (the first model), `GEMINI_FALLBACK_MODELS` (comma-separated, empty for none) and `GEMINI_TIMEOUT_SECONDS` (the longest wait, default 30).

Free tier limits: a few requests per minute and a daily cap per Google Cloud project (see https://aistudio.google.com/rate-limit). When they are used up the page says to wait a minute. On the free tier Google may use the text sent to improve its products, so players should not write anything private in the story.

## Tests

```bash
pip install -r backend/requirements-dev.txt   # once, in the active Python environment (pytest)
cd backend && python -m pytest                # API tests; Gemini and Kaggle are replaced by stand-ins
cd frontend && npm test                       # page tests with a stand-in backend
```

Opt-in tests that use real services: `python -m pytest -m gemini -s` makes one real Gemini request with your `GEMINI_API_KEY` (one request of the free daily quota); `python -m pytest -m real -s` uses a Kaggle GPU session and your weekly quota.

## Project structure

```
ttrpg-layered-scenes/
├── frontend/          React + TypeScript + Vite (layer canvas, UI)
│   └── src/
├── backend/           FastAPI (Kaggle connection, model APIs)
│   ├── main.py
│   ├── kaggle_connection.py   Connects to the Kaggle GPU session
│   ├── model_api.py           Generate, split and edit images
│   ├── prompt_summary.py      Summarize the players' contributions with Gemini
│   ├── tests/
│   ├── requirements.txt
│   └── .env.example
├── prototype/         Gradio prototype and the Kaggle launcher the backend reuses
├── .gitignore
└── README.md
```

