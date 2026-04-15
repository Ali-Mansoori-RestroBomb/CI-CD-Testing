"""Ask Your Restaurant — POST /brain/ask (SSE), POST /brain/ask/confirm."""

from __future__ import annotations

from typing import Any

import structlog
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sse_starlette.sse import EventSourceResponse

from src.agent.ask_graph import ask_tier2
from src.agent.coordinator import detect_multi_domain, coordinate
from src.orchestrator.ask import ask_tier1, sse_event
from src.orchestrator.ask_classifier import classify_question
from src.orchestrator.error_recovery import ErrorType, classify_error
from src.services.audit_log import log_brain_action
from src.services.cost_tracker import get_or_create_session
from src.services.hooks import hook_bus, HookEvent, HookPayload
from src.tools.owner_tools import OWNER_WRITE_TOOLS

router = APIRouter()
log = structlog.get_logger()

# ErrorType → user-safe SSE error payloads
_ERROR_MESSAGES: dict[ErrorType, dict[str, str]] = {
    ErrorType.NETWORK_ERROR: {
        "code": "network_error",
        "message": "A temporary connection issue occurred.",
        "recovery": "Please try again in a moment.",
    },
    ErrorType.ACCESS_BLOCKED: {
        "code": "access_blocked",
        "message": "Access was temporarily restricted.",
        "recovery": "Please try again later or contact support.",
    },
    ErrorType.PERMISSION_DENIED: {
        "code": "permission_denied",
        "message": "You don't have permission for this action.",
        "recovery": "Check your account permissions.",
    },
}
_DEFAULT_ERROR = {
    "code": "internal_error",
    "message": "Something went wrong while processing your question.",
    "recovery": "Please try rephrasing or ask a simpler question.",
}


def _error_sse(error: Exception, fatal: bool = True) -> dict:
    """Build a structured error SSE payload from an exception."""
    error_type = classify_error(error)
    base = _ERROR_MESSAGES.get(error_type, _DEFAULT_ERROR).copy()
    base["fatal"] = fatal
    return base


class AskRequest(BaseModel):
    restaurant_id: str = Field(...)
    question: str = Field(..., min_length=1, max_length=500)
    restaurant_name: str = Field("Restaurant")
    segment: str = Field("restro")
    session_id: str = Field("default")
    resume_session_id: str | None = Field(None, description="Resume a previous session by its ID")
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
        await hook_bus.emit(HookPayload(
            event=HookEvent.SESSION_START,
            user_id=req.restaurant_id,
            session_id=req.session_id,
            data={"question": req.question},
        ))

        pipeline = "orchestrator"
        try:
            classification = await classify_question(req.question, req.conversation_history)

            # Multi-domain detection: split and run in parallel
            multi_tasks = detect_multi_domain(classification, req.question)
            if multi_tasks:
                async for event in coordinate(
                    multi_tasks,
                    restaurant_id=req.restaurant_id,
                    question=req.question,
                    restaurant_name=req.restaurant_name,
                    segment=req.segment,
                    classification=classification,
                ):
                    yield event
                pipeline = "coordinator"
            elif classification.get("complexity") == "complex":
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

        except Exception as exc:
            log.error("ask_event_generator_error", error=str(exc), restaurant_id=req.restaurant_id)
            yield sse_event("error", _error_sse(exc, fatal=True))
            await hook_bus.emit(HookPayload(
                event=HookEvent.ERROR,
                user_id=req.restaurant_id,
                session_id=req.session_id,
                data={"error_type": classify_error(exc).value, "message": str(exc)[:500]},
            ))

        # Emit per-session cost SSE event
        session_cost = get_or_create_session(req.session_id, req.restaurant_id)
        yield sse_event("cost", session_cost.to_sse_payload())

        await log_brain_action(
            req.restaurant_id,
            "ask",
            pipeline=pipeline,
            metadata={"intent": "unknown", "tier": 2 if pipeline == "supervisor" else 1},
        )

        await hook_bus.emit(HookPayload(
            event=HookEvent.SESSION_END,
            user_id=req.restaurant_id,
            session_id=req.session_id,
            data={
                "question": req.question,
                "pipeline": pipeline,
            },
        ))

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
