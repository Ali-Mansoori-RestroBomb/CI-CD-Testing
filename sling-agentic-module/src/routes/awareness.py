"""Operating profile routes — POST /brain/awareness/profile/generate, GET /brain/awareness/profile/{restaurant_id}."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, Field

from src.awareness.profile import compute_profile, save_profile, get_profile
from src.awareness.live_state import compute_live_state

router = APIRouter()


class GenerateProfileRequest(BaseModel):
    restaurant_id: str = Field(..., description="Restaurant ID")


@router.post("/brain/awareness/profile/generate")
async def generate_profile_route(req: GenerateProfileRequest) -> dict[str, Any]:
    """Compute the operating profile, persist it, and return it."""
    profile = await compute_profile(req.restaurant_id)
    await save_profile(req.restaurant_id, profile)
    return profile


@router.get("/brain/awareness/profile/{restaurant_id}")
async def get_profile_route(restaurant_id: str) -> dict[str, Any]:
    """Read the persisted operating profile, or {"profile": null} if none exists."""
    profile = await get_profile(restaurant_id)
    return profile if profile else {"profile": None}


@router.get("/brain/awareness/live/{restaurant_id}")
async def get_live_route(restaurant_id: str) -> dict[str, Any]:
    """Compute the live-state snapshot for a restaurant, interpreted through its operating profile."""
    return await compute_live_state(restaurant_id)
