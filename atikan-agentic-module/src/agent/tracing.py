"""Observability tracing integration for agent LLM calls and tool executions.

Provides a LangChain CallbackHandler that auto-traces LLM invocations
and a manual trace context for graph-level visibility.  Currently
supports Langfuse; can be extended to support other tracing backends
(Datadog, Honeycomb, OpenTelemetry).

Disabled by default — enable via LANGFUSE_ENABLED=true in your environment.

What this file does:
    - Lazily initializes the tracing client on first use.
    - ``get_langfuse_callback()`` — returns a LangChain callback handler.
    - ``create_trace()`` — creates a manual trace span.
    - ``flush()`` — flushes pending trace events.

Customization:
    - Swap Langfuse for your preferred tracing backend.
    - Add custom metadata fields to traces (e.g., deployment environment,
      feature flags, A/B test groups).

Example:
    callbacks = [get_langfuse_callback(trace_name="my_agent")]
    response = await llm.ainvoke(messages, config={"callbacks": callbacks})
"""

from __future__ import annotations

from typing import Any

import structlog

from src.config.settings import settings

log = structlog.get_logger()

# Module-level client (initialized lazily)
_langfuse_client = None
_callback_handler_cls = None


def _ensure_langfuse():
    """Lazily initialize the Langfuse client and callback handler class."""
    global _langfuse_client, _callback_handler_cls

    if not settings.langfuse_enabled:
        return

    if _langfuse_client is not None:
        return

    try:
        from langfuse import Langfuse
        from langfuse.callback import CallbackHandler

        _langfuse_client = Langfuse(
            public_key=settings.langfuse_public_key,
            secret_key=settings.langfuse_secret_key,
            host=settings.langfuse_host,
        )
        _callback_handler_cls = CallbackHandler
        log.info("langfuse_initialized", host=settings.langfuse_host)
    except ImportError:
        log.warning("langfuse_not_installed")
    except Exception as e:
        log.error("langfuse_init_error", error=str(e))


def get_langfuse_callback(
    *,
    trace_name: str = "agent_llm_call",
    user_id: str | None = None,
    session_id: str | None = None,
    metadata: dict[str, Any] | None = None,
):
    """Get a Langfuse CallbackHandler for LangChain model invocations.

    Returns None if Langfuse is not enabled or not installed.
    """
    if not settings.langfuse_enabled:
        return None

    _ensure_langfuse()

    if _callback_handler_cls is None:
        return None

    try:
        return _callback_handler_cls(
            public_key=settings.langfuse_public_key,
            secret_key=settings.langfuse_secret_key,
            host=settings.langfuse_host,
            trace_name=trace_name,
            user_id=user_id,
            session_id=session_id,
            metadata=metadata or {},
        )
    except Exception as e:
        log.warning("langfuse_callback_error", error=str(e))
        return None


def create_trace(
    *,
    name: str,
    user_id: str | None = None,
    session_id: str | None = None,
    metadata: dict[str, Any] | None = None,
):
    """Create a manual Langfuse trace for graph-level visibility.

    Returns a trace object, or None if disabled.
    """
    if not settings.langfuse_enabled:
        return None

    _ensure_langfuse()

    if _langfuse_client is None:
        return None

    try:
        return _langfuse_client.trace(
            name=name,
            user_id=user_id,
            session_id=session_id,
            metadata=metadata or {},
        )
    except Exception as e:
        log.warning("langfuse_trace_error", error=str(e))
        return None


def flush():
    """Flush any pending trace events."""
    if _langfuse_client is not None:
        try:
            _langfuse_client.flush()
        except Exception:
            pass
