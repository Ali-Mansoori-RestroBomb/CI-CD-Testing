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

# Singleton, bounded, fail-fast client — see query_understanding._get_client.
# max_retries=0 so a launch-spike 429 degrades to the rule-based explainer
# instead of the SDK sleeping on retry-after and blocking the worker.
_client: anthropic.Anthropic | None = None
_LLM_TIMEOUT = float(os.environ.get("FINDER_LLM_TIMEOUT", "8"))
_LLM_MAX_RETRIES = int(os.environ.get("FINDER_LLM_MAX_RETRIES", "0"))
# Cost gate: "off" → use the free rule-based explainer (no Haiku call); "always"
# → Haiku writes the one-liner. The "why" line is cosmetic, so "off" is a cheap
# launch win that drops ~half the LLM requests.
_LLM_EXPLAIN_MODE = os.environ.get("FINDER_LLM_EXPLAIN", "always").lower()

# Bounded LRU cache keyed on (slug, normalized query, language). The same top
# pick for the same query yields the same one-liner, so popular queries skip
# the Haiku call. Plain dict + FIFO trim (single-threaded per worker via the
# to_thread pool; races just over-write, which is harmless).
_EXPLAIN_CACHE: dict[tuple, str] = {}
_EXPLAIN_CACHE_MAX = 8192


def _get_client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        api_key = os.environ.get("ANTHROPIC_API_KEY", "")
        _client = anthropic.Anthropic(
            api_key=api_key or "placeholder",
            timeout=_LLM_TIMEOUT, max_retries=_LLM_MAX_RETRIES,
        )
    return _client


def explain(doc: dict, q: StructuredQuery) -> str:
    key = (
        doc.get("finderSlug") or doc.get("name"),
        " ".join((q.raw or "").lower().split()),
        q.language,
    )
    cached = _EXPLAIN_CACHE.get(key)
    if cached is not None:
        return cached
    result = _explain_impl(doc, q)
    if len(_EXPLAIN_CACHE) >= _EXPLAIN_CACHE_MAX:
        _EXPLAIN_CACHE.pop(next(iter(_EXPLAIN_CACHE)), None)
    _EXPLAIN_CACHE[key] = result
    return result


def _explain_impl(doc: dict, q: StructuredQuery) -> str:
    if _LLM_EXPLAIN_MODE == "off":
        return _rule_based_explain(doc, q)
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
