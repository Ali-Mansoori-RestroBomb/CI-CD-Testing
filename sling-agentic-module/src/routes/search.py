"""Smart Search route — POST /brain/search."""

from __future__ import annotations

import time

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, model_validator

from src.orchestrator.search import smart_search
from src.services.audit_log import log_brain_action

router = APIRouter()


class SearchRequest(BaseModel):
    restaurant_id: str = Field(..., description="Restaurant ID (MongoDB ObjectId string)")
    query: str = Field(..., description="Search query text")
    cart_item_ids: list[str] = Field(default_factory=list, description="Menu item IDs in cart")
    dietary: list[str] = Field(default_factory=list, description="Dietary: veg, non_veg, jain, vegan")
    timezone: str = Field(default="Asia/Kolkata", description="Restaurant timezone")

    @model_validator(mode="before")
    @classmethod
    def coerce_cart_from_string(cls, data):
        if isinstance(data, dict):
            cart = data.get("cart_item_ids")
            if cart is None:
                cart_str = data.get("cart") or data.get("cartIds")
                if isinstance(cart_str, str):
                    cart = [x.strip() for x in cart_str.split(",") if x.strip()]
                elif isinstance(cart_str, list):
                    cart = [str(x) for x in cart_str]
                else:
                    cart = []
            data = {**data, "cart_item_ids": cart or []}
            dietary = data.get("dietary")
            veg = data.get("veg")
            if not dietary and veg:
                data = {**data, "dietary": [veg] if isinstance(veg, str) else []}
        return data


class SearchResponse(BaseModel):
    suggestedItemIds: list[str] = Field(default_factory=list)
    upsellItemIds: list[str] = Field(default_factory=list)
    reply: str = ""


@router.post("/brain/search", response_model=SearchResponse)
async def search(req: SearchRequest) -> SearchResponse:
    """Smart menu search with semantic understanding."""
    start = time.perf_counter()
    try:
        result = await smart_search(
            restaurant_id=req.restaurant_id,
            query=req.query[:200].strip(),
            cart_item_ids=req.cart_item_ids or None,
            dietary=req.dietary or None,
            timezone=req.timezone,
        )
        latency_ms = int((time.perf_counter() - start) * 1000)

        await log_brain_action(
            req.restaurant_id,
            "search",
            pipeline="orchestrator",
            latency_ms=latency_ms,
            deterministic=True,
            metadata={"query_len": len(req.query), "suggestions": len(result.get("suggestedItemIds", []))},
        )

        return SearchResponse(
            suggestedItemIds=result.get("suggestedItemIds", []),
            upsellItemIds=result.get("upsellItemIds", []),
            reply=result.get("reply", ""),
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
