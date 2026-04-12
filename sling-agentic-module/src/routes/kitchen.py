"""Kitchen brain routes — bottlenecks and order sequencing."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from src.orchestrator.kitchen import get_bottlenecks, sequence_orders, get_kitchen_health, get_kitchen_sla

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


@router.get("/brain/kitchen/health/{restaurant_id}")
async def health_route(restaurant_id: str):
    data = await get_kitchen_health(restaurant_id)
    return data


@router.get("/brain/kitchen/sla/{restaurant_id}")
async def sla_route(restaurant_id: str):
    data = await get_kitchen_sla(restaurant_id)
    return data
