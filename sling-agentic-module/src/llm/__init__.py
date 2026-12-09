"""LLM abstraction layer -- provider-agnostic interface for language model calls.

This package provides a generic, reusable LLM integration layer with:
    - Provider ABC and unified response format (base.py)
    - Multi-provider routing with fallback and circuit breaking (router.py)
    - Anthropic Claude provider (anthropic_provider.py)
    - OpenAI-compatible provider for Ollama/vLLM/OpenRouter/etc. (openai_compatible_provider.py)
    - Template for adding new providers (_template_provider.py)
    - Per-user rate limiting (rate_limiter.py)
    - Input/output guardrails with PII redaction (guardrails.py)
    - Prompt template examples (prompts/_template.py)

Quick start:
    from src.llm import LLMRouter, LLMResponse

    router = LLMRouter()
    response = await router.generate("summarization", system_prompt, user_msg)
    print(response.text, response.cost_usd)
    await router.close()
"""

from src.llm.base import (
    Attachment,
    AttachmentTooLargeError,
    LLMCostTracker,
    LLMProvider,
    LLMResponse,
    ProviderInputError,
    ResponseIncompleteError,
    UnsupportedParameterError,
)
from src.llm.router import LLMRouter

__all__ = [
    "Attachment",
    "AttachmentTooLargeError",
    "LLMCostTracker",
    "LLMProvider",
    "LLMResponse",
    "ProviderInputError",
    "ResponseIncompleteError",
    "UnsupportedParameterError",
    "LLMRouter",
]
