"""Base abstractions for LLM providers.

This module defines the core contracts that every LLM provider must implement,
plus shared utilities for cost tracking and response representation.

What this file does:
    - LLMProvider: Abstract base class that all providers implement.
    - LLMResponse: Unified dataclass returned by every provider call.
    - LLMCostTracker: Bounded, session-scoped cost aggregator.
    - Pricing tables and compute_cost(): Per-model cost calculation.

What to customize:
    - Add your models to PROVIDER_PRICING with per-1M-token rates.
    - Adjust LOCAL_PRICING if you run metered local inference.
    - Extend LLMResponse with extra fields (e.g., tool_calls, finish_reason)
      if your application needs them.

Example:
    class MyProvider(LLMProvider):
        async def generate(self, system, user_msg, **kw) -> LLMResponse: ...
        def provider_name(self) -> str: return "my_provider"
        async def close(self) -> None: ...
"""

from __future__ import annotations

import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field


@dataclass(frozen=True)
class Attachment:
    """A binary input (image or PDF) attached to an LLM call.

    Provider-neutral on purpose: callers hand over raw bytes and the provider
    owns any encoding its API requires.
    """

    data: bytes
    mime_type: str                 # e.g. "image/jpeg", "application/pdf"
    filename: str | None = None    # diagnostics only; never sent to the API


@dataclass
class LLMResponse:
    """Unified response from any LLM provider."""

    text: str
    model: str
    provider: str
    tokens_in: int
    tokens_out: int
    latency_ms: int
    cost_usd: float


class ProviderInputError(Exception):
    """A deterministic caller/input rejection — never evidence of a provider outage.

    The router excludes these from circuit-breaker failure accounting: retrying
    them against a healthy provider would fail identically, and counting them
    would let a caller's own mistakes take the provider offline for everyone.
    """


class AttachmentTooLargeError(ProviderInputError, ValueError):
    """Attachments exceeded the provider's inline payload budget."""


class UnsupportedParameterError(ProviderInputError, NotImplementedError):
    """The provider does not support a parameter the caller passed (e.g.
    `attachments` or `response_schema` on a text-only provider)."""


class ResponseIncompleteError(ProviderInputError, RuntimeError):
    """A response came back truncated (MAX_TOKENS) or blocked before completion.

    Carries the usage the call actually consumed so the router can still
    record that spend on the cost tracker even though the failure is a
    caller/input error for circuit-breaker purposes.
    """

    def __init__(
        self,
        message: str,
        *,
        tokens_in: int = 0,
        tokens_out: int = 0,
        cost_usd: float = 0.0,
    ):
        super().__init__(message)
        self.tokens_in = tokens_in
        self.tokens_out = tokens_out
        self.cost_usd = cost_usd


class LLMProvider(ABC):
    """Abstract base class for LLM providers.

    Every provider (Anthropic, OpenAI-compatible, custom) must implement
    these three methods. The router dispatches to providers via this interface.
    """

    @property
    def supports_vision(self) -> bool:
        """True if this provider's generate() accepts `attachments`.

        Answers the narrow question "does THIS implementation take attachments",
        not "is the vendor's API capable of vision".
        """
        return False

    @abstractmethod
    async def generate(
        self,
        system: str,
        user_msg: str,
        *,
        max_tokens: int = 1024,
        model: str | None = None,
        temperature: float = 0.3,
        attachments: list[Attachment] | None = None,
        response_schema: dict | None = None,
    ) -> LLMResponse:
        """Generate a completion. Implementations handle retries internally."""

    @abstractmethod
    def provider_name(self) -> str:
        """Return provider identifier (e.g. 'anthropic', 'openai_compatible')."""

    @abstractmethod
    async def close(self) -> None:
        """Clean up client resources."""


# -- Pricing tables -----------------------------------------------------------
#
# Each entry maps a model name to per-1M-token rates (USD).
# Add your own models here. The router's compute_cost() looks up pricing
# by (provider, model) and falls back to the provider default.

PROVIDER_PRICING: dict[str, dict[str, dict[str, float]]] = {
    # Anthropic Claude models
    "anthropic": {
        "claude-haiku-4-5-20251001": {"input": 0.80, "output": 4.00},
        "claude-sonnet-4-6": {"input": 3.00, "output": 15.00},
        # Add new Claude models here:
        # "claude-opus-4-...": {"input": 15.00, "output": 75.00},
    },
    # OpenAI-compatible providers (OpenRouter, Together, Groq, etc.)
    "openai_compatible": {
        # Example: models served via OpenRouter
        # "meta-llama/llama-3-70b": {"input": 0.59, "output": 0.79},
        # "mistralai/mistral-large": {"input": 2.00, "output": 6.00},
    },
    # Google Gemini (via google-genai)
    "gemini": {
        "gemini-3.5-flash-lite": {"input": 0.30, "output": 2.50},
        "gemini-3.6-flash": {"input": 1.50, "output": 7.50},
        "gemini-2.5-flash-lite": {"input": 0.10, "output": 0.40},
    },
}

# Default pricing for providers not in PROVIDER_PRICING or unknown models.
# Local models (Ollama, vLLM on your own GPU) are typically free.
DEFAULT_PRICING: dict[str, float] = {"input": 0.0, "output": 0.0}

# Fallback per-provider defaults when a specific model isn't listed.
PROVIDER_DEFAULT_PRICING: dict[str, dict[str, float]] = {
    "anthropic": {"input": 3.0, "output": 15.0},
    "openai_compatible": {"input": 0.0, "output": 0.0},
    # Non-zero on purpose: an unlisted Gemini model must still cost something,
    # or runaway spend becomes invisible to the router's session budget guard.
    "gemini": {"input": 0.30, "output": 2.50},
}


def compute_cost(provider: str, model: str, tokens_in: int, tokens_out: int) -> float:
    """Compute cost in USD for a given model call.

    Looks up (provider, model) in PROVIDER_PRICING. Falls back to
    PROVIDER_DEFAULT_PRICING, then DEFAULT_PRICING.
    """
    provider_table = PROVIDER_PRICING.get(provider, {})
    pricing = provider_table.get(
        model,
        PROVIDER_DEFAULT_PRICING.get(provider, DEFAULT_PRICING),
    )
    return (tokens_in / 1_000_000) * pricing["input"] + (tokens_out / 1_000_000) * pricing["output"]


@dataclass
class LLMCostTracker:
    """Aggregates cost across multiple LLM calls in a session.

    Keeps the full call log bounded to _MAX_CALLS to prevent unbounded
    memory growth in long-running pipeline sessions. Aggregate counters
    (total cost, total tokens) are maintained independently so they
    remain accurate even after old entries are evicted.
    """

    _MAX_CALLS: int = 5_000  # Bound: ~5K calls * ~200 bytes ~ 1 MB max

    calls: list[LLMResponse] = field(default_factory=list)
    _running_cost_usd: float = field(default=0.0, repr=False)
    _running_tokens: int = field(default=0, repr=False)
    _running_call_count: int = field(default=0, repr=False)

    def record(self, response: LLMResponse) -> None:
        self._running_cost_usd += response.cost_usd
        self._running_tokens += response.tokens_in + response.tokens_out
        self._running_call_count += 1

        self.calls.append(response)
        if len(self.calls) > self._MAX_CALLS:
            self.calls = self.calls[-self._MAX_CALLS:]

    @property
    def total_cost_usd(self) -> float:
        return self._running_cost_usd

    @property
    def total_tokens(self) -> int:
        return self._running_tokens

    @property
    def call_count(self) -> int:
        return self._running_call_count

    def summary(self) -> dict:
        by_provider: dict[str, dict] = {}
        for c in self.calls:
            if c.provider not in by_provider:
                by_provider[c.provider] = {"calls": 0, "tokens": 0, "cost_usd": 0.0}
            by_provider[c.provider]["calls"] += 1
            by_provider[c.provider]["tokens"] += c.tokens_in + c.tokens_out
            by_provider[c.provider]["cost_usd"] += c.cost_usd
        return {
            "total_calls": self.call_count,
            "total_tokens": self.total_tokens,
            "total_cost_usd": round(self.total_cost_usd, 6),
            "by_provider": by_provider,
        }
