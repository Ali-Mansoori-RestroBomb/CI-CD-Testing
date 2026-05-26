"""Claude Haiku raw query → structured Pydantic query object.

On any Claude failure, falls back to a deterministic rule-based parser
so /finder/recommend never hard-fails on LLM outage.
"""
import json
import logging
import os
import re
from typing import Optional

import anthropic

from src.models.finder import StructuredQuery

log = logging.getLogger("finder.query_understanding")
MODEL = "claude-haiku-4-5-20251001"

_SYS = """You extract structured search intent from a diner's natural-language query.
The user may write in English, Hindi, or Hinglish (code-mixed). Always normalise to English in your output.

Return STRICT JSON only, this exact shape:
{
  "mood": ["cozy" | "lively" | "aesthetic" | "chill" | "romantic" | "classy" | "fun" | "quiet"],
  "cuisine": ["Asian" | "Italian" | "Indian" | ...],
  "budget_band": "value" | "mid" | "premium",
  "occasion": "date" | "friends" | "family" | "solo" | "drinks" | "celebration" | null,
  "area": "string area name or null",
  "dietary": ["veg" | "non-veg" | "jain" | "vegan"],
  "language": "en" | "hi" | "hi-en"
}

Heuristics:
- "under 500" / "cheap" => value; "under 1500" / "decent" => mid; "fine dine" / "premium" => premium.
- Default budget_band = "mid" if unspecified.
- Hinglish "khaana" or "dosto ke saath" => language "hi-en"."""


def understand(raw: str) -> StructuredQuery:
    try:
        api_key = os.environ.get("ANTHROPIC_API_KEY", "")
        client = anthropic.Anthropic(api_key=api_key or "placeholder")
        msg = client.messages.create(
            model=MODEL,
            max_tokens=400,
            system=_SYS,
            messages=[{"role": "user", "content": raw}],
        )
        text = msg.content[0].text.strip()
        if text.startswith("```"):
            text = text.split("```")[1].lstrip("json").strip()
        data = json.loads(text)
        return StructuredQuery(
            raw=raw,
            language=data.get("language", "en"),
            mood=data.get("mood", []),
            cuisine=data.get("cuisine", []),
            budget_band=data.get("budget_band", "mid"),
            occasion=data.get("occasion"),
            area=data.get("area"),
            dietary=data.get("dietary", []),
        )
    except Exception as e:
        log.warning("claude failed (%s) — falling back to rules", e)
        return _rule_based_parse(raw)


MOOD_WORDS = {
    "cozy": ["cozy", "cosy"],
    "lively": ["lively", "buzzing", "energetic"],
    "aesthetic": ["aesthetic", "pretty", "instagrammable"],
    "chill": ["chill", "relaxed", "laid back"],
    "romantic": ["romantic", "intimate"],
    "classy": ["classy", "fine", "upscale"],
    "fun": ["fun", "happening"],
    "quiet": ["quiet", "silent", "peaceful"],
}
OCCASION_WORDS = {
    "date": ["date", "anniversary"],
    "drinks": ["drink", "drinks", "bar", "cocktail"],
    "friends": ["friends", "dosto", "gang"],
    "family": ["family", "parents", "kids"],
    "solo": ["solo", "alone", "by myself"],
    "celebration": ["celebration", "birthday"],
}
CUISINE_HINTS = [
    "asian", "chinese", "italian", "indian", "mexican", "japanese",
    "thai", "continental", "south indian", "north indian", "pan asian",
]


def _rule_based_parse(raw: str) -> StructuredQuery:
    s = raw.lower()
    mood = [m for m, words in MOOD_WORDS.items() if any(w in s for w in words)]
    occasion = next(
        (o for o, words in OCCASION_WORDS.items() if any(w in s for w in words)),
        None,
    )
    cuisine = [c.title() for c in CUISINE_HINTS if c in s]

    dietary = []
    if re.search(r"\bveg\b", s) and "non" not in s.split("veg")[0][-5:]:
        dietary.append("veg")
    if "non-veg" in s or "non veg" in s:
        dietary.append("non-veg")
    if "jain" in s:
        dietary.append("jain")

    budget_band = "mid"
    m = re.search(r"under\s*(\d+)", s)
    if m:
        n = int(m.group(1))
        if n <= 500:
            budget_band = "value"
        elif n <= 1500:
            budget_band = "mid"
        else:
            budget_band = "premium"
    elif "cheap" in s or "budget" in s:
        budget_band = "value"
    elif "fine din" in s or "premium" in s or "luxury" in s:
        budget_band = "premium"

    area = None
    m = re.search(r"\bin\s+([a-z][a-z\s]{1,20}?)(?:\s+(?:under|for|with|near|$)|$)", s)
    if m:
        area = m.group(1).strip().title()

    lang = "hi-en" if re.search(r"[a-z]+(naa|hai|toh|ke|saath|chalo|dosto)", s) else "en"

    return StructuredQuery(
        raw=raw,
        language=lang,
        mood=mood,
        cuisine=cuisine,
        budget_band=budget_band,
        occasion=occasion,
        area=area,
        dietary=dietary,
    )
