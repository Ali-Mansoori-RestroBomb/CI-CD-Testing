"""Data structures for agent supervision / quality-review workflows.

These dataclasses carry context INTO the supervision node (what needs
review) and carry the agent's assessment OUT (what the verdict is).

What this file does:
    - ``ReviewContext`` — the payload describing what needs to be reviewed.
    - ``SupervisionResult`` — the structured verdict from the agent.

Customization:
    - Add domain-specific fields to ``ReviewContext`` (e.g., order details,
      document sections, generated content).
    - Extend ``SupervisionResult`` with domain-specific verdict categories.

Example:
    For a content-moderation system:
        @dataclass
        class ReviewContext:
            content_id: uuid.UUID
            content_type: str  # "comment" | "post" | "review"
            text: str
            author_id: uuid.UUID
            flagged_by: str  # "auto" | "user_report"
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any


@dataclass
class ReviewContext:
    """Context passed to the agent for quality review / supervision.

    This is a generic container.  Populate it with whatever data the
    supervision node needs to make a quality assessment.
    """

    # Identifiers
    item_id: uuid.UUID
    user_id: uuid.UUID

    # Item metadata
    item_type: str  # e.g., "document", "form_submission", "generated_content"
    item_name: str
    category: str | None = None

    # The data to review — list of dicts with field-level detail
    field_resolutions: list[dict[str, Any]] = field(default_factory=list)

    # Quality metrics
    overall_confidence: float | None = None
    min_field_confidence: float | None = None
    confidence_routing: str | None = None  # e.g., "HIGH" | "MEDIUM" | "LOW"

    # Summary stats
    total_fields: int = 0
    resolved_fields: int = 0
    unresolved_fields: int = 0

    # Arbitrary extra data
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass
class SupervisionResult:
    """Agent's review assessment and recommendations.

    Returned by the supervision node after analyzing a ``ReviewContext``.
    """

    # Verdict: "approved" | "needs_attention" | "rejected"
    status: str

    # Detailed findings
    issues: list[str] = field(default_factory=list)
    suggestions: list[str] = field(default_factory=list)
    agent_reasoning: str = ""

    # Optional: override the confidence routing
    recommended_routing: str | None = None

    # Latency tracking
    latency_ms: int = 0
