"""Churn prediction routes."""

from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks
from pydantic import BaseModel

from src.config.settings import settings
from src.orchestrator.churn import get_churn_report, run_churn_scan
from src.services.training_data_service import FEATURE_CHURN, log_training_example

router = APIRouter()


@router.get("/brain/churn/{restaurant_id}")
async def churn_report_route(
    restaurant_id: str,
    background_tasks: BackgroundTasks,
    refresh: bool = False,
):
    if refresh:
        result = await run_churn_scan(restaurant_id)
    else:
        cached = await get_churn_report(restaurant_id)
        if cached:
            result = cached
        else:
            result = await run_churn_scan(restaurant_id)
    background_tasks.add_task(
        log_training_example,
        restaurant_id=restaurant_id,
        feature=FEATURE_CHURN,
        input_data={"restaurant_id": restaurant_id, "refresh": refresh, "route": "churn_get"},
        sling_output=result,
        model_used=settings.primary_model,
    )
    return result


class ChurnScanRequest(BaseModel):
    restaurant_id: str


@router.post("/brain/churn/scan")
async def churn_scan_route(req: ChurnScanRequest, background_tasks: BackgroundTasks):
    result = await run_churn_scan(req.restaurant_id)
    restaurant_id = req.restaurant_id
    background_tasks.add_task(
        log_training_example,
        restaurant_id=restaurant_id,
        feature=FEATURE_CHURN,
        input_data={"restaurant_id": restaurant_id, "route": "churn_scan"},
        sling_output=result,
        model_used=settings.primary_model,
    )
    return result
