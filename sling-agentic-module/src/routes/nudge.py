"""Customer nudge and reorder suggestion routes."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from src.orchestrator.customer_nudge import generate_nudge, generate_reorder

router = APIRouter()


class NudgeRequest(BaseModel):
    restaurant_id: str
    customer_phone_hash: str | None = None
    cart_items: list[dict] = []
    trigger: str = "idle"  # idle | first_add | pre_checkout | post_order


@router.post("/brain/nudge")
async def nudge_route(req: NudgeRequest):
    result = await generate_nudge(
        req.restaurant_id,
        customer_phone_hash=req.customer_phone_hash,
        cart_items=req.cart_items,
        trigger=req.trigger,
    )
    return result


class ReorderRequest(BaseModel):
    restaurant_id: str
    customer_phone_hash: str


@router.post("/brain/reorder")
async def reorder_route(req: ReorderRequest):
    result = await generate_reorder(req.restaurant_id, req.customer_phone_hash)
    return result
