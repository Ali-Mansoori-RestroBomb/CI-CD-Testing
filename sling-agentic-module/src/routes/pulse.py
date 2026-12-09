"""Daily Pulse routes — GET /brain/pulse/{restaurant_id}, POST /brain/pulse/generate."""

from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query
from pydantic import BaseModel, Field

from src.config.settings import settings
from src.orchestrator.pulse import generate_pulse, get_pulse, today_ist
from src.services.audit_log import log_brain_action
from src.services.training_data_service import FEATURE_PULSE, log_training_example

router = APIRouter()


@router.get("/brain/pulse/{restaurant_id}")
async def get_pulse_route(
    restaurant_id: str,
    background_tasks: BackgroundTasks,
    date_str: str | None = Query(None, alias="date", description="Pulse report date YYYY-MM-DD"),
) -> dict[str, Any]:
    """Get today's (or specified date's) pulse. Generates if missing when date is today (IST)."""
    pulse_date = None
    if date_str:
        try:
            pulse_date = date.fromisoformat(date_str)
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid date format (use YYYY-MM-DD)")

    result = await get_pulse(restaurant_id, pulse_date)
    if result is not None:
        return result
    # If no cached pulse for today, generate on-the-fly
    today = today_ist()
    if pulse_date is None or pulse_date == today:
        result = await generate_pulse(restaurant_id, pulse_date or today)
        await log_brain_action(restaurant_id, "pulse_get", pipeline="orchestrator", metadata={"generated": True})
        background_tasks.add_task(
            log_training_example,
            restaurant_id=restaurant_id,
            feature=FEATURE_PULSE,
            input_data={
                "restaurant_id": restaurant_id,
                "source": "pulse_get_on_the_fly",
                "pulse_date": (pulse_date or today).isoformat(),
            },
            sling_output=result,
            model_used=settings.primary_model,
        )
        return result
    return {"date": (pulse_date or today).isoformat(), "highlights": [], "actions": [], "summary": None}


class GeneratePulseRequest(BaseModel):
    restaurant_id: str = Field(..., description="Restaurant ID")
    pulse_date: str | None = Field(None, description="Date YYYY-MM-DD (default: today)")


@router.post("/brain/pulse/generate")
async def generate_pulse_route(
    req: GeneratePulseRequest,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    """Generate pulse for a restaurant (called by Node.js cron)."""
    pulse_date = today_ist()
    if req.pulse_date:
        try:
            pulse_date = date.fromisoformat(req.pulse_date)
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid date format (use YYYY-MM-DD)")

    result = await generate_pulse(req.restaurant_id, pulse_date)
    await log_brain_action(
        req.restaurant_id,
        "pulse_generate",
        pipeline="orchestrator",
        metadata={"date": pulse_date.isoformat()},
    )
    background_tasks.add_task(
        log_training_example,
        restaurant_id=req.restaurant_id,
        feature=FEATURE_PULSE,
        input_data={
            "restaurant_id": req.restaurant_id,
            "source": "pulse_generate",
            "pulse_date": pulse_date.isoformat(),
        },
        sling_output=result,
        model_used=settings.primary_model,
    )
    return result
