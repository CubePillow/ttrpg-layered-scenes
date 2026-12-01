"""Each person's own Gemini key, typed in the app and kept in backend/.env on their computer."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import prompt_summary

KEY = "AIzaTestKey_1234567890abcdef"


@pytest.fixture
def client(tmp_path, monkeypatch):
    env = tmp_path / ".env"
    env.write_text("# settings\nGEMINI_MODEL=some-model\nGEMINI_API_KEY=old\n", encoding="utf-8")
    monkeypatch.setattr(prompt_summary, "ENV_FILE", env)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    app = FastAPI()
    app.include_router(prompt_summary.router)
    return TestClient(app), env


def test_a_saved_key_is_used_at_once_and_kept_in_env(client):
    api, env = client
    assert api.post("/api/prompts/key", json={"key": KEY}).json() == {"set": True}
    assert api.get("/api/prompts/key").json() == {"set": True}
    assert prompt_summary.settings()[0] == KEY
    assert env.read_text(encoding="utf-8") == f"# settings\nGEMINI_MODEL=some-model\nGEMINI_API_KEY={KEY}\n"


def test_the_key_is_never_sent_back(client):
    api, _ = client
    api.post("/api/prompts/key", json={"key": KEY})
    assert KEY not in api.get("/api/prompts/key").text


def test_text_that_is_not_a_key_is_refused(client):
    api, env = client
    assert api.post("/api/prompts/key", json={"key": "not a key"}).status_code == 400
    assert "GEMINI_API_KEY=old" in env.read_text(encoding="utf-8")


def test_forgetting_removes_only_the_key(client):
    api, env = client
    api.post("/api/prompts/key", json={"key": KEY})
    assert api.delete("/api/prompts/key").json() == {"set": False}
    assert env.read_text(encoding="utf-8") == "# settings\nGEMINI_MODEL=some-model\n"
    assert prompt_summary.settings()[0] is None
