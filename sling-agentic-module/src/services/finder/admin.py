"""Admin-only services for the Restaurant Finder module."""

# ── KPI summary ──────────────────────────────────────────────────

import os as _os
from supabase import create_client as _sb_create_client

_sb_client = None


def _sb():
    global _sb_client
    if _sb_client is None:
        url = _os.environ.get("SUPABASE_URL")
        key = _os.environ.get("SUPABASE_SERVICE_KEY")
        if not (url and key):
            raise RuntimeError("SUPABASE_URL / SUPABASE_SERVICE_KEY missing")
        _sb_client = _sb_create_client(url, key)
    return _sb_client


async def kpi_summary() -> dict:
    """Return the 5 PRD §14 KPI metrics in one object.

    When the analytics backend is Mongo, computes the KPIs from the Mongo
    feedback/reclog collections. Otherwise reads from finder_kpi_* SQL views
    in Supabase. Cheap to call; views are just SELECT aggregates. Wrap in
    try/except so a missing view doesn't take down the admin dashboard.
    """
    from src.services.finder import analytics_store
    if analytics_store.store_backend() == "mongo":
        return await analytics_store.kpi_summary_agg()

    sb = _sb()

    def _safe(view_name, default):
        try:
            res = sb.from_(view_name).select("*").execute()
            return res.data[0] if res.data else default
        except Exception as e:
            return {**default, "error": str(e)}

    fr = _safe("finder_kpi_feedback_rate_90d",
               {"feedback_rate_90d": 0, "tagged_visits": 0, "recommended_visits": 0})
    sr = _safe("finder_kpi_share_rate_90d",
               {"share_rate_90d": 0, "shared_picks": 0, "total_picks": 0})
    pol = _safe("finder_kpi_tag_polarity",
                {"negative": 0, "positive_or_neutral": 0, "total": 0})
    ret = _safe("finder_kpi_returns_90d", {"confirmed_returns_90d": 0})

    polarity_ratio = (
        pol["positive_or_neutral"] / pol["total"] if pol.get("total") else 0
    )

    return {
        "feedback_rate_90d": float(fr.get("feedback_rate_90d", 0)),
        "share_rate_90d": float(sr.get("share_rate_90d", 0)),
        "tag_polarity_ratio": float(polarity_ratio),
        "confirmed_returns_90d": int(ret.get("confirmed_returns_90d", 0)),
        "restaurant_demand_pull": 0,  # manually logged by ops; placeholder
        "raw": {
            "feedback_rate": fr,
            "share_rate": sr,
            "polarity": pol,
            "returns": ret,
        },
    }
