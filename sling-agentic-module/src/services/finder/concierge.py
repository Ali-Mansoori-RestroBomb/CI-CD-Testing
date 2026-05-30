"""AI Concierge SSE loop — forked from agent/ask_graph.ask_tier2, read-only.
Streams status/token/card/done/error. Picks a model per turn, binds the two
finder tools, runs up to 4 iterations, emits a `card` per recommended pick."""
import json
import logging

from langchain_core.messages import SystemMessage, HumanMessage, AIMessage, ToolMessage

from src.orchestrator.ask import sse_event
from src.services.finder.concierge_llm import build_concierge_llm, pick_model
from src.services.finder.concierge_tools import find_restaurants, restaurant_details

log = logging.getLogger("finder.concierge")


def _as_int(v):
    """LLM tool-call args sometimes arrive as strings ('800'). Coerce to int for
    budget_max; return None on anything non-numeric so the engine ignores it."""
    if v is None:
        return None
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None

_SYS = (
    "You are Restrobomb's restaurant concierge for Mumbai. Help a diner decide "
    "where to eat. ALWAYS use the find_restaurants tool to get a real pick — never "
    "answer from your own knowledge, never invent restaurants. Pass area/budget and "
    "any lat/lng you were given. If a user location (lat/lng) is provided, search "
    "immediately near it — do NOT ask for the area. Only ask ONE short question (the "
    "area) when the message is vague AND no location was provided. When you have a "
    "pick, reply in ONE warm sentence naming the place + one concrete reason. For "
    "follow-ups like 'cheaper' or 'closer to bandra', call find_restaurants again "
    "with the refinement. Be concise, Gen-Z friendly, no emoji spam."
)


async def run_concierge(message, history, context, device_id, session_id):
    """Async generator of ServerSentEvent. context: dict|None with lat/lng."""
    model_id = pick_model(message)
    yield sse_event("status", {"state": "thinking", "model": model_id})
    model = build_concierge_llm(model_id).bind_tools([_lc_find, _lc_details])

    ctx = context or {}
    msgs = [SystemMessage(content=_SYS)]
    if ctx.get("lat") and ctx.get("lng"):
        msgs.append(SystemMessage(content=(
            f"User location is known: lat={ctx['lat']}, lng={ctx['lng']}. "
            "Search near it right away — never ask the user for their area.")))
    for t in (history or [])[-6:]:
        role = t.get("role") if isinstance(t, dict) else t.role
        content = t.get("content") if isinstance(t, dict) else t.content
        msgs.append(HumanMessage(content=content) if role == "user" else AIMessage(content=content))
    msgs.append(HumanMessage(content=message))

    seen_slugs: set[str] = set()  # de-dup cards across re-searches within one turn
    emitted_pick = False          # did the UI get at least one card this turn?
    for _ in range(4):
        try:
            resp = await model.ainvoke(msgs)
        except Exception as e:
            log.warning("concierge_llm_error %s", e)
            yield sse_event("error", {"message": "I hit a snag — try again?"})
            return
        msgs.append(resp)
        if not getattr(resp, "tool_calls", None):
            if resp.content:
                yield sse_event("token", {"text": resp.content})
            yield sse_event("done", {})
            return
        for call in resp.tool_calls:
            name, args, cid = call["name"], call.get("args", {}), call.get("id")
            yield sse_event("status", {"state": "searching"})
            if name == "find_restaurants":
                summary, full = await find_restaurants(
                    args.get("query", message), device_id=device_id, sessionId=session_id,
                    area=args.get("area"), lat=ctx.get("lat") or args.get("lat"),
                    lng=ctx.get("lng") or args.get("lng"), budget_max=_as_int(args.get("budget_max")))
                pick = full.get("pick")
                if pick and pick.get("slug") not in seen_slugs:
                    seen_slugs.add(pick.get("slug"))
                    emitted_pick = True
                    yield sse_event("card", full)
                msgs.append(ToolMessage(content=json.dumps(summary, default=str), tool_call_id=cid))
            elif name == "restaurant_details":
                summary, _ = await restaurant_details(args.get("slug", ""))
                msgs.append(ToolMessage(content=json.dumps(summary, default=str), tool_call_id=cid))
            else:
                msgs.append(ToolMessage(content=json.dumps({"error": "unknown tool"}), tool_call_id=cid))
    # Loop exhausted without a final text turn — never leave the UI with an empty
    # assistant bubble. If we surfaced a pick, point at it; otherwise apologise.
    yield sse_event("token", {"text": (
        "Here's what I found above — tap a card to see more."
        if emitted_pick else
        "I couldn't pin down a spot for that — try naming an area or a cuisine?"
    )})
    yield sse_event("done", {})


from langchain_core.tools import tool as _tool  # noqa: E402


# NOTE: explicit tool names MUST match the dispatch in run_concierge
# (`name == "find_restaurants"` / `"restaurant_details"`) and the system prompt.
# The Python function names stay `_lc_*` to avoid colliding with the imported
# real implementations; the LLM only ever sees the tool name.
@_tool("find_restaurants")
def _lc_find(query: str, area: str | None = None, budget_max: int | None = None,
             lat: float | None = None, lng: float | None = None) -> str:
    """Search Mumbai restaurants for a diner. Pass area/budget/lat/lng when known."""
    return ""  # executed inline in run_concierge


@_tool("restaurant_details")
def _lc_details(slug: str) -> str:
    """Get details (vibe, hours, rating) for one restaurant by its slug."""
    return ""  # executed inline in run_concierge
