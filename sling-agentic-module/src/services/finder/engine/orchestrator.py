"""The one concierge entrypoint: ①understand → ②③④ geo → ⑤voice, + state + memory."""
from __future__ import annotations

import asyncio
import logging

from src.services.finder.engine.understand import understand_turn
from src.services.finder.engine.location import resolve_anchor
from src.services.finder.engine.retrieve import retrieve
from src.services.finder.engine.rank import rank
from src.services.finder.engine.voice import stream_voice
from src.services.finder.engine.place import resolve_venue
from src.services.finder.engine.types import RankResult
from src.services.finder.engine import state as _state
from src.orchestrator.ask import sse_event

log = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Module-level indirections — tests monkeypatch these names directly.
# ---------------------------------------------------------------------------

_grounding_cache = None

async def _grounding() -> list:
    """Return food-category grounding list (best-effort; empty on failure). Module-cached."""
    global _grounding_cache
    if _grounding_cache is None:
        try:
            from src.services.finder.intent_grounding import food_categories
            from src.services.finder.coverage import _db
            _grounding_cache = await food_categories(_db())
        except Exception:
            _grounding_cache = []
    return _grounding_cache


_vibe_cache = None


async def _vibe() -> dict:
    """Catalog vibe vocabularies (ambience/audience/occasions) for the brain to map
    a diner's vibe onto. Best-effort; {} on failure. Module-cached."""
    global _vibe_cache
    if _vibe_cache is None:
        try:
            from src.services.finder.intent_grounding import vibe_tags
            from src.services.finder.coverage import _db
            _vibe_cache = await vibe_tags(_db())
        except Exception:
            _vibe_cache = {}
    return _vibe_cache


async def _load_state(db, sid) -> dict:
    return await _state.load_state(db, sid)


async def _taste_hint(db, dev) -> str:
    try:
        from src.services.finder import taste
        return taste.taste_hint(await taste.load(dev))
    except Exception:
        return ""


async def save_state(db, sid, dev, **kw) -> None:
    return await _state.save_state(db, sid, dev, **kw)


async def observe_memory(dev, intent, area_label=None) -> None:
    try:
        from src.services.finder import taste
        await taste.observe(dev, _intent_as_query(intent, area_label))
    except Exception:
        pass


def _intent_as_query(intent, area_label=None):
    from src.models.finder import StructuredQuery
    return StructuredQuery(raw="", cuisine_tokens=list(intent.categories or []), area=area_label)


def _intent_from_state(state):
    """Rebuild an Intent from the stored session intent dict (for explaining a pick)."""
    from src.services.finder.engine.types import Intent
    si = state.get("intent") or {}
    try:
        return Intent(**{k: v for k, v in si.items() if k in Intent.__dataclass_fields__})
    except Exception:  # noqa: BLE001
        return Intent()


def _haversine_km(lat1, lng1, lat2, lng2) -> float:
    import math
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


# Generic 'where I am' phrases the brain sometimes drops into place_name (it echoes the
# prior anchor label). These are NOT real places — never geocode them.
_BOGUS_PLACE = {"near you", "near me", "nearby", "near", "here", "around me", "around here",
                "around", "close by", "current location", "my location", "you", "this area",
                "same area", "same", "somewhere", "anywhere", "this place"}


def _real_place(name) -> bool:
    n = (name or "").strip().lower()
    return bool(n) and n not in _BOGUS_PLACE and len(n) >= 3


async def _taste_prefs(dev) -> list:
    """The diner's top remembered cuisines (best-first, <=2). [] if none/disabled."""
    try:
        from src.services.finder import taste
        return list(taste.derive_nudge(await taste.load(dev)).prefer_cuisines or [])
    except Exception:  # noqa: BLE001
        return []


async def _anchor_with_continuity(turn, gps, state, ctx_area=None, ip_coords=None):
    """A genuine NEW named place overrides. Otherwise: an explicit 'near me' uses GPS;
    a follow-up ('more'/'different'/'cheaper') or a turn with no real location continues
    the PRIOR anchor (so 'a different one' stays nearby, 'romantic' after 'date in juhu'
    stays in Juhu). Bogus place_names the brain echoes ('near you') never get geocoded.
    Location fallback chain when there's no GPS: the diner's saved area (ctx_area) first,
    then a coarse IP location (ip_coords) — both so a GPS-blocked visitor still gets results
    instead of a dead end. IP is city-level, so it gets a wider start radius."""
    from src.services.finder.engine.types import SearchAnchor, LocationFrame
    loc = turn.location
    pname = (loc.place_name or "").strip().lower()
    saved = state.get("anchor") or {}
    has_saved = saved.get("lat") is not None and saved.get("lng") is not None

    if _real_place(loc.place_name):                     # a real, new named area/landmark
        return await resolve_anchor(loc, gps)
    # explicit 'near me' (mode=here with NO echoed label) -> the diner's GPS, overrides continuity
    explicit_here = loc.mode == "here" and not pname
    is_followup = turn.turn_type in ("more", "refine", "widen")
    if has_saved and not explicit_here and (is_followup or loc.mode == "unspecified" or pname in _BOGUS_PLACE):
        return SearchAnchor(saved["lat"], saved["lng"], saved.get("mode") or "here",
                            saved.get("start_radius_km") or 1.5, saved.get("max_radius_km") or 7.0,
                            label=saved.get("label"))
    # GPS (clean frame) -> saved area -> coarse IP -> None (ask)
    anchor = await resolve_anchor(LocationFrame(mode="here", place_name=None), gps)
    if anchor is None and _real_place(ctx_area):
        anchor = await resolve_anchor(
            LocationFrame(mode="there", place_name=ctx_area, place_kind="area"), gps)
    if anchor is None and ip_coords and ip_coords[0] is not None and ip_coords[1] is not None:
        # city-level IP: wider start radius so we don't over-promise 'right next to you'
        anchor = SearchAnchor(float(ip_coords[0]), float(ip_coords[1]), "here", 2.0, 7.0)
    return anchor


# ---------------------------------------------------------------------------
# Station-by-station rings (km): start ~0m and widen the gate gradually, so the
# nearest fitting place surfaces first. Capped at the anchor's max radius.
# ---------------------------------------------------------------------------
_RING_LADDER = [0.1, 0.3, 0.7, 1.5, 3.0, 5.0, 7.0, 10.0]


def _rings(max_km: float) -> list[float]:
    rings = [r for r in _RING_LADDER if r < max_km]
    rings.append(round(float(max_km), 2))      # always finish at the full area
    return rings


# ---------------------------------------------------------------------------
# Main entrypoint
# ---------------------------------------------------------------------------
async def run_turn(message, history, ctx, device_id, session_id):
    """Async generator of ServerSentEvent objects. One concierge turn end-to-end."""
    yield sse_event("status", {"state": "thinking"})

    ctx = ctx or {}
    from src.services.finder.coverage import _db
    db = _db()

    # Parallel: load session state + taste memory
    state, hint = await asyncio.gather(
        _load_state(db, session_id),
        _taste_hint(db, device_id),
    )

    gps_lat = ctx.get("lat")
    gps_lng = ctx.get("lng")
    gps = (gps_lat, gps_lng)
    gps_present = gps_lat is not None and gps_lng is not None
    ctx_area = ctx.get("area")            # the diner's saved area (GPS-blocked fallback location)
    ip_coords = (ctx.get("ip_lat"), ctx.get("ip_lng"))   # coarse IP location (last-resort fallback)

    grounding = await _grounding()
    vibe = await _vibe()
    turn = understand_turn(message, state, gps_present, hint, grounding, vibe)

    # ------------------------------------------------------------------
    # Branch 1: named-place question
    # ------------------------------------------------------------------
    if turn.turn_type == "place_question" and turn.place_query:
        name = (turn.place_query.get("name") or "").strip()
        doc = await resolve_venue(db, name) if name else None
        if doc is None and not name:
            # "what's good there / what to order / best dish" — refers to the JUST-SHOWN
            # pick, not a named place; answer about it instead of starting a new search.
            slug = state.get("last_pick")
            if slug:
                try:
                    from src.services.finder.restaurant_detail import get_restaurant
                    doc = await get_restaurant(slug)
                except Exception:  # noqa: BLE001
                    doc = None
        res = RankResult(pick=doc, no_match=(doc is None))
        async for ev in stream_voice(res, turn.intent, turn.language, hint, place_query=turn.place_query):
            yield ev
        yield sse_event("done", {})
        return

    # ------------------------------------------------------------------
    # Branch 1b: clarify — vague planning opener, ask & narrow before any card
    # ------------------------------------------------------------------
    if turn.turn_type == "clarify" and turn.clarify:
        # remember the partial request (occasion/vibe + any named location) so the
        # diner's answer continues it instead of starting over
        anc = await _anchor_with_continuity(turn, gps, state, ctx_area, ip_coords)
        await save_state(db, session_id, device_id, intent=turn.intent.__dict__,
                         anchor=(anc.__dict__ if anc else (state.get("anchor") or {})), add_shown=[])
        q = turn.clarify.get("question") or "Tell me a bit more — which area, and what's the vibe?"
        chips = [c for c in (turn.clarify.get("chips") or []) if isinstance(c, str)][:5]
        yield sse_event("token", {"text": q})
        if chips:
            yield sse_event("chips", {"chips": [{"label": c, "value": c} for c in chips]})
        yield sse_event("done", {})
        return

    # ------------------------------------------------------------------
    # Branch 1c: explain — "why this?" about the just-shown pick
    # ------------------------------------------------------------------
    if turn.turn_type == "explain":
        slug = state.get("last_pick")
        doc = None
        if slug:
            try:
                from src.services.finder.restaurant_detail import get_restaurant
                doc = await get_restaurant(slug)
            except Exception:  # noqa: BLE001
                doc = None
        if doc is None:
            yield sse_event("token", {"text": "I haven't shown you a spot yet — tell me what you're in the mood for and I'll pick one."})
            yield sse_event("done", {})
            return
        prior = _intent_from_state(state)
        res = RankResult(pick=doc, no_match=False)
        async for ev in stream_voice(res, prior, turn.language, hint, explain=True):
            yield ev
        yield sse_event("done", {})
        return

    # ------------------------------------------------------------------
    # Branch 2: chit-chat
    # ------------------------------------------------------------------
    if turn.turn_type == "chit_chat":
        res = RankResult(no_match=True, reason="chat")
        async for ev in stream_voice(res, turn.intent, turn.language, hint):
            yield ev
        yield sse_event("done", {})
        return

    # ------------------------------------------------------------------
    # Branch 2b: taste-confirm — on a pure-discovery search, ASK about the diner's usual
    # before applying it (taste is a soft memory, never silently forced). Once per session.
    # ------------------------------------------------------------------
    _discovery = not (turn.intent.categories or turn.intent.occasion or turn.intent.ambience
                      or turn.intent.mood or turn.intent.audience)
    if turn.turn_type == "new_search" and _discovery and not state.get("taste_asked"):
        prefs = await _taste_prefs(device_id)
        if prefs:
            top = prefs[0]
            anc = await _anchor_with_continuity(turn, gps, state, ctx_area, ip_coords)
            await save_state(db, session_id, device_id, intent=turn.intent.__dict__,
                             anchor=(anc.__dict__ if anc else (state.get("anchor") or {})),
                             add_shown=[], taste_asked=True)
            yield sse_event("token", {"text": (
                f"You usually go for {top} — want me to lean that way today, or shall I "
                f"surprise you with something different?")})
            yield sse_event("chips", {"chips": [
                {"label": f"yes, {top}", "value": top},
                {"label": "surprise me", "value": "surprise me with something different"},
            ]})
            yield sse_event("done", {})
            return

    # ------------------------------------------------------------------
    # Branch 3: search (new_search / refine / more / widen)
    # ------------------------------------------------------------------
    anchor = await _anchor_with_continuity(turn, gps, state, ctx_area, ip_coords)

    if anchor is None:
        # No GPS + no named area — REMEMBER the craving so it survives the area answer
        # (else the next turn re-asks it and the flow loops), then ask WHERE. Offer a
        # Near-me retry first, then the diner's saved/known area, then top areas.
        await save_state(db, session_id, device_id, intent=turn.intent.__dict__,
                         anchor=(state.get("anchor") or {}), add_shown=[])
        yield sse_event("token", {"text": "Which area are you in? Tap one or type it."})
        chips = [{"label": "Near me", "value": "near me"}] + [
            {"label": a.title(), "value": a} for a in await _ask_area_chips(state, ctx_area)]
        yield sse_event("chips", {"chips": chips})
        yield sse_event("done", {})
        return

    yield sse_event("status", {"state": "searching"})

    shown = set((s or "").lower() for s in (state.get("shown") or []))

    # Station-by-station expansion: start ~0m and widen the gate gradually so the
    # NEAREST fitting place surfaces first; only grow when nothing good is closer.
    # 'widen' jumps straight to the full area. A vibe/occasion search keeps widening a
    # ring until the pick is a genuine vibe match (so 'livelier' finds an actually-lively
    # spot nearby instead of just the closest place) — always capped at the area's max,
    # so it never leaves the diner's locale.
    from src.services.finder.engine.rank import vibe_score, _dish_score
    rings = [anchor.max_radius_km] if turn.turn_type == "widen" else _rings(anchor.max_radius_km)
    vibe_led = bool(turn.intent.ambience or turn.intent.mood or turn.intent.occasion
                    or turn.intent.audience)
    # A named DISH ('pav bhaji') keeps widening until the HERO actually serves it — a tight
    # ring is full of same-bucket street-food places (the broad grounding) and would stop
    # before reaching the specialist 0.5km out. Mirrors the vibe-led widening.
    dish_led = bool([d for d in (turn.intent.dish_terms or []) if d])

    # We want a FULL SLATE — the nearest pick PLUS enough alternatives to fill the rail
    # (>=5 options). So keep widening the ring until the slate is full AND (for a vibe
    # search) the pick is a genuine vibe match AND (for a dish search) the pick actually
    # serves that dish — not just until the first full slate of same-bucket non-matches.
    _SLATE_MIN_ALTS = 4                       # pick + 4 alternatives = 5 options
    result = RankResult(no_match=True)
    for r in rings:
        cands = await retrieve(db, anchor, turn.intent, r)
        res = rank(cands, turn.intent, shown)
        if res.no_match:
            continue
        res.radius_used = r
        result = res                          # always keep the widest non-empty slate so far
        enough = len(res.alternatives or []) >= _SLATE_MIN_ALTS
        good_vibe = (not vibe_led) or vibe_score(res.pick, turn.intent) >= 0.5
        good_dish = (not dish_led) or _dish_score(res.pick, turn.intent) > 0
        if enough and good_vibe and good_dish:
            break                             # full slate + a real vibe/dish match — done

    # For a THERE search the ranking distance is from the searched AREA — but the diner
    # is NOT standing there, so DISPLAY the honest travel distance from their real GPS
    # (so the card/voice never claim a place across town is 'a 6-min walk away').
    if anchor.mode == "there" and gps_present and result.pick:
        for d in [result.pick] + (result.alternatives or []):
            coords = (d.get("geo") or {}).get("coordinates")
            if coords and len(coords) == 2:
                d["distanceKm"] = round(_haversine_km(gps_lat, gps_lng, coords[1], coords[0]), 1)

    # Heartbeat before LLM cold start so the client doesn't see a silent gap
    yield sse_event("status", {"state": "generating"})

    # Stream voice tokens / card / chips (anchor lets the voice frame 'in <area>' vs 'near you')
    async for ev in stream_voice(result, turn.intent, turn.language, hint, anchor=anchor):
        yield ev

    # Persist state (best-effort — failures are logged in save_state)
    # key shown-history on finderSlug (the doc's stable identity; `slug` is absent on
    # the raw doc) so repeated asks exclude what was already shown
    add_shown = []
    if result.pick:
        slug = result.pick.get("finderSlug") or result.pick.get("slug")
        if slug:
            add_shown.append(slug)
    for alt in (result.alternatives or []):
        if alt:
            s = alt.get("finderSlug") or alt.get("slug")
            if s:
                add_shown.append(s)

    await save_state(
        db, session_id, device_id,
        intent=turn.intent.__dict__,
        anchor=anchor.__dict__,
        add_shown=add_shown,
        last_pick=(add_shown[0] if add_shown else None),   # the pick's slug — for "why this"
    )

    # Observe taste memory (best-effort)
    await observe_memory(device_id, turn.intent, getattr(anchor, "label", None))

    yield sse_event("done", {})


_top_areas_cache = None


async def _top_areas(limit: int = 5) -> list[str]:
    """The catalog's highest-coverage areas, derived from the data (NOT hardcoded).
    Cached module-level. Best-effort: [] on failure."""
    global _top_areas_cache
    if _top_areas_cache is None:
        try:
            from src.services.finder.coverage import _db
            cur = _db().finderrestaurants.aggregate([
                # exclude empty / the "Unknown" null-placeholder (data hygiene, not geo hardcoding)
                {"$match": {"area": {"$type": "string", "$nin": ["", "Unknown"]}}},
                {"$group": {"_id": "$area", "n": {"$sum": 1}}},
                {"$sort": {"n": -1}},
                {"$limit": 12},
            ])
            _top_areas_cache = [r["_id"] async for r in cur if r.get("_id")]
        except Exception:  # noqa: BLE001
            _top_areas_cache = []
    return _top_areas_cache[:limit]


async def _ask_area_chips(state, ctx_area=None) -> list[str]:
    """Up to 5 area suggestions: the diner's saved/recent area first (most useful), then
    the catalog's actual top-coverage areas (data-derived, never a hardcoded city list)."""
    recent = (state.get("anchor") or {}).get("label") or ctx_area
    base = await _top_areas(5)
    rl = (recent or "").strip().lower()
    return ([recent] if recent else []) + [a for a in base if a.strip().lower() != rl][:5]
