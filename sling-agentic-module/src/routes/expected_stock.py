"""Expected stock route — GET /brain/expected-stock."""

from __future__ import annotations

import structlog
from fastapi import APIRouter, HTTPException, Query

from src.orchestrator.expected_stock import MAX_INGREDIENTS, get_expected_stock

router = APIRouter()
log = structlog.get_logger()


@router.get("/brain/expected-stock")
async def expected_stock_route(
    restaurant_id: str = Query(..., alias="restaurantId"),
    ingredient_ids: str | None = Query(None, alias="ingredientIds"),
):
    ids = [i for i in (ingredient_ids or "").split(",") if i]
    if len(ids) > MAX_INGREDIENTS:
        raise HTTPException(
            status_code=400,
            detail=f"ingredientIds cap is {MAX_INGREDIENTS}",
        )
    try:
        return await get_expected_stock(restaurant_id, ids or None)
    except Exception as e:
        log.error("expected_stock_route_error", error=str(e)[:200])
        return {"as_of": None, "items": [], "error": str(e)[:100]}
