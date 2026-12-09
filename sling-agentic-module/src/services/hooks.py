"""Central event bus — decouple audit, analytics, cost, and training from agent logic.

Core agent nodes fire events; handlers are registered at startup and are fully
decoupled from agent logic.  ``emit()`` is fire-and-forget: individual handler
errors are logged but never propagate to the caller.

Usage::

    from src.services.hooks import hook_bus, HookEvent, HookPayload

    # Emit from any agent node:
    await hook_bus.emit(HookPayload(
        event=HookEvent.TOOL_END,
        user_id=restaurant_id,
        session_id=session_id,
        data={"tool": tool_name, "latency_ms": 42, "success": True},
    ))

    # Register a custom handler:
    hook_bus.on(HookEvent.TOOL_END, my_custom_handler)
"""

from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Awaitable, Callable

import structlog

log = structlog.get_logger()


class HookEvent(str, Enum):
    """Events emitted by agent nodes."""

    TOOL_START = "tool_start"
    TOOL_END = "tool_end"
    LLM_RESPONSE = "llm_response"
    ERROR = "error"
    SESSION_START = "session_start"
    SESSION_END = "session_end"


@dataclass
class HookPayload:
    """Payload carried by every hook emission."""

    event: HookEvent
    timestamp: float = field(default_factory=time.time)
    user_id: str = ""
    session_id: str = ""
    data: dict[str, Any] = field(default_factory=dict)


# Type alias for handler functions
HookHandler = Callable[[HookPayload], Awaitable[None]]


class HookBus:
    """Central event bus.  Handlers fire via ``asyncio.gather()`` — one
    handler's exception never blocks another or the caller."""

    def __init__(self) -> None:
        self._handlers: dict[HookEvent, list[HookHandler]] = {e: [] for e in HookEvent}

    def on(self, event: HookEvent, handler: HookHandler) -> None:
        """Register a handler for an event type."""
        self._handlers[event].append(handler)

    async def emit(self, payload: HookPayload) -> None:
        """Fire all handlers for the payload's event.  Errors are logged, not raised."""
        handlers = self._handlers.get(payload.event, [])
        if not handlers:
            return

        async def _safe(h: HookHandler) -> None:
            try:
                await h(payload)
            except Exception as e:
                log.warning(
                    "hook_handler_error",
                    event=payload.event.value,
                    handler=getattr(h, "__name__", str(h)),
                    error=str(e),
                )

        await asyncio.gather(*(_safe(h) for h in handlers))

    def handler_count(self, event: HookEvent) -> int:
        """For testing / monitoring."""
        return len(self._handlers.get(event, []))


# ── Module-level singleton ──
hook_bus = HookBus()


# ── Built-in handlers ──

async def _audit_handler(payload: HookPayload) -> None:
    """Routes TOOL_END, LLM_RESPONSE, and ERROR to brain_audit_log."""
    from src.services.audit_log import log_brain_action

    data = payload.data
    if payload.event == HookEvent.TOOL_END:
        await log_brain_action(
            payload.user_id,
            f"tool_{data.get('tool', 'unknown')}",
            pipeline="agent",
            latency_ms=data.get("latency_ms"),
            deterministic=True,
            metadata={"success": data.get("success", True)},
        )
    elif payload.event == HookEvent.LLM_RESPONSE:
        await log_brain_action(
            payload.user_id,
            data.get("action_type", "llm_call"),
            pipeline=data.get("pipeline", "agent"),
            model_used=data.get("model"),
            tokens_in=data.get("tokens_in"),
            tokens_out=data.get("tokens_out"),
            cost_usd=data.get("cost_usd"),
            latency_ms=data.get("latency_ms"),
        )
    elif payload.event == HookEvent.ERROR:
        await log_brain_action(
            payload.user_id,
            "error",
            pipeline="agent",
            metadata={
                "error_type": data.get("error_type"),
                "message": data.get("message", "")[:500],
            },
        )


async def _training_handler(payload: HookPayload) -> None:
    """Routes SESSION_END to training data capture."""
    from src.services.training_data_service import log_training_example

    data = payload.data
    if data.get("feature") and data.get("input_data"):
        await log_training_example(
            restaurant_id=payload.user_id,
            feature=data["feature"],
            input_data=data["input_data"],
            sling_output=data.get("sling_output", {}),
            model_used=data.get("model"),
        )


async def _cost_handler(payload: HookPayload) -> None:
    """Routes LLM_RESPONSE to per-session cost tracker."""
    from src.services.cost_tracker import get_or_create_session

    data = payload.data
    session = get_or_create_session(payload.session_id, payload.user_id)
    session.record_call(
        provider=data.get("provider", "anthropic"),
        model=data.get("model", ""),
        tokens_in=data.get("tokens_in", 0),
        tokens_out=data.get("tokens_out", 0),
    )


async def _session_end_cost_handler(payload: HookPayload) -> None:
    """Persist and close the session cost tracker on session end."""
    from src.services.cost_tracker import close_session

    await close_session(payload.session_id)


async def _dream_handler(payload: HookPayload) -> None:
    """Check if memory pruning (dream) should run after session end."""
    try:
        from src.agent.dream import should_dream, dream, _increment_session_count
        from src.agent.setup import get_agent_graph

        graph = get_agent_graph()
        if not graph or not hasattr(graph, "store"):
            return

        store = graph.store
        await _increment_session_count(store, payload.user_id)

        if await should_dream(store, payload.user_id):
            asyncio.create_task(dream(store, payload.user_id))
    except Exception as e:
        log.warning("dream_handler_error", error=str(e))


def init_hooks() -> None:
    """Register all built-in handlers.  Called once at app startup."""
    hook_bus.on(HookEvent.TOOL_END, _audit_handler)
    hook_bus.on(HookEvent.LLM_RESPONSE, _audit_handler)
    hook_bus.on(HookEvent.LLM_RESPONSE, _cost_handler)
    hook_bus.on(HookEvent.ERROR, _audit_handler)
    hook_bus.on(HookEvent.SESSION_END, _training_handler)
    hook_bus.on(HookEvent.SESSION_END, _session_end_cost_handler)
    hook_bus.on(HookEvent.SESSION_END, _dream_handler)
    log.info("hooks_initialized", handler_count={e.value: hook_bus.handler_count(e) for e in HookEvent})
