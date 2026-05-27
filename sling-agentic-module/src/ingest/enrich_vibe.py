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
    "You are a restaurant analyst extracting structured attributes from review text "
    "for a search/recommendation index. Output STRICT JSON only — no prose, no markdown "
    "fences, no commentary. Quality beats recall: empty fields and null are FINE, "
    "hallucinated values are NOT. Do not invent details that aren't backed by the "
    "review text. Default to caution when a signal is weak or absent."
)


# Closed vocabularies — listed in the prompt so the model has no excuse to invent.
_ACTIVITIES_VOCAB = [
    "karaoke_night",
    "live_music",
    "sports_screening",
    "quiz_night",
    "open_mic",
    "comedy_night",
    "dj_night",
    "ladies_night",
    "themed_night",
]
_AUDIENCE_VOCAB = [
    "young_professionals",
    "families",
    "couples",
    "students",
    "expats",
    "large_groups",
    "after_office_crowd",
    "networking_crowd",
    "tourists",
]
_SPECIALTY_HINTS = [
    "malvani", "south-indian", "mughlai", "awadhi", "goan", "mangalorean",
    "bohri", "parsi", "iranian-cafe", "punjabi-dhaba", "chettinad", "kashmiri",
    "sindhi", "gujarati-thali", "south-indian-udupi", "rajasthani-thali",
    "kerala", "naga", "tibetan", "continental", "mediterranean", "levantine",
    "sichuan", "cantonese", "pan-asian", "thai", "japanese", "sushi", "ramen",
    "korean", "mexican", "italian-trattoria", "pizza-napolitana",
    "french-bistro", "spanish-tapas", "american-diner", "bbq-grill",
]


_USER_TPL = """Restaurant: {name}
Area: {area}

Reviews:
{reviews}

Extract these fields. Return STRICT JSON in this exact shape:
{{
  "ambience": [],
  "dj": false,
  "live_music": false,
  "bar": false,
  "outdoor": false,
  "seating_type": null,
  "noise_level": "moderate",
  "group_friendly": false,
  "signature_dishes": [],
  "activities": [],
  "audience": [],
  "specialty_cuisine": null,
  "confidence": 0.0,
  "why": ""
}}

FIELD RULES:

- ambience: any of ["cozy","lively","aesthetic","chill","romantic","classy","fun","quiet"]. Empty list if reviews are silent on vibe.

- dj / live_music / bar / outdoor: true ONLY if a review explicitly mentions it. Default false.

- seating_type: "table" | "bar" | "lounge" | "mixed" | null. Null if unclear.

- noise_level: "quiet" | "moderate" | "lively". Use "moderate" as the safe default.

- group_friendly: DEFAULT FALSE. Set true ONLY when reviews specifically mention groups, parties, "perfect for a get-together", large tables, or "came with 8 friends" type language. A typical small cafe or takeaway joint is NOT group_friendly. A quiet bistro for couples is NOT group_friendly.

- signature_dishes: up to 6 lowercase dish names that reviews repeatedly call out as the place's hero items (e.g. "dal makhani", "butter chicken", "sooya chaap", "kheema pav", "biryani"). Normalise — drop quantities, sizes, brand names. Empty list if reviews don't name specific dishes (e.g. just "good food great vibe").

- activities: CLOSED VOCABULARY — only return values from this exact list (pick zero or more, no duplicates): {activities_vocab}. Do NOT invent values. If reviews say "live band on Saturdays", return ["live_music"]. If reviews say "karaoke on Friday nights", return ["karaoke_night"]. Empty list is the correct answer for most places — most restaurants host nothing notable.

- audience: CLOSED VOCABULARY — only return values from this exact list (max 4): {audience_vocab}. Do NOT invent. Empty list if reviews don't reveal who goes there.

- specialty_cuisine: a single lowercase granular cuisine string OR null. Prefer values from this hint list when applicable: {specialty_hints}. Close matches OK if not exact (e.g. "north-indian" is fine even if not in the list). Return null when reviews don't identify a clear specialty. DO NOT return high-level labels like "indian", "asian", "chinese", "fast-food", or "restaurant" — those aren't granular enough.

- confidence: 0.3-0.5 for thin signals, 0.6-0.8 for multiple consistent cues, 0.9+ only when the reviews are explicit and consistent.

- why: one short sentence (<=120 chars) explaining the strongest signal you used. Empty if you had nothing.

FEW-SHOT EXAMPLES:

Example A — a karaoke + sports bar:
Reviews mention "karaoke nights every Friday and Saturday", "live cricket on the big screen", "loud and rowdy crowd", "great place for groups", "drinks menu is solid", "no veg options though".
→ {{
  "ambience": ["lively","fun"], "dj": false, "live_music": false,
  "bar": true, "outdoor": false, "seating_type": "mixed",
  "noise_level": "lively", "group_friendly": true,
  "signature_dishes": [], "activities": ["karaoke_night","sports_screening"],
  "audience": ["after_office_crowd","large_groups","young_professionals"],
  "specialty_cuisine": null, "confidence": 0.85,
  "why": "Reviews explicitly mention karaoke Fri/Sat and live cricket screening."
}}

Example B — a Tibs Frankie style takeaway counter:
Reviews say "good frankies", "quick service", "cheap and tasty", "best schezwan frankie in the area", "small place no seating".
→ {{
  "ambience": [], "dj": false, "live_music": false,
  "bar": false, "outdoor": false, "seating_type": null,
  "noise_level": "moderate", "group_friendly": false,
  "signature_dishes": ["frankie","schezwan frankie"], "activities": [],
  "audience": ["students"], "specialty_cuisine": null,
  "confidence": 0.7,
  "why": "Reviews repeatedly mention frankies; no seating implies not group-friendly."
}}

Example C — a Malvani seafood spot:
Reviews mention "amazing bombil fry", "best surmai curry in Vile Parle", "Malvani thali is a must", "homely vibe", "perfect for family dinners".
→ {{
  "ambience": ["cozy","chill"], "dj": false, "live_music": false,
  "bar": false, "outdoor": false, "seating_type": "table",
  "noise_level": "moderate", "group_friendly": true,
  "signature_dishes": ["bombil fry","surmai curry","malvani thali"],
  "activities": [], "audience": ["families"],
  "specialty_cuisine": "malvani", "confidence": 0.9,
  "why": "Multiple reviews call out Malvani thali, bombil, surmai; family-friendly tone."
}}

Example D — vague single-line review:
Reviews say "nice place" and "ok food".
→ {{
  "ambience": [], "dj": false, "live_music": false,
  "bar": false, "outdoor": false, "seating_type": null,
  "noise_level": "moderate", "group_friendly": false,
  "signature_dishes": [], "activities": [],
  "audience": [], "specialty_cuisine": null,
  "confidence": 0.2, "why": "Reviews too thin to extract anything specific."
}}

Now extract for the restaurant above. Return only JSON.
"""


def _build_prompt(name: str, area: str, reviews: list[str]) -> str:
    review_block = "\n".join(f"- {r}" for r in reviews[:20])
    return _USER_TPL.format(
        name=name,
        area=area,
        reviews=review_block,
        activities_vocab=", ".join(_ACTIVITIES_VOCAB),
        audience_vocab=", ".join(_AUDIENCE_VOCAB),
        specialty_hints=", ".join(_SPECIALTY_HINTS),
    )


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


def _clean_str_list(values, vocab: list[str] | None, max_n: int) -> list[str]:
    """Lowercase + strip + de-dupe a list of strings. If vocab given, drop unknowns."""
    if not isinstance(values, list):
        return []
    cleaned: list[str] = []
    seen: set[str] = set()
    vocab_set = set(vocab) if vocab else None
    for v in values:
        if not isinstance(v, str):
            continue
        s = v.strip().lower()
        if not s:
            continue
        if vocab_set is not None and s not in vocab_set:
            # Drop hallucinated values silently (quality > recall)
            continue
        if s in seen:
            continue
        seen.add(s)
        cleaned.append(s)
        if len(cleaned) >= max_n:
            break
    return cleaned


def _clean_specialty(val) -> str | None:
    """Reject high-level labels — they're not granular enough to be useful."""
    if not isinstance(val, str):
        return None
    s = val.strip().lower()
    if not s or s in {
        "indian", "asian", "chinese", "fast-food", "fast food",
        "restaurant", "food", "veg", "non-veg", "vegetarian",
        "north-indian", "north indian",  # too broad; we want awadhi/mughlai/punjabi-dhaba
    }:
        return None
    return s


def _to_attrs(data: dict, source_tag: str, review_ids: list[str]) -> EnrichedAttributes:
    return EnrichedAttributes(
        ambience=_clean_str_list(data.get("ambience"), vocab=None, max_n=6),
        dj=bool(data.get("dj", False)),
        live_music=bool(data.get("live_music", False)),
        bar=bool(data.get("bar", False)),
        outdoor=bool(data.get("outdoor", False)),
        seating_type=data.get("seating_type"),
        noise_level=data.get("noise_level", "moderate"),
        # group_friendly now defaults False — model must justify true
        group_friendly=bool(data.get("group_friendly", False)),
        signature_dishes=_clean_str_list(
            data.get("signature_dishes"), vocab=None, max_n=6
        ),
        activities=_clean_str_list(
            data.get("activities"), vocab=_ACTIVITIES_VOCAB, max_n=9
        ),
        audience=_clean_str_list(
            data.get("audience"), vocab=_AUDIENCE_VOCAB, max_n=4
        ),
        specialty_cuisine=_clean_specialty(data.get("specialty_cuisine")),
        enrichment=EnrichmentMeta(
            source=source_tag,
            confidence=float(data.get("confidence", 0.5)),
            sampled_review_ids=review_ids,
            enriched_at=datetime.utcnow(),
            schema_version="v2",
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
        max_tokens=700,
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
        max_tokens=700,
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
