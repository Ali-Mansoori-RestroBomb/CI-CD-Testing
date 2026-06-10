"""Staff insights route."""

from __future__ import annotations

from fastapi import APIRouter, Query

from src.orchestrator.staff_insights import get_staff_insights
from src.services.report_cache import cached_report

router = APIRouter()

# Staff analysis is a periodic report (live LLM call per uncached view).
_TTL_SECONDS = 6 * 3600


@router.get("/brain/staff/insights/{restaurant_id}")
async def staff_insights_route(
    restaurant_id: str,
    refresh: bool = Query(False, description="Bypass the cache and regenerate"),
):
    return await cached_report(
        restaurant_id, "staff_insights", _TTL_SECONDS,
        lambda: get_staff_insights(restaurant_id), refresh,
    )
