"""Router node — classifies user intent and determines thinking mode.

Fast classification via keyword matching (no LLM call needed).
Routes to either "chat" (simple Q&A) or "tools" (needs data/actions).

What this file does:
    - Extracts the last human message from state.
    - Matches keywords to determine intent category.
    - Returns partial state with intent, thinking_mode, and loop counters.

Customization:
    - Replace ``INTENT_KEYWORDS`` with your domain-specific intent
      categories and keywords.
    - For more sophisticated routing, replace keyword matching with a
      lightweight classifier (e.g., a small fine-tuned model or
      embeddings-based intent detection).
    - Adjust ``DEEP_INTENTS`` to control which intents use extended
      reasoning mode.

Example:
    For a customer-support agent:
        INTENT_KEYWORDS = [
            ("billing", ["invoice", "payment", "charge", "refund", ...]),
            ("technical", ["error", "bug", "crash", "not working", ...]),
            ("account", ["password", "login", "settings", "profile", ...]),
        ]
"""

from __future__ import annotations

import structlog
from langchain_core.messages import HumanMessage

from src.agent.state import SupervisorState
from src.agent.compaction import should_compact, compact_messages

log = structlog.get_logger()

# Intent categories that use fast (no-reasoning) mode
FAST_INTENTS = frozenset({"chat"})
# Intent categories that use deep (extended reasoning) mode
DEEP_INTENTS = frozenset({"review", "analysis"})

# Keyword → intent mapping (checked in priority order; first match wins).
# >>> CUSTOMIZE: Replace with your domain-specific intent categories. <<<
INTENT_KEYWORDS: list[tuple[str, list[str]]] = [
    ("review", [
        "review", "approve", "reject", "override", "inspect",
        "quality check", "flagged", "pending review",
        "supervision", "audit",
    ]),
    ("analysis", [
        "analyze", "report", "metrics", "statistics",
        "performance", "trends", "compare", "benchmark",
    ]),
    ("workflow", [
        "trigger", "run", "start", "execute", "process",
        "schedule", "pipeline", "automate",
    ]),
    ("content", [
        "draft", "compose", "generate", "write", "create",
        "template", "summarize",
    ]),
    ("search", [
        "search", "find", "look up", "show me", "list",
        "get", "what are", "who",
    ]),
    # Generic tools-needed queries
    ("tools", [
        "update", "set", "change", "modify", "configure",
        "delete", "remove", "add",
    ]),
]


async def router_node(state: SupervisorState) -> dict:
    """Classify intent from the last user message.

    Returns partial state update with intent, thinking_mode, and loop counters.
    """
    messages = list(state.get("messages", []))

    # Reactive context compaction — summarize old messages if near budget
    compacted = False
    if should_compact(messages):
        messages = await compact_messages(messages)
        compacted = True
        log.info("router_compaction_triggered", new_count=len(messages))

    last_msg = ""
    for m in reversed(messages):
        if isinstance(m, HumanMessage):
            last_msg = m.content.lower().strip()
            break

    if not last_msg:
        return {
            "intent": "chat",
            "thinking_mode": False,
            "iteration": 1,
            "max_iterations": 10,
            "task_status": "running",
        }

    # Match intent by keywords (first match wins, priority ordered)
    intent = "chat"
    for category, keywords in INTENT_KEYWORDS:
        if any(kw in last_msg for kw in keywords):
            intent = category
            break

    # Determine thinking mode
    thinking_mode = intent in DEEP_INTENTS

    # Map all non-chat intents to "tools" for graph routing
    # (the graph only has chat / tools / supervision edges)
    route_intent = intent
    if intent not in ("chat", "pipeline_supervision"):
        route_intent = "tools"

    log.info(
        "router_classified",
        intent=intent,
        route=route_intent,
        thinking=thinking_mode,
        message_preview=last_msg[:80],
    )

    result: dict = {
        "intent": route_intent,
        "thinking_mode": thinking_mode,
        "iteration": 1,
        "max_iterations": 10,
        "task_status": "running",
    }
    if compacted:
        result["messages"] = messages
    return result
