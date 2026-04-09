"""Complaint pattern analysis route."""

from __future__ import annotations

from fastapi import APIRouter

from src.orchestrator.complaint_patterns import get_complaint_patterns

router = APIRouter()


@router.get("/brain/complaints/patterns/{restaurant_id}")
async def complaint_patterns_route(restaurant_id: str):
    data = await get_complaint_patterns(restaurant_id)
    return data
