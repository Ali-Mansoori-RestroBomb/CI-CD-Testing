"""Mood suggestions route — POST /brain/mood."""

from __future__ import annotations

import time
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, model_validator

from src.orchestrator.mood import get_mood_suggestions
from src.services.audit_log import log_brain_action

router = APIRouter()


class MoodRequest(BaseModel):
    restaurant_id: str = Field(..., description="Restaurant ID (MongoDB ObjectId string)")
    mood_key_or_text: str = Field(..., description="PRD mood key (e.g. celebratory) or custom text")
    dietary: list[str] = Field(default_factory=list, description="Dietary filters: veg, jain, vegan")
    customer_phone_hash: str | None = Field(None, description="Optional for personalization (Growth+)")

    @model_validator(mode="before")
    @classmethod
    def coerce_dietary_from_preference(cls, data):
        if isinstance(data, dict):
            dietary = data.get("dietary")
            pref = data.get("dietaryPreference") or data.get("dietary_preference")
            if not dietary and pref:
                data = {**data, "dietary": [pref] if isinstance(pref, str) else pref or []}
        return data


class MoodSuggestion(BaseModel):
    menuItemId: str
    name: str
    price: float
    reason: str
    imageUrl: str | None = None
    score: float | None = None


class MoodResponse(BaseModel):
    suggestions: list[MoodSuggestion]
    personalized: bool = False


@router.post("/brain/mood", response_model=MoodResponse)
async def mood_suggestions(req: MoodRequest) -> MoodResponse:
    """Get mood-based menu suggestions. Deterministic-first with optional personalization."""
    start = time.perf_counter()
    try:
        suggestions, personalized = await get_mood_suggestions(
            restaurant_id=req.restaurant_id,
            mood_key_or_text=req.mood_key_or_text,
            dietary=req.dietary or None,
            customer_phone_hash=req.customer_phone_hash,
            plan_tier="growth",
        )
        latency_ms = int((time.perf_counter() - start) * 1000)

        # Convert to response format (menuItemId for Node.js/PWA compatibility)
        out = [
            MoodSuggestion(
                menuItemId=s["item_id"],
                name=s["name"],
                price=s["price"],
                reason=s["reason"],
                imageUrl=s.get("imageUrl"),
                score=s.get("score"),
            )
            for s in suggestions
        ]

        await log_brain_action(
            req.restaurant_id,
            "mood",
            pipeline="orchestrator",
            latency_ms=latency_ms,
            deterministic=True,
            metadata={"mood": req.mood_key_or_text[:50], "count": len(out)},
        )

        return MoodResponse(suggestions=out, personalized=personalized)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
