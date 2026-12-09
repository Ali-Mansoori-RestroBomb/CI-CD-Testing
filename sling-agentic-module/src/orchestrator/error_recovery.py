"""ErrorRecoveryEngine — intelligent error handling with LLM-assisted recovery.

Architecture:
    When the deterministic resolution engine fails (input not found, option
    mismatch, action failed, process stuck), this module classifies the error
    and decides the recovery strategy:

    1. RETRY        — transient error, retry same approach (timeout, connection)
    2. ESCALATE     — LLM analyzes the situation and provides alternative
    3. SKIP         — non-required input, safe to leave empty
    4. ABORT        — critical failure, stop the pipeline
    5. USE_FALLBACK — use a pre-defined fallback value

    Errors are tracked for post-run analysis. Novel error patterns can feed
    back into mapping improvements.

What to customize:
    - Add domain-specific error types to ``ErrorType``.
    - Add domain-specific patterns to ``_TRANSIENT_PATTERNS``, etc.
    - Override ``decide_recovery`` for custom routing logic.
    - Override ``_llm_recovery`` for custom LLM recovery prompts.
    - Inject your own ``ResolutionResult``-compatible dataclass.

Pattern:
    Strategy + Classifier — classifies errors into types, then selects the
    appropriate recovery strategy. LLM escalation is the last resort.
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Protocol, runtime_checkable

import structlog

from src.orchestrator.resolver import ResolutionResult

log = structlog.get_logger()


# =============================================================================
# Error classification
# =============================================================================


class ErrorType(str, Enum):
    """Classification of operational errors."""

    INPUT_NOT_FOUND = "input_not_found"         # Selector/key didn't match
    OPTION_MISMATCH = "option_mismatch"          # Value doesn't match options
    ACTION_FAILED = "action_failed"              # Action attempted but threw
    VALUE_REJECTED = "value_rejected"            # Validation rejected the value
    PROCESS_STUCK = "process_stuck"              # Pipeline can't advance
    UNEXPECTED_STATE = "unexpected_state"        # State different than expected
    NETWORK_ERROR = "network_error"              # Timeout or connection error
    ACCESS_BLOCKED = "access_blocked"            # Auth wall, CAPTCHA, rate limit
    PERMISSION_DENIED = "permission_denied"      # Insufficient permissions
    UNKNOWN = "unknown"


class RecoveryAction(str, Enum):
    """What to do after an error."""

    RETRY = "retry"
    ESCALATE = "escalate"
    SKIP = "skip"
    ABORT = "abort"
    USE_FALLBACK = "use_fallback"


# =============================================================================
# Data structures
# =============================================================================


@dataclass
class ErrorEvent:
    """A single error occurrence during pipeline execution."""

    error_type: ErrorType
    input_label: str | None = None
    input_type: str | None = None
    is_required: bool = False
    error_message: str = ""
    selector_tried: str | None = None
    options_available: list[str] | None = None
    value_attempted: str | None = None
    step_num: int = 1
    context_type: str | None = None


@dataclass
class RecoveryResult:
    """Result of an error recovery attempt."""

    action_taken: RecoveryAction
    success: bool
    resolution: ResolutionResult | None = None
    error_message: str | None = None
    llm_used: bool = False
    retry_count: int = 0


@dataclass
class ErrorStats:
    """Aggregated error stats for a pipeline run."""

    total_errors: int = 0
    recovered: int = 0
    skipped: int = 0
    aborted: int = 0
    llm_recoveries: int = 0
    by_type: dict[str, int] = field(default_factory=dict)


# =============================================================================
# Error classification rules — customize for your domain
# =============================================================================

_TRANSIENT_PATTERNS = [
    r"timeout",
    r"net::ERR_",
    r"navigation",
    r"connection.*refused",
    r"ECONNRESET",
    r"socket hang up",
    r"rate.?limit",
    r"429",
    r"503",
]

_BLOCKED_PATTERNS = [
    r"captcha",
    r"recaptcha",
    r"hcaptcha",
    r"challenge",
    r"verify.*human",
    r"bot.*detect",
]

_AUTH_PATTERNS = [
    r"sign.?in",
    r"log.?in.*required",
    r"unauthorized",
    r"401",
    r"session.*expired",
    r"forbidden",
    r"403",
]


def classify_error(error: Exception | str, context: dict | None = None) -> ErrorType:
    """Classify an error into a type for routing to the right recovery strategy."""
    msg = str(error).lower()

    if any(re.search(p, msg) for p in _BLOCKED_PATTERNS):
        return ErrorType.ACCESS_BLOCKED

    if any(re.search(p, msg) for p in _AUTH_PATTERNS):
        return ErrorType.PERMISSION_DENIED

    if any(re.search(p, msg) for p in _TRANSIENT_PATTERNS):
        return ErrorType.NETWORK_ERROR

    if "no element" in msg or "not found" in msg or "selector" in msg:
        return ErrorType.INPUT_NOT_FOUND

    if "option" in msg or "select" in msg or "match" in msg:
        return ErrorType.OPTION_MISMATCH

    if "fill" in msg or "click" in msg or "type" in msg or "action" in msg:
        return ErrorType.ACTION_FAILED

    if "validation" in msg or "invalid" in msg or "required" in msg:
        return ErrorType.VALUE_REJECTED

    return ErrorType.UNKNOWN


def decide_recovery(event: ErrorEvent) -> RecoveryAction:
    """Decide recovery action based on error type and input importance."""

    # Never recover from these
    if event.error_type in (ErrorType.ACCESS_BLOCKED, ErrorType.PERMISSION_DENIED):
        return RecoveryAction.ABORT

    # Transient errors get a retry
    if event.error_type == ErrorType.NETWORK_ERROR:
        return RecoveryAction.RETRY

    # Non-required inputs can be skipped
    if not event.is_required:
        return RecoveryAction.SKIP

    # Required input errors -> escalate to LLM
    if event.error_type in (
        ErrorType.INPUT_NOT_FOUND,
        ErrorType.OPTION_MISMATCH,
        ErrorType.ACTION_FAILED,
        ErrorType.VALUE_REJECTED,
        ErrorType.UNEXPECTED_STATE,
    ):
        return RecoveryAction.ESCALATE

    return RecoveryAction.ESCALATE


# =============================================================================
# LLM client protocol
# =============================================================================


@runtime_checkable
class RecoveryLLMClient(Protocol):
    """Minimal protocol for the LLM used in error recovery."""

    async def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        max_tokens: int = 256,
    ) -> Any: ...


# =============================================================================
# LLM recovery prompts — generic, not domain-specific
# =============================================================================

RECOVERY_SYSTEM = """\
You are a recovery agent for an automated pipeline. The pipeline encountered \
an error on a specific input and needs your help to resolve it.

Your job:
1. Analyze the error context
2. Provide a corrected value or alternative approach
3. If it's an option mismatch, pick the BEST matching option from the available list

Respond in this EXACT format:
VALUE: [the value to use]
CONFIDENCE: [0.0-1.0]
STRATEGY: [what you did - e.g., "matched closest option", "reformatted value"]

If the input truly cannot be resolved, respond:
VALUE: SKIP
CONFIDENCE: 0.0
STRATEGY: [reason it can't be resolved]"""

RECOVERY_USER = """\
## Error Context
Input Label: {input_label}
Input Type: {input_type}
Required: {is_required}
Error Type: {error_type}
Error Message: {error_message}

## What Was Attempted
Value Tried: "{value_attempted}"
{options_section}

## Source Data Context
{source_context}

## Task Context
Entity: {entity_name}
Task: {task_title}

Provide the corrected value for this input."""


# =============================================================================
# The engine
# =============================================================================


class ErrorRecoveryEngine:
    """Handles error recovery during pipeline execution.

    Flow:
    1. Error occurs during resolution or action execution
    2. ``classify_error`` determines error type
    3. ``decide_recovery`` chooses strategy (retry/escalate/skip/abort)
    4. If ESCALATE -> LLM analyzes and provides alternative
    5. Result is tracked for post-run analysis

    Usage::

        engine = ErrorRecoveryEngine(llm_client=my_llm, max_retries=2)
        result = await engine.handle_error(error_event, task_context)
        if result.success:
            use(result.resolution)
    """

    def __init__(
        self,
        llm_client: RecoveryLLMClient | None = None,
        source_context: str = "",
        max_retries: int = 2,
    ):
        self._llm = llm_client
        self._source_context = source_context
        self._max_retries = max_retries
        self._stats = ErrorStats()
        self._error_log: list[tuple[ErrorEvent, RecoveryResult]] = []

    @property
    def stats(self) -> ErrorStats:
        return self._stats

    @property
    def error_log(self) -> list[tuple[ErrorEvent, RecoveryResult]]:
        return self._error_log

    async def handle_error(
        self,
        event: ErrorEvent,
        task_context: dict[str, str] | None = None,
        retry_count: int = 0,
    ) -> RecoveryResult:
        """Handle an error with intelligent recovery.

        Returns RecoveryResult with the action taken and optional resolution.
        """
        self._stats.total_errors += 1
        self._stats.by_type[event.error_type.value] = (
            self._stats.by_type.get(event.error_type.value, 0) + 1
        )

        action = decide_recovery(event)
        clog = log.bind(
            input=event.input_label,
            error_type=event.error_type.value,
            action=action.value,
            retry=retry_count,
        )

        # RETRY
        if action == RecoveryAction.RETRY:
            if retry_count < self._max_retries:
                clog.info("error_retry")
                result = RecoveryResult(
                    action_taken=RecoveryAction.RETRY,
                    success=True,
                    retry_count=retry_count + 1,
                )
                self._error_log.append((event, result))
                return result
            action = RecoveryAction.ESCALATE

        # SKIP
        if action == RecoveryAction.SKIP:
            clog.info("error_skip_nonrequired")
            self._stats.skipped += 1
            result = RecoveryResult(
                action_taken=RecoveryAction.SKIP,
                success=True,
                resolution=ResolutionResult(
                    value="", confidence=0.0, source="skipped",
                ),
            )
            self._error_log.append((event, result))
            return result

        # ABORT
        if action == RecoveryAction.ABORT:
            clog.warning("error_abort", reason=event.error_type.value)
            self._stats.aborted += 1
            result = RecoveryResult(
                action_taken=RecoveryAction.ABORT,
                success=False,
                error_message=f"Unrecoverable: {event.error_type.value}",
            )
            self._error_log.append((event, result))
            return result

        # ESCALATE — LLM recovery
        if action == RecoveryAction.ESCALATE and self._llm:
            clog.info("error_escalate_to_llm")
            result = await self._llm_recovery(event, task_context or {})
            self._error_log.append((event, result))
            return result

        # No LLM available
        clog.warning("error_unrecoverable_no_llm")
        result = RecoveryResult(
            action_taken=RecoveryAction.SKIP if not event.is_required else RecoveryAction.ABORT,
            success=not event.is_required,
            resolution=ResolutionResult(
                value="" if not event.is_required else "UNKNOWN",
                confidence=0.0,
                source="error_unrecovered",
            ),
        )
        self._error_log.append((event, result))
        return result

    async def _llm_recovery(
        self,
        event: ErrorEvent,
        task_context: dict[str, str],
    ) -> RecoveryResult:
        """Ask LLM to resolve an error."""
        start = time.monotonic()

        options_section = ""
        if event.options_available:
            formatted = "\n".join(f"  - {opt}" for opt in event.options_available)
            options_section = f"Available Options:\n{formatted}"

        user_msg = RECOVERY_USER.format(
            input_label=event.input_label or "Unknown",
            input_type=event.input_type or "text",
            is_required="Yes" if event.is_required else "No",
            error_type=event.error_type.value,
            error_message=event.error_message,
            value_attempted=event.value_attempted or "",
            options_section=options_section,
            source_context=self._source_context[:2000],
            entity_name=task_context.get("entity_name", "Unknown"),
            task_title=task_context.get("title", "Unknown"),
        )

        try:
            response = await self._llm.generate(
                RECOVERY_SYSTEM,
                user_msg,
                max_tokens=256,
            )

            raw = response.text.strip()
            value, confidence, strategy = self._parse_recovery_response(raw)
            latency_ms = int((time.monotonic() - start) * 1000)

            if value == "SKIP":
                self._stats.skipped += 1
                return RecoveryResult(
                    action_taken=RecoveryAction.SKIP,
                    success=not event.is_required,
                    resolution=ResolutionResult(
                        value="", confidence=0.0, source="llm_recovery_skip",
                    ),
                    llm_used=True,
                )

            self._stats.recovered += 1
            self._stats.llm_recoveries += 1

            log.info(
                "llm_recovery_success",
                input=event.input_label,
                strategy=strategy,
                confidence=confidence,
                latency_ms=latency_ms,
            )

            return RecoveryResult(
                action_taken=RecoveryAction.ESCALATE,
                success=True,
                resolution=ResolutionResult(
                    value=value,
                    confidence=confidence,
                    source="llm_recovery",
                    llm_model=getattr(response, "model", ""),
                    llm_tokens_in=getattr(response, "tokens_in", 0),
                    llm_tokens_out=getattr(response, "tokens_out", 0),
                    latency_ms=latency_ms,
                ),
                llm_used=True,
            )

        except Exception as e:
            log.error("llm_recovery_failed", error=str(e))
            return RecoveryResult(
                action_taken=RecoveryAction.ESCALATE,
                success=False,
                error_message=f"LLM recovery failed: {str(e)}",
                llm_used=True,
            )

    @staticmethod
    def _parse_recovery_response(raw: str) -> tuple[str, float, str]:
        """Parse LLM recovery response into (value, confidence, strategy)."""
        value = "SKIP"
        confidence = 0.0
        strategy = ""

        value_match = re.search(r"VALUE:\s*(.+?)(?:\n|$)", raw)
        if value_match:
            value = value_match.group(1).strip().strip('"')

        conf_match = re.search(r"CONFIDENCE:\s*([\d.]+)", raw)
        if conf_match:
            try:
                confidence = max(0.0, min(1.0, float(conf_match.group(1))))
            except ValueError:
                pass

        strat_match = re.search(r"STRATEGY:\s*(.+?)(?:\n|$)", raw)
        if strat_match:
            strategy = strat_match.group(1).strip()

        return value, confidence, strategy

    def get_summary(self) -> dict[str, Any]:
        """Get a summary dict for logging/metrics."""
        return {
            "total_errors": self._stats.total_errors,
            "recovered": self._stats.recovered,
            "skipped": self._stats.skipped,
            "aborted": self._stats.aborted,
            "llm_recoveries": self._stats.llm_recoveries,
            "by_type": self._stats.by_type,
        }
