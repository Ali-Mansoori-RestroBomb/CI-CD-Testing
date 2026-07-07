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


def build_ask_llm(model: str, thinking: bool = False) -> ChatAnthropic:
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


def build_fallback_llm():
    """OpenAI GPT-5 fallback for when Anthropic is down / out of credit. None if not configured.
    GPT-5 is a reasoning model — give it generous headroom so reasoning tokens don't starve the answer."""
    key = settings.openai_api_key or os.environ.get("OPENAI_API_KEY", "")
    if not key:
        return None
    try:
        from langchain_openai import ChatOpenAI
    except Exception:
        return None
    return ChatOpenAI(model=settings.openai_fallback_model, api_key=key, max_tokens=4096)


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
