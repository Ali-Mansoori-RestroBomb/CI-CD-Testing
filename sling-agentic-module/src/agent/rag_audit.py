"""In-memory ring-buffer audit trail for agent operations.

Provides observability into:
- RAG / knowledge retrieval events
- Tool execution events
- Confidence gate decisions
- Tenant boundary checks

This complements the DB-backed ``audit.py`` with a lightweight,
in-memory buffer for real-time monitoring and debugging.

What this file does:
    - ``log_rag_retrieval()`` — records a knowledge retrieval event.
    - ``log_tool_execution()`` — records a tool execution event.
    - ``log_confidence_gate()`` — records a confidence gate decision.
    - ``get_recent_events()`` — queries the ring buffer with filters.
    - ``get_user_stats()`` — aggregates stats from the buffer.

Customization:
    - Adjust ``_MAX_BUFFER`` for your memory budget.
    - Add new event types for your domain.
    - Replace the ring buffer with a proper time-series store or
      streaming sink for production scale.

Example:
    log_rag_retrieval(
        user_id="abc", question="How to reset?",
        source="rag_exact", similarity=0.95,
    )
"""

from __future__ import annotations

from dataclasses import dataclass, field, asdict
from datetime import datetime, timezone
from uuid import uuid4

import structlog

log = structlog.get_logger()

# In-memory ring buffer for recent audit events
_audit_buffer: list[dict] = []
_MAX_BUFFER = 1000


@dataclass
class AuditEvent:
    """A single audit event."""
    event_id: str
    event_type: str  # "rag_retrieval" | "tool_execution" | "confidence_gate"
    user_id: str
    timestamp: str
    metadata: dict = field(default_factory=dict)
    duration_ms: int = 0
    success: bool = True
    error: str | None = None


def log_rag_retrieval(
    user_id: str,
    question: str,
    source: str,  # "rag_exact" | "rag_fuzzy" | "rag_miss"
    similarity: float = 0.0,
    answer_preview: str = "",
    latency_ms: int = 0,
) -> None:
    """Log a RAG / knowledge retrieval event."""
    event = AuditEvent(
        event_id=str(uuid4()),
        event_type="rag_retrieval",
        user_id=user_id,
        timestamp=datetime.now(timezone.utc).isoformat(),
        metadata={
            "question": question[:200],
            "source": source,
            "similarity": round(similarity, 4),
            "answer_preview": answer_preview[:100],
        },
        duration_ms=latency_ms,
        success=source != "rag_miss",
    )
    _append_event(event)
    log.info(
        "rag_audit",
        user_id=user_id,
        source=source,
        similarity=round(similarity, 4),
        question=question[:80],
    )


def log_tool_execution(
    user_id: str,
    tool_name: str,
    args: dict,
    result_preview: str = "",
    duration_ms: int = 0,
    success: bool = True,
    error: str | None = None,
) -> None:
    """Log a tool execution event."""
    # Sanitize args (remove sensitive data)
    safe_args = {
        k: v for k, v in args.items()
        if k not in ("password", "token", "secret", "api_key")
    }

    event = AuditEvent(
        event_id=str(uuid4()),
        event_type="tool_execution",
        user_id=user_id,
        timestamp=datetime.now(timezone.utc).isoformat(),
        metadata={
            "tool": tool_name,
            "args": safe_args,
            "result_preview": result_preview[:200],
        },
        duration_ms=duration_ms,
        success=success,
        error=error,
    )
    _append_event(event)


def log_confidence_gate(
    user_id: str,
    field_label: str,
    confidence: float,
    decision: str,  # "auto_approve" | "human_review" | "reject"
    source: str = "",
) -> None:
    """Log a confidence gate decision."""
    event = AuditEvent(
        event_id=str(uuid4()),
        event_type="confidence_gate",
        user_id=user_id,
        timestamp=datetime.now(timezone.utc).isoformat(),
        metadata={
            "field": field_label[:100],
            "confidence": round(confidence, 4),
            "decision": decision,
            "source": source,
        },
    )
    _append_event(event)


def get_recent_events(
    user_id: str | None = None,
    event_type: str | None = None,
    limit: int = 50,
) -> list[dict]:
    """Get recent audit events, optionally filtered."""
    events = _audit_buffer.copy()
    if user_id:
        events = [e for e in events if e.get("user_id") == user_id]
    if event_type:
        events = [e for e in events if e.get("event_type") == event_type]
    return events[-limit:]


def get_user_stats(user_id: str) -> dict:
    """Get aggregate stats for a user from the audit buffer."""
    events = [e for e in _audit_buffer if e.get("user_id") == user_id]

    rag_events = [e for e in events if e.get("event_type") == "rag_retrieval"]
    tool_events = [e for e in events if e.get("event_type") == "tool_execution"]
    gate_events = [e for e in events if e.get("event_type") == "confidence_gate"]

    rag_hits = sum(1 for e in rag_events if e.get("success"))
    rag_total = len(rag_events) or 1

    gate_confidence_sum = sum(
        e.get("metadata", {}).get("confidence", 0) for e in gate_events
    )

    return {
        "total_events": len(events),
        "rag_retrievals": len(rag_events),
        "rag_hit_rate": round(rag_hits / rag_total, 3),
        "tool_executions": len(tool_events),
        "confidence_gates": len(gate_events),
        "avg_confidence": (
            round(gate_confidence_sum / len(gate_events), 3)
            if gate_events else 0
        ),
    }


def _append_event(event: AuditEvent) -> None:
    """Append to ring buffer."""
    _audit_buffer.append(asdict(event))
    if len(_audit_buffer) > _MAX_BUFFER:
        _audit_buffer.pop(0)
