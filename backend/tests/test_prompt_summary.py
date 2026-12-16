"""POST /api/prompts/summarize with a stand-in for Gemini, so the tests make no API calls and need no key."""
import json
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from google.genai import errors

import prompt_summary
from main import app

client = TestClient(app)


def contribution(player_id, name, text, character="wizard"):
    return {"player_id": player_id, "player_name": name, "character": character, "text": text}


PARTY = [
    contribution("h1", "Mira", "A wizard stands on the old stone bridge at dusk, holding a glowing staff."),
    contribution("h2", "Bram", "Below the bridge a river rushes past, and a small fox watches from the reeds.", "ranger"),
    contribution("h3", "Tova", "Lanterns hang from the bridge railings.", "bard"),
]


class FakeGemini:
    """Answers like Gemini does, or raises what Gemini raises. Records what it was asked.

    `by_model` gives some models their own answers, one per call in order (an answer, or an error to raise);
    every other call gets `answer` or `error`.
    """

    def __init__(self, answer=None, error=None, by_model=None):
        self.answer, self.error, self.calls = answer, error, []
        self.by_model = {model: list(outcomes) for model, outcomes in (by_model or {}).items()}
        self.models = SimpleNamespace(generate_content=self.generate_content)

    def generate_content(self, model, contents, config):
        self.calls.append({"model": model, "contents": contents, "config": config})
        if self.by_model.get(model):
            outcome = self.by_model[model].pop(0)
        else:
            outcome = self.error or self.answer
        if isinstance(outcome, Exception):
            raise outcome
        return SimpleNamespace(text=outcome if isinstance(outcome, str) else json.dumps(outcome))

    @property
    def tried(self):
        return [call["model"] for call in self.calls]


@pytest.fixture
def gemini(monkeypatch):
    """A configured key and a fake client. Call it with the answer or error the fake should give."""
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-not-real")
    for name in ("GEMINI_MODEL", "GEMINI_FALLBACK_MODELS", "GEMINI_TIMEOUT_SECONDS"):
        monkeypatch.delenv(name, raising=False)
    made = []
    pauses = []
    monkeypatch.setattr(prompt_summary.time, "sleep", pauses.append)  # The pause between rounds, without waiting

    def use(answer=None, error=None, by_model=None):
        fake = FakeGemini(answer, error, by_model)

        def make_client(key, timeout):
            made.append({"key": key, "timeout": timeout})
            return fake

        monkeypatch.setattr(prompt_summary, "make_client", make_client)
        fake.made, fake.pauses = made, pauses
        return fake

    return use


def api_error(code, status, message="error"):
    body = {"error": {"code": code, "status": status, "message": message}}
    return (errors.ClientError if code < 500 else errors.ServerError)(code, body, None)


def summarize(**body):
    return client.post("/api/prompts/summarize", json={"contributions": PARTY} | body)


def test_contributions_from_several_players_become_one_prompt(gemini):
    prompt = (
        "cartoon illustration, flat colours, clean outlines. At dusk, a wizard stands on an old stone bridge "
        "hung with lanterns, raising a glowing staff, while a river rushes below and a small fox watches from the reeds."
    )
    fake = gemini({"prompt": prompt, "conflicts": []})

    r = summarize(style="cartoon", story_context="The Ashen Lantern")

    assert r.status_code == 200
    assert r.json() == {"prompt": prompt, "conflicts": [], "model": "gemini-3.5-flash-lite"}
    sent = fake.calls[0]
    assert sent["model"] == "gemini-3.5-flash-lite"
    # Every player's words reach the model, numbered, plus the style and the story
    for number, part in enumerate(PARTY, 1):
        assert f"Player {number}: {part['text']}" in sent["contents"]
    assert "cartoon illustration, flat colours, clean outlines" in sent["contents"]
    assert "The Ashen Lantern" in sent["contents"]
    # A structured answer is asked for, with rules against inventing and against plain joining
    assert sent["config"].response_mime_type == "application/json"
    assert set(sent["config"].response_json_schema["properties"]) == {"prompt", "conflicts"}
    assert "Do not invent" in sent["config"].system_instruction
    assert "do not just join" in sent["config"].system_instruction
    assert "name no art style" in sent["config"].system_instruction  # The game adds its own look
    assert sent["config"].thinking_config.thinking_level == "MINIMAL"  # Faster
    assert fake.tried == ["gemini-3.5-flash-lite"]  # No fallback needed


def test_hero_names_and_classes_never_reach_the_model():
    request = prompt_summary.SummarizeRequest(contributions=[
        contribution("h1", "Ithandor", "There is a bear being chased by a dragon in the woods, at nighttime.", "wizard"),
        contribution("h2", "Seraphine", "The moon is full.", "paladin"),
        contribution("h1", "Ithandor", "The bear is brown."),
    ])

    text, numbers = prompt_summary.build_request(request)

    for word in ("Ithandor", "Seraphine", "wizard", "paladin"):
        assert word.lower() not in text.lower()
    assert "Player 1: There is a bear" in text and "Player 2: The moon is full." in text
    assert "Player 1: The bear is brown." in text  # The same player keeps the same number
    assert numbers == {"h1": 1, "h2": 2}  # The disagreement list is still built from these numbers


def test_the_key_models_and_timeout_come_from_the_environment(gemini, monkeypatch):
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.6-flash")
    monkeypatch.setenv("GEMINI_FALLBACK_MODELS", " gemini-x , ,gemini-3.6-flash")
    monkeypatch.setenv("GEMINI_TIMEOUT_SECONDS", "45")
    assert prompt_summary.settings() == ("test-key-not-real", ["gemini-3.6-flash", "gemini-x"], 45.0)
    monkeypatch.setenv("GEMINI_TIMEOUT_SECONDS", "4")
    assert prompt_summary.settings()[2] == 10.0  # Gemini needs at least 10 s for one try
    fake = gemini({"prompt": "a bridge", "conflicts": []})
    r = summarize()
    assert r.json()["model"] == "gemini-3.6-flash"
    assert fake.tried == ["gemini-3.6-flash"]
    assert fake.made[0] == {"key": "test-key-not-real", "timeout": 10.0}  # The shortest deadline Gemini accepts


def test_by_default_two_free_models_stand_in(monkeypatch):
    for name in ("GEMINI_MODEL", "GEMINI_FALLBACK_MODELS", "GEMINI_TIMEOUT_SECONDS"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "k")
    assert prompt_summary.settings() == ("k", ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.5-flash"], 30.0)
    monkeypatch.setenv("GEMINI_FALLBACK_MODELS", "")
    assert prompt_summary.settings()[1] == ["gemini-3.5-flash-lite"]


def test_an_overloaded_model_hands_over_to_the_next(gemini):
    fake = gemini({"prompt": "A fox on a bridge.", "conflicts": []},
                  by_model={"gemini-3.5-flash-lite": [api_error(503, "UNAVAILABLE", "high demand")]})
    r = summarize()
    assert r.status_code == 200
    assert r.json()["model"] == "gemini-3.1-flash-lite"
    assert fake.tried == ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]
    assert all(made["timeout"] <= prompt_summary.TRY_TIMEOUT for made in fake.made)


def test_when_all_are_busy_each_is_tried_again_once_after_a_pause(gemini):
    fake = gemini({"prompt": "A fox.", "conflicts": []}, by_model={
        "gemini-3.5-flash-lite": [api_error(503, "UNAVAILABLE")],
        "gemini-3.1-flash-lite": [api_error(504, "DEADLINE_EXCEEDED")],
        "gemini-3.5-flash": [httpx.ReadTimeout("slow")],
    })
    r = summarize()
    assert r.status_code == 200 and r.json()["model"] == "gemini-3.5-flash-lite"
    assert fake.tried == ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.5-flash", "gemini-3.5-flash-lite"]
    assert fake.pauses == [1.0]


def test_a_model_whose_free_limit_is_used_up_is_not_asked_again(gemini):
    fake = gemini(error=api_error(503, "UNAVAILABLE"), by_model={"gemini-3.5-flash-lite": [api_error(429, "RESOURCE_EXHAUSTED")]})
    r = summarize()
    assert r.status_code == 503
    assert fake.tried.count("gemini-3.5-flash-lite") == 1
    assert fake.tried.count("gemini-3.1-flash-lite") == fake.tried.count("gemini-3.5-flash") == prompt_summary.ROUNDS
    assert fake.pauses == [1.0, 2.0, 2.0]


def test_when_every_model_is_out_of_its_free_limit_the_players_are_told(gemini):
    fake = gemini(error=api_error(429, "RESOURCE_EXHAUSTED"))
    r = summarize()
    assert r.status_code == 429 and "limit" in r.json()["detail"]
    assert len(fake.calls) == 3 and fake.pauses == []


def test_no_try_starts_after_the_time_is_up(gemini, monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(prompt_summary.time, "monotonic", lambda: clock[0])

    fake = gemini()

    def slow(model, contents, config):
        fake.calls.append({"model": model})
        clock[0] += fake.made[-1]["timeout"]  # Each try uses all the time it was given
        raise httpx.ReadTimeout("slow")

    fake.models.generate_content = slow
    monkeypatch.setattr(prompt_summary.time, "sleep", lambda seconds: clock.__setitem__(0, clock[0] + seconds))
    r = summarize()
    assert r.status_code == 504
    # Three tries of 10 s fill the 30 s; no try is started that Gemini would refuse for its short deadline
    assert [made["timeout"] for made in fake.made] == [10.0, 10.0, 10.0]
    assert clock[0] - 1000 <= 30


def test_a_model_that_refuses_minimal_thinking_is_asked_normally(gemini):
    refused = api_error(400, "INVALID_ARGUMENT", "Thinking level is not supported for this model.")
    fake = gemini({"prompt": "A fox.", "conflicts": []}, by_model={"gemini-3.5-flash-lite": [refused]})
    r = summarize()
    assert r.status_code == 200 and r.json()["model"] == "gemini-3.5-flash-lite"
    assert [call["config"].thinking_config for call in fake.calls][1] is None


def test_overloaded_and_slow_models_together_are_reported_as_overloaded(gemini):
    gemini(error=api_error(504, "DEADLINE_EXCEEDED"), by_model={"gemini-3.1-flash-lite": [api_error(503, "UNAVAILABLE")] * 4})
    r = summarize()
    assert r.status_code == 503 and "overloaded" in r.json()["detail"]


def test_a_rejected_key_stops_at_once(gemini):
    fake = gemini(error=api_error(403, "PERMISSION_DENIED"))
    assert summarize().status_code == 503
    assert len(fake.calls) == 1


def test_an_unusable_answer_goes_on_to_the_next_model(gemini):
    fake = gemini({"prompt": "A fox.", "conflicts": []}, by_model={"gemini-3.5-flash-lite": ["not json"]})
    r = summarize()
    assert r.status_code == 200 and r.json()["model"] == "gemini-3.1-flash-lite"
    assert fake.tried == ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]


def test_the_real_client_is_built_without_retries_and_with_the_timeout():
    built = prompt_summary.make_client("test-key-not-real", 12)
    options = built._api_client._http_options
    assert options.timeout == 12000
    assert options.retry_options.attempts == 1


def test_a_disagreement_is_kept_with_both_versions(gemini):
    gemini({
        "prompt": "pixel art, retro game scene. A [red / blue] dragon circles the tower at night.",
        "conflicts": [{
            "topic": "colour of the dragon",
            "placeholder": "[red / blue]",
            "alternatives": [{"players": [1], "text": "red"}, {"players": [2, 2], "text": "blue"}],
        }],
    })
    r = summarize(contributions=[
        contribution("h1", "Mira", "A red dragon circles the tower."),
        contribution("h2", "Bram", "It is a blue dragon, at night.", "ranger"),
    ])
    assert r.status_code == 200
    assert r.json()["conflicts"] == [{
        "topic": "colour of the dragon",
        "placeholder": "[red / blue]",
        "alternatives": [{"player_ids": ["h1"], "text": "red"}, {"player_ids": ["h2"], "text": "blue"}],
    }]


def test_a_placeholder_that_is_not_in_the_prompt_is_not_offered(gemini):
    gemini({
        "prompt": "A dragon circles the tower.",
        "conflicts": [{"topic": "colour", "placeholder": "[red / blue]",
                       "alternatives": [{"players": [1], "text": "red"}, {"players": [2, 9], "text": "blue"}]}],
    })
    conflict = summarize().json()["conflicts"][0]
    assert conflict["placeholder"] is None
    assert conflict["alternatives"][1]["player_ids"] == ["h2"]  # Player 9 does not exist


def test_a_conflict_with_only_one_version_is_dropped(gemini):
    gemini({"prompt": "A dragon.", "conflicts": [{"topic": "x", "placeholder": "", "alternatives": [{"players": [1], "text": "red"}]}]})
    assert summarize().json()["conflicts"] == []


def test_the_prompt_is_tidied(gemini):
    gemini({"prompt": '  "A fox\n\n by a   bridge."  ', "conflicts": []})
    assert summarize().json()["prompt"] == "A fox by a bridge."


def test_without_a_key_the_route_says_how_to_set_it_up(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setattr(prompt_summary, "make_client", lambda *a: pytest.fail("no request without a key"))
    r = summarize()
    assert r.status_code == 503
    assert "GEMINI_API_KEY" in r.json()["detail"]


@pytest.mark.parametrize(
    "error, status, words",
    [
        (api_error(429, "RESOURCE_EXHAUSTED", "Quota exceeded"), 429, "limit"),
        (api_error(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key. [API_KEY_INVALID]"), 503, "not accepted"),
        (api_error(403, "PERMISSION_DENIED"), 503, "not accepted"),
        (api_error(500, "INTERNAL"), 503, "overloaded"),
        (api_error(503, "UNAVAILABLE"), 503, "overloaded"),
        (api_error(404, "NOT_FOUND", "model not found"), 502, "could not summarize"),
        (api_error(504, "DEADLINE_EXCEEDED"), 504, "too long"),
        (httpx.ReadTimeout("timed out"), 504, "too long"),
        (httpx.ConnectError("no network"), 502, "could not summarize"),
    ],
)
def test_api_failures_give_a_clear_message_without_the_key(gemini, error, status, words):
    gemini(error=error)
    r = summarize()
    assert r.status_code == status
    assert words in r.json()["detail"]
    assert "test-key-not-real" not in r.text


@pytest.mark.parametrize("answer", ["not json", "{}", {"prompt": "   ", "conflicts": []}, ""])
def test_an_unusable_answer_is_an_error(gemini, answer):
    gemini(answer)
    r = summarize()
    assert r.status_code == 502


@pytest.mark.parametrize(
    "body",
    [
        {"contributions": []},
        {"contributions": [contribution("h1", "Mira", "   ")]},
        {"contributions": [contribution("h1", "Mira", "x" * 2001)]},
        {"contributions": [contribution("h1", "Mira", "x" * 1500) for _ in range(5)]},
        {"contributions": [contribution(f"h{i}", "P", "text") for i in range(7)]},
        {"contributions": PARTY, "style": "photo"},
        {"contributions": PARTY, "story_context": "x" * 2001},
        {"contributions": PARTY, "mode": "vote"},
        {"contributions": [contribution("group", "Group", "x" * 2000, "") for _ in range(7)], "mode": "group"},
    ],
)
def test_empty_or_too_large_requests_are_refused_before_any_call(gemini, body):
    fake = gemini({"prompt": "unused", "conflicts": []})
    r = client.post("/api/prompts/summarize", json=body)
    assert r.status_code == 422
    assert fake.calls == []


GROUP_TALK = [
    contribution("group", "Group", "ok so it's night, in the woods, there's a bear, no wait a wolf", ""),
    contribution("group", "Group", "yeah a wolf. who has the pizza. and a dragon chasing it", ""),
]


def test_a_group_discussion_is_sent_as_one_transcript_with_its_own_instruction(gemini):
    prompt = "At night in the woods, a dragon chases a wolf."
    # Conflicts the model gives anyway are dropped: the group's latest version is in the prompt
    stray = {"topic": "animal", "placeholder": "wolf", "alternatives": [
        {"players": [1], "text": "bear"}, {"players": [2], "text": "wolf"}]}
    fake = gemini({"prompt": prompt, "conflicts": [stray]})

    r = summarize(contributions=GROUP_TALK, mode="group", story_context="The Ashen Lantern")

    assert r.status_code == 200
    assert r.json() == {"prompt": prompt, "conflicts": [], "model": "gemini-3.5-flash-lite"}
    sent = fake.calls[0]
    assert sent["config"].system_instruction == prompt_summary.GROUP_INSTRUCTIONS
    assert "latest version" in sent["config"].system_instruction
    assert "off-topic" in sent["config"].system_instruction
    assert "Transcript of the group's discussion:" in sent["contents"]
    assert " ".join(c["text"] for c in GROUP_TALK) in sent["contents"]
    assert "Player 1" not in sent["contents"] and "Group" not in sent["contents"].replace("group's", "")
    assert "The Ashen Lantern" in sent["contents"]


def test_without_a_mode_the_players_instruction_is_used(gemini):
    fake = gemini({"prompt": "A bridge.", "conflicts": []})
    assert summarize().status_code == 200
    assert fake.calls[0]["config"].system_instruction == prompt_summary.INSTRUCTIONS
    assert "Disagreements:" in prompt_summary.INSTRUCTIONS and "Disagreements:" not in prompt_summary.GROUP_INSTRUCTIONS


def test_a_group_discussion_may_be_longer_than_the_players_texts(gemini):
    gemini({"prompt": "A long scene.", "conflicts": []})
    long_talk = [contribution("group", "Group", "x" * 2000, "") for _ in range(5)]  # 10000 characters
    assert summarize(contributions=long_talk).status_code == 422
    assert summarize(contributions=long_talk, mode="group").status_code == 200


def test_hero_names_stay_out_of_a_group_transcript():
    request = prompt_summary.SummarizeRequest(mode="group", contributions=[
        contribution("group", "Group", "a bear chased by a dragon", ""),
        contribution("h1", "Ithandor", "at night", "wizard"),  # Typed into the same act by one player
    ])
    text, numbers = prompt_summary.build_request(request)
    assert "Ithandor" not in text and "wizard" not in text
    assert "a bear chased by a dragon at night" in text
    assert numbers == {}
