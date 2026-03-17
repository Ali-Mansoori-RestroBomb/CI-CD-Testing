"""Daily Pulse routes — GET /brain/pulse/{restaurant_id}, POST /brain/pulse/generate."""

from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from src.orchestrator.pulse import generate_pulse, get_pulse
from src.services.audit_log import log_brain_action

router = APIRouter()


@router.get("/brain/pulse/{restaurant_id}")
async def get_pulse_route(
    restaurant_id: str,
    date_str: str | None = None,
) -> dict[str, Any]:
    """Get today's (or specified date's) pulse. Generates if missing when date is today."""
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
    if pulse_date is None or pulse_date == date.today():
        result = await generate_pulse(restaurant_id, pulse_date or date.today())
        await log_brain_action(restaurant_id, "pulse_get", pipeline="orchestrator", metadata={"generated": True})
        return result
    return {"date": (pulse_date or date.today()).isoformat(), "highlights": [], "actions": [], "summary": None}


class GeneratePulseRequest(BaseModel):
    restaurant_id: str = Field(..., description="Restaurant ID")
    pulse_date: str | None = Field(None, description="Date YYYY-MM-DD (default: today)")


@router.post("/brain/pulse/generate")
async def generate_pulse_route(req: GeneratePulseRequest) -> dict[str, Any]:
    """Generate pulse for a restaurant (called by Node.js cron)."""
    pulse_date = date.today()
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
    return result
