"""Tier 2 owner Ask — bounded tool-calling loop with LangChain + Anthropic."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncGenerator
from typing import Any

import structlog
import os
from src.agent.sling_llm import build_ask_llm
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import tool as langchain_tool
from sse_starlette.event import ServerSentEvent

from src.config.settings import settings
from src.orchestrator.ask import parse_follow_ups, sse_event
from src.services.training_data_service import FEATURE_ASK_TIER2, log_training_example
from src.prompts.ask_prompts import SUPERVISOR_SYSTEM
from src.agent.tools.result_budget import truncate_tool_result
from src.tools.owner_tools import (
    add_ingredient_stock,
    create_announcement,
    create_ingredient,
    create_offer,
    log_ingredient_waste,
    query_category_breakdown,
    query_customers,
    query_item_performance,
    query_orders,
    query_reviews,
    query_time_patterns,
    query_top_items,
    sales_summary,
    update_item_availability,
    update_item_price,
)

log = structlog.get_logger()


def _schedule_ask_tier2_training(
    restaurant_id: str,
    question: str,
    session_id: str,
    classification: dict[str, Any] | None,
    *,
    tools_used: list[str],
    follow_ups: list[str],
    answer_preview: str,
    total_tokens: int,
    pending_action_ids: list[str],
    error: str | None = None,
) -> None:
    cls = classification or {}
    asyncio.create_task(
        log_training_example(
            restaurant_id=restaurant_id,
            feature=FEATURE_ASK_TIER2,
            input_data={
                "question": question,
                "session_id": session_id,
                "intent": cls.get("intent"),
                "time_start": cls.get("time_start"),
                "time_end": cls.get("time_end"),
            },
            sling_output={
                "tools_used": tools_used,
                "follow_ups": follow_ups,
                "answer_preview": (answer_preview or "")[:4000],
                "total_tokens": total_tokens,
                "pending_actions": pending_action_ids,
                "error": error,
            },
            model_used=settings.smart_model,
        )
    )


@langchain_tool
async def tool_query_orders(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    group_by: str | None = None,
    dish_name: str | None = None,
    category: str | None = None,
) -> str:
    """Query restaurant orders: counts and breakdowns, optional group_by day|weekday|hour|dish|category. Times are YYYY-MM-DD or ISO in the restaurant's local time; a date-only time_end covers that whole day. For a plain "how much did we sell" figure prefer tool_sales_summary. If available is false, the data could not be read — say so, never ₹0."""
    result = await query_orders(restaurant_id, time_start, time_end, group_by, dish_name, category)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_sales_summary(
    restaurant_id: str,
    date: str | None = None,
    preset: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
) -> str:
    """Sales / revenue / collection for a day or period — the exact figure on the dashboard. USE THIS for "aaj ka sale kitna hua", "kal kitna bika", "is hafte ki kamai", "how much did we make". No args = today. date=YYYY-MM-DD for one day; preset=today|yesterday|this_week|this_month|last_7|last_30; or from_date+to_date (YYYY-MM-DD). totals.revenue = money from settled bills; open = punched but not yet paid. If available is false, the figure could not be read — say so; never report it as ₹0."""
    result = await sales_summary(restaurant_id, date, preset, from_date, to_date)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_query_top_items(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    sort_by: str = "quantity",
    limit: int = 10,
    category: str | None = None,
) -> str:
    """Top-selling menu items by quantity or revenue."""
    result = await query_top_items(restaurant_id, time_start, time_end, sort_by, limit, category)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_query_item_performance(
    restaurant_id: str,
    item_name_or_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
) -> str:
    """Performance for one menu item: orders, revenue, reviews, trend."""
    result = await query_item_performance(restaurant_id, item_name_or_id, time_start, time_end)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_query_time_patterns(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    granularity: str = "hour",
) -> str:
    """Order patterns by hour, day, or weekday."""
    result = await query_time_patterns(restaurant_id, time_start, time_end, granularity)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_query_reviews(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    min_stars: int | None = None,
    max_stars: int | None = None,
    dish_name: str | None = None,
) -> str:
    """Review summary with optional filters."""
    result = await query_reviews(restaurant_id, time_start, time_end, min_stars, max_stars, dish_name, limit=20)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_query_category_breakdown(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
) -> str:
    """Revenue by category."""
    result = await query_category_breakdown(restaurant_id, time_start, time_end)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_query_customers(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    sort_by: str = "orders",
) -> str:
    """Customer stats from orders."""
    result = await query_customers(restaurant_id, time_start, time_end, sort_by)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_update_item_availability(
    restaurant_id: str,
    item_id: str,
    available: bool,
) -> str:
    """Toggle menu item availability. Requires owner confirmation in the app."""
    result = await update_item_availability(restaurant_id, item_id, available)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_update_item_price(
    restaurant_id: str,
    item_id: str,
    new_price: float,
) -> str:
    """Update menu item price. Requires owner confirmation."""
    result = await update_item_price(restaurant_id, item_id, new_price)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_create_announcement(
    restaurant_id: str,
    text: str,
    target: str = "all",
) -> str:
    """Broadcast announcement. Requires owner confirmation."""
    result = await create_announcement(restaurant_id, text, target)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_add_ingredient_stock(
    restaurant_id: str,
    ingredient_id: str,
    quantity: float,
    ingredient_name: str = "",
    unit: str = "",
) -> str:
    """Add stock to an ingredient (stock-in / delivery received). ingredient_id comes from query_inventory;
    ingredient_name and unit are for the confirmation card. Requires owner confirmation."""
    result = await add_ingredient_stock(restaurant_id, ingredient_id, quantity, ingredient_name, unit)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_log_ingredient_waste(
    restaurant_id: str,
    ingredient_id: str,
    quantity: float,
    ingredient_name: str = "",
    unit: str = "",
) -> str:
    """Log wasted/spoiled ingredient stock. ingredient_id from query_inventory. Requires owner confirmation."""
    result = await log_ingredient_waste(restaurant_id, ingredient_id, quantity, ingredient_name, unit)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_create_offer(
    restaurant_id: str,
    label: str,
    offer_type: str,
    value: float,
    item_ids: list[str] | None = None,
    duration_minutes: int = 120,
    daily_start: int | None = None,
    daily_end: int | None = None,
) -> str:
    """Create a time-boxed offer/discount (e.g. "happy hour 4-6pm 20% off"). offer_type is
    'percentage' or 'fixed'; value is the percent or ₹ amount. item_ids optionally scopes the
    offer to specific menu items (from query_top_items/query_inventory); omit for storewide.
    daily_start/daily_end (hour, 0-23) set a recurring daily window. Requires owner confirmation."""
    result = await create_offer(
        restaurant_id, label, offer_type, value, item_ids, duration_minutes, daily_start, daily_end
    )
    return json.dumps(result, default=str)


@langchain_tool
async def tool_create_ingredient(
    restaurant_id: str,
    name: str,
    unit: str,
    minimum_stock: float = 0,
    initial_stock: float = 0,
) -> str:
    """Create a NEW ingredient that isn't in inventory yet (e.g. owner says "add onion"). name is the
    English inventory name, unit e.g. kg/g/piece/litre. Optionally set minimum_stock (par level) and
    initial_stock (amount already in hand). Use this instead of telling the owner to add it manually.
    Requires owner confirmation."""
    result = await create_ingredient(restaurant_id, name, unit, minimum_stock, initial_stock)
    return json.dumps(result, default=str)


ALL_LC_TOOLS = [
    tool_sales_summary,
    tool_query_orders,
    tool_query_top_items,
    tool_query_item_performance,
    tool_query_time_patterns,
    tool_query_reviews,
    tool_query_category_breakdown,
    tool_query_customers,
    tool_update_item_availability,
    tool_update_item_price,
    tool_create_announcement,
    tool_add_ingredient_stock,
    tool_log_ingredient_waste,
    tool_create_ingredient,
    tool_create_offer,
]

WRITE_TOOL_NAMES = {
    "tool_update_item_availability",
    "tool_update_item_price",
    "tool_create_announcement",
    "tool_add_ingredient_stock",
    "tool_log_ingredient_waste",
    "tool_create_ingredient",
    "tool_create_offer",
}


def _action_label(tool_name: str, args: dict) -> str:
    if tool_name == "tool_update_item_availability":
        status = "available" if args.get("available") else "unavailable"
        return f"Mark item as {status}"
    if tool_name == "tool_update_item_price":
        return f"Change price to ₹{args.get('new_price', '?')}"
    if tool_name == "tool_create_announcement":
        return f"Send announcement to {args.get('target', 'all')}"
    return f"Execute {tool_name}"


def _summarize_result(tool_name: str, result: dict) -> str:
    if "total_orders" in result:
        return f"Found {result['total_orders']} orders, ₹{result.get('total_revenue', 0):,.0f} revenue"
    if "items" in result:
        items = result["items"]
        return f"Found {len(items)} items" + (f" — top: {items[0]['name']}" if items else "")
    if "total" in result and "avg_stars" in result:
        return f"{result['total']} results, avg {result.get('avg_stars', '?')} stars"
    if "total_unique" in result:
        return f"{result['total_unique']} unique customers"
    if "patterns" in result:
        peak = result.get("peak")
        return f"Peak: {peak['slot']} ({peak['order_count']} orders)" if peak else "Patterns analyzed"
    if "categories" in result:
        return f"{len(result['categories'])} categories found"
    return "Done"


async def ask_tier2(
    restaurant_id: str,
    question: str,
    restaurant_name: str = "Restaurant",
    segment: str = "restro",
    session_id: str = "default",
    conversation_history: list[dict] | None = None,
    classification: dict[str, Any] | None = None,
) -> AsyncGenerator[ServerSentEvent, None]:
    """Tier 2: tool loop with optional write actions (confirm in UI)."""
    yield sse_event("status", {"type": "thinking", "message": "Analyzing your question..."})

    openai_key = settings.openai_api_key or os.environ.get("OPENAI_API_KEY", "")
    anthropic_key = settings.anthropic_api_key

    if not openai_key and not anthropic_key:
        yield sse_event("token", {"text": "AI is not configured for this environment."})
        yield sse_event("done", {"total_tokens": 0, "tools_used": [], "follow_ups": []})
        return

    system_prompt = SUPERVISOR_SYSTEM.format(restaurant_name=restaurant_name, segment=segment)
    context_note = f'\n\nContext: restaurant_id = "{restaurant_id}"'
    if classification:
        context_note += f"\nClassified intent: {classification.get('intent')}"
        context_note += f"\nTime range: {classification.get('time_start')} to {classification.get('time_end')}"
        if classification.get("entity"):
            context_note += f"\nEntity: {classification['entity']}"

    model_name = settings.openai_ops_model if openai_key else settings.smart_model
    model = build_ask_llm(model_name)
    model_with_tools = model.bind_tools(ALL_LC_TOOLS)

    messages: list = [SystemMessage(content=system_prompt + context_note)]

    if conversation_history:
        for msg in conversation_history[-6:]:
            role = msg.get("role", "user")
            content = msg.get("content", "")
            if role == "user":
                messages.append(HumanMessage(content=content))
            else:
                messages.append(AIMessage(content=content))

    messages.append(HumanMessage(content=question))

    tools_used: list[str] = []
    total_tokens = 0
    pending_actions: list[dict] = []

    for iteration in range(5):
        try:
            response = await model_with_tools.ainvoke(messages)
        except Exception as e:
            log.error("tier2_llm_error", error=str(e), iteration=iteration)
            from src.orchestrator.error_recovery import classify_error
            error_type = classify_error(e)
            err_msg = "I ran into an error analyzing that. Please try again."
            _schedule_ask_tier2_training(
                restaurant_id,
                question,
                session_id,
                classification,
                tools_used=tools_used,
                follow_ups=[],
                answer_preview=err_msg,
                total_tokens=total_tokens,
                pending_action_ids=[a["id"] for a in pending_actions],
                error=str(e),
            )
            yield sse_event("error", {
                "code": error_type.value,
                "message": err_msg,
                "recovery": "Try rephrasing your question or ask something simpler.",
                "fatal": True,
            })
            yield sse_event("done", {"total_tokens": total_tokens, "tools_used": tools_used, "follow_ups": []})
            return

        if hasattr(response, "usage_metadata") and response.usage_metadata:
            total_tokens += (response.usage_metadata.get("input_tokens") or 0) + (
                response.usage_metadata.get("output_tokens") or 0
            )

        tool_calls = getattr(response, "tool_calls", None) or []
        if tool_calls:
            messages.append(response)

            for tc in tool_calls:
                tool_name = tc["name"]
                tool_args = tc["args"]
                tools_used.append(tool_name)

                if tool_name in WRITE_TOOL_NAMES:
                    action_id = f"act_{session_id}_{iteration}_{tool_name}"
                    pending_actions.append({"id": action_id, "tool": tool_name, "params": tool_args})
                    label = _action_label(tool_name, tool_args)
                    yield sse_event(
                        "action",
                        {
                            "type": "confirm",
                            "id": action_id,
                            "label": label,
                            "tool": tool_name,
                            "params": tool_args,
                        },
                    )
                    messages.append(
                        ToolMessage(
                            content=json.dumps({"status": "pending_owner_confirmation", "action_id": action_id}),
                            tool_call_id=tc["id"],
                        )
                    )
                    continue

                yield sse_event(
                    "status",
                    {"type": "tool", "message": f"Running {tool_name.replace('tool_', '').replace('_', ' ')}...", "tool": tool_name},
                )

                try:
                    tool_fn = next((t for t in ALL_LC_TOOLS if t.name == tool_name), None)
                    if tool_fn:
                        tool_result = await tool_fn.ainvoke(tool_args)
                    else:
                        tool_result = json.dumps({"error": f"Unknown tool: {tool_name}"})

                    tool_result = truncate_tool_result(str(tool_result))

                    try:
                        parsed_result = json.loads(tool_result)
                        summary = _summarize_result(tool_name, parsed_result)
                    except (json.JSONDecodeError, TypeError):
                        summary = "Done"

                    yield sse_event("status", {"type": "tool_result", "message": summary, "tool": tool_name})
                    messages.append(ToolMessage(content=tool_result, tool_call_id=tc["id"]))

                except Exception as e:
                    log.warning("tier2_tool_error", tool=tool_name, error=str(e))
                    messages.append(ToolMessage(content=json.dumps({"error": str(e)}), tool_call_id=tc["id"]))

            continue

        raw_content = response.content
        answer_text = raw_content if isinstance(raw_content, str) else str(raw_content)
        clean_answer, follow_ups = parse_follow_ups(answer_text)

        chunk_size = 20
        for i in range(0, len(clean_answer), chunk_size):
            yield sse_event("token", {"text": clean_answer[i : i + chunk_size]})

        pa_ids = [a["id"] for a in pending_actions]
        fu = follow_ups or ["Ask me something else"]
        _schedule_ask_tier2_training(
            restaurant_id,
            question,
            session_id,
            classification,
            tools_used=tools_used,
            follow_ups=fu,
            answer_preview=clean_answer,
            total_tokens=total_tokens,
            pending_action_ids=pa_ids,
        )
        yield sse_event(
            "done",
            {
                "total_tokens": total_tokens,
                "tools_used": tools_used,
                "follow_ups": fu,
                "pending_actions": pa_ids,
            },
        )
        return

    timeout_msg = "I spent too long analyzing that. Could you try a simpler question?"
    _schedule_ask_tier2_training(
        restaurant_id,
        question,
        session_id,
        classification,
        tools_used=tools_used,
        follow_ups=[],
        answer_preview=timeout_msg,
        total_tokens=total_tokens,
        pending_action_ids=[a["id"] for a in pending_actions],
        error="iteration_limit",
    )
    yield sse_event("error", {
        "code": "iteration_limit",
        "message": timeout_msg,
        "recovery": "Try a more specific question.",
        "fatal": False,
    })
    yield sse_event("done", {"total_tokens": total_tokens, "tools_used": tools_used, "follow_ups": []})
