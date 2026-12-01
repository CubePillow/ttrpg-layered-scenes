"""The same three model steps as the Kaggle session, run on this computer instead.

    GET  /api/models/mode   {"mode": "kaggle" | "local", "local": {...what this computer can run...}}
    POST /api/models/mode   {"mode": "local"}   switches where /api/images/* and /api/layers/edit run

Draw:    SDXL-Turbo from the local Hugging Face cache (LOCAL_MODELS_DIR, by default E:/ai-models/huggingface).
         The fp16 weights need about 5 GB, more than a small laptop GPU has, so parts are moved to the GPU only
         while they work (sequential CPU offload): slower than Kaggle, but it runs.
Split:   Grounding DINO finds each named object, SAM2 cuts it out, and OpenCV fills the hole in the background.
         Both models are small (about 0.9 GB together) and are downloaded into the same cache on first use.
Repaint: SDXL-Turbo redraws the layer from the instruction (image to image) and keeps the layer's own outline,
         so colours and details change well; a change of shape (a tree into a Christmas tree) stays in the old outline.

Models load on first use and stay in memory. Only one request runs at a time (model_api._gpu).
"""
from __future__ import annotations

import logging
import os
import re
import threading
from pathlib import Path

import numpy as np
from fastapi import APIRouter
from PIL import Image, ImageFilter
from pydantic import BaseModel

logger = logging.getLogger("uvicorn.error")

MODELS_DIR = Path(os.environ.get("LOCAL_MODELS_DIR", "E:/ai-models/huggingface"))
HUB = MODELS_DIR / "hub"
SDXL = "stabilityai/sdxl-turbo"
DINO = "IDEA-Research/grounding-dino-tiny"
SAM = "facebook/sam2.1-hiera-small"

_state = {"mode": os.environ.get("MODEL_MODE", "kaggle")}
# The choice is kept in backend/.env, so a restart (or a reload while developing) keeps it
ENV_FILE = Path(__file__).parent / ".env"
_load = threading.Lock()
_cache: dict = {}


def mode() -> str:
    return _state["mode"]


def _device():
    import torch

    return "cuda" if torch.cuda.is_available() else "cpu"


def sdxl_present() -> bool:
    return any((HUB / "models--stabilityai--sdxl-turbo" / "snapshots").glob("*/model_index.json"))


def status() -> dict:
    try:
        import torch

        gpu = torch.cuda.get_device_name(0) if torch.cuda.is_available() else None
        vram = round(torch.cuda.get_device_properties(0).total_memory / 2**30, 1) if gpu else None
    except Exception:  # torch missing or broken: local mode cannot run
        gpu, vram = None, None
    return {
        "modelsDir": str(MODELS_DIR),
        "drawModel": sdxl_present(),
        "gpu": gpu,
        "vramGb": vram,
        "loaded": sorted(_cache),
    }


# ---------------------------------------------------------------------------------------------- models
def _sdxl():
    with _load:
        if "sdxl" not in _cache:
            import torch
            from diffusers import AutoPipelineForImage2Image, AutoPipelineForText2Image

            if not sdxl_present():
                raise RuntimeError(f"SDXL-Turbo is not in {HUB}")
            logger.info("[local] loading SDXL-Turbo from %s", HUB)
            cuda = torch.cuda.is_available()
            t2i = AutoPipelineForText2Image.from_pretrained(
                SDXL,
                cache_dir=HUB,
                local_files_only=True,
                variant="fp16",
                torch_dtype=torch.float16 if cuda else torch.float32,
            )
            if cuda:
                vram = torch.cuda.get_device_properties(0).total_memory / 2**30
                # The UNet alone is 5 GB: on a small GPU each part goes to the GPU only while it runs
                if vram < 10:
                    t2i.enable_sequential_cpu_offload()
                else:
                    t2i.to("cuda")
            t2i.set_progress_bar_config(disable=True)
            _cache["sdxl"] = (t2i, AutoPipelineForImage2Image.from_pipe(t2i))
        return _cache["sdxl"]


def _cutters():
    with _load:
        if "cut" not in _cache:
            from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor, Sam2Model, Sam2Processor

            device = _device()
            logger.info("[local] loading Grounding DINO and SAM2 (downloaded to %s on first use)", HUB)
            dino_proc = AutoProcessor.from_pretrained(DINO, cache_dir=HUB)
            dino = AutoModelForZeroShotObjectDetection.from_pretrained(DINO, cache_dir=HUB).to(device).eval()
            sam_proc = Sam2Processor.from_pretrained(SAM, cache_dir=HUB)
            sam = Sam2Model.from_pretrained(SAM, cache_dir=HUB).to(device).eval()
            _cache["cut"] = (device, dino_proc, dino, sam_proc, sam)
        return _cache["cut"]


def _generator(seed: int):
    import torch

    return torch.Generator("cpu").manual_seed(int(seed))


# ---------------------------------------------------------------------------------------------- draw
def txt2img(prompt: str, seed: int, steps: int, size: int, negative: str = "") -> Image.Image:
    t2i, _ = _sdxl()
    out = t2i(
        prompt=prompt,
        negative_prompt=negative or None,
        num_inference_steps=int(steps),
        guidance_scale=0.0,
        width=int(size),
        height=int(size),
        generator=_generator(seed),
    )
    return out.images[0].convert("RGB")


def img2img(image: Image.Image, prompt: str, strength: float, seed: int, steps: int, size: int, negative: str = ""):
    _, i2i = _sdxl()
    # Turbo needs strength * steps >= 1
    steps = max(int(steps), int(np.ceil(1 / max(strength, 0.05))))
    out = i2i(
        prompt=prompt,
        negative_prompt=negative or None,
        image=image.convert("RGB").resize((int(size), int(size))),
        strength=float(strength),
        num_inference_steps=steps,
        guidance_scale=0.0,
        generator=_generator(seed),
    )
    return out.images[0].convert("RGB")


# ---------------------------------------------------------------------------------------------- split
def _box_for(name: str, image: Image.Image, device, proc, dino):
    import torch

    inputs = proc(images=image, text=f"{name.lower().strip()}.", return_tensors="pt").to(device)
    with torch.no_grad():
        outputs = dino(**inputs)
    found = proc.post_process_grounded_object_detection(
        outputs, inputs.input_ids, threshold=0.25, text_threshold=0.2, target_sizes=[image.size[::-1]]
    )[0]
    if len(found["scores"]) == 0:
        return None
    best = int(found["scores"].argmax())
    return [float(v) for v in found["boxes"][best]]


def _mask_for(box, image: Image.Image, device, proc, sam) -> np.ndarray:
    import torch

    inputs = proc(images=image, input_boxes=[[box]], return_tensors="pt").to(device)
    with torch.no_grad():
        outputs = sam(**inputs, multimask_output=False)
    masks = proc.post_process_masks(outputs.pred_masks.cpu(), inputs["original_sizes"])[0]
    return masks[0, 0].numpy().astype(bool)


def split(image: Image.Image, names: list[str]) -> list[Image.Image]:
    """Background first, then one layer per name, each the size of the picture."""
    import cv2

    device, dino_proc, dino, sam_proc, sam = _cutters()
    rgb = image.convert("RGB")
    picture = np.asarray(rgb)
    taken = np.zeros(picture.shape[:2], bool)
    layers = []
    # Front objects first, so an object behind does not take the pixels of one in front of it
    for name in reversed(names):
        box = _box_for(name, rgb, device, dino_proc, dino)
        mask = _mask_for(box, rgb, device, sam_proc, sam) if box else np.zeros(picture.shape[:2], bool)
        mask &= ~taken
        taken |= mask
        alpha = (mask * 255).astype(np.uint8)
        layers.append(Image.fromarray(np.dstack([picture, alpha]), "RGBA"))
        logger.info("[local] %s: %s", name, f"{mask.mean():.1%} of the picture" if box else "not found")
    layers.reverse()
    # The background with the objects taken out and the holes filled from around them
    hole = cv2.dilate(taken.astype(np.uint8) * 255, np.ones((9, 9), np.uint8))
    filled = cv2.inpaint(picture, hole, 9, cv2.INPAINT_TELEA)
    return [Image.fromarray(filled).convert("RGBA"), *layers]


# ---------------------------------------------------------------------------------------------- repaint
_BECOMES = re.compile(r"Change the (.+?) so that it becomes: (.+?)\. Redraw", re.S)


def edit_layer(layer: Image.Image, prompt: str, seed: int) -> tuple[Image.Image, dict]:
    """Redraws a transparent layer from an instruction; the layer keeps its outline."""
    rgba = layer.convert("RGBA")
    alpha = rgba.getchannel("A")
    # The frontend writes an instruction for Qwen; SDXL-Turbo wants a description of the result
    hit = _BECOMES.search(prompt)
    described = f"{hit.group(1)}, {hit.group(2)}" if hit else prompt
    flat = Image.new("RGB", rgba.size, "white")
    flat.paste(rgba, mask=alpha)
    redrawn = img2img(
        flat, f"{described}, flat colour vector illustration, simple shapes", 0.65, seed, 4, max(rgba.size)
    ).resize(rgba.size)
    # Its own outline, a little softened at the edge
    out = redrawn.convert("RGBA")
    out.putalpha(alpha.filter(ImageFilter.GaussianBlur(0.6)))
    return out, {"accepted": True, "local": True}


# ---------------------------------------------------------------------------------------------- switch
router = APIRouter(prefix="/api/models", tags=["models"])


class ModeIn(BaseModel):
    mode: str


@router.get("/mode")
def get_mode():
    return {"mode": mode(), "local": status()}


@router.post("/mode")
def set_mode(choice: ModeIn):
    if choice.mode not in ("kaggle", "local"):
        from fastapi import HTTPException

        raise HTTPException(400, "mode must be 'kaggle' or 'local'")
    _state["mode"] = choice.mode
    os.environ["MODEL_MODE"] = choice.mode
    lines = ENV_FILE.read_text(encoding="utf-8").splitlines() if ENV_FILE.exists() else []
    kept = [line for line in lines if not re.match(r"\s*MODEL_MODE\s*=", line)]
    ENV_FILE.write_text("".join(f"{line}\n" for line in [*kept, f"MODEL_MODE={choice.mode}"]), encoding="utf-8")
    logger.info("[models] now running on %s", choice.mode)
    return {"mode": mode(), "local": status()}
