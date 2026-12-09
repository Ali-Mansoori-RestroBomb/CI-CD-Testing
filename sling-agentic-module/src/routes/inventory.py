"""Inventory alert routes."""

from __future__ import annotations

import structlog
from fastapi import APIRouter, BackgroundTasks, Query
from pydantic import BaseModel

from src.config.settings import settings
from src.orchestrator.inventory_alerts import get_inventory_alerts
from src.orchestrator.inventory_scan import run_inventory_scan, execute_inventory_action
from src.services.report_cache import cached_report
from src.services.training_data_service import FEATURE_INVENTORY, log_training_example

router = APIRouter()
log = structlog.get_logger()

# Operational data — keep the window short, but don't recompute (one LLM call
# PER ALERT) on every dashboard view. ?refresh=1 forces a fresh scan.
_ALERTS_TTL_SECONDS = 600


@router.get("/brain/inventory/alerts/{restaurant_id}")
async def inventory_alerts_route(
    restaurant_id: str,
    background_tasks: BackgroundTasks,
    refresh: bool = Query(False, description="Bypass the cache and rescan"),
):
    try:
        data = await cached_report(
            restaurant_id, "inventory_alerts", _ALERTS_TTL_SECONDS,
            lambda: get_inventory_alerts(restaurant_id, persist=True), refresh,
        )
        # Train only on freshly computed outputs — a cache hit is a duplicate.
        if not data.get("_cached"):
            background_tasks.add_task(
                log_training_example,
                restaurant_id=restaurant_id,
                feature=FEATURE_INVENTORY,
                input_data={"restaurant_id": restaurant_id, "persist": True},
                sling_output=data,
                model_used=settings.primary_model,
            )
        return data
    except Exception as e:
        log.error("inventory_alerts_route_error", error=str(e)[:200])
        return {"total": 0, "critical": 0, "expiring": [], "low_stock": [], "all_alerts": [], "error": str(e)[:100]}


class InventoryScanRequest(BaseModel):
    restaurant_id: str


@router.post("/brain/inventory/scan")
async def inventory_scan_route(req: InventoryScanRequest):
    return await run_inventory_scan(req.restaurant_id)


class InventoryActionRequest(BaseModel):
    restaurant_id: str
    action_type: str  # dismiss | acknowledge
    item_id: str


@router.post("/brain/inventory/action")
async def inventory_action_route(req: InventoryActionRequest):
    return await execute_inventory_action(
        req.restaurant_id, req.action_type, req.item_id
    )
