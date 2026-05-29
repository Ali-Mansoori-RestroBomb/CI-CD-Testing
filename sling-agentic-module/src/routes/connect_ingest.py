# sling-agentic-module/src/routes/connect_ingest.py
from __future__ import annotations
import os
from datetime import timezone
from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel

router = APIRouter(prefix="/internal/connect", tags=["connect-internal"])

class AggregateRequest(BaseModel):
    importId: str

def _check_auth(request: Request, x_brain_internal_key: str | None) -> None:
    expected = os.getenv("BRAIN_INTERNAL_KEY")
    if not expected or not x_brain_internal_key or x_brain_internal_key != expected:
        raise HTTPException(status_code=403, detail="internal_auth_failed")
    allowed_ips = set(filter(None, os.getenv("CONNECT_GATEWAY_ALLOWED_IPS", "127.0.0.1,::1").split(",")))
    if request.client and request.client.host not in allowed_ips:
        raise HTTPException(status_code=403, detail="ip_not_allowed")

@router.post("/aggregate")
async def aggregate(req: AggregateRequest, request: Request, x_brain_internal_key: str | None = Header(default=None)):
    _check_auth(request, x_brain_internal_key)
    # The full Mongo→canonical→boundary path is wired in Phase 6 of the plan.
    # This endpoint is the contract surface; for now return an empty summary so the route is testable.
    return {"writtenAggregates": 0, "droppedByKAnonymity": 0, "inputOrderCount": 0, "importId": req.importId}
