"""Pricing suggestions route."""

from __future__ import annotations

from fastapi import APIRouter, Query

from src.orchestrator.pricing_suggestions import get_pricing_suggestions
from src.services.report_cache import cached_report

router = APIRouter()

# Pricing analysis reads 30 days of orders — hourly freshness is meaningless,
# and the uncached GET cost ~12s (a live LLM call on every page view).
_TTL_SECONDS = 6 * 3600


@router.get("/brain/pricing/suggestions/{restaurant_id}")
async def pricing_suggestions_route(
    restaurant_id: str,
    refresh: bool = Query(False, description="Bypass the cache and regenerate"),
):
    return await cached_report(
        restaurant_id, "pricing_suggestions", _TTL_SECONDS,
        lambda: get_pricing_suggestions(restaurant_id), refresh,
    )
