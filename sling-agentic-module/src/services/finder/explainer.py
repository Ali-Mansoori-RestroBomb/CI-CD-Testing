"""Claude Haiku structured query + pick → 'why this one' explanation.

Output respects q.language: returns Hinglish if language='hi-en'.
Falls back to deterministic rule-based explanation on any LLM error.
"""
import logging
import os

import anthropic

from src.models.finder import StructuredQuery

log = logging.getLogger("finder.explainer")
MODEL = "claude-haiku-4-5-20251001"

# Singleton, bounded client — see query_understanding._get_client for rationale.
_client: anthropic.Anthropic | None = None


def _get_client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        api_key = os.environ.get("ANTHROPIC_API_KEY", "")
        _client = anthropic.Anthropic(
            api_key=api_key or "placeholder", timeout=8.0, max_retries=1
        )
    return _client


def explain(doc: dict, q: StructuredQuery) -> str:
    try:
        client = _get_client()
        sys = (
            "You are Restrobomb's friendly recommender. In one short sentence "
            "(max 22 words), tell a Gen Z diner why this restaurant fits their query. "
            "If language is 'hi-en', use natural Hinglish (no translation, no transliteration brackets). "
            "Mention the restaurant name and one concrete attribute. No fluff, no emoji."
        )
        attrs = doc.get("attributes") or {}
        user = (
            f"Query: {q.raw}\nOccasion: {q.occasion}\nMood: {q.mood}\nLanguage: {q.language}\n"
            f"Restaurant: {doc['name']} in {doc.get('area','')}, "
            f"ambience={attrs.get('ambience')}, bar={attrs.get('bar')}, "
            f"noiseLevel={attrs.get('noiseLevel')}, outdoor={attrs.get('outdoor')}"
        )
        msg = client.messages.create(
            model=MODEL,
            max_tokens=80,
            system=sys,
            messages=[{"role": "user", "content": user}],
        )
        return msg.content[0].text.strip()
    except Exception as e:
        log.warning("claude explainer failed (%s) — falling back", e)
        return _rule_based_explain(doc, q)


def _rule_based_explain(doc: dict, q: StructuredQuery) -> str:
    attrs = doc.get("attributes") or {}
    pieces = []
    if q.occasion == "drinks" and attrs.get("bar"):
        pieces.append("solid bar")
    if q.occasion == "date" and "cozy" in (attrs.get("ambience") or []):
        pieces.append("cozy vibe")
    if q.occasion == "friends" and attrs.get("groupFriendly"):
        pieces.append("group-friendly")
    if not pieces:
        pieces.append("good fit for what you asked")
    area = doc.get("area", "")
    return f"{doc['name']} in {area} — {', '.join(pieces)}."
