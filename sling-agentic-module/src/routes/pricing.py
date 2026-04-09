"""Pricing suggestions route."""

from __future__ import annotations

from fastapi import APIRouter

from src.orchestrator.pricing_suggestions import get_pricing_suggestions

router = APIRouter()


@router.get("/brain/pricing/suggestions/{restaurant_id}")
async def pricing_suggestions_route(restaurant_id: str):
    data = await get_pricing_suggestions(restaurant_id)
    return data
