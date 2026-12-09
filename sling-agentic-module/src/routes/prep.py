"""Prep prediction routes."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter
from pydantic import BaseModel

from src.orchestrator.prep_predictor import generate_prep_prediction, get_prep_prediction

router = APIRouter()


@router.get("/brain/prep/{restaurant_id}")
async def get_prep_route(restaurant_id: str, date_str: str | None = None):
    d = date.fromisoformat(date_str) if date_str else None
    cached = await get_prep_prediction(restaurant_id, d)
    if cached:
        return cached
    return await generate_prep_prediction(restaurant_id, d)


class PrepGenRequest(BaseModel):
    restaurant_id: str
    date: str | None = None


@router.post("/brain/prep/generate")
async def generate_prep_route(req: PrepGenRequest):
    d = date.fromisoformat(req.date) if req.date else None
    return await generate_prep_prediction(req.restaurant_id, d)
