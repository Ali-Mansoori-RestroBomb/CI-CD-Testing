"""Entity intelligence service -- builds deep understanding of entities from data.

PURPOSE:
    Provides rich entity snapshots, narratives, strength analysis, and
    personalization signals that the agent uses to produce context-aware,
    data-driven responses. An 'entity' can be a user, customer, organization,
    product, or any domain object you want to deeply understand.

ARCHITECTURE:
    - EntitySnapshot: A comprehensive, cached snapshot of an entity
    - EntityIntelligence: Builds snapshots from multiple data sources
    - Formatters: Convert snapshots into context strings for different
      LLM prompt positions (system prompt, tool context, response context)

CUSTOMIZATION POINTS:
    - EntitySnapshot: Add/remove fields for your domain
    - EntityDataProvider: Implement with your database models
    - _infer_*: Override inference methods for domain-specific logic
    - format_for_*: Customize context formatting for your LLM prompts

EXAMPLE DIRECTIONS:
    - Customer intelligence: Track preferences, purchase history, support patterns
    - Product intelligence: Track usage metrics, feature adoption, satisfaction
    - Organization intelligence: Track team structure, technology stack, growth
    - Content creator intelligence: Track topics, engagement, audience demographics
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any, Protocol
from uuid import UUID

import structlog

log = structlog.get_logger()


# ---------------------------------------------------------------------------
# Cache
# ---------------------------------------------------------------------------
_snapshot_cache: dict[UUID, tuple[float, "EntitySnapshot"]] = {}
_CACHE_TTL = 300  # 5 minutes
_MAX_CACHE = 50


# ---------------------------------------------------------------------------
# Data provider protocol
# ---------------------------------------------------------------------------

class EntityDataProvider(Protocol):
    """Protocol for loading entity data from your persistence layer.

    CUSTOMIZE: Implement this with your database models and ORM.
    Each method returns a dict or list of dicts with the entity's data.
    """

    async def load_profile(self, entity_id: UUID) -> dict | None:
        """Load the entity's core profile data.

        Expected keys (CUSTOMIZE for your domain):
            - name: str
            - role/type: str
            - level/tier: str
            - skills/capabilities: list[str]
            - history: list[dict]
            - metrics: list[dict]
            - goals: str
        """
        ...

    async def load_activity_patterns(self, entity_id: UUID) -> dict:
        """Load activity/interaction patterns.

        Expected keys (CUSTOMIZE for your domain):
            - total_actions: int
            - success_rate: float
            - top_categories: list[str]
            - avg_quality_score: float
            - approval_rate: float
        """
        ...

    async def load_interaction_stats(self, entity_id: UUID) -> dict:
        """Load interaction/engagement statistics.

        Expected keys (CUSTOMIZE for your domain):
            - total_interactions: int
            - response_rate: float
        """
        ...


# ---------------------------------------------------------------------------
# Snapshot dataclass
# ---------------------------------------------------------------------------

@dataclass
class EntitySnapshot:
    """Comprehensive snapshot of an entity for agent context.

    CUSTOMIZE: Add or remove fields based on what your agent needs
    to know about each entity to personalize responses.

    Example domain-specific fields:
        - Customer: subscription_tier, lifetime_value, churn_risk
        - Product: adoption_rate, satisfaction_score, feature_usage
        - Organization: team_size, tech_stack, growth_stage
    """

    # Identity
    name: str = ""
    entity_type: str = ""       # e.g., "user", "customer", "organization"
    level: str = ""             # e.g., "junior", "premium", "enterprise"

    # Profile
    narrative: str = ""         # Summary narrative of the entity
    top_capabilities: list[str] = field(default_factory=list)
    differentiators: list[str] = field(default_factory=list)
    growth_areas: list[str] = field(default_factory=list)

    # Activity intelligence
    total_actions: int = 0
    success_rate: float = 0.0
    preferred_categories: list[str] = field(default_factory=list)
    strongest_areas: list[str] = field(default_factory=list)
    avg_quality_score: float = 0.0
    approval_rate: float = 0.0

    # Communication style
    preferred_tone: str = "professional"
    common_themes: list[str] = field(default_factory=list)

    # Interaction stats
    total_interactions: int = 0
    interaction_response_rate: float = 0.0


# ---------------------------------------------------------------------------
# Intelligence service
# ---------------------------------------------------------------------------

class EntityIntelligence:
    """Builds deep entity understanding from multiple data sources.

    USAGE:
        ```python
        data_provider = MyEntityDataProvider(db_session)
        intel = EntityIntelligence(data_provider)
        snapshot = await intel.build_snapshot(entity_id)
        context = intel.format_for_agent_chat(snapshot)
        ```

    CUSTOMIZE: Override the _build_*, _infer_*, and _extract_* methods
    to implement domain-specific intelligence logic.
    """

    def __init__(self, data_provider: EntityDataProvider):
        self._data = data_provider

    async def build_snapshot(self, entity_id: UUID) -> EntitySnapshot:
        """Build a comprehensive entity snapshot. Cached for 5 minutes."""
        now = time.time()

        # Check cache
        if entity_id in _snapshot_cache:
            ts, cached = _snapshot_cache[entity_id]
            if now - ts < _CACHE_TTL:
                return cached

        # Evict stale entries
        if len(_snapshot_cache) >= _MAX_CACHE:
            expired = [k for k, (ts, _) in _snapshot_cache.items() if now - ts > _CACHE_TTL]
            for k in expired:
                _snapshot_cache.pop(k, None)
            if len(_snapshot_cache) >= _MAX_CACHE:
                oldest = min(_snapshot_cache, key=lambda k: _snapshot_cache[k][0])
                _snapshot_cache.pop(oldest, None)

        snapshot = EntitySnapshot()

        # Load profile
        profile = await self._data.load_profile(entity_id)
        if profile:
            snapshot.name = profile.get("name", "")
            snapshot.entity_type = profile.get("type", profile.get("role", ""))
            snapshot.level = self._infer_level(profile)
            snapshot.narrative = self._build_narrative(profile)
            snapshot.top_capabilities = self._rank_capabilities(profile)
            snapshot.differentiators = self._extract_differentiators(profile)
            snapshot.growth_areas = self._identify_growth_areas(profile)
            snapshot.preferred_tone = self._detect_tone(profile)
            snapshot.common_themes = self._extract_themes(profile)

        # Load activity patterns
        patterns = await self._data.load_activity_patterns(entity_id)
        if patterns:
            snapshot.total_actions = patterns.get("total_actions", 0)
            snapshot.success_rate = patterns.get("success_rate", 0.0)
            snapshot.preferred_categories = patterns.get("top_categories", [])
            snapshot.avg_quality_score = patterns.get("avg_quality_score", 0.0)
            snapshot.approval_rate = patterns.get("approval_rate", 0.0)

        # Load interaction stats
        interaction_stats = await self._data.load_interaction_stats(entity_id)
        if interaction_stats:
            snapshot.total_interactions = interaction_stats.get("total_interactions", 0)
            snapshot.interaction_response_rate = interaction_stats.get("response_rate", 0.0)

        _snapshot_cache[entity_id] = (now, snapshot)
        return snapshot

    # -- Formatting for different LLM prompt positions ---------------------

    def format_for_agent_chat(self, snapshot: EntitySnapshot) -> str:
        """Format snapshot as context for the agent system prompt.

        Produces a structured section that lets the agent personalize
        every response without extra queries.

        CUSTOMIZE: Adjust the fields and formatting to match your
        agent's system prompt structure.
        """
        if not snapshot.name:
            return ""

        lines: list[str] = ["## About This Entity"]

        identity_parts = [f"Name: {snapshot.name}"]
        if snapshot.entity_type:
            identity_parts.append(f"Type: {snapshot.entity_type}")
        if snapshot.level:
            identity_parts.append(f"Level: {snapshot.level}")
        lines.append(" | ".join(identity_parts))

        if snapshot.narrative:
            lines.append(f"Summary: {snapshot.narrative}")
        if snapshot.top_capabilities:
            lines.append(f"Capabilities: {', '.join(snapshot.top_capabilities[:8])}")
        if snapshot.differentiators:
            lines.append(f"Differentiators: {'; '.join(snapshot.differentiators[:3])}")

        activity_parts: list[str] = []
        if snapshot.total_actions:
            activity_parts.append(f"{snapshot.total_actions} total actions")
        if snapshot.success_rate:
            activity_parts.append(f"{snapshot.success_rate:.0%} success rate")
        if snapshot.approval_rate:
            activity_parts.append(f"{snapshot.approval_rate:.0%} approval rate")
        if activity_parts:
            lines.append(f"Activity: {', '.join(activity_parts)}")

        if snapshot.preferred_categories:
            lines.append(f"Top categories: {', '.join(snapshot.preferred_categories[:3])}")

        lines.append(f"Tone: {snapshot.preferred_tone}")

        if snapshot.common_themes:
            lines.append(f"Themes: {', '.join(snapshot.common_themes)}")
        if snapshot.growth_areas:
            lines.append(f"Growth areas: {', '.join(snapshot.growth_areas[:3])}")

        return "\n".join(lines)

    def format_for_tool_context(self, snapshot: EntitySnapshot) -> str:
        """Format snapshot as context for tool execution.

        Emphasizes actionable intelligence: capabilities, track record,
        and proven patterns that inform tool parameter selection.

        CUSTOMIZE: Include the data points your tools need most.
        """
        if not snapshot.name:
            return ""

        lines: list[str] = ["## Entity Intelligence for Tool Context"]

        # Communication style guidance
        # CUSTOMIZE: Map your levels/tiers to communication guidance
        tone_guide = {
            "authoritative": "Use confident, direct language. Lead with outcomes.",
            "confident": "Use assertive but approachable language. Balance metrics with narrative.",
            "professional": "Use clear, professional language. Show engagement without overstatement.",
        }
        guide = tone_guide.get(snapshot.preferred_tone, tone_guide["professional"])
        lines.append(f"**Communication Style:** {snapshot.preferred_tone} -- {guide}")

        if snapshot.top_capabilities:
            lines.append(f"**Core Capabilities:** {', '.join(snapshot.top_capabilities[:10])}")

        if snapshot.differentiators:
            lines.append("**Unique Strengths:**")
            for d in snapshot.differentiators[:4]:
                lines.append(f"  - {d}")

        if snapshot.total_actions:
            lines.append(
                f"**Track Record:** {snapshot.total_actions} actions, "
                f"{snapshot.success_rate:.0%} success, "
                f"{snapshot.approval_rate:.0%} approved"
            )

        if snapshot.common_themes:
            lines.append(f"**Proven Themes:** {', '.join(snapshot.common_themes)}")

        return "\n".join(lines)

    def format_for_response(self, snapshot: EntitySnapshot) -> str:
        """Format snapshot as personalization context for response generation.

        Provides name, key data points, and guidelines so the response
        node can reference specific data and personalize tone.

        CUSTOMIZE: Include the personalization rules your agent should follow.
        """
        if not snapshot.name:
            return ""

        lines: list[str] = ["## Personalization Context"]
        lines.append(f"Entity: {snapshot.name}")

        data_points: list[str] = []
        if snapshot.level:
            data_points.append(f"{snapshot.level}-level")
        if snapshot.entity_type:
            data_points.append(f"type: {snapshot.entity_type}")
        if snapshot.top_capabilities:
            top3 = snapshot.top_capabilities[:3]
            data_points.append(f"strong in {', '.join(top3)}")
        if data_points:
            lines.append(f"Profile: {', '.join(data_points)}")

        if snapshot.narrative:
            lines.append(f"Narrative: {snapshot.narrative}")
        if snapshot.total_actions:
            lines.append(f"Stats: {snapshot.total_actions} actions, {snapshot.success_rate:.0%} success rate")

        lines.append("")
        lines.append("**Personalization rules:**")
        # CUSTOMIZE: Define personalization rules for your domain
        name_parts = snapshot.name.split()
        first_name = name_parts[0] if name_parts else "the entity"
        lines.append(f"- Address as {first_name} naturally")
        lines.append("- Cite specific data points when relevant")
        if snapshot.growth_areas:
            lines.append(f"- When relevant, note growth areas: {', '.join(snapshot.growth_areas[:3])}")

        return "\n".join(lines)

    def snapshot_to_dict(self, snapshot: EntitySnapshot) -> dict:
        """Serialize snapshot to dict for API responses."""
        return {
            "name": snapshot.name,
            "entity_type": snapshot.entity_type,
            "level": snapshot.level,
            "narrative": snapshot.narrative,
            "top_capabilities": snapshot.top_capabilities,
            "differentiators": snapshot.differentiators,
            "growth_areas": snapshot.growth_areas,
            "total_actions": snapshot.total_actions,
            "success_rate": round(snapshot.success_rate, 4),
            "preferred_categories": snapshot.preferred_categories,
            "avg_quality_score": round(snapshot.avg_quality_score, 4),
            "approval_rate": round(snapshot.approval_rate, 4),
            "preferred_tone": snapshot.preferred_tone,
            "common_themes": snapshot.common_themes,
            "total_interactions": snapshot.total_interactions,
            "interaction_response_rate": round(snapshot.interaction_response_rate, 4),
        }

    # -- Private helpers ---------------------------------------------------

    def _infer_level(self, profile: dict) -> str:
        """Infer the entity's level/tier from profile data.

        CUSTOMIZE: Implement level inference logic for your domain.
        Examples:
            - User levels: junior, mid, senior, staff
            - Customer tiers: free, starter, pro, enterprise
            - Organization stages: seed, growth, mature
        """
        level = profile.get("level", "")
        if level:
            return level

        # Default: infer from experience/metrics
        experience = profile.get("experience_years", 0) or 0
        if experience >= 10:
            return "expert"
        if experience >= 5:
            return "senior"
        if experience >= 2:
            return "intermediate"
        return "beginner"

    def _build_narrative(self, profile: dict) -> str:
        """Generate a concise narrative from profile data.

        CUSTOMIZE: Build a narrative that captures the entity's essence
        in 1-3 sentences.
        """
        parts: list[str] = []
        name = profile.get("name", "Entity")
        entity_type = profile.get("type", profile.get("role", ""))
        experience = profile.get("experience_years", 0)

        if entity_type:
            parts.append(f"{name} is a {entity_type}")
            if experience:
                parts[-1] += f" with {experience} years of experience."
            else:
                parts[-1] += "."

        capabilities = self._rank_capabilities(profile)[:5]
        if capabilities:
            parts.append(f"Core strengths: {', '.join(capabilities)}.")

        goals = profile.get("goals", "")
        if goals:
            parts.append(goals)

        return " ".join(parts)

    def _rank_capabilities(self, profile: dict) -> list[str]:
        """Rank capabilities by relevance/depth.

        CUSTOMIZE: Implement ranking logic based on your data model.
        """
        capabilities = profile.get("skills", profile.get("capabilities", []))
        if isinstance(capabilities, list):
            return capabilities[:15]
        return []

    def _extract_differentiators(self, profile: dict) -> list[str]:
        """Extract unique differentiators from profile data.

        CUSTOMIZE: Define what makes an entity unique in your domain.
        """
        diffs: list[str] = []

        highlights = profile.get("highlights", [])
        for h in highlights[:3]:
            if isinstance(h, dict):
                diffs.append(f"{h.get('name', '')}: {h.get('description', '')[:100]}")
            elif isinstance(h, str):
                diffs.append(h)

        certifications = profile.get("certifications", [])
        if certifications:
            cert_names = [c.get("name", str(c)) if isinstance(c, dict) else str(c) for c in certifications[:3]]
            diffs.append(f"Certified: {', '.join(cert_names)}")

        return diffs[:5]

    def _identify_growth_areas(self, profile: dict) -> list[str]:
        """Identify areas where the entity has potential but limited depth.

        CUSTOMIZE: Define growth area logic for your domain.
        """
        return profile.get("growth_areas", [])[:5]

    def _detect_tone(self, profile: dict) -> str:
        """Detect preferred communication tone from profile data.

        CUSTOMIZE: Map entity attributes to communication tones.
        """
        level = self._infer_level(profile)
        if level in ("expert", "staff"):
            return "authoritative"
        if level == "senior":
            return "confident"
        return "professional"

    def _extract_themes(self, profile: dict) -> list[str]:
        """Extract recurring themes from the entity's data.

        CUSTOMIZE: Define what themes matter in your domain.
        """
        return profile.get("themes", profile.get("common_themes", []))[:6]


# ---------------------------------------------------------------------------
# Singleton factory
# ---------------------------------------------------------------------------

_instance: EntityIntelligence | None = None


def get_entity_intelligence(data_provider: EntityDataProvider) -> EntityIntelligence:
    """Get or create the EntityIntelligence singleton."""
    global _instance
    if _instance is None:
        _instance = EntityIntelligence(data_provider)
    return _instance
