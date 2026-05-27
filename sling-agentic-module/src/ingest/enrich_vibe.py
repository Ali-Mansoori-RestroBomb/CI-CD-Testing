"""LLM-driven vibe enrichment for restaurant catalog docs.

Provider is selected by env var ENRICH_PROVIDER:
  - "anthropic" → Claude Haiku via the brain's existing ANTHROPIC_API_KEY
  - "groq"      → Groq Llama 3.3 70B (free, 30 RPM, 14400/day)
  - "gemini"    → Google Gemini 2.5 Flash-lite (paid recommended; free is 20/day)

Either way, returns the same EnrichedAttributes shape downstream code
expects. Provider failures fall back to a parsefail stub so callers
always get a writable object (never raises).
"""
import json
import os
from datetime import datetime

from src.ingest.schemas import EnrichedAttributes, EnrichmentMeta

ANTHROPIC_MODEL = os.environ.get("ANTHROPIC_MODEL", "claude-haiku-4-5-20251001")
GROQ_MODEL = os.environ.get("GROQ_MODEL", "llama-3.3-70b-versatile")
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash-lite")

def _current_provider() -> str:
    """Resolved fresh on each call so env-var changes take effect immediately."""
    return os.environ.get("ENRICH_PROVIDER", "groq").lower()

_SYSTEM = (
    "You are a restaurant analyst extracting structured vibe attributes "
    "from review text. Output STRICT JSON only, no prose, no markdown fences."
)

_USER_TPL = """Restaurant: {name}
Area: {area}

Reviews:
{reviews}

Return JSON in this exact shape:
{{
  "ambience": ["cozy" | "lively" | "aesthetic" | "chill" | "romantic" | "classy" | "fun" | "quiet"],
  "dj": true | false,
  "live_music": true | false,
  "bar": true | false,
  "outdoor": true | false,
  "seating_type": "table" | "bar" | "lounge" | "mixed",
  "noise_level": "quiet" | "moderate" | "lively",
  "group_friendly": true | false,
  "confidence": 0.0 to 1.0
}}

Use 0.4-0.6 confidence for thin signals, 0.7+ when reviews give multiple consistent cues."""


def _build_prompt(name: str, area: str, reviews: list[str]) -> str:
    review_block = "\n".join(f"- {r}" for r in reviews[:20])
    return _USER_TPL.format(name=name, area=area, reviews=review_block)


def _parse_json_response(text: str) -> dict | None:
    """Tolerantly parse JSON from LLM output (handles markdown fences)."""
    if not text:
        return None
    text = text.strip()
    if text.startswith("```"):
        # ```json\n...\n```
        try:
            text = text.split("```")[1]
        except IndexError:
            return None
        text = text.lstrip("json").strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return None


def _to_attrs(data: dict, source_tag: str, review_ids: list[str]) -> EnrichedAttributes:
    return EnrichedAttributes(
        ambience=data.get("ambience", []) or [],
        dj=bool(data.get("dj", False)),
        live_music=bool(data.get("live_music", False)),
        bar=bool(data.get("bar", False)),
        outdoor=bool(data.get("outdoor", False)),
        seating_type=data.get("seating_type"),
        noise_level=data.get("noise_level", "moderate"),
        group_friendly=bool(data.get("group_friendly", True)),
        enrichment=EnrichmentMeta(
            source=source_tag,
            confidence=float(data.get("confidence", 0.5)),
            sampled_review_ids=review_ids,
            enriched_at=datetime.utcnow(),
        ),
    )


def _stub(source_tag: str) -> EnrichedAttributes:
    return EnrichedAttributes(
        enrichment=EnrichmentMeta(
            source=source_tag, confidence=0.0, enriched_at=datetime.utcnow()
        )
    )


# ── Provider implementations ───────────────────────────────────────────────


def _call_groq(name: str, area: str, reviews: list[str]) -> dict | None:
    from groq import Groq

    api_key = os.environ.get("GROQ_API_KEY")
    if not api_key:
        raise RuntimeError("GROQ_API_KEY env var not set")
    client = Groq(api_key=api_key)
    resp = client.chat.completions.create(
        model=GROQ_MODEL,
        messages=[
            {"role": "system", "content": _SYSTEM},
            {"role": "user", "content": _build_prompt(name, area, reviews)},
        ],
        temperature=0.2,
        response_format={"type": "json_object"},  # Groq supports OpenAI-compat JSON mode
        max_tokens=400,
    )
    return _parse_json_response(resp.choices[0].message.content)


def _call_gemini(name: str, area: str, reviews: list[str]) -> dict | None:
    import google.generativeai as genai

    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY env var not set")
    genai.configure(api_key=api_key)
    model = genai.GenerativeModel(GEMINI_MODEL)
    response = model.generate_content(_SYSTEM + "\n\n" + _build_prompt(name, area, reviews))
    return _parse_json_response(getattr(response, "text", "") or "")


def _call_anthropic(name: str, area: str, reviews: list[str]) -> dict | None:
    import anthropic

    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        raise RuntimeError("ANTHROPIC_API_KEY env var not set")
    client = anthropic.Anthropic(api_key=api_key)
    msg = client.messages.create(
        model=ANTHROPIC_MODEL,
        max_tokens=400,
        system=_SYSTEM,
        messages=[{"role": "user", "content": _build_prompt(name, area, reviews)}],
    )
    text = "".join(block.text for block in msg.content if hasattr(block, "text"))
    return _parse_json_response(text)


# ── Public entrypoint ──────────────────────────────────────────────────────


def enrich_restaurant(
    name: str,
    area: str,
    reviews: list[str],
    review_ids: list[str] | None = None,
    provider: str | None = None,
) -> EnrichedAttributes:
    """Enrich a restaurant from its review text. Provider falls back to env."""
    provider = (provider or _current_provider()).lower()
    model_tag = (
        ANTHROPIC_MODEL if provider == "anthropic"
        else GROQ_MODEL if provider == "groq"
        else GEMINI_MODEL
    )

    if not reviews:
        return _stub(f"{model_tag}-noreviews")

    try:
        if provider == "anthropic":
            data = _call_anthropic(name, area, reviews)
        elif provider == "groq":
            data = _call_groq(name, area, reviews)
        elif provider == "gemini":
            data = _call_gemini(name, area, reviews)
        else:
            raise RuntimeError(f"unknown ENRICH_PROVIDER: {provider}")
    except RuntimeError:
        # Configuration error — re-raise so caller sees it.
        raise

    if data is None:
        return _stub(f"{model_tag}-parsefail")

    return _to_attrs(data, source_tag=f"{model_tag}-v1", review_ids=review_ids or [])
