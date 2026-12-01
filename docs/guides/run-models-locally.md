# Running the picture models on your own computer

## What runs where

| Step | Kaggle (default) | This computer |
|---|---|---|
| Draw a scene | SDXL-Turbo, 1-2 s | **SDXL-Turbo**, the same model, from your disk |
| Split into layers | Qwen-Image-2.1 | **Grounding DINO + SAM2** find and cut out each named object; OpenCV fills the hole in the background |
| Repaint a layer | Qwen-Image-2.1 | **SDXL-Turbo image to image** on the layer, keeping the layer's outline |
| Pixel filter | backend, no AI | the same |

Local repainting changes colours and details well ("golden armour", "autumn leaves"); a change of shape (a tree into a Christmas tree) stays inside the old outline. Local splitting finds objects well but can miss thin parts (a sword, a cape) and leaves a blurry patch where an object was. Use Kaggle when quality matters.

## What you need

| | Minimum | Measured on |
|---|---|---|
| GPU | any NVIDIA GPU with 4 GB, or none (CPU only, several minutes per picture) | RTX 500 Ada Laptop, 4 GB |
| RAM | 16 GB (32 GB is more comfortable) | 31 GB |
| Disk | about 8 GB for SDXL-Turbo (fp16), 1 GB for Grounding DINO + SAM2 | |
| System | Windows, macOS or Linux; Python 3.11 or newer | Windows 11, Python 3.13 |

Times on the 4 GB laptop GPU (512 px):

| Step | First time (models load) | Afterwards |
|---|---|---|
| Draw one picture | about 4 min | about 1 min |
| Split into 2 objects + background | about 2 min (includes a one-time download of about 0.9 GB) | |
| Repaint one layer | about 3 min | about 1-3 min |

With 8 GB of VRAM or more the models stay on the GPU and everything is several times faster.

## Setup

All commands run in the `backend` folder, with the backend's virtual environment (`.venv`) already set up as in the main README.

### 1. Install PyTorch and the model libraries

NVIDIA GPU:

```powershell
.venv\Scripts\python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu128
```

No NVIDIA GPU:

```powershell
.venv\Scripts\python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
```

Then, for both:

```powershell
.venv\Scripts\python -m pip install -r requirements-local.txt
```

Check that PyTorch sees the GPU (prints `True` with an NVIDIA GPU):

```powershell
.venv\Scripts\python -c "import torch; print(torch.cuda.is_available())"
```

### 2. Choose a folder for the models

The models are large, so put them on a drive with space. The default is `E:\ai-models\huggingface`. To use another folder, add it to `backend\.env`:

```
LOCAL_MODELS_DIR=D:/models/huggingface
```

The folder is a normal Hugging Face cache: the models go into its `hub` subfolder.

### 3. Download SDXL-Turbo (once, about 7 GB)

Only the fp16 weights are needed. With your chosen folder in place of `E:/ai-models/huggingface`:

```powershell
.venv\Scripts\python -c "from huggingface_hub import snapshot_download; snapshot_download('stabilityai/sdxl-turbo', cache_dir='E:/ai-models/huggingface/hub', allow_patterns=['*.json', '*.txt', '*fp16.safetensors'])"
```

Grounding DINO and SAM2 (about 0.9 GB together) download by themselves into the same folder the first time you split a picture.

SDXL-Turbo's licence from Stability AI allows non-commercial use, which covers this project.

### 4. Start the backend and switch

1. Start the backend and the frontend as usual.
2. In the app, open the box at the bottom right and click **This computer**. The box then shows your GPU (or "CPU").
3. Click the box to see whether SDXL-Turbo was found in your models folder.

To start in local mode every time, add `MODEL_MODE=local` to `backend\.env`. The choice is not saved otherwise: after a backend restart it is back to Kaggle.

## The AI summary: each person's own key

"Summarize with AI" on the draw page uses Google Gemini, with a free key that each person gets for themselves:

1. Get a key at https://aistudio.google.com/apikey (sign in, **Create API key**, copy it).
2. On the draw page, under **Summarize with AI**, paste it into the key field and press **Save key**.

The key goes only to your own backend, which keeps it in `backend/.env` (ignored by git, so it is never committed) and uses it at once, without a restart. The app never shows it again. If Google refuses it, the same field asks for a new one. You can also write `GEMINI_API_KEY=...` into `backend/.env` yourself.

## Troubleshooting

| Message or symptom | What to do |
|---|---|
| The box says "SDXL-Turbo is missing" | Step 3 did not finish, or `LOCAL_MODELS_DIR` points to another folder |
| "... requires the Torchvision library" | Install `torchvision` from step 1, then restart the backend |
| "CUDA out of memory" | Close other programs that use the GPU (games, other model runs) and try again; with less than 4 GB use the CPU build |
| The first picture takes minutes | Normal: the models load from disk once and then stay in memory until the backend stops |
| An object is not found when splitting | Use a plain English name that matches the picture ("knight", not "Sir Bram"); try one object at a time |

## How it works

`backend/local_models.py` holds the three local steps and the switch (`GET` / `POST /api/models/mode`). `backend/model_api.py` sends each request to Kaggle or to `local_models` depending on the switch, so the frontend calls the same routes either way. Only one model request runs at a time.
