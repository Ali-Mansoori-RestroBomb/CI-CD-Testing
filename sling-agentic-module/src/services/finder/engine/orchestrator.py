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

log = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Module-level indirections — tests monkeypatch these names directly.
# ---------------------------------------------------------------------------

def _grounding() -> list:
    """Return food-category grounding list (best-effort; empty on failure)."""
    import asyncio as _a
    from src.services.finder.intent_grounding import food_categories
    from src.services.finder.coverage import _db
    try:
        return _a.run(food_categories(_db()))
    except Exception:
        return []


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


async def observe_memory(dev, intent) -> None:
    try:
        from src.services.finder import taste
        await taste.observe(dev, _intent_as_query(intent))
    except Exception:
        pass


def _intent_as_query(intent):
    from src.models.finder import StructuredQuery
    return StructuredQuery(raw="", cuisine_tokens=list(intent.categories or []))


# ---------------------------------------------------------------------------
# Progressive radius expansion multipliers (applied to start_radius_km)
# ---------------------------------------------------------------------------
_EXPAND = [1.0, 2.0, 3.5, 1.0]


# ---------------------------------------------------------------------------
# Internal helper — yield plain dicts so callers/tests can do e["event"]
# ---------------------------------------------------------------------------
def _ev(event_type: str, data: dict) -> dict:
    return {"event": event_type, "data": data}


# ---------------------------------------------------------------------------
# Main entrypoint
# ---------------------------------------------------------------------------
async def run_turn(message, history, ctx, device_id, session_id):
    """Async generator of plain-dict SSE events. One concierge turn end-to-end."""
    yield _ev("status", {"state": "thinking"})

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

    turn = understand_turn(message, state, gps_present, hint, _grounding())

    # ------------------------------------------------------------------
    # Branch 1: named-place question
    # ------------------------------------------------------------------
    if turn.turn_type == "place_question" and turn.place_query:
        doc = await resolve_venue(db, turn.place_query.get("name") or "")
        res = RankResult(pick=doc, no_match=(doc is None))
        async for ev in stream_voice(res, turn.intent, turn.language, hint):
            yield ev
        yield _ev("done", {})
        return

    # ------------------------------------------------------------------
    # Branch 2: chit-chat
    # ------------------------------------------------------------------
    if turn.turn_type == "chit_chat":
        res = RankResult(no_match=True, reason="chat")
        async for ev in stream_voice(res, turn.intent, turn.language, hint):
            yield ev
        yield _ev("done", {})
        return

    # ------------------------------------------------------------------
    # Branch 3: search (new_search / refine / more / widen)
    # ------------------------------------------------------------------
    anchor = await resolve_anchor(turn.location, gps)

    if anchor is None:
        # No GPS + no named area — ask the diner
        yield _ev("token", {"text": "Which area are you in? Tap one or type it."})
        yield _ev("chips", {"chips": [
            {"label": a.title(), "value": a}
            for a in _ask_area_chips(state)
        ]})
        yield _ev("done", {})
        return

    yield _ev("status", {"state": "searching"})

    shown = set((s or "").lower() for s in (state.get("shown") or []))

    # For widen, jump straight to max radius; otherwise expand progressively
    if turn.turn_type == "widen":
        radius_km = anchor.max_radius_km
        expand_mults = [1.0]
    else:
        radius_km = anchor.start_radius_km
        expand_mults = _EXPAND

    result = RankResult(no_match=True)
    for mult in expand_mults:
        r = min(radius_km * mult, anchor.max_radius_km)
        cands = await retrieve(db, anchor, turn.intent, r)
        result = rank(cands, turn.intent, shown)
        if not result.no_match:
            result.radius_used = r
            break

    # Stream voice tokens / card / chips
    async for ev in stream_voice(result, turn.intent, turn.language, hint):
        yield ev

    # Persist state (best-effort — failures are logged in save_state)
    add_shown = []
    if result.pick:
        slug = result.pick.get("slug")
        if slug:
            add_shown.append(slug)
    for alt in (result.alternatives or []):
        if alt:
            s = alt.get("slug")
            if s:
                add_shown.append(s)

    await save_state(
        db, session_id, device_id,
        intent=turn.intent.__dict__,
        anchor=anchor.__dict__,
        add_shown=add_shown,
    )

    # Observe taste memory (best-effort)
    await observe_memory(device_id, turn.intent)

    yield _ev("done", {})


def _ask_area_chips(state) -> list[str]:
    """Return up to 6 area suggestions: recent area first, then common Mumbai areas."""
    recent = (state.get("anchor") or {}).get("label")
    base = ["bandra", "andheri", "borivali", "powai", "lower parel"]
    return ([recent] if recent else []) + [a for a in base if a != recent]
