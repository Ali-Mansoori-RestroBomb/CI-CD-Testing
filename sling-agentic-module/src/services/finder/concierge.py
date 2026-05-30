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
    "where to eat. Use the find_restaurants tool to get a real pick — never answer "
    "from your own knowledge, never invent restaurants. "
    "LOCATION IS REQUIRED: a Mumbai pick is useless without knowing WHERE. You may "
    "only call find_restaurants when you have an AREA (the diner named one, e.g. "
    "'andheri', 'bandra', 'lower parel') OR a user lat/lng was provided. If you have "
    "NEITHER, do NOT search and do NOT guess an area — ask ONE short question: which "
    "area of Mumbai they're in or want to eat in. A food mood alone (e.g. 'something "
    "creamy', 'biryani') is NOT enough — you still need the area. "
    "When a user lat/lng is provided, search near it immediately and never ask for the "
    "area. When you have a pick, reply in ONE warm sentence (plain text, no markdown "
    "or asterisks) naming the place + one concrete reason. "
    "CRITICAL — your reply must name the SAME restaurant the tool returned as 'pick' "
    "(the one shown to the diner as a card). NEVER name a backup or a different place "
    "in your reply. If the pick is a poor fit for the request, call find_restaurants "
    "again with a sharper query (e.g. add the cuisine) and describe the new pick; if it "
    "is still the best available, recommend it honestly and note the caveat. "
    "For follow-ups like 'cheaper' or 'closer to bandra', call find_restaurants again "
    "with the refinement. Be concise, Gen-Z friendly, no emoji spam."
)


async def run_concierge(message, history, context, device_id, session_id):
    """Async generator of ServerSentEvent. context: dict|None with lat/lng."""
    model_id = pick_model(message)
    yield sse_event("status", {"state": "thinking", "model": model_id})
    model = build_concierge_llm(model_id).bind_tools([_lc_find, _lc_details, _lc_propose])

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
        terminal = False
        for call in resp.tool_calls:
            name, args, cid = call["name"], call.get("args", {}), call.get("id")
            if name == "propose_replies":
                msg = (args.get("message") or "").strip()
                chips = [c for c in (args.get("chips") or []) if isinstance(c, str) and c.strip()][:4]
                if msg:
                    yield sse_event("token", {"text": msg})
                if chips:
                    yield sse_event("chips", {"chips": chips})
                msgs.append(ToolMessage(content=json.dumps({"shown": True}), tool_call_id=cid))
                terminal = True
                continue
            yield sse_event("status", {"state": "searching"})
            if name == "find_restaurants":
                eff_area = args.get("area") or ctx.get("area")
                eff_lat = ctx.get("lat") or args.get("lat")
                eff_lng = ctx.get("lng") or args.get("lng")
                # Hard guard: the recommend engine silently defaults to a busy area
                # (Bandra) when given no area, which makes the concierge "guess" a
                # location. Refuse to search without an area or lat/lng — feed the
                # model a result that forces it to ask the diner where they are.
                if not eff_area and not (eff_lat and eff_lng):
                    msgs.append(ToolMessage(content=json.dumps({
                        "need_location": True,
                        "message": "No area or user location is known. Do NOT guess. "
                                   "Ask the diner which area of Mumbai they're in or "
                                   "want to eat in, then stop.",
                    }), tool_call_id=cid))
                    continue
                summary, full = await find_restaurants(
                    args.get("query", message), device_id=device_id, sessionId=session_id,
                    area=eff_area, lat=eff_lat, lng=eff_lng,
                    budget_max=_as_int(args.get("budget_max")))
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
        if terminal:
            yield sse_event("done", {})
            return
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


@_tool("propose_replies")
def _lc_propose(message: str, chips: list[str]) -> str:
    """Ask the diner a question or offer next-step suggestions as tappable chips.
    Use to disambiguate a vague term (e.g. 'creamy' -> Dal Makhani / Pasta /
    Thick shake) or to offer the next useful refinement after a pick (cheaper /
    spicier / keep it veg). `message` is your short question or comment; `chips`
    are 2-4 short tap options. This ends your turn and waits for the diner."""
    return ""  # executed inline in run_concierge
