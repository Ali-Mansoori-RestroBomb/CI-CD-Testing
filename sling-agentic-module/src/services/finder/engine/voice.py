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


def _geo_line(p, intent, anchor) -> str:
    """How to talk about WHERE the place is — honestly, using the place's REAL area."""
    dist = p.get("distanceKm")
    place_area = p.get("area")
    if anchor is not None and getattr(anchor, "mode", None) == "there":
        searched = anchor.label or place_area or "that area"
        d = f" (~{dist} km from the diner)" if dist else ""
        pa = (place_area or "").lower()
        sa = (searched or "").lower()
        same = bool(pa and sa and (pa in sa or sa in pa))
        if place_area and not same:
            # the searched area was sparse — the match is actually in a different area
            return (f"Location: this place is in {place_area}{d}. The diner asked about "
                    f"{searched}, but the closest good fit is in {place_area} — be honest about "
                    f"that (say {searched} is light on spots, so this one's in {place_area}). "
                    f"They're travelling there; NEVER say 'near you' / 'right next to you' / 'X-min walk'.")
        return (f"Location: this place is in {place_area or searched}{d}. The diner is PLANNING "
                f"to go there, not standing there. Frame it 'in {place_area or searched}'. "
                f"NEVER say 'near you', 'right next to you', or 'X-min walk'.")
    return f"Distance from the diner: {dist if dist is not None else '—'} km (they're nearby)."


def _facts(result: RankResult, intent: Intent, memory_hint: str, language: str = "en", anchor=None) -> str:
    timing = _TIMING_NOTE if (intent.open_now or intent.open_after or intent.plan_day) else ""
    if intent.plan_day or intent.plan_time:
        when = " ".join(x for x in [intent.plan_day, intent.plan_time] if x)
        timing = (f"\nTIMING: the diner is PLANNING for {when} (a future time, not now). Frame "
                  f"around that ('for {when}…'). We've checked listed hours for then, but say "
                  f"to call ahead since hours can be stale. Do NOT say 'open right now'.")
    lang = _LANG_LINE.format(lang=language)
    # Taste is NEVER silently applied here — the engine asks the diner about their usual
    # before leaning on it (taste-confirm branch). So the voice does not inject it.
    taste = ""
    if result.no_match:
        asked = (intent.categories or intent.mood or ["that"])[0]
        base = (f"No genuinely matching '{asked}' place was found. Be honest "
                f"and offer to widen the search or try something else.")
        return base + taste + timing + lang
    p = result.pick or {}
    dishes = p.get("signatureDishes") or (p.get("attributes") or {}).get("signature_dishes") or []
    base = (
        f"Pick: {p.get('name')}\nArea: {p.get('area') or '—'}\n"
        f"Cuisines: {', '.join(p.get('cuisines') or []) or '—'}\n"
        f"Rating: {(p.get('google') or {}).get('rating') or p.get('rating') or '—'}\n"
        f"{_geo_line(p, intent, anchor)}\n"
        f"Signature dishes: {', '.join(dishes) or '—'}"
    )
    return base + taste + timing + lang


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


def _place_facts(doc: dict, sub_question: str | None, language: str = "en") -> str:
    """Grounded answer block for a named-place question — uses signature dishes, the
    specialty, Google reviews ('what people say') and negative_signals ('heads-up')."""
    attrs = doc.get("attributes") or {}
    g = (doc.get("sources") or {}).get("google") or {}
    dishes = doc.get("signatureDishes") or attrs.get("signature_dishes") or []
    negs = [str(n).replace("_", " ") for n in (attrs.get("negative_signals") or [])]
    rating = (g.get("rating") or doc.get("rating"))
    reviews = g.get("reviews") or []
    snippets = []
    for r in reviews[:5]:
        t = " ".join(str(r.get("text") or "").split())
        if t:
            snippets.append(f"({r.get('rating', '?')}★) {t[:180]}")
    lines = [
        f"Place: {doc.get('name')} ({doc.get('area') or '—'})",
        f"Cuisines: {', '.join(doc.get('cuisines') or []) or '—'}",
        f"Rating: {rating or '—'} from {g.get('reviewCount') or '?'} Google reviews",
        f"Signature dishes / what to order: {', '.join(dishes) or 'not listed'}",
        f"Specialty: {attrs.get('specialty_cuisine') or '—'}",
        f"Heads-up (issues reviewers raised): {', '.join(negs) or 'none noted'}",
        "Reviewer snippets (synthesize honestly — never quote blindly, never invent):",
    ] + ["  - " + s for s in snippets]
    sq = (sub_question or "general").lower()
    if sq in ("what_to_order", "best_seller"):
        ask = ("The diner asked WHAT TO ORDER / the bestseller. Lead with the signature "
               "dishes and what reviewers rave about; if nothing's listed, say so honestly.")
    elif sq == "reviews":
        ask = ("The diner asked WHAT PEOPLE SAY. Give an honest read of the reviews — the "
               "good and the heads-up — and mention the rating.")
    elif sq == "timings":
        ask = ("The diner asked about TIMINGS. We don't have reliable live hours — say so "
               "and suggest calling ahead.")
    else:
        ask = ("Give a genuine quick take: what it's known for (dishes), the vibe, and any "
               "heads-up worth flagging.")
    return "\n".join(lines) + "\n" + ask + _LANG_LINE.format(lang=language)


def _explain_facts(doc: dict, intent: Intent, language: str = "en") -> str:
    """Why THIS pick fits — grounded in the matched vibe tags, dishes, distance, rating."""
    attrs = doc.get("attributes") or {}
    g = (doc.get("sources") or {}).get("google") or {}
    dishes = doc.get("signatureDishes") or attrs.get("signature_dishes") or []
    asked = []
    if intent.occasion:
        asked.append(f"occasion: {intent.occasion}")
    if intent.ambience or intent.mood:
        asked.append("vibe: " + ", ".join((intent.ambience or []) + (intent.mood or [])))
    if intent.categories:
        asked.append("craving: " + ", ".join(intent.categories))
    if intent.dietary:
        asked.append("diet: " + ", ".join(intent.dietary))
    lines = [
        f"You picked: {doc.get('name')} ({doc.get('area') or '—'})",
        f"The diner asked for — {'; '.join(asked) or 'something nearby'}.",
        f"This place's vibe tags: ambience {attrs.get('ambience') or '—'}, "
        f"good for {attrs.get('indian_occasions') or '—'}, crowd {attrs.get('audience') or '—'}.",
        f"Cuisines: {', '.join(doc.get('cuisines') or []) or '—'} | Rating: {g.get('rating') or doc.get('rating') or '—'} | "
        f"Distance: {doc.get('distanceKm') or '—'} km | Known for: {', '.join(dishes) or 'not listed'}.",
        "Explain in 2-3 sentences WHY this is a good fit for what they asked — connect the "
        "place's real tags/dishes to their request. Be honest if the match is partial.",
    ]
    return "\n".join(lines) + _LANG_LINE.format(lang=language)


async def stream_voice(result: RankResult, intent: Intent, language: str, memory_hint: str,
                       place_query: dict | None = None, explain: bool = False, anchor=None):
    from src.orchestrator.ask import sse_event           # reuse SSE helper
    from src.services.finder.llm_client import stream_complete
    is_place = bool(place_query and result.pick and not result.no_match)
    if explain and result.pick:
        facts = _explain_facts(result.pick, intent, language or "en")
    elif is_place:
        facts = _place_facts(result.pick, (place_query or {}).get("sub_question"), language or "en")
    else:
        facts = _facts(result, intent, memory_hint or "", language or "en", anchor=anchor)
    got = False
    try:
        async for tok in stream_complete(_PERSONA, facts, max_tokens=240 if (is_place or explain) else 160):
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
        dt = [str(d).lower() for d in (getattr(intent, "dish_terms", None) or []) if str(d).strip()]
        yield sse_event("card", {"pick": _lead_with_dish(_public_card(result.pick), dt),
                                 "backups": [_lead_with_dish(_public_card(d), dt)
                                             for d in (result.alternatives or [])]})
    yield sse_event("chips", {"chips": chips(result, intent)})


def _lead_with_dish(card: dict, dish_terms: list[str]) -> dict:
    """When the diner named a dish, float the matching signature dish(es) to the FRONT of
    the card's list, so the relevance is visible (e.g. a place that serves pav bhaji but
    lists 'dosa, idli, vada' first now leads with 'pav bhaji'). No-op without a dish ask."""
    if not dish_terms or not card:
        return card
    dishes = card.get("signatureDishes") or []
    if not dishes:
        return card
    lead = [x for x in dishes if any(t in str(x).lower() for t in dish_terms)]
    if lead:
        rest = [x for x in dishes if x not in lead]
        card["signatureDishes"] = lead + rest
    return card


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
