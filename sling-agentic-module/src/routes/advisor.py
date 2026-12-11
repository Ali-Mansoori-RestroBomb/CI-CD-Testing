from typing import Any

from fastapi import APIRouter, Query

from src.orchestrator.advisor import compute_advisor
from src.services.report_cache import cached_report

router = APIRouter()
_TTL_SECONDS = 24 * 3600


@router.get("/brain/advisor/{restaurant_id}")
async def advisor_route(restaurant_id: str, refresh: bool = Query(False)) -> dict[str, Any]:
    return await cached_report(
        restaurant_id, "advisor", _TTL_SECONDS,
        lambda: compute_advisor(restaurant_id), refresh,
    )
