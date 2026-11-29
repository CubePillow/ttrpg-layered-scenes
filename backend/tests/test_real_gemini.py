"""One real call to the Gemini API, to check the key, the model name and the answer format.

Skipped by default. Uses one request of the free daily quota; nothing else is called:

    python -m pytest -m gemini -s
"""
import os

import pytest
from fastapi.testclient import TestClient

from main import app

pytestmark = pytest.mark.gemini


@pytest.mark.skipif(not os.environ.get("GEMINI_API_KEY"), reason="GEMINI_API_KEY is not set (backend/.env)")
def test_real_summary():
    contributions = [
        {"player_id": "h1", "player_name": "Mira", "character": "wizard", "text": "A wizard stands on a stone bridge at dusk."},
        {"player_id": "h2", "player_name": "Bram", "character": "ranger", "text": "A red dragon circles above the bridge."},
        {"player_id": "h3", "player_name": "Tova", "character": "bard", "text": "The dragon is blue, and lanterns glow on the railings."},
    ]
    r = TestClient(app).post("/api/prompts/summarize", json={"contributions": contributions, "style": "pixel"})
    print("\n", r.status_code, r.json())
    assert r.status_code == 200, r.text
    body = r.json()
    prompt = body["prompt"].lower()
    for word in ("bridge", "dragon", "lantern"):
        assert word in prompt
    assert body["conflicts"], "the red / blue dragon should be reported as a disagreement"
