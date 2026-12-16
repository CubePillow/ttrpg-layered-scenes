"""Combines what the players wrote into one picture prompt, with a language model (Google Gemini).

    POST /api/prompts/summarize   the players' contributions -> one prompt for the picture model, and any disagreements

With mode "group" the text is a transcript of the whole table talking the scene through at one device: the model keeps
what the group agreed on and gives no disagreements.

The players' text goes to Google's Gemini API from the backend only; the key never reaches the browser.

Settings (backend/.env or the environment):

    GEMINI_API_KEY           the key from https://aistudio.google.com/apikey (required for this route)
    GEMINI_MODEL             the model, default gemini-3.5-flash-lite (free of charge on the Gemini free tier)
    GEMINI_FALLBACK_MODELS   models to try, in order, when it is overloaded or its free limit is used up;
                             default gemini-3.1-flash-lite,gemini-3.5-flash (empty: no fallback)
    GEMINI_TIMEOUT_SECONDS   the longest the players wait for an answer, all tries together, default 30

Gemini's free models are often briefly overloaded (503) or slow (504), each model on its own, and every model has its
own free limit. So one slow or busy model does not hold the players up: each try waits at most 10 s (the shortest deadline Gemini accepts), a failed try
goes on to the next model, and busy models are tried again after a short pause while time is left. When the key is missing the route answers 503 and the rest of the game works as before.
"""
import json
import logging
import os
import time
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StringConstraints, ValidationError, model_validator

logger = logging.getLogger("uvicorn.error")

DEFAULT_MODEL = "gemini-3.5-flash-lite"
DEFAULT_FALLBACKS = "gemini-3.1-flash-lite,gemini-3.5-flash"
DEFAULT_TIMEOUT = 30.0
TRY_TIMEOUT = 10.0  # One try. Flash-Lite usually answers in 1-4 s; Gemini refuses deadlines under 10 s (400)
ROUNDS = 4  # Times through the list of models; overloads usually pass within seconds
PAUSES = (1.0, 2.0, 2.0)  # Between rounds
MIN_TRY = TRY_TIMEOUT  # A try with less time left is not started, since Gemini would refuse its shorter deadline
MAX_TOTAL_CHARS = 6000  # Everything the players wrote together; a scene description is far shorter
MAX_GROUP_CHARS = 12000  # A spoken discussion is longer: about 15 minutes of talk
MAX_PROMPT_CHARS = 1500

NO_KEY = "AI summaries are not set up: add GEMINI_API_KEY to backend/.env and restart the backend."
KEY_REJECTED = "The Gemini API key was not accepted. Check GEMINI_API_KEY in backend/.env."
RATE_LIMITED = "The free Gemini limit is used up for now. Wait a minute and try again."
TIMED_OUT = "The AI took too long to answer. Please try again."
BUSY = "Gemini is overloaded right now. Please try again in a minute."
FAILED = "The AI could not summarize the scene. Please try again."

# The same words the picture model is given for each style
STYLE_WORDS = {
    "cartoon": "cartoon illustration, flat colours, clean outlines",
    "pixel": "pixel art, retro game scene",
    "paper_cutout": "paper cut-out illustration, pastel layered paper",
    "comic": "comic book panel, bold ink, hard shadows",
}

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
Short = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]


class Contribution(BaseModel):
    player_id: Short
    player_name: Short
    character: Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)] = Field(
        "", description="The player's hero class, for example 'wizard'"
    )
    text: Text


class SummarizeRequest(BaseModel):
    contributions: list[Contribution] = Field(min_length=1, max_length=60, description="In story order; a player may appear more than once")
    style: Literal["pixel", "cartoon", "paper_cutout", "comic"] | None = None
    story_context: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)] = ""
    mode: Literal["players", "group"] = Field(
        "players", description="players: separate descriptions; group: a transcript of the whole table talking"
    )

    @model_validator(mode="after")
    def check_size(self):
        limit = MAX_GROUP_CHARS if self.mode == "group" else MAX_TOTAL_CHARS
        if sum(len(c.text) for c in self.contributions) > limit:
            raise ValueError(f"the contributions may hold at most {limit} characters together")
        if len({c.player_id for c in self.contributions}) > 6:
            raise ValueError("at most 6 players")
        return self


class Alternative(BaseModel):
    player_ids: list[str]
    text: str


class Conflict(BaseModel):
    topic: str
    placeholder: str | None = Field(description="The exact text in the prompt that holds the alternatives; null if it is not there")
    alternatives: list[Alternative]


class SummarizeResponse(BaseModel):
    prompt: str
    conflicts: list[Conflict]
    model: str


# What the model must answer with. Players are numbered, because numbers come back more reliably than names or ids.
class _LlmAlternative(BaseModel):
    players: list[int] = Field(description="Numbers of the players who wrote this version")
    text: str = Field(description="The words that would replace the bracketed part of the prompt")


class _LlmConflict(BaseModel):
    topic: str = Field(description="A few words on what the players disagree about")
    placeholder: str = Field(description="The bracketed part of the prompt, copied exactly, for example '[red / blue]'")
    alternatives: list[_LlmAlternative]


class _LlmAnswer(BaseModel):
    prompt: str
    conflicts: list[_LlmConflict]


# Rules for both modes: the look of the prompt and what the image model can read
_FORMAT_RULES = """- Translate contributions that are not in English.
- Start with the art style words given, if any, followed by a period. If none are given, name no art style,
  medium or rendering look at all (no "oil painting", "photo", "pixel art"): the game adds its own look.
- Name only the characters the players wrote about, in the players' own words. Do not add the players' names,
  hero names or hero classes unless a player wrote them in the text.
- Put the most important things first and keep it under 40 words: the image model reads only about 55 words,
  and a fixed look of about 10 words is put in front of the prompt.
- No introduction, explanation, quotes or lists: only the prompt itself.
- Avoid the words "no", "not" and "without": the image model ignores negation."""

INSTRUCTIONS = (
    """You turn what the players of a tabletop role-playing game wrote into ONE prompt for a text-to-image model.

Rules:
- Write a single scene description in natural, descriptive English, as one short paragraph.
- Combine every player's contribution. Keep every character, creature, object, action, position, colour, light,
  weather and setting detail that any player gave. Merge details that repeat; do not just join the texts together.
- Do not invent characters, objects or events. You may add only plain wording that ties the details together.
"""
    + _FORMAT_RULES
    + """

Disagreements: if players describe the same thing in ways that cannot both be true (a red dragon and a blue dragon,
day and night), do not choose. Write the alternatives into the prompt in square brackets separated by " / ", for
example "a [red / blue] dragon", and list the disagreement in "conflicts": the topic, the bracketed text copied
exactly as "placeholder", and one alternative per version with the numbers of the players who wrote it and the
words that would replace the brackets. Different things that can exist together are not a disagreement.
If there are no disagreements, "conflicts" is an empty list."""
)

GROUP_INSTRUCTIONS = (
    """You turn a transcript of the players of a tabletop role-playing game talking about a scene into ONE prompt for a
text-to-image model.

The transcript comes from speech recognition at one device the whole group sits around: several voices are mixed,
nobody is named, words may be misheard, and people interrupt, disagree and change their minds.

Rules:
- Write a single scene description in natural, descriptive English, as one short paragraph.
- Keep only what the group settled on for the scene. When an idea is changed or rejected, keep the latest version
  the group agreed on and drop the earlier ones. Leave out off-topic talk, jokes, rules questions and table talk.
- Do not invent characters, objects or events. You may add only plain wording that ties the details together.
- Read misheard words as what was most likely meant, but add nothing that was not said.
"""
    + _FORMAT_RULES
    + """

There are no player numbers in a group discussion: "conflicts" is always an empty list."""
)


def build_request(request: SummarizeRequest) -> tuple[str, dict[str, int]]:
    """The text sent to the model, and the number given to each player."""
    numbers: dict[str, int] = {}
    if request.mode == "group":
        # One transcript in the order it was said; nobody is named, so no numbers are given
        transcript = " ".join(contribution.text for contribution in request.contributions)
        return _with_context(request, f"Transcript of the group's discussion:\n{transcript}"), numbers
    lines = []
    for contribution in request.contributions:
        # Only the number and the words: a player's or hero's name here ends up in the picture although nobody wrote it
        number = numbers.setdefault(contribution.player_id, len(numbers) + 1)
        lines.append(f"Player {number}: {contribution.text}")
    return _with_context(request, "Contributions, in the order they were written:\n" + "\n".join(lines)), numbers


def _with_context(request: SummarizeRequest, body: str) -> str:
    """The art style and the story so far in front of what the players said."""
    parts = []
    if request.style:
        parts.append(f"Art style words: {STYLE_WORDS[request.style]}")
    if request.story_context:
        parts.append(f"Story so far (context only, draw just the new scene): {request.story_context}")
    parts.append(body)
    return "\n\n".join(parts)


def settings() -> tuple[str | None, list[str], float]:
    """The key, the models to try in order, and the longest wait for all tries together."""
    key = os.environ.get("GEMINI_API_KEY", "").strip() or None
    model = os.environ.get("GEMINI_MODEL", "").strip() or DEFAULT_MODEL
    fallbacks = os.environ.get("GEMINI_FALLBACK_MODELS", DEFAULT_FALLBACKS)
    models = list(dict.fromkeys([model, *(m.strip() for m in fallbacks.split(",") if m.strip())]))
    try:
        timeout = float(os.environ.get("GEMINI_TIMEOUT_SECONDS", DEFAULT_TIMEOUT))
    except ValueError:
        timeout = DEFAULT_TIMEOUT
    return key, models, max(MIN_TRY, min(timeout, 120.0))


def make_client(key: str, timeout: float):
    """A Gemini client for one try. The SDK also tells the server this timeout, so a slow model stops in time.
    It does not retry by itself: the route decides what to try next."""
    from google import genai
    from google.genai import types

    return genai.Client(
        api_key=key,
        http_options=types.HttpOptions(timeout=int(timeout * 1000), retry_options=types.HttpRetryOptions(attempts=1)),
    )


def ask_model(client, model: str, text: str, think_less: bool = True, instructions: str = INSTRUCTIONS) -> str:
    from google.genai import types

    response = client.models.generate_content(
        model=model,
        contents=text,
        config=types.GenerateContentConfig(
            system_instruction=instructions,
            temperature=0.3,
            max_output_tokens=1024,
            response_mime_type="application/json",
            response_json_schema=_LlmAnswer.model_json_schema(),
            # Merging a few sentences needs little reasoning; minimal thinking answers faster
            thinking_config=types.ThinkingConfig(thinking_level="MINIMAL") if think_less else None,
        ),
    )
    return response.text or ""


def is_key_problem(error) -> bool:
    return error.code in (401, 403) or (error.code == 400 and "API_KEY" in str(error.details or ""))


def about_thinking(error) -> bool:
    return error.code == 400 and "thinking" in str(error.details or "").lower()


def read_answer(raw: str, numbers: dict[str, int], model: str) -> SummarizeResponse:
    """Checks the model's answer and turns player numbers back into player ids."""
    try:
        answer = _LlmAnswer.model_validate(json.loads(raw))
    except (ValueError, ValidationError):
        raise HTTPException(502, FAILED)
    prompt = " ".join(answer.prompt.split()).strip().strip('"').strip()
    if not prompt:
        raise HTTPException(502, FAILED)
    prompt = prompt[:MAX_PROMPT_CHARS]
    ids = {number: player_id for player_id, number in numbers.items()}
    conflicts = []
    for conflict in answer.conflicts:
        alternatives = [
            Alternative(player_ids=[ids[n] for n in dict.fromkeys(a.players) if n in ids], text=a.text.strip())
            for a in conflict.alternatives
            if a.text.strip()
        ]
        if len(alternatives) < 2:
            continue
        placeholder = conflict.placeholder.strip() or None
        conflicts.append(
            Conflict(
                topic=conflict.topic.strip() or "Players disagree",
                placeholder=placeholder if placeholder and placeholder in prompt else None,
                alternatives=alternatives,
            )
        )
    return SummarizeResponse(prompt=prompt, conflicts=conflicts, model=model)


def is_timeout(error: Exception) -> bool:
    return isinstance(error, TimeoutError) or "Timeout" in type(error).__name__


router = APIRouter(prefix="/api/prompts", tags=["prompts"])


@router.post("/summarize", response_model=SummarizeResponse)
def summarize(request: SummarizeRequest):
    """Combines the players' contributions into one picture prompt. Error messages never contain the key.

    Tries the models in order, up to ROUNDS times. An overloaded or slow model (5xx, timeout) is tried again in the
    next round, after a short pause, while time is left; a model whose free limit is used up (429), that is missing (404) or that gives an unusable
    answer is not tried again. A rejected key stops at once, since every model would refuse it.
    """
    key, models, budget = settings()
    if not key:
        raise HTTPException(503, NO_KEY)
    from google.genai import errors

    text, numbers = build_request(request)
    group = request.mode == "group"
    instructions = GROUP_INSTRUCTIONS if group else INSTRUCTIONS
    started = time.monotonic()
    deadline = started + budget
    done: set[str] = set()  # Models not worth another try
    full_thinking: set[str] = set()  # Models that refused minimal thinking
    outcome = "failed"  # What the players are told if every try fails: rate, busy, slow or failed
    tries = 0
    for round_ in range(ROUNDS):
        for model in models:
            left = deadline - time.monotonic()
            if model in done or (tries and left < MIN_TRY):  # The first try is always made
                continue
            tries += 1
            try:
                client = make_client(key, TRY_TIMEOUT)
                try:
                    raw = ask_model(client, model, text, think_less=model not in full_thinking, instructions=instructions)
                except errors.ClientError as error:
                    if not about_thinking(error):
                        raise
                    full_thinking.add(model)
                    raw = ask_model(client, model, text, think_less=False, instructions=instructions)
                result = read_answer(raw, numbers, model)
                if group:  # The group's latest agreed version is in the prompt; there is no player to point to
                    result.conflicts = []
            except errors.APIError as error:
                logger.warning("[prompts] %s answered %s %s", model, error.code, error.status)
                if is_key_problem(error):
                    raise HTTPException(503, KEY_REJECTED)
                if error.code == 429:
                    done.add(model)
                    outcome = "rate" if outcome in ("failed", "rate") else outcome
                elif error.code in (408, 500, 502, 503, 504):
                    # "Overloaded" says more than "too slow" once any model said so
                    outcome = "slow" if error.code in (408, 504) and outcome != "busy" else "busy"
                else:
                    done.add(model)
                continue
            except HTTPException:  # An answer that could not be used
                logger.warning("[prompts] %s gave an unusable answer", model)
                done.add(model)
                continue
            except Exception as error:  # Network failures and timeouts come from the HTTP library
                logger.warning("[prompts] %s request failed (%s)", model, type(error).__name__)
                if outcome != "busy":
                    outcome = "slow" if is_timeout(error) else "failed"
                continue
            logger.info("[prompts] %s summarized %d contributions in %.1f s",
                        model, len(request.contributions), time.monotonic() - started)
            return result
        if all(m in done for m in models) or deadline - time.monotonic() < MIN_TRY:
            break
        if round_ < ROUNDS - 1:  # A short pause before trying again
            time.sleep(min(PAUSES[min(round_, len(PAUSES) - 1)], max(0.0, deadline - time.monotonic() - MIN_TRY)))
    status, message = {"rate": (429, RATE_LIMITED), "busy": (503, BUSY), "slow": (504, TIMED_OUT)}.get(outcome, (502, FAILED))
    raise HTTPException(status, message)
