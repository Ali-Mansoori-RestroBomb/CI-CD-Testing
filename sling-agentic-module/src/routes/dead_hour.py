"""Dead Hour — POST /brain/dead-hour/check."""

from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks
from pydantic import BaseModel, Field

from src.config.settings import settings
from src.orchestrator.dead_hour import check_and_fire
from src.services.audit_log import log_brain_action
from src.services.training_data_service import FEATURE_DEAD_HOUR, log_training_example

router = APIRouter()


class DeadHourRequest(BaseModel):
    restaurant_id: str = Field(..., min_length=1)


@router.post("/brain/dead-hour/check")
async def dead_hour_check_route(req: DeadHourRequest, background_tasks: BackgroundTasks) -> dict:
    result = await check_and_fire(req.restaurant_id)
    await log_brain_action(
        req.restaurant_id,
        "dead_hour_check",
        pipeline="orchestrator",
        metadata={"fired": result.get("fired"), "reason": result.get("reason")},
    )
    background_tasks.add_task(
        log_training_example,
        restaurant_id=req.restaurant_id,
        feature=FEATURE_DEAD_HOUR,
        input_data={"restaurant_id": req.restaurant_id},
        sling_output=result,
        model_used=settings.primary_model,
    )
    return result
