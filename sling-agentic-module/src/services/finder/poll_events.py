"""Poll demand events -> finder_events (so the rollup can attribute poll
activity to restaurants). The group/poll STATE lives in Mongo; these are the
analytics rows. Fire-and-forget; never raises."""
from datetime import datetime, timezone


def _now():
    return datetime.now(timezone.utc).isoformat()


def _row(event_type, *, code, slug, viewer_id=None, session_id=None, props=None):
    return {
        "device_id": None, "session_id": session_id, "viewer_id": viewer_id,
        "event_type": event_type, "restaurant_id": slug, "poll_id": code,
        "area": None, "cuisines": None, "query": None, "result_position": None,
        "props": props or {}, "source": "group", "created_at": _now(),
    }


def build_poll_vote_row(*, code, slug, viewer_id=None, session_id=None):
    return _row("poll_vote", code=code, slug=slug, viewer_id=viewer_id, session_id=session_id)


def build_poll_won_row(*, code, winner_slug, total_votes, margin, losing,
                       viewer_id=None, session_id=None):
    return _row("poll_won", code=code, slug=winner_slug, viewer_id=viewer_id,
                session_id=session_id,
                props={"total_votes": total_votes, "margin": margin, "losing": losing})


def build_poll_option_impression_rows(*, code, slugs):
    return [_row("poll_option_impression", code=code, slug=s) for s in (slugs or []) if s]


async def emit_poll_events(rows):
    if not rows:
        return
    # Route through analytics_store so these land in whichever backend the flag
    # selects (Mongo by default). record_events() normalizes the snake_case rows
    # above to camelCase and, under supabase, falls back to record_events_sync.
    from src.services.finder import analytics_store
    try:
        await analytics_store.record_events(rows)
    except Exception:
        pass
