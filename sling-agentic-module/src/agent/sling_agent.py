import json
import structlog
from datetime import datetime, timezone, timedelta
from typing import Any, AsyncGenerator
from langchain_core.messages import SystemMessage, HumanMessage, AIMessage, ToolMessage
from langchain_core.tools import tool as langchain_tool
from sse_starlette.event import ServerSentEvent

from src.orchestrator.ask import sse_event
from src.agent.ask_graph import ALL_LC_TOOLS, WRITE_TOOL_NAMES
from src.agent.tools.result_budget import truncate_tool_result
from src.agent.sling_config import get_assistant_config
from src.agent.sling_persona import build_sling_system_prompt
from src.agent.sling_help import product_help
from src.agent.sling_llm import build_ask_llm, build_fallback_llm, emit_llm_cost
from src.agent.memory import get_user_memory_context
from src.tools.owner_tools import query_inventory as _query_inventory
from src.config.settings import settings

log = structlog.get_logger()
IST = timezone(timedelta(hours=5, minutes=30))


@langchain_tool
async def tool_query_inventory(restaurant_id: str, name: str = "") -> dict:
    """Current stock/inventory levels for ingredients. Use for 'how much X do I have', 'kitna stock hai', 'kya kam hai', low-stock checks, and food-cost/depletion questions. Optional `name` filters to matching ingredients (partial, case-insensitive)."""
    return await _query_inventory(restaurant_id, name or None)


product_help_tool = langchain_tool(product_help)
SLING_TOOLS = ALL_LC_TOOLS + [product_help_tool, tool_query_inventory]
NON_TENANT_TOOLS = {"product_help"}  # tools that take no restaurant_id (don't force-inject it)
MAX_ITERS = 6


def _today_ist() -> str:
    """Current date in IST — injected so relative dates (aaj/kal/'2 days ago') work without asking."""
    return datetime.now(IST).strftime("%A, %d %B %Y")


# Cost routing: cheap lookups → Haiku (primary_model); reasoning/advice → Sonnet (smart_model).
# Conservative — defaults to the smart model when unsure, so quality is never the casualty.
_ADVISORY_HINTS = (
    "kyu", "kyun", "why", "should i", "kya karu", "kya karoon", "kaise", "badha", "suggest",
    "plan", "analyz", "improve", "grow", "kholu", "kholoon", "strategy", "recommend", "compare",
    "better", "opinion", "sochu", "expand", "reason",
)
_LOOKUP_HINTS = (
    "kitna", "kitne", "kitni", "kaunsa", "kaun sa", "how much", "how many", "list", "sabse",
    "top", "kya tha", "kya hai", "stock", "unpaid", "sales", "revenue", "kab", "kitna hua",
)
# Write/command intents MUST go to the smart tier — the cheap lookup tier binds no write tools.
_ACTION_HINTS = (
    "aa gaya", "aa gaye", "aa gayi", "aya hai", "daal do", "daal de", "daal do", "add kar", "add stock",
    "stock in", "kharab", "waste", "barbaad", "band kar", "chalu kar", "laga do", "lagao", "banao",
    "bana do", "create", "offer", "discount", "update kar", "set kar", "change kar", "ghata",
    "log ", "record kar", "mark ", "reorder",
)


def _pick_model(question: str) -> str:
    q = (question or "").lower()
    if any(h in q for h in _ACTION_HINTS):      # writes/commands → smart tier (has the action tools)
        return settings.smart_model
    if any(h in q for h in _ADVISORY_HINTS):
        return settings.smart_model
    if len(q) <= 90 and any(h in q for h in _LOOKUP_HINTS):
        return settings.primary_model
    return settings.smart_model


# Read-only tools for the cheap lookup tier — no write tools, no product-help (a write or
# how-to request routes to the smart tier via _pick_model, which gets the full toolset).
_LOOKUP_TOOL_NAMES = {
    "tool_query_orders", "tool_query_top_items", "tool_query_item_performance",
    "tool_query_time_patterns", "tool_query_category_breakdown", "tool_query_inventory",
    "tool_query_reviews", "tool_query_customers",
}


def _pick_tools(model_name: str) -> list:
    # Smart tier is cache-cheap → full toolset (incl. writes + help) for complete coverage.
    if model_name == settings.smart_model:
        return SLING_TOOLS
    # Cheap lookup tier is uncached + high-volume → bind only the read tools it actually needs.
    return [t for t in SLING_TOOLS if t.name in _LOOKUP_TOOL_NAMES]


def _cache_wrap(messages: list) -> list:
    """Moving cache breakpoint on the freshest tool result → the growing tool tail is cached
    across loop iterations too (not just the static system+tools prefix). Returns a shallow copy;
    originals stay plain so breakpoints never accumulate past 2 (system + tail). Anthropic-only."""
    last = messages[-1] if messages else None
    if isinstance(last, ToolMessage) and isinstance(last.content, str) and last.content:
        wrapped = ToolMessage(
            content=[{"type": "text", "text": last.content, "cache_control": {"type": "ephemeral"}}],
            tool_call_id=last.tool_call_id,
        )
        return messages[:-1] + [wrapped]
    return messages


def _extract_text(content) -> str:
    """Anthropic (Sonnet 5 etc.) may return content as a LIST of blocks including internal
    'thinking' blocks with signatures — extract only the visible text, never the reasoning."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for block in content:
            if isinstance(block, dict):
                if block.get("type") == "text":
                    parts.append(block.get("text", ""))
            elif isinstance(block, str):
                parts.append(block)
        return "".join(parts)
    return str(content)


def _action_label(name: str, args: dict) -> str:
    """Human read-back for the confirm card (never the raw tool name)."""
    g = args.get
    if name == "tool_add_ingredient_stock":
        return f"Add {g('quantity', '?')} {g('unit', '')} {g('ingredient_name', 'item')} to stock".replace("  ", " ")
    if name == "tool_log_ingredient_waste":
        return f"Log {g('quantity', '?')} {g('unit', '')} {g('ingredient_name', 'item')} as waste".replace("  ", " ")
    if name == "tool_create_offer":
        symbol = "%" if g("offer_type") == "percentage" else "₹"
        amt = f"{g('value', '?')}{symbol}" if symbol == "%" else f"{symbol}{g('value', '?')}"
        return f"Create offer '{g('label', 'offer')}' — {amt} off"
    if name == "tool_update_item_price":
        return f"Change price to ₹{g('new_price', '?')}"
    if name == "tool_update_item_availability":
        return f"Mark item {'available' if g('available') else 'unavailable'}"
    if name == "tool_create_announcement":
        return "Send announcement"
    return name.replace("tool_", "").replace("_", " ")


async def run_sling_agent(
    *, restaurant_id: str, question: str, restaurant_name: str = "Restaurant",
    segment: str = "restro", session_id: str = "default",
    conversation_history: list[dict] | None = None, store=None,
) -> AsyncGenerator[ServerSentEvent, None]:
    yield sse_event("status", {"type": "thinking", "message": "Soch raha hoon..."})

    cfg = await get_assistant_config(restaurant_id)
    memory_context = ""
    if store is not None:
        try:
            memory_context = await get_user_memory_context(store, restaurant_id)
        except Exception:
            memory_context = ""
    system_prompt = build_sling_system_prompt(
        name=cfg["name"], gender=cfg["gender"], restaurant_name=restaurant_name,
        segment=segment, restaurant_id=restaurant_id, memory_context=memory_context,
        today=_today_ist())

    model_name = _pick_model(question)
    use_thinking = model_name == settings.smart_model  # reasoning tier thinks; lookups don't
    model = build_ask_llm(model_name, thinking=use_thinking).bind_tools(_pick_tools(model_name))
    active_model, active_provider, fell_back = model_name, "anthropic", False
    # Cache the big static prefix (persona + all tool schemas) so loop iterations and repeat
    # questions read it at ~10% input cost instead of re-paying full price every call.
    messages: list[Any] = [
        SystemMessage(content=[{"type": "text", "text": system_prompt, "cache_control": {"type": "ephemeral"}}])
    ]
    for turn in (conversation_history or [])[-6:]:
        role = turn.get("role")
        messages.append(AIMessage(content=turn.get("content", "")) if role == "assistant"
                        else HumanMessage(content=turn.get("content", "")))
    messages.append(HumanMessage(content=question))

    tools_used: list[str] = []
    pending: list[dict] = []

    for iteration in range(MAX_ITERS):
        try:
            # cache the growing tool tail on Anthropic; OpenAI fallback gets plain messages
            response = await model.ainvoke(messages if fell_back else _cache_wrap(messages))
        except Exception as first_err:
            # Anthropic down / out of credit / rate-limited → fall back to OpenAI (GPT-5) once and retry.
            fb = None if fell_back else build_fallback_llm()
            if fb is not None:
                fell_back = True
                model = fb.bind_tools(SLING_TOOLS)
                active_model, active_provider = settings.openai_fallback_model, "openai"
                # OpenAI doesn't understand Anthropic cache_control blocks — flatten the system prompt.
                messages[0] = SystemMessage(content=system_prompt)
                log.warning("sling_llm_fallback_openai", to=active_model, error=str(first_err)[:150])
                try:
                    response = await model.ainvoke(messages)
                except Exception:
                    yield sse_event("error", {"code": "llm_error", "message": "Sorry — I hit a snag just now. Try again in a moment.", "recovery": "Retry your question.", "fatal": True})
                    yield sse_event("done", {"tools_used": tools_used, "pending_actions": [p["id"] for p in pending], "follow_ups": []})
                    return
            else:
                yield sse_event("error", {"code": "llm_error", "message": "Sorry — I hit a snag just now. Try again in a moment.", "recovery": "Retry your question.", "fatal": True})
                yield sse_event("done", {"tools_used": tools_used, "pending_actions": [p["id"] for p in pending], "follow_ups": []})
                return
        await emit_llm_cost(restaurant_id, session_id, active_model, response, active_provider)
        tool_calls = getattr(response, "tool_calls", None) or []

        if tool_calls:
            messages.append(response)
            for tc in tool_calls:
                name, args, cid = tc["name"], dict(tc.get("args") or {}), tc["id"]
                if name not in NON_TENANT_TOOLS:
                    args["restaurant_id"] = restaurant_id  # force-inject: tenant safety
                tools_used.append(name)
                if name in WRITE_TOOL_NAMES:
                    action_id = f"act_{session_id}_{iteration}_{name}"
                    pending.append({"id": action_id, "tool": name, "params": args})
                    yield sse_event("action", {"type": "confirm", "id": action_id, "label": _action_label(name, args), "tool": name, "params": args})
                    messages.append(ToolMessage(content=json.dumps({"status": "pending_owner_confirmation", "action_id": action_id}), tool_call_id=cid))
                    continue
                yield sse_event("status", {"type": "tool", "tool": name, "message": f"Checking {name}..."})
                fn = next((t for t in SLING_TOOLS if t.name == name), None)
                try:
                    result = await fn.ainvoke(args) if fn else {"error": "unknown_tool"}
                except Exception as e:
                    # A tool error must not kill the turn — hand the error back so the model can recover/explain.
                    result = {"error": f"tool_failed: {str(e)[:200]}"}
                yield sse_event("status", {"type": "tool_result", "tool": name})
                content = json.dumps(result, ensure_ascii=False) if isinstance(result, (dict, list)) else str(result)
                messages.append(ToolMessage(content=truncate_tool_result(content), tool_call_id=cid))
            continue

        text = _extract_text(response.content)
        for i in range(0, len(text), 20):
            yield sse_event("token", {"text": text[i:i + 20]})
        yield sse_event("done", {"tools_used": tools_used, "pending_actions": [p["id"] for p in pending], "follow_ups": []})
        return

    yield sse_event("error", {"code": "iteration_limit", "message": "That took too many steps — try asking more specifically.", "recovery": "Rephrase or narrow the question.", "fatal": True})
    yield sse_event("done", {"tools_used": tools_used, "pending_actions": [p["id"] for p in pending], "follow_ups": []})
