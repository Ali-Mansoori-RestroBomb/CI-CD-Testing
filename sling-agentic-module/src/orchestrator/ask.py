"""Tier 1 Ask orchestrator: intent → deterministic pipeline → tools → LLM synthesis → SSE stream."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncGenerator
from typing import Any

import structlog
from anthropic import AsyncAnthropic
from sse_starlette.event import ServerSentEvent

from src.config.settings import settings
from src.prompts.ask_prompts import CLARIFICATION_RESPONSE, SYNTHESIS_SYSTEM
from src.services.training_data_service import FEATURE_ASK_TIER1, log_training_example
from src.tools.owner_tools import (
    query_category_breakdown,
    query_item_performance,
    query_orders,
    query_reviews,
    query_time_patterns,
    query_top_items,
)

log = structlog.get_logger()

INTENT_PIPELINES: dict[str, list] = {
    "top_items": [query_top_items],
    "revenue": [query_orders],
    "order_count": [query_orders],
    "item_performance": [query_item_performance],
    "category_breakdown": [query_category_breakdown],
    "time_patterns": [query_time_patterns],
    "review_summary": [query_reviews],
}


def sse_event(event_type: str, data: dict) -> ServerSentEvent:
    """Use ServerSentEvent so EventSourceResponse does not double-wrap raw SSE strings."""
    return ServerSentEvent(
        event=event_type,
        data=json.dumps(data, ensure_ascii=False, separators=(",", ":")),
    )


def parse_follow_ups(text: str) -> tuple[str, list[str]]:
    lines = text.strip().split("\n")
    follow_ups: list[str] = []
    clean_lines: list[str] = []
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("FOLLOW_UPS:"):
            try:
                raw_fu = stripped[len("FOLLOW_UPS:") :].strip()
                follow_ups = json.loads(raw_fu)
            except (json.JSONDecodeError, ValueError):
                pass
        else:
            clean_lines.append(line)
    return "\n".join(clean_lines).strip(), follow_ups


def _schedule_ask_tier1_training(
    restaurant_id: str,
    question: str,
    classification: dict[str, Any],
    *,
    tools_used: list[str],
    follow_ups: list[str],
    answer_preview: str,
    total_tokens: int,
) -> None:
    asyncio.create_task(
        log_training_example(
            restaurant_id=restaurant_id,
            feature=FEATURE_ASK_TIER1,
            input_data={
                "question": question,
                "intent": classification.get("intent"),
                "time_start": classification.get("time_start"),
                "time_end": classification.get("time_end"),
                "entity": classification.get("entity"),
            },
            sling_output={
                "tools_used": tools_used,
                "follow_ups": follow_ups,
                "answer_preview": (answer_preview or "")[:4000],
                "total_tokens": total_tokens,
            },
            model_used=settings.primary_model,
        )
    )


async def ask_tier1(
    restaurant_id: str,
    question: str,
    classification: dict[str, Any],
    restaurant_name: str = "Restaurant",
    segment: str = "restro",
    *,
    escalate_ref: dict | None = None,
) -> AsyncGenerator[ServerSentEvent, None]:
    """Tier 1: run tool pipelines and synthesize. Sets escalate_ref['escalate']=True when not Tier1-handled."""
    yield sse_event("status", {"type": "thinking", "message": "Understanding your question..."})

    intent = classification["intent"]
    time_start = classification["time_start"]
    time_end = classification["time_end"]
    entity = classification.get("entity")

    if intent == "unknown":
        for line in CLARIFICATION_RESPONSE.split("\n"):
            yield sse_event("token", {"text": line + "\n"})
        fu = ["Top sellers this week", "Revenue today", "Any bad reviews?"]
        _schedule_ask_tier1_training(
            restaurant_id,
            question,
            classification,
            tools_used=[],
            follow_ups=fu,
            answer_preview=CLARIFICATION_RESPONSE[:4000],
            total_tokens=0,
        )
        yield sse_event(
            "done",
            {
                "total_tokens": 0,
                "tools_used": [],
                "follow_ups": fu,
            },
        )
        return

    if intent not in INTENT_PIPELINES:
        if escalate_ref is not None:
            escalate_ref["escalate"] = True
        yield sse_event("status", {"type": "escalate", "message": "This needs deeper analysis..."})
        return

    pipeline = INTENT_PIPELINES[intent]
    tool_results: dict = {}
    tools_used: list[str] = []

    for tool_fn in pipeline:
        tool_name = tool_fn.__name__
        yield sse_event(
            "status",
            {"type": "tool", "message": f"Querying {tool_name.replace('_', ' ')}...", "tool": tool_name},
        )

        kwargs: dict = {"restaurant_id": restaurant_id, "time_start": time_start, "time_end": time_end}
        if entity and intent == "item_performance":
            kwargs["item_name_or_id"] = entity
        elif entity and intent == "top_items":
            kwargs["category"] = entity
        elif entity and intent == "review_summary":
            kwargs["dish_name"] = entity

        if intent == "revenue":
            kwargs["group_by"] = "day"
        elif intent == "order_count":
            kwargs["group_by"] = "day"
        elif intent == "time_patterns":
            kwargs["granularity"] = "hour"

        try:
            result = await tool_fn(**kwargs)
            tool_results[tool_name] = result
            tools_used.append(tool_name)
            yield sse_event(
                "status",
                {"type": "tool_result", "message": _summarize_tool_result(tool_name, result), "tool": tool_name},
            )
        except Exception as e:
            log.warning("tool_error", tool=tool_name, error=str(e))
            yield sse_event(
                "status",
                {"type": "tool_result", "message": f"Error querying {tool_name}", "tool": tool_name},
            )

    if not tool_results:
        msg = "I couldn't find any data for that query. Try a different time range or check if you have orders in that period."
        fu2 = ["Revenue this week", "Orders today"]
        _schedule_ask_tier1_training(
            restaurant_id,
            question,
            classification,
            tools_used=tools_used,
            follow_ups=fu2,
            answer_preview=msg,
            total_tokens=0,
        )
        yield sse_event("token", {"text": msg})
        yield sse_event("done", {"total_tokens": 0, "tools_used": tools_used, "follow_ups": fu2})
        return

    yield sse_event("status", {"type": "thinking", "message": "Analyzing the data..."})

    system_prompt = SYNTHESIS_SYSTEM.format(
        restaurant_name=restaurant_name,
        segment=segment,
        question=question,
        tool_results=json.dumps(tool_results, indent=2, default=str),
    )

    if not settings.anthropic_api_key:
        text = f"Here's what I found: {json.dumps(tool_results, indent=2, default=str)}"
        _schedule_ask_tier1_training(
            restaurant_id,
            question,
            classification,
            tools_used=tools_used,
            follow_ups=[],
            answer_preview=text,
            total_tokens=0,
        )
        yield sse_event("token", {"text": text})
        yield sse_event("done", {"total_tokens": 0, "tools_used": tools_used, "follow_ups": []})
        return

    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        full_text = ""
        total_tokens = 0
        async with client.messages.stream(
            model=settings.primary_model,
            max_tokens=400,
            system=system_prompt,
            messages=[{"role": "user", "content": question}],
        ) as stream:
            async for text_chunk in stream.text_stream:
                full_text += text_chunk
                yield sse_event("token", {"text": text_chunk})
            final_msg = await stream.get_final_message()
            if final_msg.usage:
                total_tokens = (final_msg.usage.input_tokens or 0) + (final_msg.usage.output_tokens or 0)

        _, follow_ups = parse_follow_ups(full_text)
        fu3 = follow_ups or ["Ask me something else"]
        _schedule_ask_tier1_training(
            restaurant_id,
            question,
            classification,
            tools_used=tools_used,
            follow_ups=fu3,
            answer_preview=full_text,
            total_tokens=total_tokens,
        )
        yield sse_event(
            "done",
            {
                "total_tokens": total_tokens,
                "tools_used": tools_used,
                "follow_ups": fu3,
            },
        )

    except Exception as e:
        log.warning("synthesis_error", error=str(e))
        err_preview = f"I found the data but had trouble summarizing. Raw results: {json.dumps(tool_results, default=str)[:500]}"
        _schedule_ask_tier1_training(
            restaurant_id,
            question,
            classification,
            tools_used=tools_used,
            follow_ups=[],
            answer_preview=err_preview,
            total_tokens=0,
        )
        yield sse_event(
            "token",
            {"text": err_preview},
        )
        yield sse_event("done", {"total_tokens": 0, "tools_used": tools_used, "follow_ups": []})


def _summarize_tool_result(tool_name: str, result: dict) -> str:
    if tool_name == "query_orders":
        return f"Found {result.get('total_orders', 0)} orders, ₹{result.get('total_revenue', 0):,.0f} revenue"
    if tool_name == "query_top_items":
        items = result.get("items", [])
        return f"Found {len(items)} items" + (f" — top: {items[0]['name']}" if items else "")
    if tool_name == "query_item_performance":
        return f"{result.get('name', '?')}: {result.get('orders', 0)} orders, ₹{result.get('revenue', 0):,.0f}"
    if tool_name == "query_time_patterns":
        peak = result.get("peak")
        return f"Peak: {peak['slot']} ({peak['order_count']} orders)" if peak else "No pattern data"
    if tool_name == "query_reviews":
        return f"{result.get('total', 0)} reviews, avg {result.get('avg_stars', '?')} stars"
    if tool_name == "query_category_breakdown":
        cats = result.get("categories", [])
        return f"{len(cats)} categories" + (f" — top: {cats[0]['category']}" if cats else "")
    if tool_name == "query_customers":
        return f"{result.get('total_unique', 0)} unique customers"
    return "Done"
