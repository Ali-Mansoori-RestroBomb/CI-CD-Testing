"""Staff insights route."""

from __future__ import annotations

from fastapi import APIRouter

from src.orchestrator.staff_insights import get_staff_insights

router = APIRouter()


@router.get("/brain/staff/insights/{restaurant_id}")
async def staff_insights_route(restaurant_id: str):
    data = await get_staff_insights(restaurant_id)
    return data
