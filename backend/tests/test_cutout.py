"""Cutting a hero out of a plain white background (cutout.py)."""
import base64
import io

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from main import app
from cutout import cutout

client = TestClient(app)


def hero_on_white() -> Image.Image:
    """A red body holding a brown staff, with a white beard inside the body, on a white background."""
    picture = Image.new("RGB", (100, 100), "white")
    draw = ImageDraw.Draw(picture)
    draw.rectangle((40, 30, 60, 90), fill=(200, 40, 40))  # body
    draw.rectangle((45, 35, 55, 45), fill=(250, 250, 250))  # white beard, inside the body
    draw.rectangle((20, 10, 23, 90), fill=(120, 80, 40))  # staff, apart from the body
    return picture


def alpha_at(image: Image.Image, x: int, y: int) -> int:
    return image.getpixel((x, y))[3]


def test_the_white_background_becomes_see_through():
    out = cutout(hero_on_white())
    assert out.mode == "RGBA"
    assert alpha_at(out, 2, 2) == 0
    assert alpha_at(out, 80, 50) == 0


def test_the_hero_and_what_they_hold_stay():
    out = cutout(hero_on_white())
    assert alpha_at(out, 50, 70) == 255  # body
    assert alpha_at(out, 21, 50) == 255  # staff


def test_white_inside_the_hero_stays():
    out = cutout(hero_on_white())
    assert alpha_at(out, 50, 40) == 255  # beard


def test_the_route_returns_a_transparent_png():
    buffer = io.BytesIO()
    hero_on_white().save(buffer, format="PNG")
    r = client.post("/api/images/cutout", json={"image": base64.b64encode(buffer.getvalue()).decode()})
    assert r.status_code == 200
    out = Image.open(io.BytesIO(base64.b64decode(r.json()["image"].split(",", 1)[1])))
    assert out.mode == "RGBA"
    assert np.asarray(out)[..., 3].min() == 0


def test_text_that_is_not_a_picture_is_refused():
    assert client.post("/api/images/cutout", json={"image": "not a picture"}).status_code == 400


def hero_with_ground() -> Image.Image:
    """Two legs standing on a flat tan ground patch, with a white gap between the legs and a loose speck."""
    picture = Image.new("RGB", (200, 200), "white")
    draw = ImageDraw.Draw(picture)
    draw.ellipse((40, 170, 160, 190), fill=(205, 170, 120))  # ground patch under the feet
    draw.rectangle((70, 40, 130, 110), fill=(60, 90, 200))  # body
    draw.rectangle((70, 110, 90, 180), fill=(60, 90, 200))  # left leg
    draw.rectangle((110, 110, 130, 180), fill=(60, 90, 200))  # right leg
    draw.rectangle((5, 5, 7, 7), fill=(30, 30, 30))  # a loose speck
    return picture


def test_a_white_gap_between_the_legs_goes():
    out = cutout(hero_with_ground())
    assert alpha_at(out, 100, 150) == 0


def test_the_ground_patch_goes_but_the_legs_stay():
    out = cutout(hero_with_ground())
    assert alpha_at(out, 50, 181) == 0  # ground beside the feet
    assert alpha_at(out, 80, 150) == 255  # leg
    assert alpha_at(out, 100, 70) == 255  # body


def test_loose_specks_go():
    assert alpha_at(cutout(hero_with_ground()), 6, 6) == 0


def test_the_outline_has_no_white_rim():
    out = np.asarray(cutout(hero_on_white()))
    rim = (out[..., 3] > 0) & (out[..., 3] < 255)
    assert rim.any()
    assert out[rim][:, :3].min(axis=1).max() < 200  # no near-white colour on the soft edge
