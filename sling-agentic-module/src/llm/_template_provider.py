"""Template: How to add a new LLM provider.

This file is a working skeleton you can copy to create a new provider.
It implements the LLMProvider ABC and shows best practices for:
    - Constructor with config from environment variables
    - Retry logic with exponential backoff
    - Cost calculation using the shared pricing tables
    - Structured logging
    - Proper resource cleanup

How to use:
    1. Copy this file to `my_provider.py` in the same directory.
    2. Rename the class from TemplateProvider to MyProvider.
    3. Implement _call() with your SDK's actual API call.
    4. Add your model pricing to PROVIDER_PRICING in base.py.
    5. Register the provider in router.py's _init_providers().

Example registration in router.py:
    if os.getenv("MY_PROVIDER_API_KEY"):
        from src.llm.my_provider import MyProvider
        try:
            self._providers["my_provider"] = MyProvider()
        except Exception as e:
            log.warning("my_provider_init_failed", error=str(e))
"""

from __future__ import annotations

import os
import time

import structlog
from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_exponential

from src.llm.base import Attachment, LLMProvider, LLMResponse, compute_cost

log = structlog.get_logger()

# Default model for this provider. Override via env var or constructor.
_DEFAULT_MODEL = os.getenv("TEMPLATE_DEFAULT_MODEL", "your-model-name")


class TemplateProvider(LLMProvider):
    """Template LLM provider -- copy and customize for your use case.

    Replace the _call() method with your actual SDK/HTTP client logic.
    """

    def __init__(
        self,
        api_key: str | None = None,
        default_model: str | None = None,
    ):
        resolved_key = api_key or os.getenv("TEMPLATE_API_KEY")
        if not resolved_key:
            raise ValueError(
                "API key not found. Set TEMPLATE_API_KEY environment variable "
                "or pass api_key= to the constructor."
            )

        # Initialize your SDK client here, e.g.:
        # self._client = SomeSDK(api_key=resolved_key)
        self._api_key = resolved_key
        self._default_model = default_model or _DEFAULT_MODEL

    def provider_name(self) -> str:
        # Return a unique identifier for this provider.
        # This is used in routing tables, cost tracking, and logging.
        return "template"

    @retry(
        retry=retry_if_exception_type((
            ConnectionError,
            TimeoutError,
            # Add your SDK's retryable exception types here, e.g.:
            # mysdklib.RateLimitError,
            # mysdklib.ServerError,
        )),
        wait=wait_exponential(multiplier=1, min=2, max=60),
        stop=stop_after_attempt(3),
        reraise=True,
    )
    async def _call(self, **kwargs) -> dict:
        """Make the actual API call. Replace with your SDK logic.

        Must return a dict (or SDK response object) that you parse in generate().
        """
        # Example placeholder -- replace with real implementation:
        #
        # return await self._client.chat.completions.create(**kwargs)
        #
        raise NotImplementedError("Replace _call() with your SDK's API call.")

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
        # The router calls every provider with these two kwargs unconditionally
        # (see router.py's generate()), so any concrete provider must at least
        # accept them even if -- like this template -- it doesn't support them
        # yet. Reject loudly rather than silently ignoring, following the
        # pattern in anthropic_provider.py / openai_compatible_provider.py.
        # Copy GeminiProvider instead of this template if your provider DOES
        # need to support attachments/response_schema.
        if attachments:
            raise NotImplementedError(
                f"{self.provider_name()} does not support attachments."
            )
        if response_schema is not None:
            raise NotImplementedError(
                f"{self.provider_name()} does not support response_schema."
            )

        resolved_model = model or self._default_model
        start = time.monotonic()

        # Make the API call (replace _call implementation above)
        response = await self._call(
            model=resolved_model,
            max_tokens=max_tokens,
            temperature=temperature,
            system=system,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": user_msg},
            ],
        )

        latency_ms = int((time.monotonic() - start) * 1000)

        # Extract token counts from your SDK's response object.
        # Adjust these attribute paths to match your SDK.
        tokens_in = 0   # e.g., response.usage.prompt_tokens
        tokens_out = 0   # e.g., response.usage.completion_tokens
        text = ""         # e.g., response.choices[0].message.content

        cost = compute_cost(self.provider_name(), resolved_model, tokens_in, tokens_out)

        log.debug(
            f"{self.provider_name()}_generate",
            model=resolved_model,
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            latency_ms=latency_ms,
            cost_usd=round(cost, 6),
        )

        return LLMResponse(
            text=text.strip(),
            model=resolved_model,
            provider=self.provider_name(),
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            latency_ms=latency_ms,
            cost_usd=cost,
        )

    async def close(self) -> None:
        """Clean up SDK client resources."""
        # Example:
        # await self._client.close()
        pass
