"""Ask-flow LLM seam + cost-hook emission.

`build_ask_llm` is the extraction point tests patch instead of hitting the
real Anthropic API. `emit_llm_cost` reads `response.usage_metadata` (set by
langchain_anthropic on every AIMessage) and fires the LLM_RESPONSE hook so
the existing cost SSE reflects real spend instead of estimates.
"""

import os

from langchain_anthropic import ChatAnthropic

from src.config.settings import settings
from src.services.hooks import hook_bus, HookPayload, HookEvent


def is_openai_model(model: str) -> bool:
    return (model or "").lower().startswith(("gpt", "o1", "o3", "o4", "chatgpt"))


def _openai_key() -> str:
    return settings.openai_api_key or os.environ.get("OPENAI_API_KEY", "")


def build_ask_llm(model: str, thinking: bool = False):
    """Build the chat model, picking the provider by model id.
    OpenAI (gpt-*) for operations/lookups; Anthropic (claude-*) for reasoning (thinking-capable)."""
    if is_openai_model(model):
        from langchain_openai import ChatOpenAI
        # reasoning_effort='low' keeps the ops tier cheap+fast (GPT-5 family's 'thinking' dial).
        return ChatOpenAI(model=model, api_key=_openai_key(), max_tokens=2048, reasoning_effort="low")
    if thinking:
        # Reasoning tier: keep extended thinking (budget < max_tokens) for deep advice.
        return ChatAnthropic(
            model=model, api_key=settings.anthropic_api_key,
            max_tokens=3000, thinking={"type": "enabled", "budget_tokens": 1500},
        )
    # Lookups / tool-picking don't need thinking — disabling it cut output ~37% in testing.
    return ChatAnthropic(
        model=model, api_key=settings.anthropic_api_key,
        max_tokens=1024, thinking={"type": "disabled"},
    )


def build_fallback_llm(failed_model: str = ""):
    """Cross-provider fallback → (llm, model_name, provider) or None.
    If OpenAI failed → Anthropic Sonnet; otherwise (Anthropic failed) → OpenAI GPT-5."""
    if is_openai_model(failed_model):
        if not settings.anthropic_api_key:
            return None
        m = settings.smart_model
        llm = ChatAnthropic(model=m, api_key=settings.anthropic_api_key, max_tokens=1024,
                            thinking={"type": "disabled"})
        return llm, m, "anthropic"
    key = _openai_key()
    if not key:
        return None
    try:
        from langchain_openai import ChatOpenAI
    except Exception:
        return None
    m = settings.openai_fallback_model
    return ChatOpenAI(model=m, api_key=key, max_tokens=4096), m, "openai"


async def emit_llm_cost(
    restaurant_id: str, session_id: str, model: str, response, provider: str = "anthropic"
) -> None:
    usage = getattr(response, "usage_metadata", None)
    if not usage:
        return
    await hook_bus.emit(HookPayload(
        event=HookEvent.LLM_RESPONSE, user_id=restaurant_id, session_id=session_id,
        data={"provider": provider, "model": model,
              "tokens_in": usage.get("input_tokens") or 0,
              "tokens_out": usage.get("output_tokens") or 0},
    ))
