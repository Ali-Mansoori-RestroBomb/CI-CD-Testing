"""Provider-agnostic LLM client for structured tasks.

PURPOSE:
    Wraps any LLM provider (OpenAI, Anthropic, Ollama, local models) behind a
    unified interface for structured LLM tasks: extraction, review, generation,
    and raw completion. Includes circuit breaker protection, cost tracking,
    and model routing (fast vs. smart).

ARCHITECTURE:
    - LLMProvider protocol: Implement for your backend (OpenAI, Anthropic, etc.)
    - LLMClient: Main client with circuit breaker, cost tracking, model routing
    - create_llm_client: Factory that selects the best available provider
    - Response parsing: Structured output extraction from LLM responses

CUSTOMIZATION POINTS:
    - LLMProvider: Implement for your LLM backend
    - Model routing: Configure fast_model and smart_model for your cost/quality tradeoffs
    - Response parsing: Override _parse_*_response methods for your output formats
    - Circuit breaker: Tune failure_threshold and recovery_timeout
    - Prompt templates: Import from prompts.py module

EXAMPLE DIRECTIONS:
    - OpenAI: Implement LLMProvider wrapping the OpenAI client
    - Anthropic: Implement LLMProvider wrapping the Anthropic client
    - Ollama: Implement LLMProvider with HTTP calls to Ollama API
    - Multi-provider: Use create_llm_client to cascade through providers
"""
from __future__ import annotations

import re
import time
from dataclasses import dataclass, field
from typing import Any, Protocol

import structlog

log = structlog.get_logger()


# ---------------------------------------------------------------------------
# Protocols
# ---------------------------------------------------------------------------

class LLMProvider(Protocol):
    """Protocol for LLM providers. Implement for your backend.

    CUSTOMIZE: Create implementations for each LLM provider you want to use.
    Examples:
        - OpenAIProvider: Wraps openai.AsyncOpenAI
        - AnthropicProvider: Wraps anthropic.AsyncAnthropic
        - OllamaProvider: HTTP calls to local Ollama instance
    """

    def provider_name(self) -> str:
        """Return the provider identifier (e.g., 'openai', 'anthropic')."""
        ...

    async def generate(
        self,
        system: str,
        user_msg: str,
        *,
        max_tokens: int = 1024,
        model: str = "",
    ) -> "LLMResponse":
        """Generate a completion.

        Args:
            system: System prompt text.
            user_msg: User message text.
            max_tokens: Maximum tokens in the response.
            model: Model identifier (provider-specific).

        Returns:
            LLMResponse with the generated text and metadata.
        """
        ...

    async def close(self) -> None:
        """Clean up provider resources."""
        ...


class CircuitBreakerProtocol(Protocol):
    """Protocol for circuit breaker. Prevents cascading failures."""

    def allow_request(self) -> bool: ...
    def record_success(self) -> None: ...
    def record_failure(self, error: Exception) -> None: ...

    @property
    def name(self) -> str: ...


# ---------------------------------------------------------------------------
# Data classes
# ---------------------------------------------------------------------------

@dataclass
class LLMResponse:
    """Response from an LLM provider.

    CUSTOMIZE: Add provider-specific fields if needed (e.g., finish_reason,
    logprobs, tool_calls).
    """

    text: str
    model: str = ""
    tokens_in: int = 0
    tokens_out: int = 0
    latency_ms: int = 0
    cost_usd: float = 0.0


@dataclass
class StructuredExtraction:
    """Result of extracting structured data from text via LLM.

    CUSTOMIZE: Add domain-specific fields.
    Examples:
        - Form filling: value, confidence, field_type
        - Entity extraction: entities, relationships, confidence
        - Classification: label, confidence, reasoning
    """

    value: str
    confidence: float
    source: str = ""  # Which model/tier produced this
    model: str | None = None
    tokens_in: int | None = None
    tokens_out: int | None = None
    latency_ms: int | None = None


@dataclass
class ReviewResult:
    """Result of an LLM-powered review/validation.

    CUSTOMIZE: Add domain-specific review fields.
    Examples:
        - Content review: tone_score, readability_score, compliance_issues
        - Code review: bugs_found, style_issues, security_concerns
        - Data review: consistency_score, completeness_score, anomalies
    """

    decision: str = ""  # e.g., "APPROVE", "FLAG", "REJECT"
    issues: list[str] = field(default_factory=list)
    suggestions: dict[str, str] = field(default_factory=dict)
    assessment: str = ""
    tokens_in: int = 0
    tokens_out: int = 0


@dataclass
class CostTracker:
    """Tracks token usage and cost across LLM calls."""

    total_tokens_in: int = 0
    total_tokens_out: int = 0
    total_cost_usd: float = 0.0
    call_count: int = 0

    def record(self, response: LLMResponse) -> None:
        self.total_tokens_in += response.tokens_in
        self.total_tokens_out += response.tokens_out
        self.total_cost_usd += response.cost_usd
        self.call_count += 1

    @property
    def total_tokens(self) -> int:
        return self.total_tokens_in + self.total_tokens_out

    def summary(self) -> dict:
        return {
            "total_tokens_in": self.total_tokens_in,
            "total_tokens_out": self.total_tokens_out,
            "total_tokens": self.total_tokens,
            "total_cost_usd": round(self.total_cost_usd, 6),
            "call_count": self.call_count,
        }


# ---------------------------------------------------------------------------
# Simple circuit breaker (override with your own if needed)
# ---------------------------------------------------------------------------

class SimpleCircuitBreaker:
    """Basic circuit breaker implementation.

    CUSTOMIZE: Replace with a more sophisticated implementation if needed
    (e.g., one backed by Redis for distributed systems).
    """

    def __init__(
        self,
        name: str = "llm",
        failure_threshold: int = 5,
        recovery_timeout: float = 60.0,
    ):
        self._name = name
        self._failure_threshold = failure_threshold
        self._recovery_timeout = recovery_timeout
        self._failure_count = 0
        self._last_failure_time = 0.0
        self._is_open = False

    @property
    def name(self) -> str:
        return self._name

    def allow_request(self) -> bool:
        if not self._is_open:
            return True
        if time.monotonic() - self._last_failure_time > self._recovery_timeout:
            self._is_open = False
            self._failure_count = 0
            return True
        return False

    def record_success(self) -> None:
        self._failure_count = 0
        self._is_open = False

    def record_failure(self, error: Exception) -> None:
        self._failure_count += 1
        self._last_failure_time = time.monotonic()
        if self._failure_count >= self._failure_threshold:
            self._is_open = True
            log.warning(
                "circuit_breaker_open",
                name=self._name,
                failures=self._failure_count,
            )


class CircuitOpenError(Exception):
    """Raised when the circuit breaker is open."""

    def __init__(self, name: str, retry_after: float):
        self.name = name
        self.retry_after = retry_after
        super().__init__(f"Circuit breaker '{name}' is open. Retry after {retry_after:.0f}s")


# ---------------------------------------------------------------------------
# LLM Client
# ---------------------------------------------------------------------------

class LLMClient:
    """Provider-agnostic LLM client with circuit breaker and cost tracking.

    USAGE:
        ```python
        provider = MyLLMProvider(api_key="...")
        client = LLMClient(provider, fast_model="gpt-4o-mini", smart_model="gpt-4o")

        # Structured extraction
        result = await client.extract_structured(
            text="What is the capital of France?",
            system_prompt="Extract the answer as a single word.",
        )

        # Review/validation
        review = await client.review_content(
            content="...",
            review_prompt="Check for accuracy and completeness.",
        )

        # Raw generation
        response = await client.generate_raw(
            system="You are a helpful assistant.",
            user_msg="Summarize this document.",
        )
        ```

    CUSTOMIZE:
        - Inject your LLM provider implementation
        - Configure fast_model and smart_model for cost/quality routing
        - Override response parsing methods for your output formats
    """

    def __init__(
        self,
        provider: LLMProvider,
        fast_model: str = "",
        smart_model: str = "",
        circuit_breaker: CircuitBreakerProtocol | None = None,
    ):
        self._provider = provider
        self._cost = CostTracker()
        self._breaker = circuit_breaker or SimpleCircuitBreaker(
            name=f"llm_{provider.provider_name()}",
        )

        # CUSTOMIZE: Set model names for your provider
        # Fast model: cheaper, lower latency, good for simple tasks
        # Smart model: more capable, higher cost, for complex reasoning
        self._fast = fast_model or "default-fast"
        self._smart = smart_model or "default-smart"

    @property
    def provider_name(self) -> str:
        return self._provider.provider_name()

    @property
    def session_cost_usd(self) -> float:
        return self._cost.total_cost_usd

    @property
    def cost_tracker(self) -> CostTracker:
        return self._cost

    async def _guarded_generate(
        self,
        system: str,
        user_msg: str,
        *,
        max_tokens: int,
        model: str,
    ) -> LLMResponse:
        """Call provider.generate with circuit breaker protection."""
        if not self._breaker.allow_request():
            remaining = 60.0  # Default retry suggestion
            raise CircuitOpenError(self._breaker.name, remaining)

        try:
            response = await self._provider.generate(
                system, user_msg, max_tokens=max_tokens, model=model,
            )
            self._breaker.record_success()
            return response
        except CircuitOpenError:
            raise
        except Exception as e:
            self._breaker.record_failure(e)
            raise

    # -- Structured extraction ---------------------------------------------

    async def extract_structured(
        self,
        text: str,
        system_prompt: str,
        *,
        max_tokens: int = 300,
        use_smart_model: bool = False,
    ) -> StructuredExtraction:
        """Extract structured data from text using the LLM.

        Routes to fast or smart model based on complexity.
        Parses the response for value + confidence score.

        CUSTOMIZE: Override _parse_extraction_response for your output format.
        """
        model = self._smart if use_smart_model else self._fast
        source = "llm_smart" if use_smart_model else "llm_fast"

        response = await self._guarded_generate(
            system_prompt, text, max_tokens=max_tokens, model=model,
        )
        self._cost.record(response)

        value, confidence = self._parse_extraction_response(response.text)

        log.debug(
            "llm_extraction",
            provider=self._provider.provider_name(),
            model=response.model,
            confidence=confidence,
            latency_ms=response.latency_ms,
        )

        return StructuredExtraction(
            value=value,
            confidence=confidence,
            source=source,
            model=response.model,
            tokens_in=response.tokens_in,
            tokens_out=response.tokens_out,
            latency_ms=response.latency_ms,
        )

    # -- Review/validation -------------------------------------------------

    async def review_content(
        self,
        content: str,
        review_prompt: str,
        system_prompt: str = "",
    ) -> ReviewResult:
        """Review content using the LLM (quality gate).

        Sends content for review and parses the structured response
        into a ReviewResult with decision, issues, and suggestions.

        CUSTOMIZE: Override _parse_review_response for your review format.
        """
        if not system_prompt:
            system_prompt = (
                "You are a quality reviewer. Review the content and respond in this format:\n"
                "DECISION: APPROVE | FLAG | REJECT\n"
                "ISSUES:\n- [issue]\n"
                "SUGGESTIONS:\nfield: suggestion\n"
                "ASSESSMENT: [one-sentence summary]"
            )

        response = await self._guarded_generate(
            system_prompt, f"{review_prompt}\n\n{content}",
            max_tokens=1024, model=self._smart,
        )
        self._cost.record(response)

        return self._parse_review_response(
            response.text, response.tokens_in, response.tokens_out,
        )

    # -- Content generation ------------------------------------------------

    async def generate_content(
        self,
        prompt: str,
        system_prompt: str,
        *,
        max_tokens: int = 1024,
    ) -> tuple[str, int, int]:
        """Generate content (articles, emails, reports, etc.).

        Returns (generated_text, tokens_in, tokens_out).

        CUSTOMIZE: Add post-processing for your content type
        (e.g., stripping preamble, validating format).
        """
        response = await self._guarded_generate(
            system_prompt, prompt, max_tokens=max_tokens, model=self._smart,
        )
        self._cost.record(response)
        return response.text, response.tokens_in, response.tokens_out

    # -- Raw generation (for agent/supervisor use) -------------------------

    async def generate_raw(
        self,
        system: str,
        user_msg: str,
        max_tokens: int = 300,
        fast: bool = True,
    ) -> LLMResponse:
        """Direct generation without structured parsing.

        Use this for agent/supervisor tasks that need raw LLM output.
        """
        model = self._fast if fast else self._smart
        response = await self._guarded_generate(
            system, user_msg, max_tokens=max_tokens, model=model,
        )
        self._cost.record(response)
        return response

    async def close(self) -> None:
        """Release provider resources."""
        await self._provider.close()

    # -- Response parsing --------------------------------------------------

    @staticmethod
    def _parse_extraction_response(raw: str) -> tuple[str, float]:
        """Parse LLM extraction response into (value, confidence).

        Expected format: The extracted value, optionally followed by
        CONFIDENCE: 0.95 on a new line.

        CUSTOMIZE: Override this for your output format.
        """
        confidence = 0.7  # Default if not provided

        conf_match = re.search(r"CONFIDENCE:\s*([\d.]+)", raw, re.IGNORECASE)
        if conf_match:
            try:
                confidence = float(conf_match.group(1))
                confidence = max(0.0, min(1.0, confidence))
            except ValueError:
                pass
            value = re.sub(
                r"\n?CONFIDENCE:\s*[\d.]+", "", raw, flags=re.IGNORECASE
            ).strip()
        else:
            value = raw.strip()

        # Strip common LLM preamble patterns
        # CUSTOMIZE: Add preamble patterns specific to your LLM's tendencies
        preamble_patterns = [
            r"^(?:Based on (?:the|my|your) (?:profile|data|context)[^:]*?[,:]\s*)",
            r"^(?:Here is (?:the|my|a) (?:answer|response|value)[^:]*?:\s*)",
            r"^(?:The answer (?:is|would be)[^:]*?:\s*)",
        ]
        for pattern in preamble_patterns:
            value = re.sub(pattern, "", value, count=1, flags=re.IGNORECASE)

        # Strip wrapping quotes
        if len(value) >= 2 and value[0] == '"' and value[-1] == '"':
            value = value[1:-1]

        value = value.strip()

        if value == "UNKNOWN":
            confidence = 0.0

        return value, confidence

    @staticmethod
    def _parse_review_response(
        raw: str, tokens_in: int, tokens_out: int,
    ) -> ReviewResult:
        """Parse review response into ReviewResult.

        Expected format:
            DECISION: APPROVE | FLAG | REJECT
            ISSUES:
            - issue 1
            SUGGESTIONS:
            field: suggestion
            ASSESSMENT: one-line summary

        CUSTOMIZE: Override for your review output format.
        """
        decision = "FLAG"
        decision_match = re.search(
            r"DECISION:\s*(APPROVE|FLAG|REJECT)", raw, re.IGNORECASE
        )
        if decision_match:
            decision = decision_match.group(1).upper()

        issues: list[str] = []
        issues_match = re.search(
            r"ISSUES:\s*\n(.*?)(?=\nSUGGESTIONS:|\nASSESSMENT:|\Z)",
            raw, re.DOTALL,
        )
        if issues_match:
            issues_text = issues_match.group(1).strip()
            if issues_text.lower() != "none":
                for line in issues_text.split("\n"):
                    line = line.strip().lstrip("- ").strip()
                    if line:
                        issues.append(line)

        suggestions: dict[str, str] = {}
        suggestions_match = re.search(
            r"SUGGESTIONS:\s*\n(.*?)(?=\nASSESSMENT:|\Z)", raw, re.DOTALL,
        )
        if suggestions_match:
            suggestions_text = suggestions_match.group(1).strip()
            if suggestions_text.lower() != "none":
                for line in suggestions_text.split("\n"):
                    line = line.strip().lstrip("- ").strip()
                    if not line:
                        continue
                    for sep in [" -> ", " => ", ": "]:
                        if sep in line:
                            idx = line.find(sep)
                            key = line[:idx].strip()
                            val = line[idx + len(sep):].strip()
                            if key and val:
                                suggestions[key] = val
                            break

        assessment = ""
        assessment_match = re.search(r"ASSESSMENT:\s*(.+)", raw)
        if assessment_match:
            assessment = assessment_match.group(1).strip()

        return ReviewResult(
            decision=decision,
            issues=issues,
            suggestions=suggestions,
            assessment=assessment,
            tokens_in=tokens_in,
            tokens_out=tokens_out,
        )


# ---------------------------------------------------------------------------
# Factory
# ---------------------------------------------------------------------------

def create_llm_client(
    providers: list[dict] | None = None,
    fast_model: str = "",
    smart_model: str = "",
) -> LLMClient:
    """Factory: create LLMClient with the best available provider.

    CUSTOMIZE: Implement provider initialization for your LLM backends.
    The providers list defines the cascade order (first available wins).

    Args:
        providers: List of provider configs, each with:
            - type: str ("openai", "anthropic", "ollama", etc.)
            - api_key: str (if needed)
            - base_url: str (if needed)
            - model: str (default model)
        fast_model: Override for the fast (cheap) model.
        smart_model: Override for the smart (capable) model.

    Example:
        ```python
        client = create_llm_client(providers=[
            {"type": "ollama", "base_url": "http://localhost:11434"},
            {"type": "openai", "api_key": "sk-..."},
        ])
        ```
    """
    if providers is None:
        providers = []

    for config in providers:
        provider_type = config.get("type", "")
        try:
            # CUSTOMIZE: Add your provider initialization logic here.
            # Example:
            #
            # if provider_type == "openai":
            #     from myapp.llm.openai_provider import OpenAIProvider
            #     provider = OpenAIProvider(api_key=config["api_key"])
            #     return LLMClient(provider, fast_model=fast_model, smart_model=smart_model)
            #
            # if provider_type == "anthropic":
            #     from myapp.llm.anthropic_provider import AnthropicProvider
            #     provider = AnthropicProvider(api_key=config["api_key"])
            #     return LLMClient(provider, fast_model=fast_model, smart_model=smart_model)
            #
            # if provider_type == "ollama":
            #     from myapp.llm.ollama_provider import OllamaProvider
            #     provider = OllamaProvider(base_url=config.get("base_url"))
            #     return LLMClient(provider, fast_model=fast_model, smart_model=smart_model)

            log.info("llm_client_init_attempt", provider=provider_type)
        except Exception as e:
            log.warning(
                "llm_provider_init_failed",
                provider=provider_type,
                error=str(e),
            )
            continue

    raise ValueError(
        "No LLM provider available. Configure at least one provider "
        "in the providers list."
    )
