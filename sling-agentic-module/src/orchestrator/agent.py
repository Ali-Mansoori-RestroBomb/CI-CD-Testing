"""OrchestratorAgent — LLM-powered supervisor for the resolution pipeline.

Architecture:
    NOT a separate process. Wraps around the resolver as an intelligent
    supervisor within the existing async pipeline. Provides three roles:

    1. PRE-ANALYSIS:    Analyze task + inputs -> domain detection, strategy, attention items
    2. SPOT-CHECK:      Review high-risk resolutions after deterministic resolution
    3. ENHANCED REVIEW: Full review with domain-specific context

    The agent is opt-in and controlled by configuration flags. It works
    alongside the PreActionReviewer — does NOT replace it.

What to customize:
    - Define your own ``SPOT_CHECK_PATTERNS`` for high-risk input detection.
    - Override ``pre_analyze`` for domain-specific pre-analysis logic.
    - Override ``spot_check`` for custom review criteria.
    - Inject your own LLM client and skills loader.

Pattern:
    Supervisor / Monitor — observes the resolution pipeline and intervenes
    only on high-risk items, keeping LLM costs proportional to risk.
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass, field
from typing import Any, Protocol, runtime_checkable

import structlog

from src.orchestrator.resolver import ResolutionInput, ResolutionResult

log = structlog.get_logger()


# =============================================================================
# High-risk input patterns that trigger spot-checks — customize for your domain
# =============================================================================

SPOT_CHECK_PATTERNS: list[tuple[str, str]] = [
    # (regex_pattern, category)
    (r"why\s+(this|the)\s+(company|role|position|team)", "motivation"),
    (r"why\s+(are you|do you).*(interest|want|apply)", "motivation"),
    (r"tell\s+(me|us)\s+about\s+a\s+time", "behavioral"),
    (r"describe\s+a\s+(situation|challeng|time|project)", "behavioral"),
    (r"what\s+makes\s+you", "motivation"),
    (r"additional\s+(info|information|comments)", "open_ended"),
    (r"anything\s+else", "open_ended"),
    (r"summarize|overview|brief\s+description", "summary"),
]

_SPOT_CHECK_RE = [(re.compile(p, re.IGNORECASE), cat) for p, cat in SPOT_CHECK_PATTERNS]


# =============================================================================
# LLM client protocol
# =============================================================================


@runtime_checkable
class AgentLLMClient(Protocol):
    """Minimal protocol for the LLM client used by the agent."""

    async def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        max_tokens: int = 512,
    ) -> Any: ...


# =============================================================================
# Data structures
# =============================================================================


@dataclass
class AgentAnalysis:
    """Result of pre-analyzing a task + inputs before resolution."""

    detected_domains: list[str] = field(default_factory=list)
    strategy: str = ""
    attention_items: list[str] = field(default_factory=list)
    recommended_tone: str = "professional"
    key_requirements: list[str] = field(default_factory=list)
    llm_tokens_in: int = 0
    llm_tokens_out: int = 0
    latency_ms: int = 0


@dataclass
class SpotCheckResult:
    """Result of spot-checking a single high-risk resolution."""

    input_label: str
    category: str           # motivation | behavioral | open_ended | summary | etc.
    original_value: str
    decision: str           # PASS | REVISE | FLAG
    revised_value: str | None = None
    reasoning: str = ""
    llm_tokens_in: int = 0
    llm_tokens_out: int = 0


# =============================================================================
# The agent
# =============================================================================


class OrchestratorAgent:
    """LLM-powered supervisor for the resolution pipeline.

    Opt-in via ``enabled=True`` in the constructor. Works alongside
    the PreActionReviewer — does NOT replace it.

    Usage::

        agent = OrchestratorAgent(llm_client=my_llm, enabled=True)

        # Pre-analysis
        analysis = await agent.pre_analyze(inputs, task_context)

        # After resolution, spot-check high-risk items
        checks = await agent.spot_check_batch(resolutions, task_context, analysis)

        # Apply revisions
        updated = agent.apply_spot_check_revisions(resolutions, checks)
    """

    def __init__(
        self,
        llm_client: AgentLLMClient,
        *,
        skills_loader: Any | None = None,
        enabled: bool = False,
        spot_check_enabled: bool = True,
        pre_analyze_enabled: bool = True,
        max_spot_checks: int = 5,
    ):
        self._llm = llm_client
        self._skills = skills_loader
        self._enabled = enabled
        self._spot_check_enabled = spot_check_enabled
        self._pre_analyze_enabled = pre_analyze_enabled
        self._max_spot_checks = max_spot_checks

    @property
    def is_enabled(self) -> bool:
        return self._enabled

    # ── Pre-analysis ─────────────────────────────────────────────────────

    async def pre_analyze(
        self,
        inputs: list[ResolutionInput],
        task_context: dict[str, str],
    ) -> AgentAnalysis | None:
        """Pre-analyze task + input structure before resolution.

        Returns domain detection, strategy, and attention item list.
        Returns None if agent is disabled or pre-analysis is disabled.
        """
        if not self._enabled or not self._pre_analyze_enabled:
            return None

        start = time.monotonic()

        # Build input summary for analysis
        input_summary = "\n".join(
            f"- {inp.label} ({inp.input_type}{'*' if inp.required else ''})"
            for inp in inputs[:30]
        )

        system_prompt = (
            "You are a task analysis advisor. Analyze the task and input structure "
            "to provide strategic guidance for resolution.\n\n"
            "Respond in this EXACT format:\n"
            "DOMAINS: comma-separated list of relevant domains\n"
            "STRATEGY: One sentence on optimal approach\n"
            "ATTENTION_ITEMS: comma-separated input labels needing extra care\n"
            "TONE: professional | enthusiastic | technical | concise\n"
            "KEY_REQUIREMENTS: comma-separated top 3-5 requirements"
        )

        user_msg = (
            f"## Task\n"
            f"Entity: {task_context.get('entity_name', 'Unknown')}\n"
            f"Title: {task_context.get('title', 'Unknown')}\n"
            f"Description: {task_context.get('description', '')[:1500]}\n\n"
            f"## Inputs\n{input_summary}\n\n"
            f"Analyze this task and provide strategic guidance."
        )

        try:
            response = await self._llm.generate(
                system_prompt,
                user_msg,
                max_tokens=300,
            )

            raw = response.text.strip()
            analysis = self._parse_analysis(raw)
            analysis.llm_tokens_in = getattr(response, "tokens_in", 0)
            analysis.llm_tokens_out = getattr(response, "tokens_out", 0)
            analysis.latency_ms = int((time.monotonic() - start) * 1000)

            log.info(
                "agent_pre_analysis",
                domains=analysis.detected_domains,
                attention_items=len(analysis.attention_items),
                tone=analysis.recommended_tone,
                latency_ms=analysis.latency_ms,
            )
            return analysis

        except Exception as e:
            log.warning("agent_pre_analysis_error", error=str(e))
            return None

    # ── Spot-checking ────────────────────────────────────────────────────

    async def spot_check(
        self,
        input_label: str,
        input_type: str,
        resolved_value: str,
        task_context: dict[str, str],
        analysis: AgentAnalysis | None = None,
    ) -> SpotCheckResult | None:
        """Spot-check a single high-risk resolution.

        Only checks inputs matching high-risk patterns. Returns None
        if the input doesn't need checking.
        """
        if not self._enabled or not self._spot_check_enabled:
            return None

        # Detect category
        category = None
        for pattern, cat in _SPOT_CHECK_RE:
            if pattern.search(input_label):
                category = cat
                break

        if not category:
            return None

        # Also check attention items from pre-analysis
        if analysis and input_label not in analysis.attention_items:
            if category not in ("motivation", "behavioral"):
                return None

        strategy_hint = ""
        if analysis:
            strategy_hint = f"\nStrategy: {analysis.strategy}"

        # Build entity context if skills loader is available
        entity_context_block = ""
        entity_name = task_context.get("entity_name", "")
        if self._skills and entity_name and category in ("motivation", "open_ended"):
            try:
                entity_ctx = self._skills.get_entity_context(entity_name)
                if entity_ctx:
                    entity_context_block = f"\n\n## Entity Context\n{entity_ctx[:800]}"
            except Exception as e:
                log.debug("spot_check_entity_context_error", error=str(e))

        # Build skills context
        skills_context_block = ""
        if self._skills:
            try:
                skills_ctx = self._skills.assemble_for_resolution(
                    task_context=task_context,
                    input_label=input_label,
                    input_type=input_type,
                )
                if skills_ctx:
                    skills_context_block = f"\n\n## Skills Context\n{skills_ctx[:1200]}"
            except Exception as e:
                log.debug("spot_check_skills_context_error", error=str(e))

        system_prompt = (
            "You are reviewing a single resolved input. "
            "Determine if the resolution is appropriate.\n\n"
            "Respond in this EXACT format:\n"
            "DECISION: PASS | REVISE | FLAG\n"
            "REVISED: [only if REVISE - the corrected value]\n"
            "REASON: [one sentence explanation]"
        )

        user_msg = (
            f"Entity: {entity_name or 'Unknown'}\n"
            f"Task: {task_context.get('title', 'Unknown')}\n"
            f"{strategy_hint}"
            f"{entity_context_block}"
            f"{skills_context_block}\n\n"
            f"Input: {input_label} ({input_type})\n"
            f"Category: {category}\n"
            f"Current Value: \"{resolved_value}\"\n\n"
            f"Is this value appropriate for this input?"
        )

        try:
            response = await self._llm.generate(
                system_prompt,
                user_msg,
                max_tokens=200,
            )

            raw = response.text.strip()
            result = self._parse_spot_check(raw, input_label, category, resolved_value)
            result.llm_tokens_in = getattr(response, "tokens_in", 0)
            result.llm_tokens_out = getattr(response, "tokens_out", 0)

            log.debug(
                "agent_spot_check",
                input=input_label,
                category=category,
                decision=result.decision,
            )
            return result

        except Exception as e:
            log.warning("agent_spot_check_error", input=input_label, error=str(e))
            return None

    async def spot_check_batch(
        self,
        resolutions: list[tuple[ResolutionInput, ResolutionResult]],
        task_context: dict[str, str],
        analysis: AgentAnalysis | None = None,
    ) -> dict[str, SpotCheckResult]:
        """Spot-check all high-risk resolutions in a batch.

        Returns dict of input_label -> SpotCheckResult for items that were checked.
        Respects ``max_spot_checks`` setting. Prioritizes attention items.
        """
        if not self._enabled or not self._spot_check_enabled:
            return {}

        # Prioritize attention items
        ordered = list(resolutions)
        if analysis and analysis.attention_items:
            attention_set = set(analysis.attention_items)
            ordered.sort(key=lambda pair: 0 if pair[0].label in attention_set else 1)

        results: dict[str, SpotCheckResult] = {}
        checks_done = 0

        for inp, resolution in ordered:
            if checks_done >= self._max_spot_checks:
                break

            # Skip high-confidence deterministic resolutions
            if resolution.confidence >= 0.95 and resolution.tier < 4:
                continue

            result = await self.spot_check(
                input_label=inp.label,
                input_type=inp.input_type,
                resolved_value=resolution.value,
                task_context=task_context,
                analysis=analysis,
            )

            if result:
                results[inp.label] = result
                checks_done += 1

        if results:
            log.info(
                "agent_spot_checks_complete",
                total=checks_done,
                revised=sum(1 for r in results.values() if r.decision == "REVISE"),
                flagged=sum(1 for r in results.values() if r.decision == "FLAG"),
            )

        return results

    def apply_spot_check_revisions(
        self,
        resolutions: list[tuple[ResolutionInput, ResolutionResult]],
        spot_checks: dict[str, SpotCheckResult],
    ) -> list[tuple[ResolutionInput, ResolutionResult]]:
        """Apply REVISE decisions from spot-checks to resolutions.

        Validates revised values against input options for constrained inputs.
        """
        if not spot_checks:
            return resolutions

        from src.orchestrator.resolver import _fuzzy_match_option

        updated = []
        for inp, resolution in resolutions:
            check = spot_checks.get(inp.label)
            if check and check.decision == "REVISE" and check.revised_value:
                revised_value = check.revised_value

                # Validate against options for constrained inputs
                if inp.options:
                    matched = _fuzzy_match_option(revised_value, inp.options)
                    if matched:
                        revised_value = matched
                    else:
                        log.warning(
                            "agent_revision_skipped_no_option_match",
                            input=inp.label,
                            revised=revised_value[:50],
                        )
                        updated.append((inp, resolution))
                        continue

                revised_resolution = ResolutionResult(
                    value=revised_value,
                    confidence=resolution.confidence,
                    source=f"{resolution.source}+agent_revised",
                    tier=resolution.tier,
                    llm_tokens_in=resolution.llm_tokens_in + check.llm_tokens_in,
                    llm_tokens_out=resolution.llm_tokens_out + check.llm_tokens_out,
                    latency_ms=resolution.latency_ms,
                )
                updated.append((inp, revised_resolution))
                log.debug(
                    "agent_revision_applied",
                    input=inp.label,
                    old=resolution.value[:50],
                    new=revised_value[:50],
                )
            else:
                updated.append((inp, resolution))

        return updated

    # ── Response parsing ─────────────────────────────────────────────────

    @staticmethod
    def _parse_analysis(raw: str) -> AgentAnalysis:
        """Parse pre-analysis response."""
        analysis = AgentAnalysis()

        for line in raw.split("\n"):
            line = line.strip()
            if line.startswith("DOMAINS:"):
                domains = line.split(":", 1)[1].strip()
                analysis.detected_domains = [d.strip() for d in domains.split(",") if d.strip()]
            elif line.startswith("STRATEGY:"):
                analysis.strategy = line.split(":", 1)[1].strip()
            elif line.startswith("ATTENTION_ITEMS:"):
                items_str = line.split(":", 1)[1].strip()
                analysis.attention_items = [f.strip() for f in items_str.split(",") if f.strip()]
            elif line.startswith("TONE:"):
                analysis.recommended_tone = line.split(":", 1)[1].strip().lower()
            elif line.startswith("KEY_REQUIREMENTS:"):
                reqs = line.split(":", 1)[1].strip()
                analysis.key_requirements = [r.strip() for r in reqs.split(",") if r.strip()]

        return analysis

    @staticmethod
    def _parse_spot_check(
        raw: str, input_label: str, category: str, original: str,
    ) -> SpotCheckResult:
        """Parse spot-check response."""
        decision = "PASS"
        revised = None
        reasoning = ""

        for line in raw.split("\n"):
            line = line.strip()
            if line.startswith("DECISION:"):
                d = line.split(":", 1)[1].strip().upper()
                if d in ("PASS", "REVISE", "FLAG"):
                    decision = d
            elif line.startswith("REVISED:"):
                revised = line.split(":", 1)[1].strip()
            elif line.startswith("REASON:"):
                reasoning = line.split(":", 1)[1].strip()

        return SpotCheckResult(
            input_label=input_label,
            category=category,
            original_value=original,
            decision=decision,
            revised_value=revised if decision == "REVISE" else None,
            reasoning=reasoning,
        )
