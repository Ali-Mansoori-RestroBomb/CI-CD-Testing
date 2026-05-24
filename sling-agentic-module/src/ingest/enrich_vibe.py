"""Gemini Flash vibe enrichment.

For each restaurant, feed a sample of reviews to Gemini and extract
ambience/vibe/occasion-fit attributes. Using flash-lite for higher
free-tier daily quota (1000 RPD vs 250 RPD for full flash); quality
is still strong for short structured-extraction tasks like this.
"""
import json
import os
from datetime import datetime

import google.generativeai as genai

from src.ingest.schemas import EnrichedAttributes, EnrichmentMeta

GEMINI_MODEL = "gemini-2.5-flash-lite"

_PROMPT = """You are a restaurant analyst extracting structured vibe attributes
from review text. Given the restaurant name, area, and reviews, output strict JSON.

Restaurant: {name}
Area: {area}

Reviews:
{reviews}

Output ONLY valid JSON in this exact shape, nothing else:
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

Use 0.4-0.6 for thin signals, 0.7+ when reviews give multiple consistent cues."""


def _build_prompt(name: str, area: str, reviews: list[str]) -> str:
    review_block = "\n".join(f"- {r}" for r in reviews[:20])
    return _PROMPT.format(name=name, area=area, reviews=review_block)


def enrich_restaurant(
    name: str,
    area: str,
    reviews: list[str],
    review_ids: list[str] | None = None,
) -> EnrichedAttributes:
    if not reviews:
        return EnrichedAttributes(
            enrichment=EnrichmentMeta(
                source=f"{GEMINI_MODEL}-noreviews",
                confidence=0.0,
                enriched_at=datetime.utcnow(),
            )
        )

    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY env var not set")

    genai.configure(api_key=api_key)
    model = genai.GenerativeModel(GEMINI_MODEL)
    response = model.generate_content(_build_prompt(name, area, reviews))

    try:
        text = response.text.strip()
        # Strip markdown fences if Gemini wrapped output
        if text.startswith("```"):
            text = text.split("```")[1].lstrip("json").strip()
        data = json.loads(text)
    except (json.JSONDecodeError, AttributeError, IndexError):
        return EnrichedAttributes(
            enrichment=EnrichmentMeta(
                source=f"{GEMINI_MODEL}-parsefail",
                confidence=0.0,
                enriched_at=datetime.utcnow(),
            )
        )

    return EnrichedAttributes(
        ambience=data.get("ambience", []),
        dj=bool(data.get("dj", False)),
        live_music=bool(data.get("live_music", False)),
        bar=bool(data.get("bar", False)),
        outdoor=bool(data.get("outdoor", False)),
        seating_type=data.get("seating_type"),
        noise_level=data.get("noise_level", "moderate"),
        group_friendly=bool(data.get("group_friendly", True)),
        enrichment=EnrichmentMeta(
            source=f"{GEMINI_MODEL}-v1",
            confidence=float(data.get("confidence", 0.5)),
            sampled_review_ids=review_ids or [],
            enriched_at=datetime.utcnow(),
        ),
    )
