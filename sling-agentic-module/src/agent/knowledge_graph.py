"""Generic entity knowledge graph with caching.

Stores and retrieves structured knowledge about entities, their
relationships, and interaction patterns.  All data is scoped to a
user/tenant ID for strict isolation.

What this file does:
    - Defines dataclasses for entities, patterns, and knowledge snapshots.
    - Provides a ``TenantKnowledgeGraph`` class with in-memory caching
      and methods to build, query, and format knowledge snapshots.
    - Offers a ``format_for_agent()`` method to inject knowledge context
      into LLM system prompts.

Customization:
    - Replace ``EntityNode``, ``InteractionPattern``, and related classes
      with your domain-specific entity types (e.g., customers, products,
      tickets, orders).
    - Implement ``_build_snapshot()`` to query your database and populate
      the knowledge graph with your domain data.
    - Adjust cache TTLs based on your data freshness requirements.

Example:
    For a customer-support agent:
        @dataclass
        class CustomerNode:
            name: str
            tier: str  # "free" | "pro" | "enterprise"
            tickets_count: int = 0
            satisfaction_score: float = 0.0
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from datetime import datetime, timezone

import structlog

log = structlog.get_logger()


# ── Entity Data Classes ─────────────────────────────────────────────


@dataclass
class EntityNode:
    """A generic entity in the knowledge graph.

    Customize this for your domain.  For example, in an e-commerce system
    this might represent a product or supplier; in a support system, a
    customer or service.
    """
    name: str
    entity_type: str = "generic"  # e.g., "customer", "product", "service"
    interaction_count: int = 0
    success_rate: float = 0.0
    attributes: dict = field(default_factory=dict)
    related_entities: list[str] = field(default_factory=list)
    last_interaction: str | None = None


@dataclass
class InteractionPattern:
    """A learned pattern from interaction history."""
    pattern_type: str  # e.g., "high_success", "recurring_issue", "frequent_entity"
    description: str
    confidence: float
    metadata: dict = field(default_factory=dict)


@dataclass
class KnowledgeSnapshot:
    """Complete knowledge state for a user/tenant.

    This is the cached result of ``_build_snapshot()``.  Add fields as
    needed for your domain.
    """
    user_id: str
    entity_nodes: dict[str, EntityNode]
    patterns: list[InteractionPattern]
    total_interactions: int = 0
    overall_success_rate: float = 0.0
    top_entity_types: list[str] = field(default_factory=list)
    generated_at: str = ""


# ── Knowledge Graph ─────────────────────────────────────────────────


class TenantKnowledgeGraph:
    """Per-user/tenant knowledge graph built from interaction history.

    All queries are scoped to ``user_id`` — no cross-tenant data leakage.

    The graph caches snapshots in memory with a configurable TTL to avoid
    redundant database queries.
    """

    # In-memory cache: user_id → (timestamp, snapshot)
    _cache: dict[str, tuple[float, KnowledgeSnapshot]] = {}
    _CACHE_TTL = 300.0  # 5 minutes

    async def get_snapshot(self, session, user_id) -> KnowledgeSnapshot:
        """Get or build the knowledge snapshot for a user.

        Args:
            session: Your async database session (SQLAlchemy AsyncSession,
                     or any async context you need).
            user_id: User/tenant identifier (UUID or string).
        """
        uid_str = str(user_id)
        now = time.monotonic()

        cached = self._cache.get(uid_str)
        if cached and (now - cached[0]) < self._CACHE_TTL:
            return cached[1]

        snapshot = await self._build_snapshot(session, user_id)
        self._cache[uid_str] = (now, snapshot)
        return snapshot

    async def _build_snapshot(self, session, user_id) -> KnowledgeSnapshot:
        """Build the knowledge graph from interaction history.

        >>> CUSTOMIZE THIS METHOD <<<

        Replace the placeholder implementation below with queries against
        your own database tables.  The method should:
        1. Fetch relevant records scoped to ``user_id``.
        2. Build ``EntityNode`` instances for each entity.
        3. Extract ``InteractionPattern`` instances from the data.
        4. Return a complete ``KnowledgeSnapshot``.
        """
        # ── Placeholder: return an empty snapshot ──
        # In a real system, you would query your DB here.  For example:
        #
        #   from sqlalchemy import select
        #   from src.models.order import Order
        #   from src.models.customer import Customer
        #
        #   stmt = (
        #       select(Order, Customer)
        #       .join(Customer, Order.customer_id == Customer.id)
        #       .where(Order.user_id == user_id)
        #       .order_by(Order.created_at.desc())
        #       .limit(200)
        #   )
        #   result = await session.execute(stmt)
        #   rows = result.all()
        #
        #   # ... build entity_nodes and patterns from rows ...

        snapshot = KnowledgeSnapshot(
            user_id=str(user_id),
            entity_nodes={},
            patterns=[],
            total_interactions=0,
            overall_success_rate=0.0,
            top_entity_types=[],
            generated_at=datetime.now(timezone.utc).isoformat(),
        )
        return snapshot

    def _extract_patterns(
        self,
        interactions: list,
        entity_nodes: dict[str, EntityNode],
    ) -> list[InteractionPattern]:
        """Extract learned patterns from interaction history.

        Override this with your domain-specific pattern detection logic.
        """
        patterns: list[InteractionPattern] = []

        # Example: detect entities with many interactions
        for name, node in entity_nodes.items():
            if node.interaction_count >= 5:
                patterns.append(InteractionPattern(
                    pattern_type="frequent_entity",
                    description=(
                        f"Frequently interacted with {name} "
                        f"({node.interaction_count} times)"
                    ),
                    confidence=0.9,
                    metadata={"entity": name, "count": node.interaction_count},
                ))

        return patterns

    def format_for_agent(
        self, snapshot: KnowledgeSnapshot, max_chars: int = 2000,
    ) -> str:
        """Format the knowledge graph as context for the agent system prompt."""
        lines: list[str] = []
        lines.append(
            f"## Knowledge Graph ({snapshot.total_interactions} interactions)"
        )
        if snapshot.overall_success_rate:
            lines.append(f"- Overall success rate: {snapshot.overall_success_rate:.0%}")
        if snapshot.top_entity_types:
            lines.append(
                f"- Top entity types: {', '.join(snapshot.top_entity_types[:3])}"
            )

        # Top entities by interaction count
        top_entities = sorted(
            snapshot.entity_nodes.values(),
            key=lambda e: e.interaction_count,
            reverse=True,
        )[:5]
        if top_entities:
            lines.append("\n### Top Entities")
            for entity in top_entities:
                lines.append(
                    f"- {entity.name} ({entity.entity_type}): "
                    f"{entity.interaction_count} interactions, "
                    f"{entity.success_rate:.0%} success"
                )

        # Patterns
        if snapshot.patterns:
            lines.append("\n### Learned Patterns")
            for p in snapshot.patterns[:5]:
                lines.append(f"- [{p.pattern_type}] {p.description}")

        text = "\n".join(lines)
        return text[:max_chars]

    @classmethod
    def invalidate(cls, user_id: str) -> None:
        """Clear cached snapshot for a user."""
        cls._cache.pop(user_id, None)
