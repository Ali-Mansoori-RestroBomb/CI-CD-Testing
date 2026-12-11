"""Tool result size budgets — prevent large results from blowing the context window.

Caps each tool result at ``MAX_RESULT_CHARS`` characters.  JSON arrays are
truncated at record boundaries (never mid-object); plain text is truncated
at the last newline before the limit.  A sentinel is appended so the LLM
knows data was omitted.

Usage::

    from src.agent.tools.result_budget import truncate_tool_result

    raw = await tool_fn.ainvoke(args)
    safe = truncate_tool_result(str(raw))
"""

from __future__ import annotations

import json

import structlog

log = structlog.get_logger()

MAX_RESULT_CHARS = 8_000
HARD_MAX_CHARS = 20_000


def _sentinel(total_chars: int, max_chars: int, shown: int, total: int) -> str:
    omitted = total_chars - max_chars
    return (
        f"\n[TRUNCATED: {omitted:,} chars omitted, "
        f"showing {shown} of {total} records]"
    )


def _truncate_json_array(parsed: list, raw: str, max_chars: int) -> str:
    """Binary-search for the max number of records that serialize under budget."""
    total = len(parsed)
    if total == 0:
        return raw

    lo, hi, best = 0, total, 0
    while lo <= hi:
        mid = (lo + hi) // 2
        candidate = json.dumps(parsed[:mid], default=str)
        if len(candidate) <= max_chars - 120:  # reserve space for sentinel
            best = mid
            lo = mid + 1
        else:
            hi = mid - 1

    if best >= total:
        return raw  # fits already

    truncated = json.dumps(parsed[:best], default=str)
    truncated += _sentinel(len(raw), max_chars, best, total)
    return truncated


def truncate_tool_result(
    raw: str,
    *,
    max_chars: int = MAX_RESULT_CHARS,
) -> str:
    """Truncate a tool result string to fit within the character budget.

    - JSON arrays: truncated at record boundaries.
    - Other text: truncated at the last newline before the limit.
    - Results already under budget pass through unchanged.
    """
    if not raw or len(raw) <= max_chars:
        return raw

    # Enforce hard ceiling
    effective_max = min(max_chars, HARD_MAX_CHARS)

    # Try JSON array truncation
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return _truncate_json_array(parsed, raw, effective_max)
    except (json.JSONDecodeError, TypeError):
        pass

    # Plain text: truncate at last newline
    cut = raw[:effective_max]
    last_nl = cut.rfind("\n")
    if last_nl > effective_max // 2:
        cut = cut[:last_nl]

    omitted = len(raw) - len(cut)
    return cut + f"\n[TRUNCATED: {omitted:,} chars omitted]"
