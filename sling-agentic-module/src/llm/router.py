"""LLM Router -- routes tasks to the appropriate provider with fallback.

This module is the main entry point for all LLM calls in your application.
Instead of calling providers directly, you call router.generate(task_type, ...)
and the router handles provider selection, fallback, circuit breaking, and
cost tracking.

What this file does:
    - Maps task types to preferred providers via TASK_ROUTING.
    - Falls back to alternate providers when the primary fails or is circuit-broken.
    - Tracks cumulative session cost and enforces a budget ceiling.
    - Exposes health_check() for monitoring endpoints.

What to customize:
    - TASK_ROUTING: Map your application's task types to provider names.
    - _FALLBACK_ORDER: Define which provider to try when the primary fails.
    - _init_providers(): Register your providers (env-var gated).
    - session_budget_usd: Adjust the per-session cost ceiling.

Example:
    router = LLMRouter(session_budget_usd=10.0)
    response = await router.generate(
        task_type="summarization",
        system="You are a helpful assistant.",
        user_msg="Summarize this article: ...",
    )
    print(response.text, response.cost_usd)
    print(router.cost_tracker.summary())
    await router.close()

Dependencies:
    Requires a circuit breaker implementation. The import below assumes
    src.agent.circuit_breaker -- adjust the import path to match your project.
"""

from __future__ import annotations

import os
import time

import structlog

from src.agent.circuit_breaker import get_breaker, CircuitOpenError
from src.llm.base import (
    Attachment,
    LLMCostTracker,
    LLMProvider,
    LLMResponse,
    ProviderInputError,
    ResponseIncompleteError,
)

log = structlog.get_logger()


# -- Task-to-provider routing table -------------------------------------------
#
# Map each task type in your application to its preferred provider.
# If the preferred provider is unavailable or circuit-broken, the router
# automatically falls back to the next provider in _FALLBACK_ORDER.
#
# Generic task categories (customize for your domain):
#
#   "summarization"      -- condensing long text
#   "classification"     -- labeling / categorization
#   "extraction"         -- structured data extraction from text
#   "generation"         -- creative / open-ended text generation
#   "rewriting"          -- paraphrasing, tone adjustment, etc.
#   "code_generation"    -- writing or explaining code
#   "analysis"           -- reasoning, comparison, evaluation
#   "conversation"       -- multi-turn chat / dialogue
#
# Provider values must match keys in self._providers (registered in _init_providers).

TASK_ROUTING: dict[str, str] = {
    # Cost-sensitive tasks -- route to cheaper / local provider
    "summarization": "openai_compatible",
    "classification": "openai_compatible",
    "extraction": "openai_compatible",

    # Quality-sensitive tasks -- route to strongest model
    "generation": "anthropic",
    "analysis": "anthropic",
    "code_generation": "anthropic",

    # Bulk / high-volume tasks -- route to cheapest available
    "rewriting": "openai_compatible",
    "conversation": "openai_compatible",

    # Vision extraction (images / PDFs -> structured JSON). Gemini-only: it is
    # the sole provider whose supports_vision is True. Deliberately a NEW key
    # rather than rerouting "extraction", so no existing traffic changes path.
    "vision_extraction": "gemini",
}

# Fallback order: if provider A fails, try provider B.
# Extend this dict when you add more providers.
_FALLBACK_ORDER: dict[str, str | None] = {
    "openai_compatible": "anthropic",
    "anthropic": "openai_compatible",

    # No fallback by design. Vision extraction is async, human-reviewed, and
    # retryable; falling back to a ~100x pricier provider is worse than failing.
    "gemini": None,
}

# Default fallback provider name when a task_type isn't in TASK_ROUTING.
# Override via environment variable.
_DEFAULT_PROVIDER = os.getenv("LLM_DEFAULT_PROVIDER", "openai_compatible")

# Default session cost budget (USD). Once exceeded, generate() raises
# to prevent accidental runaway spend during a single pipeline run.
_DEFAULT_SESSION_BUDGET_USD = float(os.getenv("LLM_SESSION_BUDGET_USD", "5.0"))


class LLMRouter:
    """Routes tasks to providers with automatic fallback and cost tracking.

    Includes per-provider circuit breakers so that a down provider doesn't
    waste retries -- the router fast-fails to the fallback instead.

    Usage:
        router = LLMRouter()
        response = await router.generate("summarization", system_prompt, user_msg)
        print(response.text, response.cost_usd)
        await router.close()
    """

    def __init__(self, session_budget_usd: float = _DEFAULT_SESSION_BUDGET_USD):
        self._providers: dict[str, LLMProvider] = {}
        self._cost_tracker = LLMCostTracker()
        self._session_budget_usd = session_budget_usd
        self._init_providers()

    # -- Provider registration ------------------------------------------------
    #
    # Each provider is gated on an environment variable so the router works
    # in any environment (local dev, CI, production) without code changes.
    # Add new providers here following the same pattern.

    def _init_providers(self) -> None:
        """Initialize only the providers whose credentials are configured."""

        # OpenAI-compatible provider (Ollama, vLLM, OpenRouter, Together, Groq)
        if os.getenv("OPENAI_COMPAT_API_BASE"):
            from src.llm.openai_compatible_provider import OpenAICompatibleProvider
            try:
                self._providers["openai_compatible"] = OpenAICompatibleProvider()
            except Exception as e:
                log.warning("openai_compatible_provider_init_failed", error=str(e))

        # Anthropic Claude
        if os.getenv("ANTHROPIC_API_KEY"):
            from src.llm.anthropic_provider import AnthropicProvider
            try:
                self._providers["anthropic"] = AnthropicProvider()
            except Exception as e:
                log.warning("anthropic_provider_init_failed", error=str(e))

        # Google Gemini (vision extraction; first slice of the Gemini migration)
        if os.getenv("GEMINI_API_KEY"):
            from src.llm.gemini_provider import GeminiProvider
            try:
                self._providers["gemini"] = GeminiProvider()
            except Exception as e:
                log.warning("gemini_provider_init_failed", error=str(e))

        # Add more providers here:
        #
        # if os.getenv("MY_PROVIDER_API_KEY"):
        #     from src.llm.my_provider import MyProvider
        #     try:
        #         self._providers["my_provider"] = MyProvider()
        #     except Exception as e:
        #         log.warning("my_provider_init_failed", error=str(e))

    def _get_provider(self, provider_name: str) -> LLMProvider | None:
        return self._providers.get(provider_name)

    def _get_fallback(self, primary: str) -> str | None:
        """Return the fallback provider name for a given primary."""
        fallback = _FALLBACK_ORDER.get(primary)
        if fallback and fallback in self._providers:
            return fallback
        return None

    def _get_breaker(self, provider_name: str):
        """Get or create a circuit breaker for the given provider.

        Local/self-hosted providers recover fast (short timeout).
        Cloud providers may have longer outages (longer timeout).
        Adjust thresholds per provider as needed.
        """
        if provider_name == "openai_compatible":
            return get_breaker(
                f"llm_{provider_name}",
                failure_threshold=3,
                recovery_timeout=30.0,
            )
        # Default: cloud provider settings
        return get_breaker(
            f"llm_{provider_name}",
            failure_threshold=5,
            recovery_timeout=60.0,
        )

    def _record_partial_spend(self, e: Exception, provider_name: str, model: str | None) -> None:
        """A carved-out call can still have spent real tokens (e.g. a Gemini
        response truncated at MAX_TOKENS) -- keep that spend visible to the
        session budget guard instead of losing it along with the exception."""
        if isinstance(e, ResponseIncompleteError):
            self._cost_tracker.record(LLMResponse(
                text="", model=model or "", provider=provider_name,
                tokens_in=e.tokens_in, tokens_out=e.tokens_out,
                latency_ms=0, cost_usd=e.cost_usd,
            ))

    # -- Core generate method -------------------------------------------------

    async def generate(
        self,
        task_type: str,
        system: str,
        user_msg: str,
        *,
        max_tokens: int = 1024,
        model: str | None = None,
        temperature: float = 0.3,
        attachments: list[Attachment] | None = None,
        response_schema: dict | None = None,
    ) -> LLMResponse:
        """Route a task to the appropriate provider, falling back if primary fails.

        Guards:
            - Circuit breaker per provider (fast-fail on sustained outages)
            - Session cost budget (prevent runaway spend)

        Args:
            task_type: Key from TASK_ROUTING (e.g. "summarization", "generation").
                       Unknown task types fall back to _DEFAULT_PROVIDER.
            system: System prompt.
            user_msg: User message.
            max_tokens: Maximum tokens to generate.
            model: Override the provider's default model.
            temperature: Sampling temperature.
            attachments: Binary inputs (images/PDFs) for vision-capable providers.
            response_schema: JSON schema for structured output, if supported.

        Returns:
            LLMResponse with text, cost, token counts, and latency.

        Raises:
            RuntimeError: If session cost budget exceeded or no provider available.
            CircuitOpenError: If all providers are circuit-broken.
        """
        # Budget guard
        if self._cost_tracker.total_cost_usd >= self._session_budget_usd:
            raise RuntimeError(
                f"Session cost budget exceeded: ${self._cost_tracker.total_cost_usd:.4f} "
                f">= ${self._session_budget_usd:.2f}. "
                f"Increase session_budget_usd or start a new session."
            )

        primary_name = TASK_ROUTING.get(task_type, _DEFAULT_PROVIDER)
        provider = self._get_provider(primary_name)

        if provider is None:
            # Primary not available, try fallback
            fallback_name = self._get_fallback(primary_name)
            if fallback_name:
                provider = self._get_provider(fallback_name)
            if provider is None:
                raise RuntimeError(
                    f"No LLM provider available for task '{task_type}'. "
                    f"Primary: {primary_name}. Configure the required environment "
                    f"variables (see provider __init__ for details)."
                )
            primary_name = fallback_name
            log.info("llm_fallback", task=task_type, using=primary_name)

        # Check circuit breaker for primary before attempting the call
        breaker = self._get_breaker(primary_name)
        if not breaker.allow_request():
            fallback_name = self._get_fallback(primary_name)
            fallback = self._get_provider(fallback_name) if fallback_name else None
            if fallback is None:
                remaining = breaker.recovery_timeout - (
                    time.monotonic() - breaker._last_failure_time
                )
                raise CircuitOpenError(primary_name, max(0, remaining))

            log.info(
                "llm_circuit_open_fallback",
                task=task_type,
                primary=primary_name,
                fallback=fallback_name,
            )
            provider = fallback
            primary_name = fallback_name
            breaker = self._get_breaker(primary_name)

        if attachments and not provider.supports_vision:
            raise RuntimeError(
                f"Provider '{provider.provider_name()}' cannot accept attachments "
                f"(task '{task_type}'). Route this task to a vision-capable provider."
            )

        try:
            response = await provider.generate(
                system,
                user_msg,
                max_tokens=max_tokens,
                model=model,
                temperature=temperature,
                attachments=attachments,
                response_schema=response_schema,
            )
            breaker.record_success()
        except CircuitOpenError:
            raise
        except ProviderInputError as e:
            # Caller/input error (e.g. an oversize attachment payload rejected
            # before any network call, a provider rejecting response_schema
            # / attachments it doesn't support, or a truncated/blocked Gemini
            # response) -- not evidence the provider is down. Recording it as
            # a breaker failure would let a handful of bad requests trip the
            # circuit and lock out legitimate calls for the recovery window.
            # A fallback attempt would also just hit the same rejection in the
            # common case, so propagate immediately. Keyed on the marker type
            # ProviderInputError, not built-in exception types -- a bare
            # ValueError/RuntimeError (e.g. pydantic.ValidationError on real
            # API/SDK drift) still falls through to the generic handler below.
            self._record_partial_spend(e, primary_name, model)
            raise
        except Exception as e:
            breaker.record_failure(e)

            # Try fallback on failure
            fallback_name = self._get_fallback(provider.provider_name())
            fallback = self._get_provider(fallback_name) if fallback_name else None
            if fallback is not None and attachments and not fallback.supports_vision:
                # Retrying a vision job as text-only would return confident
                # nonsense. Surface the primary failure instead.
                log.warning(
                    "llm_vision_fallback_refused",
                    task=task_type,
                    primary=provider.provider_name(),
                    fallback=fallback_name,
                )
                raise
            if fallback is None:
                raise

            log.warning(
                "llm_primary_failed_fallback",
                task=task_type,
                primary=provider.provider_name(),
                fallback=fallback_name,
                error=str(e),
            )
            fb_breaker = self._get_breaker(fallback_name)
            if not fb_breaker.allow_request():
                raise  # Both providers are down

            try:
                response = await fallback.generate(
                    system,
                    user_msg,
                    max_tokens=max_tokens,
                    model=model,
                    temperature=temperature,
                    attachments=attachments,
                    response_schema=response_schema,
                )
                fb_breaker.record_success()
            except ProviderInputError as e:
                # Same caller/input-error carve-out as the primary call site
                # above -- the fallback rejecting response_schema/attachments
                # it doesn't support is not the fallback provider being down.
                self._record_partial_spend(e, fallback_name, model)
                raise
            except Exception as fb_err:
                fb_breaker.record_failure(fb_err)
                raise

        self._cost_tracker.record(response)
        return response

    # -- Introspection --------------------------------------------------------

    @property
    def cost_tracker(self) -> LLMCostTracker:
        return self._cost_tracker

    @property
    def available_providers(self) -> list[str]:
        return list(self._providers.keys())

    async def health_check(self) -> dict[str, dict]:
        """Check health of all registered providers.

        Returns per-provider status including circuit breaker state.
        Useful for /health monitoring endpoints. Does NOT make real API
        calls -- just checks circuit breaker state and provider availability.
        """
        status: dict[str, dict] = {}
        for name in self._providers:
            breaker = self._get_breaker(name)
            status[name] = {
                "available": True,
                "circuit_state": breaker.state.value,
                "failure_count": breaker._failure_count,
            }
        return status

    async def close(self) -> None:
        """Shut down all providers and release resources."""
        for provider in self._providers.values():
            await provider.close()
