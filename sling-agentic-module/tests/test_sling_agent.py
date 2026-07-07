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
            return await _collect(run_sling_agent(restaurant_id="r1", question="mujhe kya karna chahiye?", session_id="s1"))
    events = asyncio.run(go())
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


def test_extract_text_skips_thinking_blocks():
    from src.agent.sling_agent import _extract_text
    assert _extract_text("hello") == "hello"
    blocks = [
        {"type": "thinking", "thinking": "secret reasoning", "signature": "sigABC"},
        {"type": "text", "text": "Aapka top item Cold Coffee hai."},
    ]
    out = _extract_text(blocks)
    assert out == "Aapka top item Cold Coffee hai."
    assert "secret" not in out and "sigABC" not in out


def test_pick_model_routes_lookup_cheap_advice_smart():
    from src.agent.sling_agent import _pick_model
    from src.config.settings import settings
    assert _pick_model("mera aaj ka sales kya tha?") == settings.primary_model
    assert _pick_model("inventory mein avocado kitne hai?") == settings.primary_model
    assert _pick_model("kya main dusra outlet kholu?") == settings.smart_model
    assert _pick_model("analyze my menu and suggest improvements") == settings.smart_model


def test_system_prompt_cached_and_lookup_routed_to_cheap_model():
    from src.config.settings import settings
    captured = {}
    model = MagicMock(); model.bind_tools.return_value = model
    async def fake_ainvoke(messages):
        captured["messages"] = messages
        return _final("theek hai")
    model.ainvoke = AsyncMock(side_effect=fake_ainvoke)
    async def go():
        with patch("src.agent.sling_agent.build_ask_llm", return_value=model) as bld, \
             patch("src.agent.sling_agent.get_assistant_config", new=AsyncMock(return_value={"name":"Sling","gender":"female"})):
            await _collect(run_sling_agent(restaurant_id="r1", question="mera sales kya tha?", session_id="s1"))
            return bld
    bld = asyncio.run(go())
    sys_msg = captured["messages"][0]
    assert isinstance(sys_msg.content, list)
    assert sys_msg.content[0]["cache_control"] == {"type": "ephemeral"}
    bld.assert_called_with(settings.primary_model, thinking=False)  # lookup → cheap model, no thinking


def test_falls_back_to_openai_when_anthropic_errors():
    import json as _json
    anthropic = MagicMock(); anthropic.bind_tools.return_value = anthropic
    anthropic.ainvoke = AsyncMock(side_effect=RuntimeError("your credit balance is too low"))
    openai = MagicMock(); openai.bind_tools.return_value = openai
    openai.ainvoke = AsyncMock(return_value=_final("OpenAI ne jawab diya"))
    async def go():
        with patch("src.agent.sling_agent.build_ask_llm", return_value=anthropic), \
             patch("src.agent.sling_agent.build_fallback_llm", return_value=openai), \
             patch("src.agent.sling_agent.get_assistant_config", new=AsyncMock(return_value={"name":"Sling","gender":"female"})):
            return await _collect(run_sling_agent(restaurant_id="r1", question="kya main outlet kholu?", session_id="s1"))
    events = asyncio.run(go())
    joined = "".join(_json.loads(e.data)["text"] for e in events if e.event == "token")
    assert "OpenAI ne jawab diya" in joined
    assert events[-1].event == "done"
    openai.ainvoke.assert_awaited()  # fallback actually used


def test_no_fallback_configured_ends_gracefully():
    anthropic = MagicMock(); anthropic.bind_tools.return_value = anthropic
    anthropic.ainvoke = AsyncMock(side_effect=RuntimeError("boom"))
    async def go():
        with patch("src.agent.sling_agent.build_ask_llm", return_value=anthropic), \
             patch("src.agent.sling_agent.build_fallback_llm", return_value=None), \
             patch("src.agent.sling_agent.get_assistant_config", new=AsyncMock(return_value={"name":"Sling","gender":"female"})):
            return await _collect(run_sling_agent(restaurant_id="r1", question="test", session_id="s1"))
    events = asyncio.run(go())
    kinds = [e.event for e in events]
    assert "error" in kinds and kinds[-1] == "done"


def test_pick_tools_lean_for_lookup_full_for_smart():
    from src.agent.sling_agent import _pick_tools, SLING_TOOLS, _LOOKUP_TOOL_NAMES
    from src.config.settings import settings
    assert len(_pick_tools(settings.smart_model)) == len(SLING_TOOLS)  # full toolset on smart tier
    names = {t.name for t in _pick_tools(settings.primary_model)}
    assert names == _LOOKUP_TOOL_NAMES
    assert "tool_query_inventory" in names          # lookups keep all read domains (no coverage loss)
    assert "tool_update_item_price" not in names    # no write tools on the lookup tier
    assert "product_help" not in names


def test_write_intents_route_to_smart_tier():
    from src.agent.sling_agent import _pick_model
    from src.config.settings import settings
    # these all contain a lookup-ish word ("stock") but are WRITES → must go smart (has write tools)
    for q in ["5 avocado aa gaye stock mein daal do", "2kg paneer kharab ho gaya",
              "happy hour 4-6pm 20% offer laga do"]:
        assert _pick_model(q) == settings.smart_model, q
    # a pure read still routes cheap
    assert _pick_model("aaj ka sales kitna hua") == settings.primary_model
