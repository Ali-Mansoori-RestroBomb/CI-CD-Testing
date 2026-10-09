"""OpenAI-compatible provider for any endpoint that speaks the OpenAI Chat API.

This module wraps the openai Python SDK's AsyncOpenAI client, making it work
with any OpenAI-compatible inference server:

    - Ollama (local dev):      OPENAI_COMPAT_API_BASE=http://localhost:11434/v1
    - vLLM (self-hosted GPU):  OPENAI_COMPAT_API_BASE=http://gpu-box:8000/v1
    - OpenRouter (cloud):      OPENAI_COMPAT_API_BASE=https://openrouter.ai/api/v1
    - Together AI:             OPENAI_COMPAT_API_BASE=https://api.together.xyz/v1
    - Groq:                    OPENAI_COMPAT_API_BASE=https://api.groq.com/openai/v1
    - LM Studio, llama.cpp server, etc.

What this file does:
    - Provides OpenAICompatibleProvider, a concrete LLMProvider for any
      server that implements the /v1/chat/completions endpoint.
    - Detects local vs. remote endpoints and skips cost calculation for local.
    - Handles retries with exponential backoff.

What to customize:
    - Set OPENAI_COMPAT_API_BASE and OPENAI_COMPAT_API_KEY env vars.
    - Set OPENAI_COMPAT_MODEL to your preferred model name.
    - Add model pricing to PROVIDER_PRICING["openai_compatible"] in base.py.

Example:
    provider = OpenAICompatibleProvider(
        api_base="http://localhost:11434/v1",
        model="llama3:8b",
    )
    response = await provider.generate(
        system="You are a helpful assistant.",
        user_msg="Explain transformers in 3 sentences.",
    )
    print(response.text, response.cost_usd)
    await provider.close()

Dependencies:
    pip install openai tenacity structlog
"""

from __future__ import annotations

import os
import time

import structlog
from openai import AsyncOpenAI, APIConnectionError, APITimeoutError, RateLimitError
from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_exponential

from src.llm.base import (
    Attachment,
    LLMProvider,
    LLMResponse,
    UnsupportedParameterError,
    compute_cost,
)

log = structlog.get_logger()

# Default model if none is specified. Override via env var or constructor.
_DEFAULT_MODEL = os.getenv("OPENAI_COMPAT_MODEL", "llama3:8b")


class OpenAICompatibleProvider(LLMProvider):
    """LLM provider for any OpenAI-compatible API endpoint.

    Supports local servers (Ollama, vLLM) and cloud providers (OpenRouter,
    Together, Groq) that implement the OpenAI Chat Completions API.
    """

    def __init__(
        self,
        api_base: str | None = None,
        api_key: str | None = None,
        model: str | None = None,
        timeout: float = 60.0,
    ):
        resolved_base = api_base or os.getenv("OPENAI_COMPAT_API_BASE")
        resolved_key = api_key or os.getenv("OPENAI_COMPAT_API_KEY", "ollama")

        if not resolved_base:
            raise ValueError(
                "OpenAI-compatible API base URL not set. Set OPENAI_COMPAT_API_BASE "
                "environment variable (e.g. 'http://localhost:11434/v1' for Ollama) "
                "or pass api_base= to the constructor."
            )

        self._client = AsyncOpenAI(
            base_url=resolved_base,
            api_key=resolved_key,
            timeout=timeout,
        )
        self._model = model or _DEFAULT_MODEL
        self._is_local = "localhost" in resolved_base or "127.0.0.1" in resolved_base

    def provider_name(self) -> str:
        return "openai_compatible"

    @retry(
        retry=retry_if_exception_type((RateLimitError, APIConnectionError, APITimeoutError)),
        wait=wait_exponential(multiplier=1, min=2, max=30),
        stop=stop_after_attempt(3),
        reraise=True,
    )
    async def _call(self, **kwargs):
        return await self._client.chat.completions.create(**kwargs)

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
                "OpenAICompatibleProvider does not accept attachments. Route vision work "
                "to a provider whose supports_vision is True."
            )
        if response_schema is not None:
            raise UnsupportedParameterError(
                "OpenAICompatibleProvider does not implement response_schema."
            )

        resolved_model = model or self._model
        start = time.monotonic()

        response = await self._call(
            model=resolved_model,
            max_tokens=max_tokens,
            temperature=temperature,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": user_msg},
            ],
        )

        latency_ms = int((time.monotonic() - start) * 1000)
        usage = response.usage
        tokens_in = usage.prompt_tokens if usage else 0
        tokens_out = usage.completion_tokens if usage else 0

        # Local models are free; remote endpoints have pricing
        cost = 0.0 if self._is_local else compute_cost(
            "openai_compatible", resolved_model, tokens_in, tokens_out,
        )

        text = response.choices[0].message.content or ""

        log.debug(
            "openai_compatible_generate",
            model=resolved_model,
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            latency_ms=latency_ms,
            cost_usd=round(cost, 6),
            local=self._is_local,
        )

        return LLMResponse(
            text=text.strip(),
            model=resolved_model,
            provider="openai_compatible",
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
