"""Kitchen brain routes — bottlenecks and order sequencing."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from src.orchestrator.kitchen import get_bottlenecks, sequence_orders

router = APIRouter()


@router.get("/brain/kitchen/bottlenecks/{restaurant_id}")
async def bottlenecks_route(restaurant_id: str):
    data = await get_bottlenecks(restaurant_id)
    return data


class SequenceRequest(BaseModel):
    restaurant_id: str
    order_ids: list[str] = []


@router.post("/brain/kitchen/sequence")
async def sequence_route(req: SequenceRequest):
    result = await sequence_orders(req.restaurant_id, req.order_ids)
    return result
