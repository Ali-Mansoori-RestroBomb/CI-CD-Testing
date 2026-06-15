"""Admin-only finder insights services — read the finder_fn_* aggregation
functions (Supabase RPC). Mirrors admin.py's safe-degrade pattern: a missing
function or DB error returns an empty/{error} default, never raises, so the
dashboard stays up."""
from src.services.finder.admin import _sb  # reuse the cached service-role client


def _rpc(fn: str, days: int):
    try:
        res = _sb().rpc(fn, {"days": days}).execute()
        return res.data if res.data is not None else {}
    except Exception as e:  # noqa: BLE001
        return {"error": str(e)}


def view_count(days: int = 30) -> int:
    """restaurant_viewed events over the window — top of the visit funnel."""
    from datetime import datetime, timezone, timedelta
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    try:
        res = (_sb().table("finder_events").select("id", count="exact")
               .eq("event_type", "restaurant_viewed").gte("created_at", since).execute())
        return res.count or 0
    except Exception:
        return 0


async def overview(days: int = 30):
    from src.services.finder import analytics_store
    if analytics_store.store_backend() == "supabase":
        return _rpc("finder_fn_overview", days)   # legacy path behind the flag
    return await analytics_store.overview_agg(days)

def demand_gap(days: int = 30):        return _rpc("finder_fn_demand_gap", days)
def restaurant_demand(days: int = 30): return _rpc("finder_fn_restaurant_demand", days)
def search_intel(days: int = 30):      return _rpc("finder_fn_search_intel", days)
def concierge_group(days: int = 30):   return _rpc("finder_fn_concierge_group", days)
