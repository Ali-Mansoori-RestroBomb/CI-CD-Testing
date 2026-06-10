"""Idempotent weekly rollup for restaurant_weekly_stats.

previous_ist_week_start() returns the Monday of the last COMPLETE Mon-Sun
window in Asia/Kolkata time.  run_weekly_rollup() calls the SQL function
finder_fn_weekly_rollup via the service-role Supabase client.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, date
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")


def previous_ist_week_start(now: datetime | None = None) -> date:
    """Return the Monday that begins the last *complete* IST week.

    Examples:
        Wed 2026-06-10 IST  →  2026-06-01  (the week Mon 01 – Sun 07 is done)
        Mon 2026-06-08 IST  →  2026-06-01  (the current week has just started)
    """
    now = (now or datetime.now(IST)).astimezone(IST)
    this_monday = (now - timedelta(days=now.weekday())).date()
    return this_monday - timedelta(days=7)


async def run_weekly_rollup(week_start: date | None = None) -> dict:
    """Call finder_fn_weekly_rollup(<week_start>) via RPC.

    Uses the service-role Supabase client from src.services.finder.admin
    (same lazy singleton used by kpi_summary / admin endpoints).
    The synchronous supabase-py call is offloaded via asyncio.to_thread so
    this coroutine never blocks the event loop.
    """
    ws = week_start or previous_ist_week_start()

    from src.services.finder.admin import _sb  # service-role singleton

    def _call() -> None:
        _sb().rpc(
            "finder_fn_weekly_rollup",
            {"p_week_start": ws.isoformat()},
        ).execute()

    await asyncio.to_thread(_call)
    return {"week_start": ws.isoformat(), "ok": True}
