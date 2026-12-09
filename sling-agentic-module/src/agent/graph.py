"""Build the LangGraph agent graph.

Graph structure
---------------
    USER_QUERY → router → chat (simple Q&A)       → END
                        → tools (needs data/actions) → response → END
                        → supervision (automated QA)  → END

When a confirm-permission tool is called, ``interrupt()`` inside the tools
node pauses the graph automatically.  On resume via ``Command(resume=...)``,
the tools node re-executes and continues to the response node.

The supervision node is invoked programmatically (not by user chat) to
review automated outputs before they are committed.

What this file does:
    Defines the graph topology, conditional routing functions, and retry
    policy.  Call ``build_supervisor_graph().compile(checkpointer=...,
    store=...)`` to get a runnable graph.

Customization:
    - Add new nodes for domain-specific workflows (e.g., "escalation",
      "triage") and wire them with conditional edges.
    - Adjust ``max_iterations`` and ``error_count`` thresholds in the
      routing functions.
    - Change the retry policy for transient-error resilience.

Example:
    To add an "escalation" node:
        builder.add_node("escalation", escalation_node, retry=retry)
        builder.add_conditional_edges("router", route_fn, {
            ..., "escalation": "escalation",
        })
        builder.add_edge("escalation", END)
"""

from __future__ import annotations

import structlog
from langgraph.graph import StateGraph, END
from langgraph.types import RetryPolicy

from src.agent.state import SupervisorState
from src.agent.nodes.router import router_node
from src.agent.nodes.chat import chat_node
from src.agent.nodes.tools import tool_node
from src.agent.nodes.response import response_node
from src.agent.nodes.supervision import supervision_node

log = structlog.get_logger()


def route_after_router(state: SupervisorState) -> str:
    """Conditional edge: route based on classified intent.

    - "chat"                 → direct LLM response (no tools)
    - "pipeline_supervision" → automated quality review
    - anything else          → tool node (needs data or actions)
    """
    intent = state.get("intent", "chat")
    if intent == "chat":
        return "chat"
    if intent == "pipeline_supervision":
        return "supervision"
    return "tools"


def route_after_tools(state: SupervisorState) -> str:
    """Conditional edge: decide what happens after tool execution.

    - error_count >= 3   → response (synthesize partial results)
    - max iterations hit → response (safety valve)
    - otherwise          → response (normal completion)

    Note: approval pausing is handled by ``interrupt()`` inside the tools
    node, not by routing.  The graph pauses automatically on GraphInterrupt.
    """
    if state.get("error_count", 0) >= 3:
        log.warning("max_errors_reached", count=state.get("error_count", 0))
        return "response"

    iteration = state.get("iteration", 0)
    if iteration >= state.get("max_iterations", 10):
        log.warning("max_iterations_reached", iteration=iteration)
        return "response"

    return "response"


def build_supervisor_graph() -> StateGraph:
    """Build and return the uncompiled StateGraph.

    Call ``.compile(checkpointer=..., store=...)`` on the result to get a
    runnable graph with durable execution.
    """
    builder = StateGraph(SupervisorState)

    # ── Retry policy for transient errors (connection reset, timeout) ──
    retry = RetryPolicy(max_attempts=2, initial_interval=1.0, backoff_factor=2.0)

    # ── Add nodes ──
    builder.add_node("router", router_node, retry=retry)
    builder.add_node("chat", chat_node, retry=retry)
    builder.add_node("tools", tool_node, retry=retry)
    builder.add_node("supervision", supervision_node, retry=retry)
    builder.add_node("response", response_node, retry=retry)

    # ── Entry point ──
    builder.set_entry_point("router")

    # ── Edges ──
    builder.add_conditional_edges("router", route_after_router, {
        "chat": "chat",
        "tools": "tools",
        "supervision": "supervision",
    })

    builder.add_conditional_edges("tools", route_after_tools, {
        "response": "response",
    })

    # Terminal edges
    builder.add_edge("chat", END)
    builder.add_edge("supervision", END)
    builder.add_edge("response", END)

    log.info("agent_graph_built", nodes=5, edges=7)
    return builder
