"""Inventory alert routes."""

from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks

from src.config.settings import settings
from src.orchestrator.inventory_alerts import get_inventory_alerts
from src.services.training_data_service import FEATURE_INVENTORY, log_training_example

router = APIRouter()


@router.get("/brain/inventory/alerts/{restaurant_id}")
async def inventory_alerts_route(restaurant_id: str, background_tasks: BackgroundTasks):
    data = await get_inventory_alerts(restaurant_id, persist=True)
    background_tasks.add_task(
        log_training_example,
        restaurant_id=restaurant_id,
        feature=FEATURE_INVENTORY,
        input_data={"restaurant_id": restaurant_id, "persist": True},
        sling_output=data,
        model_used=settings.primary_model,
    )
    return data
