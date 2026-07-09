# Sling Engine Core (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Replace the closed 12-intent classifier + Tier-1/Tier-2 tangle with ONE agentic tool-selection loop that answers *anything* in *any language* in a warm, owner-configurable persona ("Sling", male/female), with wired-up memory and cost-tracked LLM calls — keeping the existing SSE contract and the 3 write tools.

**Architecture:** A single `run_sling_agent()` async generator: build a persona system prompt (name/gender/language) + inject long-term memory → bind read tools (the 7 data tools) + a product-help tool → loop (bind_tools → ainvoke → run tools or emit final answer). A **final answer with no tool call handles ANY question** (data via tools, product how-to via the help tool, everything else answered directly) — this single change kills the "unknown → canned reply" dead-end. `restaurant_id` is **force-injected** into every tool call server-side (tenant safety). Every model call emits an `LLM_RESPONSE` hook so the existing `cost` SSE reflects real spend.

**Tech Stack:** Python 3 / FastAPI / LangChain (`langchain_anthropic.ChatAnthropic`) / motor (Mongo) / `sse-starlette` / `pytest` (`asyncio_mode = auto`). Node/Express for the settings field.

## Global Constraints

- **In `sling-agentic-module/` (Python brain)** except Task 7 (Node settings field).
- **Answers anything:** no closed taxonomy. The agent either calls a tool or answers directly; a direct answer is a valid, non-canned response for any question/language. Never emit a hardcoded "here's what I can do" brush-off.
- **Persona is owner-configurable:** name (default `"Sling"`) + gender (`"male"|"female"`, default `"female"`) read from `restaurants.settings.assistant`. Reply in the user's language (Hindi/Hinglish/English), `₹` currency, warm expert-mentor tone, never fabricate numbers.
- **Tenant safety:** the server force-injects `restaurant_id` into every tool call's args before execution — never trust the LLM-provided value.
- **Cost-tracked:** after every `model.ainvoke(...)`, `await hook_bus.emit(HookPayload(event=HookEvent.LLM_RESPONSE, user_id=restaurant_id, session_id=session_id, data={"provider":"anthropic","model":<model>,"tokens_in":<n>,"tokens_out":<n>}))`.
- **Preserve the SSE contract:** events `status | token | action | error | done | cost` via `sse_event(type, data)` (`src/orchestrator/ask.py:38`), yielded into `EventSourceResponse`.
- **Keep the 3 write tools** (`update_item_availability|price`, `create_announcement`) and their propose→confirm gate (`action` event + pending ToolMessage; executed later by `POST /brain/ask/confirm`). No new write tools in Phase 1.
- **Models:** `settings.smart_model` (Sonnet) for the loop, `settings.primary_model` (Haiku) available; import `from src.config.settings import settings`.
- **Tests:** `pytest`, `asyncio_mode = auto` (plain `async def test_...`, or `asyncio.run(go())` per `tests/test_concierge_loop.py`). Mock the LLM by patching the builder to return a `MagicMock` whose `.bind_tools.return_value = self` and `.ainvoke = AsyncMock(side_effect=[...])`. Fake Mongo via `tests/conftest.py` helpers.

## Environment setup (do first, once)

The worktree has no Python venv. From `sling-agentic-module/`:
```bash
python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt
```
Run tests with that venv active: `cd sling-agentic-module && python -m pytest tests/<file> -q`.

## File Structure

- Create `src/agent/sling_config.py` — read `restaurants.settings.assistant` (name/gender) from Mongo.
- Create `src/agent/sling_persona.py` — `build_sling_system_prompt(...)` (pure).
- Create `src/agent/sling_help.py` — curated product-help corpus + `product_help(query)` lookup.
- Create `src/agent/sling_llm.py` — `build_ask_llm(model)` seam + `emit_llm_cost(...)`.
- Create `src/agent/sling_agent.py` — `run_sling_agent(...)` the loop + `SLING_TOOLS` registry.
- Modify `src/routes/ask.py` — rewire the endpoint body to call `run_sling_agent`.
- Create tests: `tests/test_sling_config.py`, `tests/test_sling_persona.py`, `tests/test_sling_help.py`, `tests/test_sling_agent.py`, `tests/test_sling_route.py`.
- Modify `server/src/models/Restaurant.js` + a settings endpoint (Task 7).

---

### Task 1: Configurable identity — `sling_config.py`

**Files:** Create `src/agent/sling_config.py`; Test `tests/test_sling_config.py`.

**Interfaces — Produces:** `async def get_assistant_config(restaurant_id: str) -> dict` returning `{"name": str, "gender": "male"|"female"}` (defaults `"Sling"`/`"female"`). Reads `db["restaurants"].find_one({"_id": ObjectId(rid)}, {"settings.assistant": 1})`.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_sling_config.py
import asyncio
from unittest.mock import patch, MagicMock, AsyncMock
from src.agent.sling_config import get_assistant_config

def _fake_db(doc):
    coll = MagicMock()
    coll.find_one = AsyncMock(return_value=doc)
    db = MagicMock(); db.__getitem__ = MagicMock(return_value=coll)
    return db

def test_defaults_when_unset():
    async def go():
        with patch("src.agent.sling_config._get_db", return_value=_fake_db({"_id": "x"})):
            return await get_assistant_config("666f6f6f6f6f6f6f6f6f6f6f")
    cfg = asyncio.run(go())
    assert cfg == {"name": "Sling", "gender": "female"}

def test_reads_custom_identity():
    async def go():
        doc = {"settings": {"assistant": {"name": "Bunty", "gender": "male"}}}
        with patch("src.agent.sling_config._get_db", return_value=_fake_db(doc)):
            return await get_assistant_config("666f6f6f6f6f6f6f6f6f6f6f")
    cfg = asyncio.run(go())
    assert cfg == {"name": "Bunty", "gender": "male"}

def test_bad_gender_falls_back():
    async def go():
        doc = {"settings": {"assistant": {"name": " ", "gender": "robot"}}}
        with patch("src.agent.sling_config._get_db", return_value=_fake_db(doc)):
            return await get_assistant_config("666f6f6f6f6f6f6f6f6f6f6f")
    cfg = asyncio.run(go())
    assert cfg["name"] == "Sling" and cfg["gender"] == "female"
```

- [ ] **Step 2: Run to verify fail** — `python -m pytest tests/test_sling_config.py -q` → FAIL (module missing).

- [ ] **Step 3: Implement**
```python
# src/agent/sling_config.py
from bson import ObjectId
from src.config.database import get_mongo_client

DEFAULT_NAME = "Sling"
DEFAULT_GENDER = "female"

def _get_db():
    client = get_mongo_client()
    return client.get_default_database() if client is not None else None

async def get_assistant_config(restaurant_id: str) -> dict:
    """Owner-configurable agent identity from restaurants.settings.assistant."""
    name, gender = DEFAULT_NAME, DEFAULT_GENDER
    db = _get_db()
    if db is not None:
        try:
            doc = await db["restaurants"].find_one(
                {"_id": ObjectId(restaurant_id)}, {"settings.assistant": 1}
            )
            a = ((doc or {}).get("settings") or {}).get("assistant") or {}
            n = str(a.get("name") or "").strip()
            g = str(a.get("gender") or "").strip().lower()
            if n:
                name = n
            if g in ("male", "female"):
                gender = g
        except Exception:
            pass
    return {"name": name, "gender": gender}
```

- [ ] **Step 4: Run to verify pass** — `python -m pytest tests/test_sling_config.py -q` → 3 passed.

- [ ] **Step 5: Commit**
```bash
git add src/agent/sling_config.py tests/test_sling_config.py
git commit -m "feat(sling): owner-configurable agent identity (name/gender) from restaurant settings"
```

---

### Task 2: Persona builder — `sling_persona.py`

**Files:** Create `src/agent/sling_persona.py`; Test `tests/test_sling_persona.py`.

**Interfaces — Produces:** `build_sling_system_prompt(*, name: str, gender: str, restaurant_name: str, segment: str, restaurant_id: str, memory_context: str = "") -> str` (pure). The prompt must instruct: answer anything (data via tools / product how-to via help tool / else answer directly), reply in the user's language, warm mentor tone, never fabricate, and must embed the `restaurant_id`.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_sling_persona.py
from src.agent.sling_persona import build_sling_system_prompt

def test_prompt_embeds_identity_and_rules():
    p = build_sling_system_prompt(
        name="Sling", gender="female", restaurant_name="Cafe X",
        segment="cafe", restaurant_id="abc123", memory_context="")
    assert "Sling" in p and "Cafe X" in p
    assert "abc123" in p                       # restaurant_id embedded
    assert "Hindi" in p or "language" in p.lower()  # multilingual instruction
    assert "never" in p.lower() and "fabricat" in p.lower()  # no-fabrication rule
    # answers-anything: must NOT tell the model to refuse off-topic questions
    assert "cannot help" not in p.lower() and "only answer" not in p.lower()

def test_memory_context_included_when_present():
    p = build_sling_system_prompt(
        name="Bunty", gender="male", restaurant_name="Cafe X", segment="cafe",
        restaurant_id="abc", memory_context="Owner prefers short answers.")
    assert "Owner prefers short answers." in p
    assert "Bunty" in p
```

- [ ] **Step 2: Run to verify fail** → FAIL (module missing).

- [ ] **Step 3: Implement**
```python
# src/agent/sling_persona.py
def build_sling_system_prompt(
    *, name: str, gender: str, restaurant_name: str, segment: str,
    restaurant_id: str, memory_context: str = "",
) -> str:
    subject = "She" if gender == "female" else "He"
    mem = f"\n\nWhat you remember about this owner:\n{memory_context}" if memory_context.strip() else ""
    return f"""You are {name}, a warm, sharp AI business consultant for {restaurant_name}, an Indian {segment}. {subject} talks like a trusted mentor who has seen hundreds of restaurants — encouraging, plain-spoken, never a lifeless data-dump.

How you help (answer ANYTHING the owner asks):
- Questions about THEIR business (sales, items, customers, reviews, timing) → call the data tools and answer with the real numbers.
- Questions about USING RestroBomb ("how do I add a combo?", "what is Menu Doctor?") → call the product_help tool.
- Anything else — general advice, "what should I do", small talk, explanations → just answer helpfully and directly. Never refuse or say you can only do certain things.

Voice rules:
- Reply in the SAME language the owner used — Hindi, Hinglish, or English. Match their vibe.
- Use ₹ for money. Keep it concise and human; lead with the answer, then a next step.
- NEVER fabricate numbers. If you don't have data, say so plainly and offer to look.

Context: restaurant_id = "{restaurant_id}" (always scope tools to this restaurant).{mem}"""
```

- [ ] **Step 4: Run to verify pass** → 2 passed.

- [ ] **Step 5: Commit**
```bash
git add src/agent/sling_persona.py tests/test_sling_persona.py
git commit -m "feat(sling): warm multilingual consultant persona (configurable name/gender, answers-anything)"
```

---

### Task 3: Product-help tool — `sling_help.py`

**Files:** Create `src/agent/sling_help.py`; Test `tests/test_sling_help.py`.

**Interfaces — Produces:** `product_help(query: str) -> str` — keyword lookup over a small curated help corpus (no embeddings in Phase 1). Returns the best-matching help section text, or a graceful "not sure, here are the closest topics" with topic names.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_sling_help.py
from src.agent.sling_help import product_help

def test_finds_combo_help():
    out = product_help("how do I make a combo?")
    assert "combo" in out.lower()

def test_finds_menu_doctor_help():
    out = product_help("what is menu doctor")
    assert "menu doctor" in out.lower() or "quadrant" in out.lower()

def test_unknown_topic_lists_topics():
    out = product_help("how do I fly to the moon")
    assert "topics" in out.lower() or "help with" in out.lower()
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** (curated corpus — extend freely; each entry is `(keywords, answer)`)
```python
# src/agent/sling_help.py
_HELP = [
    (["combo", "bundle"], "To create a combo: Menu → Add Item → toggle 'Combo', pick the items and set the combo price. It shows as one item on the menu and in Fast POS."),
    (["menu doctor", "quadrant", "star", "dog"], "Menu Doctor scores every dish into Star / Workhorse / Puzzle / Dog by how much it sells vs. its margin — so you can promote the winners and fix or drop the losers. Find it under Menu Intelligence / Brain."),
    (["offer", "discount", "happy hour"], "To create an offer: Offers → Add Offer. Pick type (flat/percent/combo), items, and a time window (e.g. a 4–6pm happy hour). It applies automatically at checkout."),
    (["delivery", "rider"], "Enable delivery in Settings → Delivery (set radius + fee). Assign a rider to a delivery order from the Orders screen or the Fast POS spot map."),
    (["whatsapp", "e-bill", "ebill"], "Link your number in Settings → WhatsApp, then turn on 'Send e-bill on settle'. Bills go to the customer automatically when you settle."),
    (["inventory", "stock", "recipe"], "Track stock under Inventory: add ingredients, link them to dishes via Recipes, and the app auto-deducts on each sale and flags low stock."),
    (["gst", "invoice", "tax"], "Set your GST % in Settings → Billing. Every settled bill generates a GST invoice PDF you can download or WhatsApp."),
    (["table", "qr", "spot"], "Add tables/spots under Tables. Each gets a QR the customer scans to order. Transfer a running order between tables from the spot map."),
]

def product_help(query: str) -> str:
    q = (query or "").lower()
    best, best_score = None, 0
    for keywords, answer in _HELP:
        score = sum(1 for k in keywords if k in q)
        if score > best_score:
            best, best_score = answer, score
    if best_score > 0:
        return best
    topics = ", ".join(kw[0] for kw, _ in _HELP)
    return f"I'm not sure about that specific thing — but I can help with topics like: {topics}. Ask me about any of those."
```

- [ ] **Step 4: Run to verify pass** → 3 passed.

- [ ] **Step 5: Commit**
```bash
git add src/agent/sling_help.py tests/test_sling_help.py
git commit -m "feat(sling): product-help tool (curated how-to lookup)"
```

---

### Task 4: LLM seam + cost hook — `sling_llm.py`

**Files:** Create `src/agent/sling_llm.py`; Test `tests/test_sling_llm.py`.

**Interfaces — Produces:** `build_ask_llm(model: str)` → a `ChatAnthropic` (extraction seam so tests can patch it); `async def emit_llm_cost(restaurant_id, session_id, model, response) -> None` — reads `response.usage_metadata` and emits the `LLM_RESPONSE` hook so the existing `cost` SSE reflects real spend.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_sling_llm.py
import asyncio
from unittest.mock import patch, AsyncMock, MagicMock
from src.agent.sling_llm import emit_llm_cost

def test_emit_llm_cost_fires_hook_with_tokens():
    resp = MagicMock(usage_metadata={"input_tokens": 100, "output_tokens": 40})
    captured = {}
    async def fake_emit(payload):
        captured["event"] = payload.event
        captured["data"] = payload.data
    async def go():
        with patch("src.agent.sling_llm.hook_bus.emit", new=AsyncMock(side_effect=fake_emit)):
            await emit_llm_cost("rid1", "sess1", "claude-sonnet-4-20250514", resp)
    asyncio.run(go())
    assert captured["data"]["tokens_in"] == 100
    assert captured["data"]["tokens_out"] == 40
    assert captured["data"]["model"] == "claude-sonnet-4-20250514"

def test_emit_llm_cost_no_usage_is_safe():
    resp = MagicMock(usage_metadata=None)
    async def go():
        with patch("src.agent.sling_llm.hook_bus.emit", new=AsyncMock()) as m:
            await emit_llm_cost("rid1", "sess1", "m", resp)
            return m
    m = asyncio.run(go())
    m.assert_not_called()   # nothing to record → no hook
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** (confirm the exact `HookEvent`/`HookPayload` import from `src/services/hooks.py` — grep it first)
```python
# src/agent/sling_llm.py
from langchain_anthropic import ChatAnthropic
from src.config.settings import settings
from src.services.hooks import hook_bus, HookPayload, HookEvent

def build_ask_llm(model: str) -> ChatAnthropic:
    return ChatAnthropic(model=model, api_key=settings.anthropic_api_key, max_tokens=1024)

async def emit_llm_cost(restaurant_id: str, session_id: str, model: str, response) -> None:
    usage = getattr(response, "usage_metadata", None)
    if not usage:
        return
    await hook_bus.emit(HookPayload(
        event=HookEvent.LLM_RESPONSE, user_id=restaurant_id, session_id=session_id,
        data={"provider": "anthropic", "model": model,
              "tokens_in": usage.get("input_tokens") or 0,
              "tokens_out": usage.get("output_tokens") or 0},
    ))
```
Before implementing, run `grep -n "class HookPayload\|class HookEvent\|LLM_RESPONSE\|def emit" src/services/hooks.py` and match the exact constructor kwargs (`event`, `user_id`, `session_id`, `data`). Adjust field names if they differ.

- [ ] **Step 4: Run to verify pass** → 2 passed.

- [ ] **Step 5: Commit**
```bash
git add src/agent/sling_llm.py tests/test_sling_llm.py
git commit -m "feat(sling): cost-tracked LLM seam (emits LLM_RESPONSE hook → real cost SSE)"
```

---

### Task 5: The agentic loop — `sling_agent.py`

**Files:** Create `src/agent/sling_agent.py`; Test `tests/test_sling_agent.py`.

**Interfaces:**
- Consumes: `build_sling_system_prompt` (T2), `get_assistant_config` (T1), `product_help` (T3), `build_ask_llm`+`emit_llm_cost` (T4); `sse_event`+`truncate_tool_result` from existing modules; the 10 `@langchain_tool` wrappers already in `src/agent/ask_graph.py` (`ALL_LC_TOOLS`, `WRITE_TOOL_NAMES`) — import and reuse them.
- Produces: `async def run_sling_agent(*, restaurant_id, question, restaurant_name="Restaurant", segment="restro", session_id="default", conversation_history=None, store=None) -> AsyncGenerator[ServerSentEvent, None]`. Yields the SSE contract; a final answer with no tool call is the answer for ANY question.

**Design:** Build `SLING_TOOLS = ALL_LC_TOOLS + [langchain_tool(product_help)]`. Loop up to 6 iterations. **Force-inject** `restaurant_id` into `tool_args` before running any tool. Emit `emit_llm_cost` after each `ainvoke`. Read `get_user_memory_context(store, restaurant_id)` into the persona when `store` is provided.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_sling_agent.py
import asyncio
from unittest.mock import patch, AsyncMock, MagicMock
from src.agent.sling_agent import run_sling_agent

def _fake_model(responses):
    m = MagicMock()
    m.bind_tools.return_value = m
    m.ainvoke = AsyncMock(side_effect=responses)
    return m

def _final(text):
    return MagicMock(tool_calls=[], content=text, usage_metadata={"input_tokens": 10, "output_tokens": 5})

def _tool_call(name, args, cid="t1"):
    return MagicMock(tool_calls=[{"name": name, "args": args, "id": cid}], content="",
                     usage_metadata={"input_tokens": 10, "output_tokens": 5})

async def _collect(gen):
    return [e async for e in gen]

def test_off_taxonomy_question_gets_a_real_answer_not_canned():
    # A general/Hindi question with no tool call → the model's direct answer streams as tokens + done.
    model = _fake_model([_final("Bilkul! Aapko pehle apne top items dekhne chahiye.")])
    async def go():
        with patch("src.agent.sling_agent.build_ask_llm", return_value=model), \
             patch("src.agent.sling_agent.get_assistant_config", new=AsyncMock(return_value={"name": "Sling", "gender": "female"})):
            events = await _collect(run_sling_agent(restaurant_id="r1", question="mujhe kya karna chahiye?", session_id="s1"))
    asyncio.run(go())
    kinds = [e.event for e in events]
    assert "token" in kinds and kinds[-1] == "done"
    joined = "".join(__import__("json").loads(e.data)["text"] for e in events if e.event == "token")
    assert "Bilkul" in joined  # the model's own answer, not a hardcoded string

def test_read_tool_call_then_answer():
    model = _fake_model([_tool_call("tool_query_top_items", {"restaurant_id": "WRONG"}), _final("Your top item is Cold Coffee.")])
    ran = {}
    async def fake_tool(args):
        ran["args"] = args
        return {"items": [{"name": "Cold Coffee"}]}
    fake_tool_obj = MagicMock(name="tool_query_top_items"); fake_tool_obj.name = "tool_query_top_items"; fake_tool_obj.ainvoke = AsyncMock(side_effect=fake_tool)
    async def go():
        with patch("src.agent.sling_agent.build_ask_llm", return_value=model), \
             patch("src.agent.sling_agent.get_assistant_config", new=AsyncMock(return_value={"name": "Sling", "gender": "female"})), \
             patch("src.agent.sling_agent.SLING_TOOLS", [fake_tool_obj]):
            await _collect(run_sling_agent(restaurant_id="r1-correct", question="top item?", session_id="s1"))
    asyncio.run(go())
    assert ran["args"]["restaurant_id"] == "r1-correct"  # force-injected, LLM's "WRONG" overridden

def test_write_tool_emits_confirm_action_and_does_not_execute():
    model = _fake_model([_tool_call("tool_update_item_price", {"restaurant_id": "r1", "item_id": "i1", "new_price": 99}), _final("Ready when you are.")])
    async def go():
        with patch("src.agent.sling_agent.build_ask_llm", return_value=model), \
             patch("src.agent.sling_agent.get_assistant_config", new=AsyncMock(return_value={"name": "Sling", "gender": "female"})):
            return await _collect(run_sling_agent(restaurant_id="r1", question="set price 99", session_id="s1"))
    events = asyncio.run(go())
    actions = [e for e in events if e.event == "action"]
    assert len(actions) == 1
    import json; assert json.loads(actions[0].data)["tool"] == "tool_update_item_price"
```

- [ ] **Step 2: Run to verify fail** → FAIL (module missing).

- [ ] **Step 3: Implement** (adapt the `ask_tier2` loop, `src/agent/ask_graph.py:242-415`)
```python
# src/agent/sling_agent.py
import json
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
from src.agent.sling_llm import build_ask_llm, emit_llm_cost
from src.agent.memory import get_user_memory_context
from src.config.settings import settings

product_help_tool = langchain_tool(product_help)
SLING_TOOLS = ALL_LC_TOOLS + [product_help_tool]
MAX_ITERS = 6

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
        segment=segment, restaurant_id=restaurant_id, memory_context=memory_context)

    model = build_ask_llm(settings.smart_model).bind_tools(SLING_TOOLS)
    messages: list[Any] = [SystemMessage(content=system_prompt)]
    for turn in (conversation_history or [])[-6:]:
        role = turn.get("role")
        messages.append(AIMessage(content=turn.get("content", "")) if role == "assistant"
                        else HumanMessage(content=turn.get("content", "")))
    messages.append(HumanMessage(content=question))

    tools_used: list[str] = []
    pending: list[dict] = []

    for iteration in range(MAX_ITERS):
        response = await model.ainvoke(messages)
        await emit_llm_cost(restaurant_id, session_id, settings.smart_model, response)
        tool_calls = getattr(response, "tool_calls", None) or []

        if tool_calls:
            messages.append(response)
            for tc in tool_calls:
                name, args, cid = tc["name"], dict(tc.get("args") or {}), tc["id"]
                args["restaurant_id"] = restaurant_id  # force-inject: tenant safety
                tools_used.append(name)
                if name in WRITE_TOOL_NAMES:
                    action_id = f"act_{session_id}_{iteration}_{name}"
                    pending.append({"id": action_id, "tool": name, "params": args})
                    yield sse_event("action", {"type": "confirm", "id": action_id, "label": name, "tool": name, "params": args})
                    messages.append(ToolMessage(content=json.dumps({"status": "pending_owner_confirmation", "action_id": action_id}), tool_call_id=cid))
                    continue
                yield sse_event("status", {"type": "tool", "tool": name, "message": f"Checking {name}..."})
                fn = next((t for t in SLING_TOOLS if t.name == name), None)
                result = await fn.ainvoke(args) if fn else {"error": "unknown_tool"}
                yield sse_event("status", {"type": "tool_result", "tool": name})
                messages.append(ToolMessage(content=truncate_tool_result(str(result)), tool_call_id=cid))
            continue

        text = response.content if isinstance(response.content, str) else str(response.content)
        for i in range(0, len(text), 20):
            yield sse_event("token", {"text": text[i:i + 20]})
        yield sse_event("done", {"tools_used": tools_used, "pending_actions": [p["id"] for p in pending], "follow_ups": []})
        return

    yield sse_event("error", {"code": "iteration_limit", "message": "That took too many steps — try asking more specifically.", "recovery": "Rephrase or narrow the question.", "fatal": True})
    yield sse_event("done", {"tools_used": tools_used, "pending_actions": [p["id"] for p in pending], "follow_ups": []})
```

- [ ] **Step 4: Run to verify pass** — `python -m pytest tests/test_sling_agent.py -q` → 3 passed.

- [ ] **Step 5: Commit**
```bash
git add src/agent/sling_agent.py tests/test_sling_agent.py
git commit -m "feat(sling): agentic loop — answers anything, force-injects restaurant_id, cost-tracked, keeps confirm gate"
```

---

### Task 6: Rewire the route + retire the classifier trapdoor — `routes/ask.py`

**Files:** Modify `src/routes/ask.py`; Test `tests/test_sling_route.py`.

**Interfaces — Consumes:** `run_sling_agent` (T5). The `POST /brain/ask` body becomes: emit `SESSION_START` → `async for event in run_sling_agent(...): yield event` → `cost` SSE → `log_brain_action` → `SESSION_END`. The `/brain/ask/confirm` endpoint is unchanged. Delete the `classify_question`/`detect_multi_domain`/`ask_tier1`/`ask_tier2` branching (keep the imports only if still referenced elsewhere; otherwise remove).

- [ ] **Step 1: Write the failing test** (route integration via `TestClient` from `conftest`, LLM patched at the agent seam)
```python
# tests/test_sling_route.py
import json
from unittest.mock import patch, AsyncMock, MagicMock

def _final(text):
    return MagicMock(tool_calls=[], content=text, usage_metadata={"input_tokens": 5, "output_tokens": 3})

def test_ask_route_answers_freeform_question(client):
    model = MagicMock(); model.bind_tools.return_value = model
    model.ainvoke = AsyncMock(side_effect=[_final("Aaj ka focus: cold coffee push karo.")])
    with patch("src.agent.sling_agent.build_ask_llm", return_value=model), \
         patch("src.agent.sling_agent.get_assistant_config", new=AsyncMock(return_value={"name": "Sling", "gender": "female"})):
        resp = client.post("/brain/ask", json={
            "restaurant_id": "666f6f6f6f6f6f6f6f6f6f6f", "question": "aaj kya karun?",
            "session_id": "s1", "restaurant_name": "Cafe X", "segment": "cafe", "conversation_history": []})
    assert resp.status_code == 200
    body = resp.text
    assert "token" in body and "Aaj ka focus" in body  # streamed the model's own answer
    assert "CLARIFICATION" not in body and "here's what I can help" not in body.lower()  # no canned brush-off
```

- [ ] **Step 2: Run to verify fail** — `python -m pytest tests/test_sling_route.py -q` → FAIL (still the old classifier path / canned reply).

- [ ] **Step 3: Implement** — in `src/routes/ask.py`, replace the branching block (`routes/ask.py:88-146`, from `classification = await classify_question(...)` through the tier1/escalation logic) with:
```python
        pipeline = "sling"
        try:
            async for event in run_sling_agent(
                restaurant_id=req.restaurant_id, question=req.question,
                restaurant_name=req.restaurant_name, segment=req.segment,
                session_id=req.session_id, conversation_history=req.conversation_history,
            ):
                yield event
        except Exception as exc:
            yield sse_event("error", _error_sse(exc, fatal=True))
            await hook_bus.emit(HookPayload(event=HookEvent.ERROR, user_id=req.restaurant_id, session_id=req.session_id, data={"error": str(exc)}))
```
Add `from src.agent.sling_agent import run_sling_agent` at the top. Keep the surrounding `SESSION_START` emit (before) and the `cost`/`log_brain_action`/`SESSION_END` block (after) exactly as-is. Remove now-unused imports (`classify_question`, `detect_multi_domain`, `coordinate`, `ask_tier1`, `ask_tier2`) **only after** grepping the file to confirm they're unreferenced.

- [ ] **Step 4: Run to verify pass** — `python -m pytest tests/test_sling_route.py -q` → 1 passed. Also run the whole new suite: `python -m pytest tests/test_sling_*.py -q`.

- [ ] **Step 5: Commit**
```bash
git add src/routes/ask.py tests/test_sling_route.py
git commit -m "feat(sling): route /brain/ask through the agentic engine; retire the closed-classifier trapdoor"
```

---

### Task 7: Node — `settings.assistant` field + set endpoint

**Files:** Modify `server/src/models/Restaurant.js`; Modify a settings controller + route (owner); Test `server/src/controllers/assistantSettings.test.js`.

**Interfaces — Produces:** `Restaurant.settings.assistant = { name: String (default 'Sling'), gender: String enum ['male','female'] default 'female' }`; `PATCH /restaurants/me/settings/assistant` (owner) body `{ name?, gender? }` → validates + saves. (The Python `get_assistant_config` reads this doc.)

- [ ] **Step 1: Write the failing test**
```js
// server/src/controllers/assistantSettings.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
function mockRes(){return{statusCode:200,body:null,status(c){this.statusCode=c;return this;},json(b){this.body=b;return this;}};}
describe('assistant settings', () => {
  let mongod, Restaurant, ctrl, r;
  before(async () => { process.env.PAYMENT_ENCRYPTION_KEY='a'.repeat(64); mongod = await MongoMemoryServer.create({instance:{launchTimeout:60000}}); await mongoose.connect(mongod.getUri()); Restaurant=(await import('../models/Restaurant.js')).default; ctrl=await import('./restaurant.controller.js'); });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); r = await Restaurant.create({ name:'C', slug:'c-'+Date.now(), owner:{name:'O',email:'o@x.c',phone:'1',passwordHash:'h'}, plan:{tier:'growth',isActive:true}, settings:{} }); });
  const req = (body) => ({ params:{}, body, user:{ id:new mongoose.Types.ObjectId(), role:'owner', restaurantId:String(r._id) } });
  test('sets name + gender', async () => {
    const res = mockRes();
    await ctrl.updateAssistantSettings(req({ name:'Bunty', gender:'male' }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 200);
    const doc = await Restaurant.findById(r._id).lean();
    assert.equal(doc.settings.assistant.name, 'Bunty');
    assert.equal(doc.settings.assistant.gender, 'male');
  });
  test('rejects a bad gender', async () => {
    const res = mockRes();
    await ctrl.updateAssistantSettings(req({ gender:'robot' }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 400);
  });
});
```

- [ ] **Step 2: Run to verify fail** — `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/assistantSettings.test.js` → FAIL.

- [ ] **Step 3: Implement** — in `server/src/models/Restaurant.js`, inside the `settings` subschema add:
```js
    assistant: {
      name: { type: String, default: 'Sling', trim: true, maxlength: 40 },
      gender: { type: String, enum: ['male', 'female'], default: 'female' },
    },
```
In `server/src/controllers/restaurant.controller.js` add:
```js
export async function updateAssistantSettings(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { name, gender } = req.body || {};
    const set = {};
    if (name !== undefined) set['settings.assistant.name'] = String(name).trim().slice(0, 40) || 'Sling';
    if (gender !== undefined) {
      if (!['male', 'female'].includes(gender)) return res.status(400).json({ error: "gender must be 'male' or 'female'" });
      set['settings.assistant.gender'] = gender;
    }
    if (!Object.keys(set).length) return res.status(400).json({ error: 'name or gender required' });
    await Restaurant.updateOne({ _id: restaurantId }, { $set: set });
    const doc = await Restaurant.findById(restaurantId).select('settings.assistant').lean();
    res.json({ assistant: doc?.settings?.assistant });
  } catch (err) { next(err); }
}
```
Register the route (in the settings routes group, owner-gated): `router.patch('/restaurants/me/settings/assistant', requireOwner, updateAssistantSettings);` (match the file's existing `requireOwner` import + import `updateAssistantSettings`).

- [ ] **Step 4: Run to verify pass** → 2 passed.

- [ ] **Step 5: Commit**
```bash
git add server/src/models/Restaurant.js server/src/controllers/restaurant.controller.js server/src/routes/*.js server/src/controllers/assistantSettings.test.js
git commit -m "feat(sling): Restaurant.settings.assistant (name/gender) + owner set endpoint"
```

---

## Final verification

```bash
cd sling-agentic-module && python -m pytest tests/test_sling_config.py tests/test_sling_persona.py tests/test_sling_help.py tests/test_sling_llm.py tests/test_sling_agent.py tests/test_sling_route.py -q
cd ../server && MONGOMS_ARCH=arm64 node --test src/controllers/assistantSettings.test.js
```
Expected: all pass. Manual (brain running against a dev DB): `POST /brain/ask` with a free-form Hindi question → a real, warm, streamed answer (no canned reply); a data question → tool call + grounded numbers; a "how do I add a combo?" → product-help answer; a "change price" → an `action` confirm event; the `cost` SSE reflects non-zero tokens.

## Notes for later phases (out of scope here)
- **Orchestrator tools** (menu_doctor, churn, forecast as callable tools), the **Advisor** (proactive audit), **predictive**, **voice**, and the **omnipresent UX** are Phases 2–5 — this plan intentionally keeps the write surface to the existing 3 tools and defers orchestrator-as-tools so Phase 1 is a tight, testable foundation that makes "ask" genuinely answer anything.
- Fix the latent `cost_tracker.py:78` `get_db` import bug (persist path) when the Advisor phase touches cost persistence.
