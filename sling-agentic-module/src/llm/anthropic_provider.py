"""Anthropic Claude provider.

This module wraps the Anthropic Python SDK into the LLMProvider interface
so it can be used by the LLMRouter with automatic fallback and cost tracking.

What this file does:
    - Provides AnthropicProvider, a concrete LLMProvider for Claude models.
    - Handles retries with exponential backoff via tenacity.
    - Computes per-call cost using the shared pricing tables.

What to customize:
    - Change _DEFAULT_MODEL to your preferred Claude model.
    - Adjust retry parameters (attempts, wait times) for your latency budget.
    - Add structured output parsing if you use tool_use / JSON mode.

Example:
    provider = AnthropicProvider(api_key="sk-ant-...")
    response = await provider.generate(
        system="You are a helpful assistant.",
        user_msg="Summarize this document.",
        max_tokens=512,
    )
    print(response.text, response.cost_usd)
    await provider.close()

Dependencies:
    pip install anthropic tenacity structlog
"""

from __future__ import annotations

import os
import time

import anthropic
import structlog
from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_exponential

from src.llm.base import (
    Attachment,
    LLMProvider,
    LLMResponse,
    UnsupportedParameterError,
    compute_cost,
)

log = structlog.get_logger()

# Default model if none is specified at init or call time.
# Override via environment variable or constructor argument.
_DEFAULT_MODEL = os.getenv("ANTHROPIC_DEFAULT_MODEL", "claude-haiku-4-5-20251001")


class AnthropicProvider(LLMProvider):
    """Anthropic Claude provider with automatic retries and cost tracking."""

    def __init__(
        self,
        api_key: str | None = None,
        default_model: str | None = None,
    ):
        resolved_key = api_key or os.getenv("ANTHROPIC_API_KEY")
        if not resolved_key:
            raise ValueError(
                "Anthropic API key not found. Set ANTHROPIC_API_KEY environment "
                "variable or pass api_key= to the constructor."
            )
        self._client = anthropic.AsyncAnthropic(api_key=resolved_key)
        self._default_model = default_model or _DEFAULT_MODEL

    def provider_name(self) -> str:
        return "anthropic"

    @retry(
        retry=retry_if_exception_type((
            anthropic.RateLimitError,
            anthropic.APIConnectionError,
            anthropic.APITimeoutError,
            anthropic.InternalServerError,
        )),
        wait=wait_exponential(multiplier=1, min=2, max=60),
        stop=stop_after_attempt(4),
        reraise=True,
    )
    async def _call(self, **kwargs):
        return await self._client.messages.create(**kwargs)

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
        if attachments:
            raise UnsupportedParameterError(
                "AnthropicProvider does not accept attachments. Route vision work "
                "to a provider whose supports_vision is True."
            )
        if response_schema is not None:
            raise UnsupportedParameterError(
                "AnthropicProvider does not implement response_schema."
            )

        resolved_model = model or self._default_model
        start = time.monotonic()

        response = await self._call(
            model=resolved_model,
            max_tokens=max_tokens,
            temperature=temperature,
            system=system,
            messages=[{"role": "user", "content": user_msg}],
        )

        latency_ms = int((time.monotonic() - start) * 1000)
        tokens_in = response.usage.input_tokens
        tokens_out = response.usage.output_tokens
        cost = compute_cost("anthropic", resolved_model, tokens_in, tokens_out)

        log.debug(
            "anthropic_generate",
            model=resolved_model,
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            latency_ms=latency_ms,
            cost_usd=round(cost, 6),
        )

        return LLMResponse(
            text=response.content[0].text.strip(),
            model=resolved_model,
            provider="anthropic",
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            latency_ms=latency_ms,
            cost_usd=cost,
        )

    async def close(self) -> None:
        try:
            await self._client.close()
        except Exception:
            pass
