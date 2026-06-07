"""DPDP retention (storage limitation): delete finder PII rows older than
RETENTION_DAYS (default 90). Idempotent — safe to run repeatedly (e.g. daily
cron). Fallback for when Supabase pg_cron isn't enabled.

Usage:
  python -m scripts.purge_finder_pii

Env:
  SUPABASE_URL          — Supabase project URL
  SUPABASE_SERVICE_KEY  — service-role key (same as feedback.py / events.py)
  FINDER_RETENTION_DAYS — override retention window (default: 90)
"""
import os
from datetime import datetime, timezone, timedelta

RETENTION_DAYS = int(os.environ.get("FINDER_RETENTION_DAYS", "90"))

# All tables that hold raw PII (device_id / query text / session linkage).
# Column confirmed from migrations: 00017_finder_events.sql,
# 00008_finder_feedback_events.sql, 00010_finder_recommendation_log.sql.
PII_TABLES = [
    "finder_events",
    "finder_feedback_events",
    "finder_recommendation_log",
]
TS_COLUMN = "created_at"


def cutoff_iso(now=None, days: int = RETENTION_DAYS) -> str:
    """Return ISO-8601 timestamp for (now - days) in UTC.

    Args:
        now: reference datetime (UTC-aware); defaults to datetime.now(utc).
        days: retention window in days; defaults to RETENTION_DAYS.

    Returns:
        ISO-8601 string, e.g. '2026-03-04T03:17:00+00:00'.
    """
    if now is None:
        now = datetime.now(timezone.utc)
    return (now - timedelta(days=days)).isoformat()


def purge(sb, now=None) -> dict:
    """Delete rows older than the cutoff from each PII table.

    Args:
        sb: Supabase client (supabase-py).
        now: override reference time (UTC-aware datetime); defaults to utc now.

    Returns:
        dict mapping table name → deleted row count (int) or 'error: <msg>'
        string. Best-effort per table — one table failing does not abort others.
    """
    cut = cutoff_iso(now=now)
    results = {}
    for t in PII_TABLES:
        try:
            res = sb.table(t).delete().lt(TS_COLUMN, cut).execute()
            results[t] = (
                len(res.data)
                if getattr(res, "data", None) is not None
                else "ok"
            )
        except Exception as e:  # noqa: BLE001
            results[t] = f"error: {e}"
    return results


def main() -> None:
    """Entry point: load the service-role Supabase client and run purge()."""
    try:
        from dotenv import load_dotenv
        load_dotenv()
    except ImportError:
        pass

    from src.services.finder.feedback import _sb  # reuse service-role client

    results = purge(_sb())
    total = sum(v for v in results.values() if isinstance(v, int))
    print(f"finder PII purge (cutoff: -{RETENTION_DAYS}d): {results}")
    print(f"total rows deleted: {total}")


if __name__ == "__main__":
    main()
