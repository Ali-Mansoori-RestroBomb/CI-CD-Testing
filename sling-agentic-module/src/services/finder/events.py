"""Phase D1 — write behavioural events to Supabase finder_events.

Best-effort, fire-and-forget on the client side; the route offloads the
synchronous Supabase insert via asyncio.to_thread so it never blocks the loop.
Reuses a singleton service-role client.
"""
import os

_sb = None


def _client():
    global _sb
    if _sb is None:
        from src.config.settings import settings
        url = settings.supabase_url
        key = settings.supabase_service_key
        if not (url and key):
            return None
        from supabase import create_client
        _sb = create_client(url, key)
    return _sb


def record_events_sync(rows: list[dict]) -> int:
    """Bulk-insert event rows. Returns count written (0 on any failure —
    analytics must never break the request)."""
    sb = _client()
    if sb is None or not rows:
        return 0
    try:
        sb.table("finder_events").insert(rows).execute()
        return len(rows)
    except Exception:
        return 0


def emit_miss(event_type: str, query: str | None = None, props: dict | None = None,
              session_id: str | None = None) -> None:
    """Fire-and-forget miss signal (parse_fallback etc.) from SYNC code paths —
    a daemon thread so the hot path never waits on Supabase. The miss-mining
    flywheel (tools/mine_misses.py) turns these into eval cases, not regexes."""
    import threading
    from datetime import datetime, timezone

    row = {
        "device_id": None, "session_id": session_id, "viewer_id": None,
        "event_type": event_type, "restaurant_id": None, "poll_id": None,
        "area": None, "cuisines": None,
        "query": (query or "")[:200] or None,
        "result_position": None, "props": props or {}, "source": "server",
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    # Route to whichever backend the flag selects. Both writers are sync (this
    # runs on a daemon thread off the hot path), so we can't await motor here —
    # the mongo path uses analytics_store's pymongo singleton.
    from src.services.finder import analytics_store
    if analytics_store.store_backend() == "mongo":
        target = analytics_store.record_events_mongo_sync
    else:
        target = record_events_sync
    try:
        threading.Thread(target=target, args=([row],), daemon=True).start()
    except Exception:
        pass
