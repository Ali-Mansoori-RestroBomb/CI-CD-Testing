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
