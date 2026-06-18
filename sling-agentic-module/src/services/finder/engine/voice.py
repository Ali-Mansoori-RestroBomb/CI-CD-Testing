"""LLM voice + contextual chips. Grounded, language-mirroring, streamed word-by-word."""
import logging
from src.services.finder.engine.types import RankResult, Intent

log = logging.getLogger(__name__)

_PERSONA = (
    "You are a warm, opinionated Mumbai food-friend — a real two-way conversation, "
    "not a search box. React, be specific, a little banter is good. Ground EVERY claim "
    "in the facts given; never invent dishes, ratings, or places. Mirror the diner's "
    "language (reply in Hinglish if they used Hinglish). 2-4 sentences, then stop."
)


_LANG_LINE = ("\nReply in the diner's language (code: {lang}; 'hi-en' means Hinglish "
              "— mix Hindi+English naturally).")
# The diner is asking about timing. We DO filter by Google's listed opening hours,
# so what's shown should be open now — but listed hours can be stale, so the voice
# should still nudge a quick call (especially late at night).
_TIMING_NOTE = ("\nTIMING: the diner asked about what's open now / the hour. We've "
                "already filtered to places whose listed Google hours say they're open "
                "right now, so mention it looks open — but listed hours can be outdated, "
                "so suggest a quick call before heading out, especially late at night.")


def _facts(result: RankResult, intent: Intent, memory_hint: str, language: str = "en") -> str:
    timing = _TIMING_NOTE if (intent.open_now or intent.open_after) else ""
    lang = _LANG_LINE.format(lang=language)
    if result.no_match:
        asked = (intent.categories or intent.mood or ["that"])[0]
        base = (f"No genuinely matching '{asked}' place was found near the diner. Be honest "
                f"and offer to widen the search or try something else. Diner taste: {memory_hint}")
        return base + timing + lang
    p = result.pick or {}
    dishes = p.get("signatureDishes") or (p.get("attributes") or {}).get("signature_dishes") or []
    base = (
        f"Pick: {p.get('name')}\nArea: {p.get('area') or '—'}\n"
        f"Cuisines: {', '.join(p.get('cuisines') or []) or '—'}\n"
        f"Rating: {(p.get('google') or {}).get('rating') or p.get('rating') or '—'}\n"
        f"Distance: {p.get('distanceKm') or '—'} km\n"
        f"Signature dishes: {', '.join(dishes) or '—'}\n"
        f"Diner taste (reference naturally only if it fits): {memory_hint}"
    )
    return base + timing + lang


def chips(result: RankResult, intent: Intent) -> list[dict]:
    if result.no_match:
        return [{"label": "widen the search", "value": "widen the search"},
                {"label": "something else", "value": "a different one"}]
    cs = [{"label": "more", "value": "show me more options"},
          {"label": "different", "value": "a different one"}]
    if not intent.budget_max_inr:
        # derive the cheaper threshold from the pick's actual price (never a hardcoded number)
        php = (result.pick or {}).get("perHeadInr")
        val = f"something cheaper than {int(php)}" if isinstance(php, (int, float)) and php > 0 else "something cheaper"
        cs.append({"label": "cheaper", "value": val})
    # NOTE: no "open now" chip — we have no opening-hours data, so it would imply a
    # filter we can't honor.
    cs.append({"label": "a bit further", "value": "widen the search"})
    return cs


async def stream_voice(result: RankResult, intent: Intent, language: str, memory_hint: str):
    from src.orchestrator.ask import sse_event           # reuse SSE helper
    from src.services.finder.llm_client import stream_complete
    facts = _facts(result, intent, memory_hint or "", language or "en")
    got = False
    try:
        async for tok in stream_complete(_PERSONA, facts, max_tokens=160):
            if tok:
                got = True
                yield sse_event("token", {"text": tok})
    except Exception as e:  # noqa: BLE001
        log.warning("voice stream failed: %s", e)
    if not got:
        name = (result.pick or {}).get("name") if not result.no_match else None
        yield sse_event("token", {"text": (f"{name} looks like your spot." if name
                                            else "Couldn't find a match nearby — want me to widen?")})
    if not result.no_match and result.pick:
        yield sse_event("card", {"pick": _public_card(result.pick),
                                 "backups": [_public_card(d) for d in (result.alternatives or [])]})
    yield sse_event("chips", {"chips": chips(result, intent)})


def _public_card(doc: dict) -> dict:
    """Shape a raw Mongo doc into the JSON-safe public card the PWA expects (drops
    the ObjectId `_id`/`_dist_m`, adds slug/photo/bookingUrls/whyLine/distanceKm).
    Reuses the canonical `_to_out` shaper; falls back to a minimal safe subset."""
    try:
        from src.services.finder.orchestrator import _to_out
        out = _to_out(doc).model_dump()
        if doc.get("distanceKm") is not None:
            out["distanceKm"] = doc["distanceKm"]
        return out
    except Exception as e:  # noqa: BLE001
        log.warning("_public_card shaping failed, minimal fallback: %s", e)
        keep = ("name", "area", "cuisines", "priceBand", "perHeadInr", "distanceKm")
        safe = {k: doc.get(k) for k in keep}
        safe["slug"] = doc.get("finderSlug") or doc.get("slug")
        return safe
