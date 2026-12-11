"""MultiTierResolver — 5-tier deterministic-first resolution engine.

Architecture:
    This is the core pattern of the orchestration module. Inputs are resolved
    through a cascade of increasingly expensive tiers. Each tier either returns
    a confident result (short-circuiting later tiers) or passes through.

    Tier 0: Exact Mapping     — known inputs mapped to known outputs          ~30%
    Tier 1: Pattern Matching   — regex/heuristic rules on input labels        ~35%
    Tier 2: Fuzzy Matching     — approximate match against option lists       ~15%
    Tier 3: Template Matching  — pre-built responses for common patterns      ~15%
    Tier 4: LLM Fallback       — only for truly novel, unrecognized inputs     ~5%

    95%+ of inputs are resolved deterministically (Tiers 0-3) with zero LLM cost.
    The LLM is a LAST RESORT, not the primary resolver.

What to customize:
    - Override ``_resolve_tier_0`` through ``_resolve_tier_4`` for your domain.
    - Provide your own ``exact_mappings`` dict for Tier 0.
    - Provide your own ``label_patterns`` list[dict] for Tier 1.
    - Provide your own ``templates`` dict for Tier 3.
    - Inject a custom LLM client for Tier 4.
    - Adjust confidence thresholds via ``ConfidenceLevel``.

Pattern:
    Strategy + Chain of Responsibility — each tier is a strategy with a defined
    contract. The resolver chains them, short-circuiting on the first confident hit.
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass, field as dc_field
from enum import Enum
from typing import Any, Protocol, runtime_checkable

import structlog

log = structlog.get_logger()


# =============================================================================
# Data structures
# =============================================================================


class ConfidenceLevel(str, Enum):
    """Confidence tiers used for routing decisions.

    HIGH:   deterministic resolution, no review needed.
    MEDIUM: plausible resolution, may benefit from review.
    LOW:    uncertain resolution, requires LLM or human review.
    NONE:   resolution failed entirely.
    """

    HIGH = "high"       # >= 0.90
    MEDIUM = "medium"   # >= 0.70
    LOW = "low"         # >= 0.40
    NONE = "none"       # < 0.40

    @classmethod
    def from_score(cls, score: float) -> "ConfidenceLevel":
        if score >= 0.90:
            return cls.HIGH
        if score >= 0.70:
            return cls.MEDIUM
        if score >= 0.40:
            return cls.LOW
        return cls.NONE


@dataclass
class ResolutionInput:
    """A single input to be resolved by the multi-tier engine.

    Attributes:
        key:        Unique identifier for this input (e.g., field name, task ID).
        label:      Human-readable label or question text.
        input_type: Type hint for the resolver (e.g., "text", "select", "numeric").
        options:    For constrained inputs, the list of valid options.
        required:   Whether this input must be resolved (cannot be skipped).
        metadata:   Arbitrary extra context for custom tier logic.
    """

    key: str
    label: str
    input_type: str = "text"
    options: list[str] = dc_field(default_factory=list)
    required: bool = True
    metadata: dict[str, Any] = dc_field(default_factory=dict)


@dataclass
class ResolutionResult:
    """The output of resolving a single input.

    Attributes:
        value:        The resolved value.
        confidence:   Confidence score (0.0 to 1.0).
        source:       Which tier produced this result (e.g., "tier_0_exact", "tier_4_llm").
        tier:         Numeric tier (0-4).
        latency_ms:   Time spent resolving this input.
        llm_model:    Model used if Tier 4 was invoked.
        llm_tokens_in:  Input tokens consumed by LLM.
        llm_tokens_out: Output tokens produced by LLM.
    """

    value: str
    confidence: float
    source: str
    tier: int = -1
    latency_ms: int = 0
    llm_model: str | None = None
    llm_tokens_in: int = 0
    llm_tokens_out: int = 0

    @property
    def confidence_level(self) -> ConfidenceLevel:
        return ConfidenceLevel.from_score(self.confidence)


# =============================================================================
# LLM client protocol — inject any provider that satisfies this interface
# =============================================================================


@runtime_checkable
class LLMClient(Protocol):
    """Minimal protocol for the LLM client used by Tier 4.

    Implement this protocol with your preferred LLM provider
    (OpenAI, Anthropic, local model, etc.).
    """

    async def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        max_tokens: int = 512,
    ) -> "LLMResponse": ...


@dataclass
class LLMResponse:
    """Response from an LLM provider."""

    text: str
    model: str = ""
    tokens_in: int = 0
    tokens_out: int = 0


# =============================================================================
# The resolver
# =============================================================================


# Default system prompt for Tier 4 — generic, not domain-specific.
TIER_4_SYSTEM_PROMPT = """\
You are resolving an input that could not be matched deterministically.
Analyze the input label, type, available options, and context to produce
the best possible answer.

Respond with ONLY the resolved value — no explanation, no formatting.
If you cannot determine the answer, respond with exactly: UNKNOWN

For constrained inputs (select/dropdown/radio), return the EXACT text
of the best matching option. Never invent options not in the list.
"""


def _fuzzy_match_option(value: str, options: list[str]) -> str | None:
    """Fuzzy-match a value against a list of options.

    Matching strategy (in order):
    1. Exact match (case-insensitive).
    2. Substring containment (either direction).
    3. Word overlap scoring.

    Returns the best matching option, or None.
    """
    if not options:
        return None

    val_lower = value.lower().strip()

    # 1. Exact match
    for opt in options:
        if opt.lower().strip() == val_lower:
            return opt

    # 2. Substring containment
    for opt in options:
        opt_lower = opt.lower().strip()
        if val_lower in opt_lower or opt_lower in val_lower:
            return opt

    # 3. Word overlap scoring
    val_words = set(val_lower.split())
    best_score = 0
    best_opt = None
    for opt in options:
        opt_words = set(opt.lower().split())
        overlap = len(val_words & opt_words)
        total = max(len(val_words | opt_words), 1)
        score = overlap / total
        if score > best_score and score >= 0.3:
            best_score = score
            best_opt = opt

    return best_opt


class MultiTierResolver:
    """5-tier resolution engine: exact → pattern → fuzzy → template → LLM.

    Usage::

        resolver = MultiTierResolver(
            exact_mappings={"identity.email": "user@example.com"},
            label_patterns=[{"pattern": r"email", "maps_to": "identity.email"}],
            templates={"cover_letter": "Dear Hiring Manager..."},
        )
        result = await resolver.resolve(input_item, context={...})

    Subclass and override ``_resolve_tier_N`` methods for domain-specific logic.
    """

    def __init__(
        self,
        *,
        exact_mappings: dict[str, str] | None = None,
        label_patterns: list[dict[str, str]] | None = None,
        templates: dict[str, str] | None = None,
        llm_client: LLMClient | None = None,
        profile_loader: Any | None = None,
        tier_4_system_prompt: str = TIER_4_SYSTEM_PROMPT,
    ):
        self._exact_mappings = exact_mappings or {}
        self._label_patterns = label_patterns or []
        self._compiled_patterns: list[tuple[re.Pattern, str]] = [
            (re.compile(p["pattern"], re.IGNORECASE), p["maps_to"])
            for p in self._label_patterns
            if "pattern" in p and "maps_to" in p
        ]
        self._templates = templates or {}
        self._llm = llm_client
        self._profile_loader = profile_loader
        self._tier_4_prompt = tier_4_system_prompt

        # Stats
        self._tier_hits: dict[int, int] = {i: 0 for i in range(5)}
        self._total_resolved: int = 0
        self._total_llm_calls: int = 0

    # ── Public API ───────────────────────────────────────────────────────

    async def resolve(
        self,
        item: ResolutionInput,
        context: dict[str, Any] | None = None,
    ) -> ResolutionResult:
        """Resolve a single input through the 5-tier cascade.

        Args:
            item:    The input to resolve.
            context: Optional context dict (e.g., task metadata, user profile).

        Returns:
            ResolutionResult with the resolved value and metadata.
        """
        start = time.monotonic()
        ctx = context or {}

        # Tier 0: Exact mapping
        result = self._resolve_tier_0(item, ctx)
        if result:
            return self._finalize(result, start)

        # Tier 1: Pattern matching
        result = self._resolve_tier_1(item, ctx)
        if result:
            return self._finalize(result, start)

        # Tier 2: Fuzzy matching (for constrained inputs)
        result = self._resolve_tier_2(item, ctx)
        if result:
            return self._finalize(result, start)

        # Tier 3: Template matching
        result = self._resolve_tier_3(item, ctx)
        if result:
            return self._finalize(result, start)

        # Tier 4: LLM fallback
        result = await self._resolve_tier_4(item, ctx)
        if result:
            return self._finalize(result, start)

        # All tiers failed
        self._total_resolved += 1
        return ResolutionResult(
            value="",
            confidence=0.0,
            source="unresolved",
            tier=-1,
            latency_ms=int((time.monotonic() - start) * 1000),
        )

    async def resolve_batch(
        self,
        items: list[ResolutionInput],
        context: dict[str, Any] | None = None,
    ) -> list[tuple[ResolutionInput, ResolutionResult]]:
        """Resolve a batch of inputs. Returns list of (input, result) tuples."""
        results = []
        for item in items:
            result = await self.resolve(item, context)
            results.append((item, result))
        return results

    # ── Tier implementations (override for domain-specific logic) ────────

    def _resolve_tier_0(
        self, item: ResolutionInput, context: dict[str, Any]
    ) -> ResolutionResult | None:
        """Tier 0: Exact Mapping — known key/name to known value.

        Looks up ``item.key`` in ``self._exact_mappings``.
        Override this to add database lookups, API calls, etc.
        """
        value = self._exact_mappings.get(item.key)
        if value is not None and str(value).strip():
            # If constrained, validate against options
            if item.options:
                matched = _fuzzy_match_option(str(value), item.options)
                if matched:
                    value = matched
                else:
                    return None  # Exact value doesn't match any option
            self._tier_hits[0] += 1
            return ResolutionResult(
                value=str(value),
                confidence=1.0,
                source="tier_0_exact",
                tier=0,
            )
        return None

    def _resolve_tier_1(
        self, item: ResolutionInput, context: dict[str, Any]
    ) -> ResolutionResult | None:
        """Tier 1: Pattern Matching — regex on input label to mapped key, then lookup.

        Matches ``item.label`` against compiled regex patterns to find a mapped key,
        then looks up that key in exact_mappings.
        Override to add custom heuristic rules.
        """
        label = item.label.lower().strip()
        for pattern, maps_to in self._compiled_patterns:
            if pattern.search(label):
                value = self._exact_mappings.get(maps_to)
                if value is not None and str(value).strip():
                    if item.options:
                        matched = _fuzzy_match_option(str(value), item.options)
                        if matched:
                            value = matched
                        else:
                            continue
                    self._tier_hits[1] += 1
                    return ResolutionResult(
                        value=str(value),
                        confidence=0.95,
                        source="tier_1_pattern",
                        tier=1,
                    )
        return None

    def _resolve_tier_2(
        self, item: ResolutionInput, context: dict[str, Any]
    ) -> ResolutionResult | None:
        """Tier 2: Fuzzy Matching — approximate match from options list.

        For constrained inputs (select, radio, checkbox), fuzzy-matches the
        label text against available options.
        Override to add domain-specific fuzzy logic.
        """
        if not item.options:
            return None

        # Try matching the label itself as a value hint
        matched = _fuzzy_match_option(item.label, item.options)
        if matched:
            self._tier_hits[2] += 1
            return ResolutionResult(
                value=matched,
                confidence=0.80,
                source="tier_2_fuzzy",
                tier=2,
            )
        return None

    def _resolve_tier_3(
        self, item: ResolutionInput, context: dict[str, Any]
    ) -> ResolutionResult | None:
        """Tier 3: Template Matching — pre-built responses for common patterns.

        Matches ``item.label`` against template keys using substring matching.
        Templates are pre-written answers for frequently occurring inputs.
        Override to add sophisticated template selection.
        """
        label_lower = item.label.lower()
        for template_key, template_value in self._templates.items():
            if template_key.lower() in label_lower or label_lower in template_key.lower():
                if item.options:
                    matched = _fuzzy_match_option(template_value, item.options)
                    if matched:
                        template_value = matched
                    else:
                        continue
                self._tier_hits[3] += 1
                return ResolutionResult(
                    value=template_value,
                    confidence=0.85,
                    source="tier_3_template",
                    tier=3,
                )
        return None

    async def _resolve_tier_4(
        self, item: ResolutionInput, context: dict[str, Any]
    ) -> ResolutionResult | None:
        """Tier 4: LLM Fallback — for truly novel inputs only.

        Calls the injected LLM client with the input details and context.
        Override to customize the prompt, add RAG context, etc.
        """
        if not self._llm:
            return None

        start = time.monotonic()

        # Build the user prompt
        parts = [
            f"Input Key: {item.key}",
            f"Input Label: {item.label}",
            f"Input Type: {item.input_type}",
        ]
        if item.options:
            parts.append(f"Available Options: {', '.join(item.options)}")
        if item.required:
            parts.append("This input is REQUIRED.")

        # Add context
        profile_ctx = context.get("profile_context", "")
        if profile_ctx:
            parts.append(f"\n## Context\n{profile_ctx[:3000]}")

        task_ctx = context.get("task_context", "")
        if task_ctx:
            parts.append(f"\n## Task Context\n{task_ctx[:2000]}")

        user_prompt = "\n".join(parts)

        try:
            response = await self._llm.generate(
                self._tier_4_prompt,
                user_prompt,
                max_tokens=512,
            )

            value = response.text.strip()
            if not value or value.upper() == "UNKNOWN":
                return None

            # Validate against options for constrained inputs
            if item.options:
                matched = _fuzzy_match_option(value, item.options)
                if matched:
                    value = matched
                else:
                    log.warning(
                        "tier_4_option_mismatch",
                        key=item.key,
                        llm_value=value[:50],
                    )

            latency_ms = int((time.monotonic() - start) * 1000)
            self._tier_hits[4] += 1
            self._total_llm_calls += 1

            return ResolutionResult(
                value=value,
                confidence=0.75,
                source="tier_4_llm",
                tier=4,
                llm_model=response.model,
                llm_tokens_in=response.tokens_in,
                llm_tokens_out=response.tokens_out,
                latency_ms=latency_ms,
            )

        except Exception as e:
            log.warning("tier_4_llm_error", key=item.key, error=str(e))
            return None

    # ── Helpers ──────────────────────────────────────────────────────────

    def _finalize(self, result: ResolutionResult, start: float) -> ResolutionResult:
        """Attach latency and increment counters."""
        result.latency_ms = int((time.monotonic() - start) * 1000)
        self._total_resolved += 1
        return result

    @staticmethod
    def match_option(value: str, options: list[str]) -> str | None:
        """Public accessor for fuzzy option matching (used by agent)."""
        return _fuzzy_match_option(value, options)

    def get_stats(self) -> dict[str, Any]:
        """Return resolution statistics."""
        return {
            "total_resolved": self._total_resolved,
            "total_llm_calls": self._total_llm_calls,
            "tier_hits": dict(self._tier_hits),
            "deterministic_rate": (
                sum(self._tier_hits[i] for i in range(4)) / max(self._total_resolved, 1)
            ),
        }


# =============================================================================
# Utility: classify a question/label into a category
# =============================================================================


def classify_input(label: str, input_type: str = "text") -> str:
    """Classify an input label into a semantic category.

    Used by the skills_loader and agent to determine which context
    files or strategies are most relevant for a given input.

    Returns one of: "identity", "professional", "technical",
    "behavioral", "motivation", "logistics", "open_ended", "unknown".
    """
    label_lower = label.lower()

    identity_pats = [
        r"\b(first|last|full)\s*name\b", r"\bemail\b", r"\bphone\b",
        r"\baddress\b", r"\b(city|state|zip|country)\b",
    ]
    for pat in identity_pats:
        if re.search(pat, label_lower):
            return "identity"

    professional_pats = [
        r"\b(degree|school|university|gpa|major|graduation)\b",
        r"\b(experience|years|current\s+title|company)\b",
        r"\b(certification|license)\b",
    ]
    for pat in professional_pats:
        if re.search(pat, label_lower):
            return "professional"

    behavioral_pats = [
        r"tell\s+(me|us)\s+about\s+a\s+time",
        r"describe\s+a\s+(situation|challeng|time|project)",
        r"give\s+(me|us)?\s*an?\s+example",
    ]
    for pat in behavioral_pats:
        if re.search(pat, label_lower):
            return "behavioral"

    motivation_pats = [
        r"why\s+(are\s+you|do\s+you).*(interest|want|apply)",
        r"what\s+(interest|excit|attract|motivat)",
        r"why\s+(this|the)\s+(company|role|position)",
    ]
    for pat in motivation_pats:
        if re.search(pat, label_lower):
            return "motivation"

    technical_pats = [
        r"experience\s+with\b", r"proficien", r"tech\s*stack",
        r"how\s+would\s+you\s+(design|build|architect)",
    ]
    for pat in technical_pats:
        if re.search(pat, label_lower):
            return "technical"

    logistics_pats = [
        r"start\s+date", r"salary", r"compensation",
        r"authorized\s+to\s+work", r"visa", r"sponsor",
    ]
    for pat in logistics_pats:
        if re.search(pat, label_lower):
            return "logistics"

    if input_type == "textarea":
        return "open_ended"

    return "unknown"
