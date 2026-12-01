import base64
import logging
import binascii
import io
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv

# Settings from backend/.env; variables already set in the environment win
load_dotenv(Path(__file__).parent / ".env")

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field

from pixelize import pixelize, trim, used_colors

from games import router as games_router
from pictures import router as pictures_router
from saves import router as saves_router

app = FastAPI(title="TTRPG Layered Scene Builder API")
from kaggle_connection import auto_connect as connect_kaggle
from kaggle_connection import router as kaggle_router
from model_api import router as model_router
import local_models
from local_models import router as local_models_router
from prompt_summary import router as prompt_router


logger = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # With "This computer" chosen, Kaggle is not started on its own: it would use GPU quota for nothing
    if local_models.mode() == "local":
        logger.info("[models] running on this computer; Kaggle is not started automatically")
    else:
        connect_kaggle()
    yield


app = FastAPI(title="TTRPG Layered Scene Builder API", lifespan=lifespan)

# Allow the Vite dev server (frontend) to call this API
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(games_router)
app.include_router(saves_router)
app.include_router(pictures_router)
app.include_router(kaggle_router)
app.include_router(model_router)
app.include_router(local_models_router)
app.include_router(prompt_router)

MAX_SIDE = 2048  # pixels; larger pictures are refused


@app.get("/health")
def health():
    return {"status": "ok"}


class LayerIn(BaseModel):
    name: str
    image: str = Field(description="PNG as base64, with or without the 'data:image/png;base64,' prefix")


class PixelizeRequest(BaseModel):
    layers: list[LayerIn] = Field(min_length=1, max_length=32, description="Back to front; the first one is the background")
    block: int = Field(4, ge=1, le=64, description="Side of one big pixel, in source pixels")
    colors: int = Field(16, ge=2, le=64, description="Size of the shared palette")


class LayerOut(BaseModel):
    name: str
    depth: int
    x: int
    y: int
    width: int
    height: int
    image: str


class PixelizeResponse(BaseModel):
    grid: list[int]
    block: int
    palette: list[str]
    layers: list[LayerOut]


def decode_image(text: str, name: str) -> Image.Image:
    try:
        image = Image.open(io.BytesIO(base64.b64decode(text.split(",", 1)[-1], validate=True)))
        image.load()
    except (binascii.Error, UnidentifiedImageError, OSError):
        raise HTTPException(400, f"layer '{name}' is not a valid base64 image")
    if max(image.size) > MAX_SIDE:
        raise HTTPException(400, f"layer '{name}' is larger than {MAX_SIDE} pixels")
    return image


def encode_image(image: Image.Image) -> str:
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode()


@app.post("/pixelize", response_model=PixelizeResponse)
@app.post("/api/pixelize", response_model=PixelizeResponse)  # The same under /api, which the frontend dev server passes on
def pixelize_layers(request: PixelizeRequest):
    """Give all layers the same big-pixel grid and the same palette. Each layer comes back on its own, cut to its content."""
    images = [decode_image(layer.image, layer.name) for layer in request.layers]
    small = pixelize(images, request.block, request.colors)
    layers = []
    for depth, (layer, image) in enumerate(zip(request.layers, small)):
        cut, (x, y) = trim(image)
        layers.append(LayerOut(name=layer.name, depth=depth, x=x, y=y, width=cut.width, height=cut.height, image=encode_image(cut)))
    return PixelizeResponse(grid=list(small[0].size), block=request.block, palette=used_colors(small), layers=layers)
