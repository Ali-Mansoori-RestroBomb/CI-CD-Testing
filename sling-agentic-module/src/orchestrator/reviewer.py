"""PreActionReviewer — pre-action validation gate with deterministic + LLM checks.

Architecture:
    After the multi-tier resolver produces results, the reviewer validates
    ALL results in a single pass before any action is taken. This is the
    quality gate between "resolved" and "executed."

    Three verdicts:
    - APPROVE: all checks pass, safe to proceed.
    - FLAG:    minor issues detected, can proceed with warnings.
    - REJECT:  critical problems found, do NOT proceed.

    The reviewer combines:
    1. Deterministic checks (cross-field consistency, format validation, etc.)
    2. Optional LLM review (holistic quality assessment)
    3. Hallucination detection (values vs. known source data)

What to customize:
    - Define your own ``REVIEW_CHECKS`` list with domain-specific validations.
    - Override ``_run_deterministic_checks`` for custom validation logic.
    - Override ``_run_hallucination_checks`` to compare results against your data.
    - Inject a custom LLM client for holistic review.

Pattern:
    Gateway / Quality Gate — a single validation pass that aggregates
    multiple check results into a go/no-go decision.
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Protocol, runtime_checkable

import structlog

from src.orchestrator.resolver import ResolutionInput, ResolutionResult, ConfidenceLevel

log = structlog.get_logger()


# =============================================================================
# Review check definitions — customize these for your domain
# =============================================================================

# Each check is a dict with:
#   name:        unique identifier
#   category:    group (consistency, quality, safety, format)
#   severity:    critical | warning | info
#   description: what the check verifies
#   input_types: which input types this applies to ("*" for all)

REVIEW_CHECKS: list[dict[str, str]] = [
    {
        "name": "low_confidence_required",
        "category": "quality",
        "severity": "critical",
        "description": "Required input resolved with low confidence",
        "input_types": "*",
    },
    {
        "name": "empty_required",
        "category": "quality",
        "severity": "critical",
        "description": "Required input has empty value",
        "input_types": "*",
    },
    {
        "name": "option_not_in_list",
        "category": "consistency",
        "severity": "warning",
        "description": "Resolved value not found in available options",
        "input_types": "select,radio,checkbox",
    },
    {
        "name": "value_too_short",
        "category": "quality",
        "severity": "warning",
        "description": "Long-form input has suspiciously short value",
        "input_types": "textarea",
    },
    {
        "name": "value_too_long",
        "category": "format",
        "severity": "warning",
        "description": "Short-form input has unexpectedly long value",
        "input_types": "text",
    },
    {
        "name": "all_llm_resolved",
        "category": "safety",
        "severity": "info",
        "description": "All inputs were resolved via LLM (no deterministic hits)",
        "input_types": "*",
    },
]


# =============================================================================
# Data structures
# =============================================================================


class ReviewVerdict(str, Enum):
    """Outcome of the pre-action review."""

    APPROVE = "approve"
    FLAG = "flag"
    REJECT = "reject"


@dataclass
class CheckResult:
    """Result of a single review check."""

    check_name: str
    passed: bool
    severity: str  # critical | warning | info
    message: str = ""
    input_key: str | None = None


@dataclass
class ReviewReport:
    """Complete review report aggregating all check results.

    Attributes:
        verdict:          Overall decision (APPROVE, FLAG, REJECT).
        checks_passed:    Number of checks that passed.
        checks_failed:    Number of checks that failed.
        critical_issues:  List of critical check failures.
        warnings:         List of warning-level issues.
        info:             List of informational notes.
        confidence_score: Aggregate confidence (0.0-1.0).
        llm_review:       Optional LLM review text.
        latency_ms:       Total review time.
    """

    verdict: ReviewVerdict = ReviewVerdict.APPROVE
    checks_passed: int = 0
    checks_failed: int = 0
    critical_issues: list[CheckResult] = field(default_factory=list)
    warnings: list[CheckResult] = field(default_factory=list)
    info: list[CheckResult] = field(default_factory=list)
    confidence_score: float = 1.0
    llm_review: str | None = None
    latency_ms: int = 0


# =============================================================================
# LLM client protocol
# =============================================================================


@runtime_checkable
class ReviewLLMClient(Protocol):
    """Minimal protocol for the LLM used in holistic review."""

    async def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        max_tokens: int = 512,
    ) -> Any: ...


# =============================================================================
# The reviewer
# =============================================================================


REVIEW_SYSTEM_PROMPT = """\
You are a pre-action quality reviewer. You have been given a set of resolved
inputs and their values. Your job is to check for:

1. CONSISTENCY: Do the values make sense together? Any contradictions?
2. QUALITY: Are long-form responses substantive and relevant?
3. COMPLETENESS: Are required inputs filled with meaningful values?
4. ACCURACY: Do values match the provided source data?

Respond in this EXACT format:
VERDICT: APPROVE | FLAG | REJECT
ISSUES: [comma-separated list of issues, or "none"]
CONFIDENCE: [0.0-1.0 overall confidence in the results]
SUMMARY: [one sentence summary]
"""


class PreActionReviewer:
    """Pre-action validation gate.

    Runs deterministic checks and optional LLM review on resolved inputs
    before any action is taken.

    Usage::

        reviewer = PreActionReviewer(llm_client=my_llm)
        report = await reviewer.review(resolutions, source_data={...})
        if report.verdict == ReviewVerdict.REJECT:
            handle_rejection(report)
    """

    def __init__(
        self,
        *,
        llm_client: ReviewLLMClient | None = None,
        checks: list[dict[str, str]] | None = None,
        min_confidence_threshold: float = 0.5,
        min_textarea_length: int = 20,
        max_text_length: int = 500,
    ):
        self._llm = llm_client
        self._checks = checks or REVIEW_CHECKS
        self._min_confidence = min_confidence_threshold
        self._min_textarea_len = min_textarea_length
        self._max_text_len = max_text_length

    async def review(
        self,
        resolutions: list[tuple[ResolutionInput, ResolutionResult]],
        source_data: dict[str, Any] | None = None,
        task_context: dict[str, Any] | None = None,
    ) -> ReviewReport:
        """Run all review checks on the resolved inputs.

        Args:
            resolutions:  List of (input, result) tuples from the resolver.
            source_data:  Known source data to compare against (for hallucination detection).
            task_context: Optional task/job context for LLM review.

        Returns:
            ReviewReport with verdict and detailed check results.
        """
        start = time.monotonic()
        report = ReviewReport()

        # 1. Deterministic checks
        self._run_deterministic_checks(resolutions, report)

        # 2. Hallucination detection
        if source_data:
            self._run_hallucination_checks(resolutions, source_data, report)

        # 3. Optional LLM holistic review
        if self._llm and resolutions:
            await self._run_llm_review(resolutions, task_context or {}, report)

        # 4. Compute verdict
        report.verdict = self._compute_verdict(report)
        report.latency_ms = int((time.monotonic() - start) * 1000)

        log.info(
            "review_complete",
            verdict=report.verdict.value,
            passed=report.checks_passed,
            failed=report.checks_failed,
            critical=len(report.critical_issues),
            warnings=len(report.warnings),
            latency_ms=report.latency_ms,
        )

        return report

    # ── Deterministic checks ─────────────────────────────────────────────

    def _run_deterministic_checks(
        self,
        resolutions: list[tuple[ResolutionInput, ResolutionResult]],
        report: ReviewReport,
    ) -> None:
        """Run deterministic validation checks on all resolutions.

        Override this method to add domain-specific checks.
        """
        all_llm = all(r.tier == 4 for _, r in resolutions) if resolutions else False
        confidences = [r.confidence for _, r in resolutions]
        avg_confidence = sum(confidences) / max(len(confidences), 1)
        report.confidence_score = avg_confidence

        for inp, result in resolutions:
            # Check: empty required input
            if inp.required and not result.value.strip():
                check = CheckResult(
                    check_name="empty_required",
                    passed=False,
                    severity="critical",
                    message=f"Required input '{inp.key}' has empty value",
                    input_key=inp.key,
                )
                report.critical_issues.append(check)
                report.checks_failed += 1
                continue

            # Check: low confidence on required input
            if inp.required and result.confidence < self._min_confidence:
                check = CheckResult(
                    check_name="low_confidence_required",
                    passed=False,
                    severity="critical",
                    message=(
                        f"Required input '{inp.key}' has low confidence "
                        f"({result.confidence:.2f})"
                    ),
                    input_key=inp.key,
                )
                report.critical_issues.append(check)
                report.checks_failed += 1
                continue

            # Check: option not in list
            if inp.options and result.value and result.value not in inp.options:
                check = CheckResult(
                    check_name="option_not_in_list",
                    passed=False,
                    severity="warning",
                    message=(
                        f"Value '{result.value[:30]}' not in options for '{inp.key}'"
                    ),
                    input_key=inp.key,
                )
                report.warnings.append(check)
                report.checks_failed += 1
                continue

            # Check: textarea too short
            if inp.input_type == "textarea" and len(result.value) < self._min_textarea_len:
                check = CheckResult(
                    check_name="value_too_short",
                    passed=False,
                    severity="warning",
                    message=f"Textarea '{inp.key}' is only {len(result.value)} chars",
                    input_key=inp.key,
                )
                report.warnings.append(check)
                report.checks_failed += 1
                continue

            # Check: text too long
            if inp.input_type == "text" and len(result.value) > self._max_text_len:
                check = CheckResult(
                    check_name="value_too_long",
                    passed=False,
                    severity="warning",
                    message=f"Text input '{inp.key}' is {len(result.value)} chars",
                    input_key=inp.key,
                )
                report.warnings.append(check)
                report.checks_failed += 1
                continue

            report.checks_passed += 1

        # Check: all LLM resolved
        if all_llm and len(resolutions) > 3:
            check = CheckResult(
                check_name="all_llm_resolved",
                passed=False,
                severity="info",
                message="All inputs resolved via LLM — no deterministic hits",
            )
            report.info.append(check)

    # ── Hallucination detection ──────────────────────────────────────────

    def _run_hallucination_checks(
        self,
        resolutions: list[tuple[ResolutionInput, ResolutionResult]],
        source_data: dict[str, Any],
        report: ReviewReport,
    ) -> None:
        """Compare resolved values against known source data.

        Override this to add domain-specific hallucination detection.
        The default implementation checks if resolved values for identity-type
        inputs match the source data.
        """
        for inp, result in resolutions:
            if not result.value:
                continue

            # Check if this key has a known source value
            source_value = source_data.get(inp.key)
            if source_value is None:
                continue

            source_str = str(source_value).strip().lower()
            result_str = result.value.strip().lower()

            # For exact-match fields, flag mismatches
            if inp.input_type in ("text", "select", "radio"):
                if source_str and result_str and source_str != result_str:
                    # Allow partial match for flexibility
                    if source_str not in result_str and result_str not in source_str:
                        check = CheckResult(
                            check_name="hallucination_detected",
                            passed=False,
                            severity="warning",
                            message=(
                                f"Value for '{inp.key}' differs from source: "
                                f"got '{result.value[:30]}', expected '{str(source_value)[:30]}'"
                            ),
                            input_key=inp.key,
                        )
                        report.warnings.append(check)
                        report.checks_failed += 1

    # ── LLM holistic review ─────────────────────────────────────────────

    async def _run_llm_review(
        self,
        resolutions: list[tuple[ResolutionInput, ResolutionResult]],
        task_context: dict[str, Any],
        report: ReviewReport,
    ) -> None:
        """Optional LLM-based holistic review of all resolutions.

        Override to customize the review prompt for your domain.
        """
        if not self._llm:
            return

        # Build summary of resolutions for review
        lines = []
        for inp, result in resolutions[:50]:  # Cap for token efficiency
            conf = f"{result.confidence:.2f}"
            lines.append(
                f"- [{inp.key}] ({inp.input_type}): \"{result.value[:100]}\" "
                f"(confidence={conf}, source={result.source})"
            )

        user_prompt = (
            f"## Task Context\n{task_context.get('description', 'No context provided')[:1500]}\n\n"
            f"## Resolved Inputs ({len(resolutions)} total)\n"
            + "\n".join(lines)
            + "\n\nReview these results for consistency, quality, and accuracy."
        )

        try:
            response = await self._llm.generate(
                REVIEW_SYSTEM_PROMPT,
                user_prompt,
                max_tokens=300,
            )

            raw = response.text.strip()
            report.llm_review = raw

            # Parse verdict from LLM response
            for line in raw.split("\n"):
                line = line.strip()
                if line.startswith("VERDICT:"):
                    v = line.split(":", 1)[1].strip().upper()
                    if v == "REJECT":
                        report.critical_issues.append(CheckResult(
                            check_name="llm_review_reject",
                            passed=False,
                            severity="critical",
                            message=f"LLM review: {raw[:200]}",
                        ))
                    elif v == "FLAG":
                        report.warnings.append(CheckResult(
                            check_name="llm_review_flag",
                            passed=False,
                            severity="warning",
                            message=f"LLM review: {raw[:200]}",
                        ))
                elif line.startswith("CONFIDENCE:"):
                    try:
                        llm_conf = float(line.split(":", 1)[1].strip())
                        # Blend LLM confidence with deterministic
                        report.confidence_score = (
                            report.confidence_score * 0.6 + llm_conf * 0.4
                        )
                    except ValueError:
                        pass

        except Exception as e:
            log.warning("llm_review_error", error=str(e))

    # ── Verdict computation ──────────────────────────────────────────────

    @staticmethod
    def _compute_verdict(report: ReviewReport) -> ReviewVerdict:
        """Compute final verdict from accumulated check results."""
        if report.critical_issues:
            return ReviewVerdict.REJECT
        if report.warnings:
            return ReviewVerdict.FLAG
        return ReviewVerdict.APPROVE
