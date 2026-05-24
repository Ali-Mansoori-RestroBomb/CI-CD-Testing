"""Finder routes — citywide restaurant discovery for the public PWA."""

from __future__ import annotations

from fastapi import APIRouter

router = APIRouter(prefix="/finder", tags=["finder"])


@router.get("/healthz")
async def healthz():
    """Health check for the finder service."""
    return {"status": "ok", "service": "finder"}
