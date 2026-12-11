"""LLM factory — builds a fallback chain for agent nodes.

Constructs a primary LLM with one or more fallbacks using langchain-core's
``.with_fallbacks()`` for automatic failover.  Each model in the chain is
tried in order; the first successful response wins.

What this file does:
    - ``build_agent_llm()`` — creates the LLM instance with fallback chain.
    - ``get_tracing_callbacks()`` — returns observability callbacks (Langfuse).
    - ``get_model_from_response()`` — extracts model name from response metadata.

Customization:
    - Swap ``ChatOllama`` for ``ChatOpenAI``, ``ChatAnthropic``, or any
      langchain-compatible chat model.
    - Change the fallback order based on your cost / latency preferences.
    - Adjust ``temperature``, ``max_tokens``, and reasoning flags per node.
    - Add your own model settings to the application settings module.

Example:
    For an OpenAI-primary setup with Anthropic fallback:
        primary = ChatOpenAI(model="gpt-4o", ...)
        fallback = ChatAnthropic(model="claude-3-haiku", ...)
        return primary.with_fallbacks([fallback])
"""

from __future__ import annotations

from typing import Any

import structlog
from langchain_core.language_models import BaseChatModel
from langchain_ollama import ChatOllama

from src.config.settings import settings

log = structlog.get_logger()


def build_agent_llm(
    *,
    thinking: bool = False,
    temperature: float = 0.7,
    with_tools: list[Any] | None = None,
) -> BaseChatModel:
    """Build an LLM with a fallback chain.

    Default (production): Anthropic primary (settings.primary_model) with
    settings.cloud_fallback_model as fallback. Set PREFER_LOCAL_LLM=true to use
    a local-first Ollama chain instead (dev boxes running Ollama).

    Args:
        thinking: Enable extended reasoning mode (model-dependent).
        temperature: Sampling temperature.
        with_tools: If provided, bind tool schemas to each model.

    Returns:
        A langchain model with ``.with_fallbacks()`` configured.
    """
    ollama_base = settings.local_api_base.rstrip("/").removesuffix("/v1")
    max_tokens = settings.assistant_max_response_tokens

    # Production chain: Anthropic FIRST. The template's original Ollama-first
    # chain meant every agent call on a box without Ollama burned two failed
    # connection attempts before reaching Anthropic — latency on every Ask
    # reply (and settings.primary_model is an Anthropic model id, which Ollama
    # can never serve). Ollama-first is now an explicit dev opt-in
    # (PREFER_LOCAL_LLM=true) and Ollama is otherwise left out entirely.
    use_anthropic_primary = bool(settings.anthropic_api_key) and not settings.prefer_local_llm

    if use_anthropic_primary:
        from langchain_anthropic import ChatAnthropic

        primary = ChatAnthropic(
            model=settings.primary_model,
            api_key=settings.anthropic_api_key,
            max_tokens=max_tokens,
            temperature=temperature,
        )
        fallbacks: list[BaseChatModel] = []
        if settings.cloud_fallback_model and settings.cloud_fallback_model != settings.primary_model:
            fallbacks.append(ChatAnthropic(
                model=settings.cloud_fallback_model,
                api_key=settings.anthropic_api_key,
                max_tokens=max_tokens,
                temperature=temperature,
            ))
        log.debug("llm_chain_built", primary=settings.primary_model,
                  fallbacks=[settings.cloud_fallback_model] if fallbacks else [])
    else:
        # Dev / local-first chain (PREFER_LOCAL_LLM=true, or no Anthropic key).
        primary = ChatOllama(
            model=settings.primary_model,
            base_url=ollama_base,
            temperature=temperature,
            num_predict=max_tokens,
            reasoning=thinking,
        )
        fallback_light = ChatOllama(
            model=settings.fallback_model,
            base_url=ollama_base,
            temperature=temperature,
            num_predict=max_tokens,
            reasoning=thinking,
        )
        fallbacks = [fallback_light]
        if settings.anthropic_api_key:
            try:
                from langchain_anthropic import ChatAnthropic

                fallbacks.append(ChatAnthropic(
                    model=settings.cloud_fallback_model,
                    api_key=settings.anthropic_api_key,
                    max_tokens=max_tokens,
                    temperature=temperature,
                ))
            except ImportError:
                log.warning("langchain_anthropic_not_installed", fallback="local_only")
        log.debug("llm_chain_built", primary=settings.primary_model,
                  fallbacks=[settings.fallback_model], note="local_first")

    # Bind tools before chaining fallbacks (each model needs its own binding)
    if with_tools:
        primary = primary.bind_tools(with_tools)
        bound_fallbacks: list[BaseChatModel] = []
        for fb in fallbacks:
            bound_fallbacks.append(fb.bind_tools(with_tools))
        fallbacks = bound_fallbacks

    return primary.with_fallbacks(fallbacks)


def get_tracing_callbacks(
    *,
    trace_name: str = "agent_llm_call",
    user_id: str | None = None,
    session_id: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> list:
    """Get observability tracing callbacks for LLM invocations.

    Returns a list with the configured callback handler if enabled,
    or an empty list if tracing is disabled / unavailable.
    """
    from src.agent.tracing import get_langfuse_callback

    cb = get_langfuse_callback(
        trace_name=trace_name,
        user_id=user_id,
        session_id=session_id,
        metadata=metadata,
    )
    return [cb] if cb else []


def get_model_from_response(response: Any) -> str:
    """Extract the actual model name from LLM response metadata.

    Works for ChatOllama, ChatAnthropic, ChatOpenAI, and other
    langchain chat model responses that populate ``response_metadata``.
    """
    meta = getattr(response, "response_metadata", {}) or {}
    return meta.get("model", settings.primary_model)
