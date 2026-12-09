"""Brain stats route — usage statistics for system health."""

from __future__ import annotations

from fastapi import APIRouter

from src.orchestrator.brain_stats import get_brain_stats

router = APIRouter()


@router.get("/brain/stats/{restaurant_id}")
async def stats_route(restaurant_id: str):
    data = await get_brain_stats(restaurant_id)
    return data
