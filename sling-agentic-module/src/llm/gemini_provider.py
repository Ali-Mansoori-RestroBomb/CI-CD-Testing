"""Google Gemini provider.

Wraps the google-genai SDK into the LLMProvider interface so Gemini runs under
the router's circuit breaker, session budget, and cost tracking rather than
beside them.

This is the only provider that accepts `attachments` (images / PDFs) and
`response_schema` (Gemini structured output).

Dependencies:
    pip install google-genai tenacity structlog
"""

from __future__ import annotations

import os
import time

import structlog
from google import genai
from google.genai import errors, types
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_exponential

from src.llm.base import (
    Attachment,
    AttachmentTooLargeError,
    LLMProvider,
    LLMResponse,
    ResponseIncompleteError,
    compute_cost,
)

log = structlog.get_logger()

_DEFAULT_MODEL = os.getenv("GEMINI_DEFAULT_MODEL", "gemini-3.5-flash-lite")

# Gemini caps a fully-inline request at 20MB on the wire. The SDK base64-encodes
# inline bytes (~4/3 inflation), so budget RAW bytes: 12MB raw is ~16MB encoded,
# leaving headroom for the prompt and system instruction.
_MAX_INLINE_BYTES = 12 * 1024 * 1024

# The SDK exposes errors.APIError with a .code but no documented per-status
# subclasses, so retry keys on the code rather than the exception class.
_RETRYABLE_CODES = frozenset({408, 429, 500, 502, 503, 504})


def _is_retryable(exc: BaseException) -> bool:
    return isinstance(exc, errors.APIError) and getattr(exc, "code", None) in _RETRYABLE_CODES


class GeminiProvider(LLMProvider):
    """Gemini provider with retries, cost tracking, and vision input."""

    def __init__(
        self,
        api_key: str | None = None,
        default_model: str | None = None,
        client=None,
    ):
        # `client` is injected by tests only; production passes None.
        resolved_key = api_key or os.getenv("GEMINI_API_KEY")
        if client is None and not resolved_key:
            raise ValueError(
                "Gemini API key not found. Set the GEMINI_API_KEY environment "
                "variable or pass api_key= to the constructor."
            )
        self._client = client if client is not None else genai.Client(api_key=resolved_key)
        self._default_model = default_model or _DEFAULT_MODEL

    def provider_name(self) -> str:
        return "gemini"

    @property
    def supports_vision(self) -> bool:
        return True

    @retry(
        retry=retry_if_exception(_is_retryable),
        wait=wait_exponential(multiplier=1, min=2, max=60),
        stop=stop_after_attempt(4),
        reraise=True,
    )
    async def _call(self, **kwargs):
        return await self._client.aio.models.generate_content(**kwargs)

    def _build_contents(self, user_msg: str, attachments: list[Attachment] | None) -> list:
        """Assemble the multimodal contents list, text part first.

        Part.from_bytes takes RAW bytes — the SDK base64-encodes at serialization,
        so do not pre-encode here. Raises before any network call if oversize.
        """
        parts = [types.Part(text=user_msg)]
        raw_total = 0

        for att in attachments or []:
            raw_total += len(att.data)
            parts.append(types.Part.from_bytes(data=att.data, mime_type=att.mime_type))

        if raw_total > _MAX_INLINE_BYTES:
            raise AttachmentTooLargeError(
                f"Inline attachments total {raw_total} raw bytes, over the "
                f"{_MAX_INLINE_BYTES} byte budget (the wire payload is ~4/3 this "
                f"size after base64). Use the Files API for inputs this large."
            )
        return parts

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
        resolved_model = model or self._default_model

        # Built first so an oversize payload raises before any network call.
        contents = self._build_contents(user_msg, attachments)

        config_kwargs: dict = {
            "system_instruction": system,
            "max_output_tokens": max_tokens,
            "temperature": temperature,
            # Thinking is billed at the output rate (see the usage-mapping
            # comment below) and its budget defaults per-model, so extraction
            # cost would otherwise be nondeterministic across model versions.
            # Pin it off so every call has a predictable cost.
            "thinking_config": types.ThinkingConfig(thinking_budget=0),
        }
        if response_schema is not None:
            # response_schema accepts a plain dict, so JSON Schema passes through.
            config_kwargs["response_mime_type"] = "application/json"
            config_kwargs["response_schema"] = response_schema

        start = time.monotonic()
        response = await self._call(
            model=resolved_model,
            contents=contents,
            config=types.GenerateContentConfig(**config_kwargs),
        )
        latency_ms = int((time.monotonic() - start) * 1000)

        # response.text returns None when there are no candidates, no content
        # parts, or every part is a thought part -- exactly what a safety
        # block or a MAX_TOKENS truncation looks like. Trusting `.text` blind
        # would turn that into a silent successful LLMResponse with text="".
        candidates = response.candidates or []
        if not candidates:
            block_reason = getattr(getattr(response, "prompt_feedback", None), "block_reason", None)
            raise RuntimeError(
                f"Gemini returned no candidates for model={resolved_model} "
                f"(prompt_feedback.block_reason={block_reason}); nothing to extract."
            )

        # total_token_count is documented as the sum of prompt_token_count,
        # candidates_token_count, tool_use_prompt_token_count, and
        # thoughts_token_count. Thoughts are a SIBLING of candidates, not a
        # subset, and Google bills them at the output rate — so they MUST be
        # included in tokens_out, or every thinking token is billed and
        # recorded as free. (thinking_config above pins the budget to 0 so
        # this is usually 0 in practice, but a per-call `model=` override can
        # still select a model that ignores the pinned budget.)
        # cached_content_token_count is NOT added: it is already counted
        # inside prompt_token_count, so summing it would double-count input.
        # Either count can be None on some responses, hence the `or 0`.
        # Computed before the finish_reason check below so a truncated/blocked
        # response's real usage can still travel with the exception it raises.
        usage = response.usage_metadata
        tokens_in = int(getattr(usage, "prompt_token_count", 0) or 0)
        tokens_out = int(getattr(usage, "candidates_token_count", 0) or 0) + int(
            getattr(usage, "thoughts_token_count", 0) or 0
        )
        cost = compute_cost("gemini", resolved_model, tokens_in, tokens_out)

        finish_reason = candidates[0].finish_reason
        if finish_reason != types.FinishReason.STOP:
            raise ResponseIncompleteError(
                f"Gemini generation for model={resolved_model} did not finish "
                f"normally (finish_reason={finish_reason}); the response may be "
                f"safety-blocked or truncated (MAX_TOKENS) rather than complete.",
                tokens_in=tokens_in,
                tokens_out=tokens_out,
                cost_usd=cost,
            )

        log.debug(
            "gemini_generate",
            model=resolved_model,
            attachments=len(attachments or []),
            structured=response_schema is not None,
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            latency_ms=latency_ms,
            cost_usd=round(cost, 6),
        )

        return LLMResponse(
            text=(response.text or "").strip(),
            model=resolved_model,
            provider="gemini",
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            latency_ms=latency_ms,
            cost_usd=cost,
        )

    async def close(self) -> None:
        close = getattr(self._client, "aclose", None) or getattr(self._client, "close", None)
        if close is None:
            return
        try:
            result = close()
            if hasattr(result, "__await__"):
                await result
        except Exception:
            pass
