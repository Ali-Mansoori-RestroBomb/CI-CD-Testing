"""Brain offer suggestion routes (expiring stock, slow items)."""

from __future__ import annotations

import structlog
from fastapi import APIRouter
from pydantic import BaseModel

from src.orchestrator.offer_engine import generate_offer_suggestions

router = APIRouter()
log = structlog.get_logger()


@router.get("/brain/offers/suggestions/{restaurant_id}")
async def get_offer_suggestions_route(restaurant_id: str):
    try:
        suggestions = await generate_offer_suggestions(restaurant_id)
        return {"suggestions": suggestions}
    except Exception as e:
        log.error("offer_suggestions_route_error", error=str(e)[:200])
        return {"suggestions": [], "error": str(e)[:100]}


class OfferGenRequest(BaseModel):
    restaurant_id: str


@router.post("/brain/offers/generate")
async def generate_offers_route(req: OfferGenRequest):
    try:
        suggestions = await generate_offer_suggestions(req.restaurant_id)
        return {"suggestions": suggestions}
    except Exception as e:
        log.error("offer_generate_route_error", error=str(e)[:200])
        return {"suggestions": [], "error": str(e)[:100]}
