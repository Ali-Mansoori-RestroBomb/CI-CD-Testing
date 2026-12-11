"""AI review response route."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from src.orchestrator.review_responder import generate_review_response

router = APIRouter()


class ReviewResponseRequest(BaseModel):
    restaurant_id: str
    review_text: str
    rating: int = 3
    customer_name: str | None = None


@router.post("/brain/review-response")
async def review_response_route(req: ReviewResponseRequest):
    result = await generate_review_response(
        req.restaurant_id,
        review_text=req.review_text,
        rating=req.rating,
        customer_name=req.customer_name,
    )
    return result
