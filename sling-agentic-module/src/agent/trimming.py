"""Context window management — trims messages to fit within token budget.

Uses langchain-core's ``trim_messages`` to intelligently truncate
conversation history while preserving the most recent context and
system messages.

What this file does:
    - ``trim_conversation()`` — trims a message list to fit within the
      configured context window, keeping system messages and the most
      recent conversation turns.

Customization:
    - Replace ``_count_tokens()`` with a proper tokenizer (tiktoken,
      sentencepiece, or model-specific tokenizer) for accurate counting.
    - Adjust the ``max_tokens`` calculation to match your model's
      context window and response token budget.

Example:
    messages = [SystemMessage(...), HumanMessage(...), AIMessage(...), ...]
    trimmed = trim_conversation(messages, max_tokens=8000)
"""

from __future__ import annotations

from langchain_core.messages import trim_messages, BaseMessage
import structlog

from src.config.settings import settings

log = structlog.get_logger()


def _count_tokens(msgs: list[BaseMessage]) -> int:
    """Approximate token count (4 chars per token for English text).

    Replace with tiktoken or your model's tokenizer for production accuracy.
    """
    total = 0
    for m in msgs:
        content = m.content if isinstance(m.content, str) else str(m.content)
        total += len(content) // 4
        # Tool calls have extra overhead
        if hasattr(m, "tool_calls") and m.tool_calls:
            total += sum(
                len(str(tc.get("args", {}))) // 4 for tc in m.tool_calls
            )
    return total


def trim_conversation(
    messages: list[BaseMessage],
    *,
    max_tokens: int | None = None,
) -> list[BaseMessage]:
    """Trim messages to fit within context window budget.

    Reserves space for the system prompt and response tokens.
    Preserves the most recent messages and always keeps system messages.

    Args:
        messages: Full conversation message list.
        max_tokens: Override max tokens (defaults to context_window
                    minus response_tokens minus 1024 buffer).

    Returns:
        Trimmed message list that fits within budget.
    """
    if not messages:
        return messages

    if max_tokens is None:
        max_tokens = (
            settings.assistant_context_window
            - settings.assistant_max_response_tokens
            - 1024
        )

    trimmed = trim_messages(
        messages,
        max_tokens=max_tokens,
        token_counter=_count_tokens,
        strategy="last",
        start_on="human",
        include_system=True,
        allow_partial=False,
    )

    if len(trimmed) < len(messages):
        log.info(
            "context_trimmed",
            original_count=len(messages),
            trimmed_count=len(trimmed),
            estimated_tokens=_count_tokens(trimmed),
        )

    return trimmed
