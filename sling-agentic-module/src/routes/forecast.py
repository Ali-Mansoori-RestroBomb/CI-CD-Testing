"""Revenue forecast route."""

from __future__ import annotations

from fastapi import APIRouter, Query

from src.orchestrator.revenue_forecast import get_revenue_forecast

router = APIRouter()


@router.get("/brain/forecast/{restaurant_id}")
async def forecast_route(restaurant_id: str, days: int = Query(7, ge=1, le=30)):
    data = await get_revenue_forecast(restaurant_id, days)
    return data
