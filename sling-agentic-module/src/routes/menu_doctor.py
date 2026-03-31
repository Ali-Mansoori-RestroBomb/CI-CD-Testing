"""Menu Doctor — GET /brain/menu-doctor/{restaurant_id}."""

from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Query

from src.config.settings import settings
from src.orchestrator.menu_doctor import get_menu_doctor
from src.services.audit_log import log_brain_action
from src.services.training_data_service import FEATURE_MENU_DOCTOR, log_training_example

router = APIRouter()


@router.get("/brain/menu-doctor/{restaurant_id}")
async def menu_doctor_route(
    restaurant_id: str,
    background_tasks: BackgroundTasks,
    refresh: bool = Query(False, description="Bypass 24h cache and regenerate"),
):
    report = await get_menu_doctor(restaurant_id, force_refresh=refresh)
    await log_brain_action(
        restaurant_id,
        "menu_doctor",
        pipeline="orchestrator",
        metadata={"refresh": refresh},
    )
    background_tasks.add_task(
        log_training_example,
        restaurant_id=restaurant_id,
        feature=FEATURE_MENU_DOCTOR,
        input_data={"restaurant_id": restaurant_id, "refresh": refresh},
        sling_output=report,
        model_used=settings.primary_model,
    )
    return report
