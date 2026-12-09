"""TaskOrchestrator — main pipeline: resolve -> review -> supervise -> act.

Architecture:
    The orchestrator is the top-level coordinator that wires together all
    components into a single pipeline. It processes tasks through four phases:

    1. RESOLVE:    Multi-tier resolution of all inputs (via MultiTierResolver).
    2. REVIEW:     Pre-action validation of all resolutions (via PreActionReviewer).
    3. SUPERVISE:  LLM spot-checks on high-risk resolutions (via OrchestratorAgent).
    4. ACT:        Execute the resolved action (domain-specific, override ``_execute``).

    The orchestrator also handles:
    - Pre-analysis: domain detection and strategy planning before resolution.
    - RAG retrieval: checking cache before Tier 4 LLM calls.
    - Result caching: storing successful resolutions for future RAG hits.
    - Error recovery: handling failures with retry/escalate/skip/abort strategies.
    - Event emission: publishing pipeline events for observability.

What to customize:
    - Override ``_execute`` to implement your domain-specific action.
    - Override ``_pre_fill_analyze`` for custom input grouping/prioritization.
    - Inject your own LLM client, cache repository, and event bus.
    - Configure confidence thresholds and agent settings.

Pattern:
    Pipeline / Orchestrator — coordinates multiple specialized components
    through a well-defined sequence of phases with clear contracts between them.
"""

from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass, field
from typing import Any, Protocol, runtime_checkable

import structlog

from src.orchestrator.agent import OrchestratorAgent, AgentAnalysis
from src.orchestrator.cache import CacheRepository
from src.orchestrator.error_recovery import (
    ErrorRecoveryEngine,
    ErrorEvent,
    ErrorType,
    classify_error,
)
from src.orchestrator.profile import ProfileLoader
from src.orchestrator.rag_retriever import RAGRetriever
from src.orchestrator.resolver import (
    MultiTierResolver,
    ResolutionInput,
    ResolutionResult,
    ConfidenceLevel,
)
from src.orchestrator.reviewer import PreActionReviewer, ReviewVerdict, ReviewReport
from src.orchestrator.skills_loader import SkillsLoader

log = structlog.get_logger()


# =============================================================================
# Pre-resolution analysis
# =============================================================================


@dataclass
class InputGroup:
    """A group of related inputs that should be resolved consistently."""

    name: str
    inputs: list[ResolutionInput] = field(default_factory=list)
    priority: int = 0      # Lower = resolve first
    needs_context: bool = False


@dataclass
class PreResolutionAnalysis:
    """Result of analyzing inputs before resolution.

    Groups related inputs, prioritizes deterministic ones first,
    and identifies which inputs need task-specific context.
    """

    groups: list[InputGroup] = field(default_factory=list)
    resolution_order: list[ResolutionInput] = field(default_factory=list)
    deterministic_inputs: list[ResolutionInput] = field(default_factory=list)
    contextual_inputs: list[ResolutionInput] = field(default_factory=list)
    total_inputs: int = 0
    estimated_llm_calls: int = 0


# =============================================================================
# Pipeline result
# =============================================================================


@dataclass
class PipelineResult:
    """Result of a complete pipeline run.

    Attributes:
        success:           Whether the pipeline completed successfully.
        resolutions:       List of (input, result) tuples.
        review_report:     Pre-action review report.
        agent_analysis:    Pre-analysis from the agent (if enabled).
        spot_checks:       Spot-check results (if agent enabled).
        error_summary:     Error recovery summary.
        total_inputs:      Number of inputs processed.
        deterministic_rate: Fraction resolved without LLM.
        total_latency_ms:  Total pipeline time.
    """

    success: bool = False
    resolutions: list[tuple[ResolutionInput, ResolutionResult]] = field(default_factory=list)
    review_report: ReviewReport | None = None
    agent_analysis: AgentAnalysis | None = None
    spot_checks: dict[str, Any] = field(default_factory=dict)
    error_summary: dict[str, Any] = field(default_factory=dict)
    total_inputs: int = 0
    deterministic_rate: float = 0.0
    total_latency_ms: int = 0
    action_result: Any = None


# =============================================================================
# Event bus protocol — for pipeline observability
# =============================================================================


@runtime_checkable
class EventBus(Protocol):
    """Optional event bus for pipeline observability."""

    async def emit(self, event_type: str, data: dict[str, Any]) -> None: ...


# =============================================================================
# The orchestrator
# =============================================================================


class TaskOrchestrator:
    """Main pipeline coordinator: resolve -> review -> supervise -> act.

    Usage::

        orchestrator = TaskOrchestrator(
            resolver=my_resolver,
            reviewer=my_reviewer,
            agent=my_agent,          # optional
            rag_retriever=my_rag,    # optional
            cache_repo=my_cache,     # optional
            error_engine=my_errors,  # optional
        )
        result = await orchestrator.run(inputs, task_context)
        if result.success:
            print(f"Resolved {result.total_inputs} inputs")
            print(f"Deterministic rate: {result.deterministic_rate:.0%}")
    """

    def __init__(
        self,
        *,
        resolver: MultiTierResolver,
        reviewer: PreActionReviewer | None = None,
        agent: OrchestratorAgent | None = None,
        profile_loader: ProfileLoader | None = None,
        skills_loader: SkillsLoader | None = None,
        rag_retriever: RAGRetriever | None = None,
        cache_repo: CacheRepository | None = None,
        error_engine: ErrorRecoveryEngine | None = None,
        event_bus: EventBus | None = None,
        auto_review: bool = True,
        auto_execute: bool = False,
    ):
        self._resolver = resolver
        self._reviewer = reviewer or PreActionReviewer()
        self._agent = agent
        self._profile = profile_loader
        self._skills = skills_loader
        self._rag = rag_retriever
        self._cache = cache_repo
        self._errors = error_engine
        self._events = event_bus
        self._auto_review = auto_review
        self._auto_execute = auto_execute

    # ── Main pipeline ────────────────────────────────────────────────────

    async def run(
        self,
        inputs: list[ResolutionInput],
        task_context: dict[str, str] | None = None,
    ) -> PipelineResult:
        """Execute the full pipeline: resolve -> review -> supervise -> act.

        Args:
            inputs:       List of inputs to resolve.
            task_context: Task metadata (title, description, entity_name, etc.).

        Returns:
            PipelineResult with all outputs and metadata.
        """
        start = time.monotonic()
        ctx = task_context or {}
        result = PipelineResult(total_inputs=len(inputs))

        await self._emit("pipeline_started", {
            "total_inputs": len(inputs),
            "task_title": ctx.get("title", ""),
        })

        try:
            # Phase 0: Pre-analysis (agent, if enabled)
            if self._agent and self._agent.is_enabled:
                result.agent_analysis = await self._agent.pre_analyze(inputs, ctx)

            # Phase 1: Build resolution context
            resolution_ctx = self._build_context(ctx)

            # Phase 2: Resolve all inputs
            resolutions = await self._resolver.resolve_batch(inputs, resolution_ctx)
            result.resolutions = resolutions

            await self._emit("resolution_complete", {
                "total": len(resolutions),
                "stats": self._resolver.get_stats(),
            })

            # Phase 3: Agent spot-checks (if enabled)
            if self._agent and self._agent.is_enabled:
                spot_checks = await self._agent.spot_check_batch(
                    resolutions, ctx, result.agent_analysis,
                )
                result.spot_checks = spot_checks
                if spot_checks:
                    resolutions = self._agent.apply_spot_check_revisions(
                        resolutions, spot_checks,
                    )
                    result.resolutions = resolutions

            # Phase 4: Review
            if self._auto_review:
                source_data = {}
                if self._profile:
                    source_data = self._profile.get_static_mappings()

                result.review_report = await self._reviewer.review(
                    resolutions,
                    source_data=source_data,
                    task_context=ctx,
                )

                await self._emit("review_complete", {
                    "verdict": result.review_report.verdict.value,
                    "confidence": result.review_report.confidence_score,
                })

                # Abort if review rejects
                if result.review_report.verdict == ReviewVerdict.REJECT:
                    result.success = False
                    result.total_latency_ms = int((time.monotonic() - start) * 1000)
                    await self._emit("pipeline_rejected", {
                        "issues": len(result.review_report.critical_issues),
                    })
                    return result

            # Phase 5: Cache successful resolutions
            if self._cache:
                await self._cache_results(resolutions, ctx)

            # Phase 6: Execute (if auto-execute is enabled)
            if self._auto_execute:
                try:
                    result.action_result = await self._execute(resolutions, ctx)
                except Exception as e:
                    log.error("execution_error", error=str(e))
                    if self._errors:
                        error_event = ErrorEvent(
                            error_type=classify_error(e),
                            error_message=str(e),
                            is_required=True,
                        )
                        recovery = await self._errors.handle_error(error_event, ctx)
                        result.error_summary = self._errors.get_summary()
                        if not recovery.success:
                            result.success = False
                            result.total_latency_ms = int((time.monotonic() - start) * 1000)
                            return result

            # Compute stats
            stats = self._resolver.get_stats()
            result.deterministic_rate = stats.get("deterministic_rate", 0.0)
            result.success = True

        except Exception as e:
            log.error("pipeline_error", error=str(e))
            result.success = False
            if self._errors:
                result.error_summary = self._errors.get_summary()

        result.total_latency_ms = int((time.monotonic() - start) * 1000)

        await self._emit("pipeline_complete", {
            "success": result.success,
            "total_inputs": result.total_inputs,
            "deterministic_rate": result.deterministic_rate,
            "latency_ms": result.total_latency_ms,
        })

        log.info(
            "pipeline_complete",
            success=result.success,
            total_inputs=result.total_inputs,
            deterministic_rate=f"{result.deterministic_rate:.0%}",
            latency_ms=result.total_latency_ms,
        )

        return result

    # ── Phase implementations ────────────────────────────────────────────

    def _build_context(self, task_context: dict[str, str]) -> dict[str, Any]:
        """Build the resolution context from available sources."""
        ctx: dict[str, Any] = {}

        if self._profile:
            ctx["profile_context"] = self._profile.generate_context("resolution")

        if self._skills:
            ctx["task_context"] = self._skills.assemble_for_resolution(
                task_context=task_context,
                input_label="",
                input_type="text",
            )

        return ctx

    async def _cache_results(
        self,
        resolutions: list[tuple[ResolutionInput, ResolutionResult]],
        task_context: dict[str, str],
    ) -> None:
        """Cache successful resolutions for future RAG retrieval."""
        if not self._cache:
            return

        for inp, result in resolutions:
            if result.confidence >= 0.7 and result.value:
                try:
                    await self._cache.store(
                        question_raw=inp.label,
                        input_type=inp.input_type,
                        answer=result.value,
                        confidence=result.confidence,
                        source_model=result.source,
                        context_label=task_context.get("entity_name"),
                    )
                except Exception as e:
                    log.debug("cache_store_error", error=str(e))

    async def _execute(
        self,
        resolutions: list[tuple[ResolutionInput, ResolutionResult]],
        task_context: dict[str, str],
    ) -> Any:
        """Execute the resolved action. Override for your domain.

        This is where domain-specific logic goes: submitting a form,
        calling an API, updating a database, etc.

        The default implementation returns the resolutions as-is.
        """
        return resolutions

    # ── Event emission ───────────────────────────────────────────────────

    async def _emit(self, event_type: str, data: dict[str, Any]) -> None:
        """Emit a pipeline event if an event bus is configured."""
        if self._events:
            try:
                await self._events.emit(event_type, data)
            except Exception as e:
                log.debug("event_emit_error", event=event_type, error=str(e))

    # ── Analysis helpers ─────────────────────────────────────────────────

    @staticmethod
    def analyze_inputs(
        inputs: list[ResolutionInput],
        task_context: dict[str, str] | None = None,
    ) -> PreResolutionAnalysis:
        """Analyze inputs to determine optimal resolution strategy.

        Groups related inputs, prioritizes deterministic ones, and identifies
        which inputs need task-specific context.
        """
        from src.orchestrator.resolver import classify_input

        analysis = PreResolutionAnalysis(total_inputs=len(inputs))
        groups: dict[str, InputGroup] = {}

        for inp in inputs:
            category = classify_input(inp.label, inp.input_type)

            if category not in groups:
                needs_ctx = category in ("behavioral", "motivation", "technical", "open_ended")
                priority = {
                    "identity": 0,
                    "professional": 1,
                    "logistics": 2,
                    "technical": 3,
                    "behavioral": 4,
                    "motivation": 5,
                    "open_ended": 6,
                }.get(category, 10)
                groups[category] = InputGroup(
                    name=category,
                    priority=priority,
                    needs_context=needs_ctx,
                )

            groups[category].inputs.append(inp)

            if category in ("identity", "professional", "logistics"):
                analysis.deterministic_inputs.append(inp)
            else:
                analysis.contextual_inputs.append(inp)

        analysis.groups = sorted(groups.values(), key=lambda g: g.priority)

        # Build resolution order: deterministic first, then contextual
        analysis.resolution_order = (
            analysis.deterministic_inputs + analysis.contextual_inputs
        )
        analysis.estimated_llm_calls = len(analysis.contextual_inputs)

        return analysis
