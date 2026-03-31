"""Brain offer suggestion routes (expiring stock, slow items)."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from src.orchestrator.offer_engine import generate_offer_suggestions

router = APIRouter()


@router.get("/brain/offers/suggestions/{restaurant_id}")
async def get_offer_suggestions_route(restaurant_id: str):
    suggestions = await generate_offer_suggestions(restaurant_id)
    return {"suggestions": suggestions}


class OfferGenRequest(BaseModel):
    restaurant_id: str


@router.post("/brain/offers/generate")
async def generate_offers_route(req: OfferGenRequest):
    suggestions = await generate_offer_suggestions(req.restaurant_id)
    return {"suggestions": suggestions}
