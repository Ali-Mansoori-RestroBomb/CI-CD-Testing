"""Customer identify route — POST /brain/customer/identify."""

from __future__ import annotations

import time

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from src.orchestrator.customer import identify_customer
from src.services.audit_log import log_brain_action

router = APIRouter()


class IdentifyRequest(BaseModel):
    restaurant_id: str = Field(..., description="Restaurant ID (MongoDB ObjectId string)")
    phone_hash: str = Field(..., description="SHA-256 hash of normalized phone (per-restaurant)")
    name: str | None = Field(None, description="Customer name")


class IdentifyResponse(BaseModel):
    customer_profile_id: str | None
    segment: str
    visit_count: int
    welcome_message: str | None = None
    favorites: list[str] = Field(default_factory=list)
    suggestions: list[str] = Field(default_factory=list)


@router.post("/brain/customer/identify", response_model=IdentifyResponse)
async def identify(req: IdentifyRequest) -> IdentifyResponse:
    """Identify customer: upsert profile, load memories, return segment and suggestions."""
    start = time.perf_counter()
    try:
        result = await identify_customer(
            restaurant_id=req.restaurant_id,
            phone_hash=req.phone_hash,
            name=req.name,
            plan_tier="growth",
        )
        latency_ms = int((time.perf_counter() - start) * 1000)

        await log_brain_action(
            req.restaurant_id,
            "identify",
            pipeline="orchestrator",
            latency_ms=latency_ms,
            deterministic=True,
            metadata={"segment": result.get("segment"), "visit_count": result.get("visit_count", 0)},
        )

        return IdentifyResponse(
            customer_profile_id=result.get("customer_profile_id"),
            segment=result.get("segment", "new"),
            visit_count=result.get("visit_count", 0),
            welcome_message=result.get("welcome_message"),
            favorites=result.get("favorites", []),
            suggestions=result.get("suggestions", []),
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
