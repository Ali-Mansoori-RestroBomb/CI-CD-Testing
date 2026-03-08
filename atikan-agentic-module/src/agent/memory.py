"""Long-term memory layer for the agent.

Uses LangGraph's store abstraction (``BaseStore``) for cross-thread memory
that persists across conversations.  Memory is organized by namespace
tuples, enabling structured storage of user preferences, decisions,
interaction patterns, and outcome tracking.

What this file does:
    - Defines namespace helpers for structured memory keys.
    - Provides save/fetch functions for preferences, decisions, patterns.
    - Builds a formatted memory context string for system-prompt injection.
    - Tracks action outcomes for cross-session learning.

Customization:
    - Add new namespaces for your domain (e.g., ``ns_orders``,
      ``ns_tickets``, ``ns_projects``).
    - Extend ``get_user_memory_context()`` to include domain-specific
      memory sections in the LLM system prompt.
    - Replace ``record_action_outcome()`` with your own outcome schema.

Example:
    For a support agent, add:
        def ns_ticket_history(user_id: str) -> tuple[str, ...]:
            return ("user", user_id, "ticket_history")
"""

from __future__ import annotations

from datetime import datetime, timezone

from langgraph.store.base import BaseStore


# ── Namespace Helpers ────────────────────────────────────────────────
# Each namespace is a tuple of strings forming a hierarchical key.
# All namespaces are scoped to user_id for strict tenant isolation.


def ns_preferences(user_id: str) -> tuple[str, ...]:
    """Namespace for user preferences (tone, focus areas, defaults)."""
    return ("user", user_id, "preferences")


def ns_decisions(user_id: str) -> tuple[str, ...]:
    """Namespace for past decisions (overrides, exclusions, approvals)."""
    return ("user", user_id, "decisions")


def ns_context(user_id: str) -> tuple[str, ...]:
    """Namespace for accumulated user context (frequent queries, patterns)."""
    return ("user", user_id, "context")


def ns_outcomes(user_id: str) -> tuple[str, ...]:
    """Namespace for action outcome tracking (cross-session learning)."""
    return ("user", user_id, "outcomes")


def ns_review_patterns(user_id: str) -> tuple[str, ...]:
    """Namespace for review patterns (common issues, auto-corrections)."""
    return ("user", user_id, "review_patterns")


# ── Save / Fetch Helpers ────────────────────────────────────────────


async def save_preference(
    store: BaseStore,
    user_id: str,
    key: str,
    value: str,
) -> None:
    """Save a user preference to long-term memory."""
    await store.aput(
        ns_preferences(user_id),
        key,
        {"value": value},
    )


async def save_decision(
    store: BaseStore,
    user_id: str,
    key: str,
    action: str,
    detail: str,
) -> None:
    """Save a notable decision to long-term memory."""
    await store.aput(
        ns_decisions(user_id),
        key,
        {"action": action, "detail": detail},
    )


async def save_review_pattern(
    store: BaseStore,
    user_id: str,
    key: str,
    pattern: str,
    frequency: int = 1,
) -> None:
    """Save a review pattern (e.g., recurring issue type) to long-term memory."""
    await store.aput(
        ns_review_patterns(user_id),
        key,
        {"pattern": pattern, "frequency": frequency},
    )


# ── Context Builder ─────────────────────────────────────────────────


async def get_user_memory_context(store: BaseStore, user_id: str) -> str:
    """Build a memory context string for injection into the system prompt.

    Fetches preferences, recent decisions, review patterns, and outcome
    history, then formats them as a compact block that the LLM can reference.
    """
    parts: list[str] = []

    # Preferences
    prefs = await store.asearch(ns_preferences(user_id), limit=10)
    if prefs:
        parts.append("**User Preferences:**")
        for item in prefs:
            val = item.value
            if isinstance(val, dict) and "value" in val:
                parts.append(f"- {item.key}: {val['value']}")

    # Recent decisions
    decisions = await store.asearch(ns_decisions(user_id), limit=5)
    if decisions:
        parts.append("\n**Recent Decisions:**")
        for item in decisions:
            val = item.value
            if isinstance(val, dict):
                action = val.get("action", "")
                detail = val.get("detail", "")
                parts.append(f"- {action}: {detail}")

    # Review patterns
    review_patterns = await store.asearch(ns_review_patterns(user_id), limit=5)
    if review_patterns:
        parts.append("\n**Review Patterns:**")
        for item in review_patterns:
            val = item.value
            if isinstance(val, dict):
                parts.append(
                    f"- {val.get('pattern', '')} (seen {val.get('frequency', 1)}x)"
                )

    # Cross-session learning
    learning_ctx = await get_learning_context(store, user_id)
    if learning_ctx:
        parts.append(f"\n{learning_ctx}")

    return "\n".join(parts) if parts else ""


# ── Cross-Session Outcome Learning ──────────────────────────────────


async def record_action_outcome(
    store: BaseStore,
    user_id: str,
    *,
    action_id: str,
    action_type: str,
    entity_name: str,
    outcome: str,
    notes: str = "",
    score: float | None = None,
    metadata: dict | None = None,
) -> None:
    """Record an action outcome for cross-session learning.

    Stores the outcome as episodic memory that the agent can reference
    when making future decisions about similar entities or actions.

    Args:
        store: LangGraph memory store.
        user_id: Tenant-scoped user ID.
        action_id: Unique ID for this action (used as memory key).
        action_type: Category of action (e.g., "request", "task", "order").
        entity_name: Name of the entity acted upon.
        outcome: Result label (e.g., "success", "failure", "pending").
        notes: Free-form notes about the outcome.
        score: Optional numeric quality score (0.0–1.0).
        metadata: Optional additional structured data.
    """
    namespace = ns_outcomes(user_id)
    key = f"action_{action_id}"

    await store.aput(
        namespace,
        key,
        {
            "action_id": action_id,
            "action_type": action_type,
            "entity_name": entity_name,
            "outcome": outcome,
            "notes": notes,
            "score": score,
            "metadata": metadata or {},
            "recorded_at": datetime.now(timezone.utc).isoformat(),
        },
    )


async def get_outcome_patterns(
    store: BaseStore,
    user_id: str,
    *,
    limit: int = 50,
) -> dict:
    """Analyze past action outcomes to identify patterns.

    Returns summary statistics and notable patterns for the agent to use
    when evaluating new opportunities or making decisions.
    """
    namespace = ns_outcomes(user_id)
    items = await store.asearch(namespace, limit=limit)

    if not items:
        return {"total": 0, "patterns": [], "summary": "No outcome data yet."}

    # Aggregate by outcome
    outcomes: dict[str, int] = {}
    entities: dict[str, list[str]] = {}
    scores: dict[str, list[float]] = {}

    for item in items:
        data = item.value
        outcome = data.get("outcome", "unknown")
        entity = data.get("entity_name", "Unknown")
        score = data.get("score")

        outcomes[outcome] = outcomes.get(outcome, 0) + 1
        entities.setdefault(entity, []).append(outcome)

        if score is not None:
            scores.setdefault(outcome, []).append(score)

    # Calculate average scores per outcome
    avg_scores: dict[str, float] = {}
    for outcome, score_list in scores.items():
        if score_list:
            avg_scores[outcome] = round(sum(score_list) / len(score_list), 3)

    # Find patterns
    patterns: list[str] = []

    # Entities with consistent outcomes
    for entity, entity_outcomes in entities.items():
        if len(entity_outcomes) >= 2:
            failure_rate = entity_outcomes.count("failure") / len(entity_outcomes)
            if failure_rate >= 0.75:
                patterns.append(
                    f"High failure rate for {entity} ({failure_rate:.0%})"
                )
            success_rate = entity_outcomes.count("success") / len(entity_outcomes)
            if success_rate >= 0.5:
                patterns.append(
                    f"Good success rate for {entity} ({success_rate:.0%})"
                )

    # Score threshold insights
    if avg_scores.get("success") and avg_scores.get("failure"):
        if avg_scores["success"] > avg_scores["failure"]:
            patterns.append(
                f"Successes have higher avg scores ({avg_scores['success']}) "
                f"vs failures ({avg_scores['failure']})"
            )

    return {
        "total": len(items),
        "outcomes": outcomes,
        "avg_scores": avg_scores,
        "patterns": patterns,
        "summary": f"{len(items)} outcomes tracked. {outcomes}",
    }


async def get_learning_context(store: BaseStore, user_id: str) -> str:
    """Get formatted learning context for injection into system prompts.

    Returns a concise summary of what the agent has learned from
    past action outcomes.
    """
    patterns = await get_outcome_patterns(store, user_id, limit=100)

    if patterns["total"] == 0:
        return ""

    lines = [f"**Outcome History** ({patterns['total']} tracked):"]
    lines.append(f"- Outcomes: {patterns['outcomes']}")

    if patterns["avg_scores"]:
        lines.append(f"- Avg scores by outcome: {patterns['avg_scores']}")

    for pattern in patterns["patterns"][:5]:
        lines.append(f"- {pattern}")

    return "\n".join(lines)
