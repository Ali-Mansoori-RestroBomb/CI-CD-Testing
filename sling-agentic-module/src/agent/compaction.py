"""Reactive context compaction — summarizes old messages when approaching token limit.

When the conversation history exceeds 75% of the context window budget,
older messages are summarized into a single AI message using Haiku,
preserving the most recent turns verbatim.

Usage::

    from src.agent.compaction import should_compact, compact_messages

    if should_compact(messages):
        messages = await compact_messages(messages)
"""

from __future__ import annotations

import structlog
from langchain_core.messages import AIMessage, BaseMessage, SystemMessage

from src.agent.trimming import _count_tokens
from src.config.settings import settings

log = structlog.get_logger()

COMPACTION_THRESHOLD_RATIO = 0.75
PRESERVE_LAST_N = 6

_SUMMARY_SYSTEM = """\
You are a conversation summarizer. Condense the following conversation \
history into a brief summary (3-5 sentences). Preserve:
- Key data points and numbers mentioned
- Decisions made and actions taken
- Any pending questions or unresolved topics
Do NOT include greetings or filler. Be factual and concise."""


def _token_budget() -> int:
    """Max tokens available for conversation (context window minus response reserve)."""
    return (
        settings.assistant_context_window
        - settings.assistant_max_response_tokens
        - 1024  # buffer
    )


def should_compact(messages: list[BaseMessage]) -> bool:
    """Check if messages exceed the compaction threshold."""
    if len(messages) < PRESERVE_LAST_N + 2:
        return False
    budget = _token_budget()
    current = _count_tokens(messages)
    return current > budget * COMPACTION_THRESHOLD_RATIO


async def compact_messages(
    messages: list[BaseMessage],
    preserve_last_n: int = PRESERVE_LAST_N,
) -> list[BaseMessage]:
    """Summarize older messages, keeping system + recent turns verbatim.

    Splits messages into:
      [system_msgs] + [old_msgs] + [recent_msgs]
    Summarizes old_msgs via Haiku, returns:
      [system_msgs] + [summary_msg] + [recent_msgs]
    """
    # Separate system messages from conversation
    system_msgs: list[BaseMessage] = []
    conversation: list[BaseMessage] = []
    for m in messages:
        if isinstance(m, SystemMessage):
            system_msgs.append(m)
        else:
            conversation.append(m)

    if len(conversation) <= preserve_last_n:
        return messages  # nothing to compact

    old_msgs = conversation[:-preserve_last_n]
    recent_msgs = conversation[-preserve_last_n:]

    # Build text of old messages for summarization
    old_text_parts: list[str] = []
    for m in old_msgs:
        role = getattr(m, "type", "unknown")
        content = m.content if isinstance(m.content, str) else str(m.content)
        old_text_parts.append(f"[{role}]: {content[:500]}")

    old_text = "\n".join(old_text_parts)
    if not old_text.strip():
        return messages

    # Summarize via the primary (cheap) model
    try:
        from langchain_anthropic import ChatAnthropic

        haiku = ChatAnthropic(
            model=settings.primary_model,
            api_key=settings.anthropic_api_key,
            max_tokens=300,
        )
        summary_response = await haiku.ainvoke([
            SystemMessage(content=_SUMMARY_SYSTEM),
            SystemMessage(content=f"Conversation to summarize:\n{old_text[:6000]}"),
        ])
        summary_text = (
            f"[Previous conversation summary]: {summary_response.content}"
        )
    except Exception as e:
        log.warning("compaction_llm_failed", error=str(e))
        # Fallback: just note that messages were compacted
        summary_text = (
            f"[Previous conversation summary]: "
            f"{len(old_msgs)} earlier messages were discussed."
        )

    summary_msg = AIMessage(content=summary_text)

    log.info(
        "context_compacted",
        old_count=len(old_msgs),
        preserved=len(recent_msgs),
        summary_tokens=_count_tokens([summary_msg]),
    )

    return system_msgs + [summary_msg] + recent_msgs
