"""Cut a hero out of a plain white background, without AI.

    POST /api/images/cutout   {"image": "<PNG as base64>"} -> {"image": "<PNG with transparency>"}

Hero pictures are drawn on a plain white background on purpose. Everything that is near-white and touches the edge of
the picture is background; everything else stays, including what the hero holds (a shield, a staff), which a
"find the hero" model tends to leave out. White inside the hero (a beard, an eye) does not touch the edge, so it stays.

Then it is tidied, still without AI:
  * big white gaps in the lower half (between the legs, between a staff and the robe) go; a beard or an eye is
    higher up and broken by lines into small pieces, so it stays;
  * the ground patch the model often draws under the feet goes: the colour of the lowest rows, near the bottom;
  * small loose specks go;
  * the outline loses its white rim: its pixels take the colour from just inside.
"""
import base64
import binascii
import io

import cv2
import numpy as np
from fastapi import APIRouter, HTTPException
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel

router = APIRouter(prefix="/api/images", tags=["images"])

MAX_SIDE = 2048
# How close to white a background pixel is: every channel at least this bright, and little colour in it
BRIGHT = 225
GREY = 28
# A white gap is cut out when it is at least this share of the picture and its middle is this low down
GAP_SHARE = 0.008
GAP_LOW = 0.45
# The ground patch: pixels this close in colour to the lowest rows, in this lowest share of the figure
GROUND_COLOUR = 38
GROUND_BAND = 0.2
# Loose pieces smaller than this share of the biggest piece go
SPECK_SHARE = 0.02


class CutoutRequest(BaseModel):
    image: str


def background_mask(rgb: np.ndarray) -> np.ndarray:
    """True where the picture is the plain background: near-white areas connected to the border."""
    bright = rgb.min(axis=2) >= BRIGHT
    plain = (rgb.max(axis=2).astype(int) - rgb.min(axis=2)) <= GREY
    near_white = (bright & plain).astype(np.uint8)
    # Only white that reaches the edge goes: white inside the hero (a beard) looks the same as a small gap of
    # background between a staff and an arm, and losing a beard is worse than keeping a small white gap
    _, labels = cv2.connectedComponents(near_white, connectivity=4)
    border = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    return np.isin(labels, border[border != 0])


def white_gaps(rgb: np.ndarray, background: np.ndarray) -> np.ndarray:
    """Big near-white areas closed in by the hero in the lower half: background seen between legs or a staff"""
    h, w = background.shape
    near_white = (rgb.min(axis=2) >= BRIGHT) & ((rgb.max(axis=2).astype(int) - rgb.min(axis=2)) <= GREY) & ~background
    count, labels, stats, centroids = cv2.connectedComponentsWithStats(near_white.astype(np.uint8), connectivity=4)
    gaps = np.zeros_like(background)
    for i in range(1, count):
        if stats[i, cv2.CC_STAT_AREA] >= GAP_SHARE * h * w and centroids[i][1] >= GAP_LOW * h:
            gaps |= labels == i
    return gaps


def ground_patch(rgb: np.ndarray, figure: np.ndarray) -> np.ndarray:
    """The flat patch of ground under the feet: in the lowest part of the figure, the colour of its lowest rows"""
    rows = np.flatnonzero(figure.any(axis=1))
    if len(rows) < 10:
        return np.zeros_like(figure)
    top, bottom = rows[0], rows[-1]
    lowest = figure.copy()
    lowest[: bottom - max(2, (bottom - top) // 40)] = False
    if lowest.sum() < 20:
        return np.zeros_like(figure)
    colour = np.median(rgb[lowest].astype(int), axis=0)
    near = (np.abs(rgb.astype(int) - colour).sum(axis=2) <= GROUND_COLOUR) & figure
    near[: int(bottom - GROUND_BAND * (bottom - top))] = False
    near = cv2.morphologyEx(near.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)).astype(bool)
    # Only the part joined to the lowest rows: the same colour higher up (a boot) is not ground
    _, labels = cv2.connectedComponents(near.astype(np.uint8), connectivity=8)
    seeds = np.unique(labels[lowest & near])
    patch = np.isin(labels, seeds[seeds != 0])
    # A thin ground patch is wide: if it is not much wider than tall it is probably part of the hero
    ys, xs = np.nonzero(patch)
    if len(xs) == 0 or (xs.max() - xs.min()) < 2.5 * (ys.max() - ys.min() + 1):
        return np.zeros_like(figure)
    return patch


def without_specks(figure: np.ndarray) -> np.ndarray:
    count, labels, stats, _ = cv2.connectedComponentsWithStats(figure.astype(np.uint8), connectivity=8)
    if count <= 2:
        return figure
    areas = stats[1:, cv2.CC_STAT_AREA]
    keep = 1 + np.flatnonzero(areas >= SPECK_SHARE * areas.max())
    return np.isin(labels, keep)


def edge_colours(rgb: np.ndarray, figure: np.ndarray) -> np.ndarray:
    """The outline takes the colour from two pixels inside, so no white from the old background shows on it"""
    inner = cv2.erode(figure.astype(np.uint8), np.ones((3, 3), np.uint8), iterations=2).astype(bool)
    if not inner.any():
        return rgb
    _, nearest = cv2.distanceTransformWithLabels(
        (~inner).astype(np.uint8), cv2.DIST_L2, 3, labelType=cv2.DIST_LABEL_PIXEL
    )
    ys, xs = np.nonzero(inner)
    lookup = np.zeros((nearest.max() + 1, 2), dtype=np.intp)
    lookup[nearest[ys, xs]] = np.stack([ys, xs], axis=1)
    out = rgb.copy()
    # The rim, and one pixel outside it that the soft edge makes slightly visible
    grown = cv2.dilate(figure.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    ring = grown & ~inner
    src = lookup[nearest[ring]]
    out[ring] = rgb[src[:, 0], src[:, 1]]
    return out


def cutout(picture: Image.Image) -> Image.Image:
    rgb = np.asarray(picture.convert("RGB"))
    background = background_mask(rgb)
    background |= white_gaps(rgb, background)
    figure = ~background
    figure &= ~ground_patch(rgb, figure)
    figure = without_specks(figure)
    # The white rim: the outline takes its colour from inside (the shape stays, so a thin wand does not shrink)
    rgb = edge_colours(rgb, figure)
    alpha = np.where(figure, 255, 0).astype(np.uint8)
    # A one-pixel soft edge, so the outline is not jagged on a dark scene
    alpha = cv2.GaussianBlur(alpha, (3, 3), 0)
    return Image.fromarray(np.dstack([rgb, alpha]), "RGBA")


@router.post("/cutout")
def cutout_route(request: CutoutRequest):
    try:
        picture = Image.open(io.BytesIO(base64.b64decode(request.image.split(",", 1)[-1], validate=True)))
        picture.load()
    except (binascii.Error, UnidentifiedImageError, OSError, ValueError):
        raise HTTPException(400, "The image is not a valid base64 picture.")
    if max(picture.size) > MAX_SIDE:
        raise HTTPException(400, f"The image can be at most {MAX_SIDE} pixels wide and high.")
    out = cutout(picture)
    buffer = io.BytesIO()
    out.save(buffer, format="PNG")
    return {"image": "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode()}
