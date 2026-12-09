"""Customer identify route — POST /brain/customer/identify, POST /brain/customer/update-memory."""

from __future__ import annotations

import time

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from src.orchestrator.customer import apply_order_to_memory, identify_customer
from src.services.audit_log import log_brain_action

router = APIRouter()


class IdentifyRequest(BaseModel):
    restaurant_id: str = Field(..., description="Restaurant ID (MongoDB ObjectId string)")
    phone_hash: str = Field(..., description="SHA-256 hash of normalized phone (per-restaurant)")
    name: str | None = Field(None, description="Customer name")
    restaurant_name: str | None = Field(None, description="Venue name for greetings")
    plan_tier: str | None = Field(None, description="Restaurant plan tier for greeting copy gating")


class IdentifyResponse(BaseModel):
    customer_profile_id: str | None
    segment: str
    visit_count: int
    welcome_message: str | None = None
    favorites: list[str] = Field(default_factory=list)
    suggestions: list[str] = Field(default_factory=list)
    greeting: str | None = None
    subtext: str | None = None
    last_order_items: list[dict] = Field(default_factory=list)
    preferred_mood: str | None = None
    is_returning_customer: bool = False


class UpdateMemoryRequest(BaseModel):
    restaurant_id: str
    phone_hash: str
    name: str = ""
    order_items: list[dict] = Field(default_factory=list)
    preferred_mood: str | None = None


@router.post("/brain/customer/identify", response_model=IdentifyResponse)
async def identify(req: IdentifyRequest) -> IdentifyResponse:
    """Identify customer: upsert profile, load memories, return segment and suggestions."""
    start = time.perf_counter()
    try:
        result = await identify_customer(
            restaurant_id=req.restaurant_id,
            phone_hash=req.phone_hash,
            name=req.name,
            plan_tier=req.plan_tier or "growth",
            restaurant_name=req.restaurant_name or "",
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
            greeting=result.get("greeting"),
            subtext=result.get("subtext"),
            last_order_items=result.get("last_order_items") or [],
            preferred_mood=result.get("preferred_mood"),
            is_returning_customer=bool(result.get("is_returning_customer")),
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/brain/customer/update-memory")
async def update_memory(req: UpdateMemoryRequest) -> dict:
    """Upsert last order / favorites / mood after order completes (does not bump visit_count)."""
    ok = await apply_order_to_memory(
        req.restaurant_id,
        req.phone_hash,
        req.name or None,
        req.order_items,
        preferred_mood=req.preferred_mood,
    )
    await log_brain_action(
        req.restaurant_id,
        "customer_update_memory",
        pipeline="orchestrator",
        deterministic=True,
        metadata={"ok": ok},
    )
    return {"ok": ok}
