from typing import Any
from fastapi import APIRouter
from pydantic import BaseModel, Field
from src.orchestrator.floor_signals import compute_floor_signals

router = APIRouter()


class FloorSignalsRequest(BaseModel):
    restaurant_id: str = Field(...)
    role: str = Field("floor")


@router.post("/brain/floor/signals")
async def floor_signals_route(req: FloorSignalsRequest) -> dict[str, Any]:
    role = "manager" if req.role == "manager" else "floor"
    return await compute_floor_signals(req.restaurant_id, role)
