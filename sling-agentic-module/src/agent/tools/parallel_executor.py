"""Parallel tool execution — run independent auto-approved tools concurrently.

Partitions a batch of tool calls into auto vs confirm groups.  Consecutive
auto tools are executed in parallel via ``asyncio.gather()``.  When a confirm
tool is encountered, the current auto batch is flushed first, then the
confirm tool is returned as ``needs_approval=True`` so the caller can issue
an ``interrupt()``.

Usage::

    from src.agent.tools.parallel_executor import execute_tool_batch, ToolCallRequest

    requests = [ToolCallRequest(name=tc["name"], args=tc["args"],
                                tc_id=tc["id"], permission="auto")
                for tc in response.tool_calls]
    results = await execute_tool_batch(requests, tool_map, user_id)
"""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass, field
from typing import Any

import structlog

from src.agent.tools.result_budget import truncate_tool_result
from src.services.hooks import hook_bus, HookEvent, HookPayload

log = structlog.get_logger()

DEFAULT_TIMEOUT_S = 30.0
DEFAULT_MAX_RESULT_CHARS = 8_000


@dataclass
class ToolCallRequest:
    """A single tool call to execute."""

    name: str
    args: dict[str, Any]
    tc_id: str
    permission: str = "auto"  # "auto" or "confirm"


@dataclass
class ToolCallResult:
    """Result of executing a single tool call."""

    tc_id: str
    tool_name: str
    content: str  # serialised string for ToolMessage
    success: bool = True
    needs_approval: bool = False
    timed_out: bool = False
    error: str | None = None


async def _execute_single(
    req: ToolCallRequest,
    tool_fn: Any,
    timeout_s: float,
    max_result_chars: int,
    user_id: str = "",
    session_id: str = "",
) -> ToolCallResult:
    """Execute one tool with timeout, error handling, and result truncation."""
    import time as _time

    start = _time.time()
    await hook_bus.emit(HookPayload(
        event=HookEvent.TOOL_START,
        user_id=user_id,
        session_id=session_id,
        data={"tool": req.name, "args": req.args},
    ))

    try:
        raw = await asyncio.wait_for(
            tool_fn.ainvoke(req.args),
            timeout=timeout_s,
        )
        content = truncate_tool_result(str(raw), max_chars=max_result_chars)
        latency_ms = int((_time.time() - start) * 1000)
        log.info(
            "tool_executed_parallel",
            tool=req.name,
            result_length=len(content),
        )
        await hook_bus.emit(HookPayload(
            event=HookEvent.TOOL_END,
            user_id=user_id,
            session_id=session_id,
            data={"tool": req.name, "latency_ms": latency_ms, "success": True},
        ))
        return ToolCallResult(
            tc_id=req.tc_id,
            tool_name=req.name,
            content=content,
            success=True,
        )
    except asyncio.TimeoutError:
        latency_ms = int((_time.time() - start) * 1000)
        error_msg = f"Tool {req.name} timed out after {timeout_s}s"
        log.error("tool_timeout_parallel", tool=req.name)
        await hook_bus.emit(HookPayload(
            event=HookEvent.TOOL_END,
            user_id=user_id,
            session_id=session_id,
            data={"tool": req.name, "latency_ms": latency_ms, "success": False, "error": "timeout"},
        ))
        return ToolCallResult(
            tc_id=req.tc_id,
            tool_name=req.name,
            content=json.dumps({"error": error_msg, "success": False, "timeout": True}),
            success=False,
            timed_out=True,
            error=error_msg,
        )
    except Exception as e:
        latency_ms = int((_time.time() - start) * 1000)
        log.error("tool_error_parallel", tool=req.name, error=str(e))
        await hook_bus.emit(HookPayload(
            event=HookEvent.TOOL_END,
            user_id=user_id,
            session_id=session_id,
            data={"tool": req.name, "latency_ms": latency_ms, "success": False, "error": str(e)},
        ))
        safe_err = f"Tool {req.name} encountered an error"
        return ToolCallResult(
            tc_id=req.tc_id,
            tool_name=req.name,
            content=json.dumps({"error": safe_err, "success": False}),
            success=False,
            error=str(e),
        )


async def execute_tool_batch(
    requests: list[ToolCallRequest],
    tool_map: dict[str, Any],
    user_id: str,
    *,
    timeout_s: float = DEFAULT_TIMEOUT_S,
    max_result_chars: int = DEFAULT_MAX_RESULT_CHARS,
) -> list[ToolCallResult]:
    """Execute a batch of tool calls, running auto tools in parallel.

    Strategy:
    1. Walk through requests in order.
    2. Collect consecutive auto tools into an ``auto_batch``.
    3. When a confirm tool is hit, flush the auto batch via
       ``asyncio.gather()``, then yield the confirm tool as
       ``needs_approval=True`` (the caller handles ``interrupt()``).
    4. After the confirm tool, continue collecting the next batch.
    5. At the end, flush any remaining auto batch.

    Returns results in the same order as requests.
    """
    results: list[ToolCallResult] = []
    auto_batch: list[tuple[ToolCallRequest, Any]] = []

    async def _flush_auto_batch() -> None:
        if not auto_batch:
            return
        coros = [
            _execute_single(req, fn, timeout_s, max_result_chars, user_id=user_id)
            for req, fn in auto_batch
        ]
        batch_results = await asyncio.gather(*coros)
        results.extend(batch_results)
        auto_batch.clear()

    for req in requests:
        tool_fn = tool_map.get(req.name)

        if not tool_fn:
            log.warning("tool_not_found_parallel", tool=req.name)
            results.append(ToolCallResult(
                tc_id=req.tc_id,
                tool_name=req.name,
                content=json.dumps({"error": f"Unknown tool: {req.name}"}),
                success=False,
                error=f"Unknown tool: {req.name}",
            ))
            continue

        if req.permission == "confirm":
            # Flush any pending auto tools first
            await _flush_auto_batch()
            # Return the confirm tool as needing approval — caller handles interrupt()
            results.append(ToolCallResult(
                tc_id=req.tc_id,
                tool_name=req.name,
                content=json.dumps(req.args),  # args for the interrupt payload
                needs_approval=True,
            ))
            # Stop processing further tools — they execute after graph resume
            break
        else:
            auto_batch.append((req, tool_fn))

    # Flush remaining auto tools
    await _flush_auto_batch()

    return results
