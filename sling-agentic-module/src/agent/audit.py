"""Audit logging for agent LLM calls and tool executions.

Logs to a database table via SQLAlchemy async session.  Each LLM
invocation and tool execution gets a row with provider, model, tokens,
cost, latency, and an input hash (no raw PII stored).

What this file does:
    - ``log_llm_call()`` — records an LLM invocation to the audit table.
    - ``log_tool_execution()`` — records a tool execution to the audit table.
    - ``AuditTimer`` — context manager for measuring latency.

Customization:
    - Replace ``AIAuditLog`` with your own audit model / table.
    - Add fields for your domain (e.g., request_id, session_id).
    - If you don't use SQLAlchemy, replace with your logging backend
      (e.g., structured logging to stdout, OpenTelemetry spans).

Example:
    with AuditTimer() as timer:
        response = await llm.ainvoke(messages)

    await log_llm_call(
        db, user_id=uid, task_type="chat", model="gpt-4",
        input_text=..., output_text=..., latency_ms=timer.elapsed_ms,
    )
"""

from __future__ import annotations

import hashlib
import time
import uuid
from typing import Any

import structlog
from sqlalchemy.ext.asyncio import AsyncSession

log = structlog.get_logger()


def _hash_input(text: str) -> str:
    """SHA-256 hash of input text (no PII stored)."""
    return hashlib.sha256(text.encode()).hexdigest()


async def log_llm_call(
    db: AsyncSession,
    *,
    user_id: str,
    task_type: str,
    model: str,
    provider: str = "default",
    input_text: str,
    output_text: str,
    tokens_in: int = 0,
    tokens_out: int = 0,
    cost_usd: float = 0.0,
    latency_ms: int = 0,
    status: str = "success",
    error_message: str | None = None,
    thread_id: str | None = None,
) -> None:
    """Log an LLM call to the audit table.

    >>> CUSTOMIZE: Import and use your own audit model. <<<

    The placeholder below shows the expected interface.  Replace
    ``AIAuditLog`` with your actual SQLAlchemy model.
    """
    try:
        # Placeholder: replace with your audit model import
        # from src.models.ai_audit import AIAuditLog
        #
        # entry = AIAuditLog(
        #     user_id=uuid.UUID(user_id),
        #     task_type=task_type,
        #     provider=provider,
        #     model=model,
        #     input_hash=_hash_input(input_text),
        #     input_length=len(input_text),
        #     output_length=len(output_text),
        #     tokens_in=tokens_in,
        #     tokens_out=tokens_out,
        #     cost_usd=cost_usd,
        #     latency_ms=latency_ms,
        #     status=status,
        #     error_message=error_message,
        # )
        # db.add(entry)
        # await db.commit()

        # Fallback: structured log output
        log.info(
            "audit_llm_call",
            user_id=user_id,
            task_type=task_type,
            model=model,
            provider=provider,
            input_hash=_hash_input(input_text),
            input_length=len(input_text),
            output_length=len(output_text),
            latency_ms=latency_ms,
            status=status,
        )
    except Exception as e:
        log.warning("audit_log_failed", error=str(e), task_type=task_type)


async def log_tool_execution(
    db: AsyncSession,
    *,
    user_id: str,
    tool_name: str,
    tool_args: dict[str, Any],
    result_summary: str,
    latency_ms: int = 0,
    status: str = "success",
    error_message: str | None = None,
) -> None:
    """Log a tool execution to the audit table.

    >>> CUSTOMIZE: Import and use your own audit model. <<<
    """
    try:
        args_str = str(tool_args)

        # Placeholder: replace with your audit model
        # entry = AIAuditLog(
        #     user_id=uuid.UUID(user_id),
        #     task_type=f"agent_tool_{tool_name}",
        #     provider="system",
        #     model="tool",
        #     input_hash=_hash_input(args_str),
        #     input_length=len(args_str),
        #     output_length=len(result_summary),
        #     tokens_in=0,
        #     tokens_out=0,
        #     cost_usd=0.0,
        #     latency_ms=latency_ms,
        #     status=status,
        #     error_message=error_message,
        # )
        # db.add(entry)
        # await db.commit()

        log.info(
            "audit_tool_execution",
            user_id=user_id,
            tool_name=tool_name,
            latency_ms=latency_ms,
            status=status,
        )
    except Exception as e:
        log.warning("audit_tool_log_failed", error=str(e), tool=tool_name)


class AuditTimer:
    """Context manager to measure latency for audit logging."""

    def __init__(self):
        self.start = 0.0
        self.elapsed_ms = 0

    def __enter__(self):
        self.start = time.monotonic()
        return self

    def __exit__(self, *args):
        self.elapsed_ms = int((time.monotonic() - self.start) * 1000)
