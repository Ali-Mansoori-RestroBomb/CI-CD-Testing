"""Ask Your Restaurant — POST /brain/ask (SSE), POST /brain/ask/confirm."""

from __future__ import annotations

from typing import Any

import structlog
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sse_starlette.sse import EventSourceResponse

from src.agent.ask_graph import ask_tier2
from src.orchestrator.ask import ask_tier1
from src.orchestrator.ask_classifier import classify_question
from src.services.audit_log import log_brain_action
from src.tools.owner_tools import OWNER_WRITE_TOOLS

router = APIRouter()


class AskRequest(BaseModel):
    restaurant_id: str = Field(...)
    question: str = Field(..., min_length=1, max_length=500)
    restaurant_name: str = Field("Restaurant")
    segment: str = Field("restro")
    session_id: str = Field("default")
    conversation_history: list[dict] | None = None


class ConfirmRequest(BaseModel):
    restaurant_id: str = Field(...)
    action_id: str = Field(...)
    tool: str = Field(...)
    params: dict = Field(...)
    session_id: str = Field("default")


@router.post("/brain/ask")
async def ask_route(req: AskRequest):
    async def event_generator():
        classification = await classify_question(req.question, req.conversation_history)
        use_tier2 = classification.get("complexity") == "complex"

        if use_tier2:
            async for event in ask_tier2(
                restaurant_id=req.restaurant_id,
                question=req.question,
                restaurant_name=req.restaurant_name,
                segment=req.segment,
                session_id=req.session_id,
                conversation_history=req.conversation_history,
                classification=classification,
            ):
                yield event
            pipeline = "supervisor"
        else:
            escalate_ref: dict = {"escalate": False}
            async for event in ask_tier1(
                restaurant_id=req.restaurant_id,
                question=req.question,
                classification=classification,
                restaurant_name=req.restaurant_name,
                segment=req.segment,
                escalate_ref=escalate_ref,
            ):
                yield event
            pipeline = "orchestrator"
            if escalate_ref.get("escalate"):
                async for event in ask_tier2(
                    restaurant_id=req.restaurant_id,
                    question=req.question,
                    restaurant_name=req.restaurant_name,
                    segment=req.segment,
                    session_id=req.session_id,
                    conversation_history=req.conversation_history,
                    classification=classification,
                ):
                    yield event
                pipeline = "supervisor"

        await log_brain_action(
            req.restaurant_id,
            "ask",
            pipeline=pipeline,
            metadata={"intent": classification.get("intent"), "tier": 2 if pipeline == "supervisor" else 1},
        )

    return EventSourceResponse(event_generator())


@router.post("/brain/ask/confirm")
async def confirm_action(req: ConfirmRequest) -> dict[str, Any]:
    tool_name = req.tool
    if tool_name.startswith("tool_"):
        tool_name = tool_name[5:]

    if tool_name not in OWNER_WRITE_TOOLS:
        raise HTTPException(status_code=400, detail=f"Unknown write tool: {tool_name}")

    tool_fn = OWNER_WRITE_TOOLS[tool_name]

    try:
        result = await tool_fn(**req.params)

        await log_brain_action(
            req.restaurant_id,
            f"ask_confirm_{tool_name}",
            pipeline="supervisor",
            metadata={"action_id": req.action_id, "params": req.params, "result": result},
        )

        success = bool(result.get("success")) if isinstance(result, dict) else False
        return {"success": success, "result": result}
    except Exception as e:
        structlog.get_logger().error("confirm_action_error", tool=tool_name, error=str(e))
        raise HTTPException(status_code=500, detail=str(e)) from e
