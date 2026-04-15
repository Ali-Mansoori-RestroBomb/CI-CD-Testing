"""LangGraph state schema for the agent graph.

This module defines the single source of truth (SupervisorState) that flows
through every node in the graph. LangGraph reducers handle partial state
merges so each node only returns the fields it modifies.

What this file does:
    Defines the TypedDict state schema with annotated reducers for
    accumulating messages, errors, and iteration counts.

Customization:
    - Add domain-specific fields (e.g., order_id, ticket_id) alongside
      the generic ones. Keep reducers on fields that accumulate.
    - The supervision_context / supervision_result fields support any
      dict payload — define your own schema in context.py.

Example:
    For a customer-support agent, you might add:
        ticket_id: str | None
        customer_tier: str | None  # "free" | "pro" | "enterprise"
        escalation_level: int
"""

from __future__ import annotations

from typing import Annotated, Any, TypedDict
from operator import add

from langchain_core.messages import BaseMessage
from langgraph.graph.message import add_messages


class SupervisorState(TypedDict):
    """Full state for the agent graph.

    Reducers
    --------
    - messages : add_messages  — deduplicates by ID, appends new messages.
    - pending_approvals : add  — accumulates approval request dicts.
    - error_count : add        — increments per failed tool call.
    - iteration : add          — increments per graph loop.
    """

    # ── Conversation ──
    # Accumulated via add_messages reducer (handles dedup by message ID).
    messages: Annotated[list[BaseMessage], add_messages]

    # ── Task routing ──
    # Set by the router node. Values are domain-specific; defaults provided.
    # Examples: "chat", "tools", "review", "supervision"
    intent: str | None
    # When True, the LLM uses extended reasoning (if supported by the model).
    thinking_mode: bool

    # ── Current operation ──
    # Free-form description of the current task for logging / display.
    current_task: str | None
    # Lifecycle: pending → running → awaiting_approval → done → error
    task_status: str | None
    # Last tool execution output — overwritten on each step.
    tool_results: dict | None

    # ── Approval queue ──
    # Each node can append approval-request dicts via the ``add`` reducer.
    pending_approvals: Annotated[list[dict], add]

    # ── Error tracking ──
    # Accumulated integer; the graph routes to "response" once this exceeds a
    # threshold (default 3 — see graph.py).
    error_count: Annotated[int, add]
    # Human-readable description of the last error.
    last_error: str | None

    # ── Loop control ──
    # Safety valve: the graph stops after max_iterations loops.
    iteration: Annotated[int, add]
    max_iterations: int  # Default 10

    # ── User context ──
    # Unique identifier for the current user / tenant.
    user_id: str
    # Optional UI context hint (e.g., which page the user is viewing).
    page_context: str

    # ── Model tracking ──
    # Populated by nodes after each LLM call for observability.
    last_model_used: str | None
    last_latency_ms: int | None

    # ── Cost tracking ──
    # Accumulated across all LLM calls in this session.
    cost_usd: float
    input_tokens: Annotated[int, add]
    output_tokens: Annotated[int, add]
    model_calls: Annotated[int, add]

    # ── Supervision (optional) ──
    # Arbitrary dict payload for quality-review workflows.  Set by the
    # orchestrator when invoking the graph for automated review.
    supervision_context: dict[str, Any] | None
    supervision_result: dict[str, Any] | None
