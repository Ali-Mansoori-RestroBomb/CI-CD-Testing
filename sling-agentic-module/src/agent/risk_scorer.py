"""Risk scoring for tool actions — determines permission level dynamically.

Static risk levels per tool + argument-based heuristics that can upgrade
a tool's risk level (e.g., price change >50% bumps MEDIUM → HIGH).

Usage::

    from src.agent.risk_scorer import score_risk, RiskLevel

    level = score_risk("update_item_price", {"new_price": 999, "item_id": "abc"})
    if level == RiskLevel.HIGH:
        # require explicit confirmation, no auto-approve timeout
"""

from __future__ import annotations

from enum import Enum
from typing import Any


class RiskLevel(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


# Static risk assignments per tool name (without "tool_" prefix)
TOOL_RISK_LEVELS: dict[str, RiskLevel] = {
    # Read tools — LOW
    "query_orders": RiskLevel.LOW,
    "query_top_items": RiskLevel.LOW,
    "query_item_performance": RiskLevel.LOW,
    "query_time_patterns": RiskLevel.LOW,
    "query_reviews": RiskLevel.LOW,
    "query_category_breakdown": RiskLevel.LOW,
    "query_customers": RiskLevel.LOW,
    # Write tools — MEDIUM or HIGH
    "update_item_availability": RiskLevel.MEDIUM,
    "update_item_price": RiskLevel.HIGH,
    "create_announcement": RiskLevel.HIGH,
}

# Auto-approve timeout in seconds for MEDIUM-risk tools (client-side countdown)
MEDIUM_AUTO_APPROVE_TIMEOUT_S = 15


def score_risk(tool_name: str, tool_args: dict[str, Any] | None = None) -> RiskLevel:
    """Score the risk of a tool call.

    Starts with the static level from TOOL_RISK_LEVELS, then applies
    argument-based heuristics that can only upgrade (never downgrade) the level.
    """
    # Normalize: strip "tool_" prefix if present
    name = tool_name.removeprefix("tool_")
    base_level = TOOL_RISK_LEVELS.get(name, RiskLevel.LOW)

    if tool_args is None:
        return base_level

    # Heuristic: bulk operations always HIGH
    if tool_args.get("batch") or tool_args.get("bulk"):
        return RiskLevel.HIGH

    # Heuristic: announcement to "all" is HIGH (already is, but explicit)
    if name == "create_announcement" and tool_args.get("target") == "all":
        return RiskLevel.HIGH

    return base_level
