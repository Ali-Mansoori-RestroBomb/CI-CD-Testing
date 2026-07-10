from typing import Any
from fastapi import APIRouter
from pydantic import BaseModel, Field
from src.orchestrator.floor_signals import compute_floor_signals
from src.orchestrator.upsell_learning import log_upsell

router = APIRouter()


class FloorSignalsRequest(BaseModel):
    restaurant_id: str = Field(...)
    role: str = Field("floor")


class UpsellLogRequest(BaseModel):
    restaurant_id: str = Field(...)
    item_id: str = Field(...)
    item_name: str = Field("")


@router.post("/brain/floor/signals")
async def floor_signals_route(req: FloorSignalsRequest) -> dict[str, Any]:
    role = "manager" if req.role == "manager" else "floor"
    return await compute_floor_signals(req.restaurant_id, role)


@router.post("/brain/floor/upsell/log")
async def upsell_log_route(req: UpsellLogRequest) -> dict:
    await log_upsell(req.restaurant_id, req.item_id, req.item_name)
    return {"ok": True}
