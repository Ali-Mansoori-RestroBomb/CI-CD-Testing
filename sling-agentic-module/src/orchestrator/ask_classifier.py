"""Intent classifier for Ask Your Restaurant — 1 Haiku call → structured JSON."""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta

import structlog
from anthropic import AsyncAnthropic

from src.config.settings import settings
from src.prompts.ask_prompts import build_classifier_system

log = structlog.get_logger()

_RANGE_BUILDERS = {
    "today": lambda now: (now.replace(hour=0, minute=0, second=0, microsecond=0), now),
    "yesterday": lambda now: (
        now.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=1),
        now.replace(hour=0, minute=0, second=0, microsecond=0),
    ),
    "this_week": lambda now: (
        now - timedelta(days=now.weekday()),
        now,
    ),
    "last_week": lambda now: (
        now - timedelta(days=now.weekday() + 7),
        now - timedelta(days=now.weekday()),
    ),
    "this_month": lambda now: (
        now.replace(day=1, hour=0, minute=0, second=0, microsecond=0),
        now,
    ),
    "last_month": lambda now: (
        (now.replace(day=1) - timedelta(days=1)).replace(day=1, hour=0, minute=0, second=0, microsecond=0),
        now.replace(day=1, hour=0, minute=0, second=0, microsecond=0),
    ),
}


def _default_range(now: datetime) -> tuple[datetime, datetime]:
    return (now - timedelta(days=7), now)


def _resolve_time_range(
    time_range: str | None,
    time_start: str | None,
    time_end: str | None,
) -> tuple[str, str]:
    now = datetime.utcnow()

    if time_start and time_end:
        return (time_start, time_end)

    if time_range and time_range in _RANGE_BUILDERS:
        start, end = _RANGE_BUILDERS[time_range](now)
    else:
        start, end = _default_range(now)

    return (start.isoformat(), end.isoformat())


async def classify_question(
    question: str,
    conversation_history: list[dict] | None = None,
    timezone: str = "Asia/Kolkata",
) -> dict:
    """Classify owner question. Returns intent, complexity, time_start, time_end, entity, follow_up."""
    today_iso = date.today().isoformat()
    system_prompt = build_classifier_system(today_iso=today_iso, timezone=timezone)

    user_content = ""
    if conversation_history:
        for msg in conversation_history[-4:]:
            role = msg.get("role", "user")
            text = msg.get("content", "")
            user_content += f"{role}: {text}\n"
    user_content += f"user: {question}"

    fallback = {
        "intent": "unknown",
        "complexity": "simple",
        "time_range": None,
        "time_start": None,
        "time_end": None,
        "entity": None,
        "follow_up": False,
    }

    if not settings.anthropic_api_key:
        log.warning("classifier_no_api_key")
        return {**fallback, "time_start": _resolve_time_range(None, None, None)[0], "time_end": _resolve_time_range(None, None, None)[1]}

    raw = ""
    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        resp = await client.messages.create(
            model=settings.primary_model,
            max_tokens=200,
            system=system_prompt,
            messages=[{"role": "user", "content": user_content}],
        )
        for block in resp.content:
            if hasattr(block, "text"):
                raw += block.text

        text = raw.strip()
        if text.startswith("```"):
            text = text.split("\n", 1)[-1]
        if text.endswith("```"):
            text = text.rsplit("```", 1)[0]
        text = text.strip()

        parsed = json.loads(text)

        time_start, time_end = _resolve_time_range(
            parsed.get("time_range"),
            parsed.get("time_start"),
            parsed.get("time_end"),
        )

        return {
            "intent": parsed.get("intent", "unknown"),
            "complexity": parsed.get("complexity", "simple"),
            "time_range": parsed.get("time_range"),
            "time_start": time_start,
            "time_end": time_end,
            "entity": parsed.get("entity"),
            "follow_up": parsed.get("follow_up", False),
        }
    except json.JSONDecodeError as e:
        log.warning("classifier_json_error", error=str(e), raw=raw[:200] if raw else "")
        ts, te = _resolve_time_range(None, None, None)
        return {**fallback, "time_start": ts, "time_end": te}
    except Exception as e:
        log.warning("classifier_error", error=str(e))
        ts, te = _resolve_time_range(None, None, None)
        return {**fallback, "time_start": ts, "time_end": te}
