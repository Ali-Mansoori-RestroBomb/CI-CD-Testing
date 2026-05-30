import asyncio, json
from unittest.mock import patch, AsyncMock, MagicMock
from src.services.finder.concierge import run_concierge, _lc_find, _lc_details, _as_int


def test_as_int_coerces_strings_and_rejects_garbage():
    assert _as_int("800") == 800
    assert _as_int(800) == 800
    assert _as_int("800.0") == 800
    assert _as_int(None) is None
    assert _as_int("cheap") is None


def test_loop_exhaustion_emits_fallback_token():
    """If the model keeps calling tools and never produces a final text turn,
    the loop must still emit a token (no empty assistant bubble) then done."""
    call = MagicMock(tool_calls=[{"name": "find_restaurants", "args": {"query": "x"}, "id": "t"}], content="")
    fake_model = MagicMock()
    fake_model.bind_tools.return_value = fake_model
    fake_model.ainvoke = AsyncMock(side_effect=[call, call, call, call])  # 4 iters, never final
    summary = {"pick": {"name": "X"}, "confidence": "public-only"}
    full = {"pick": {"slug": "x", "name": "X", "area": "Bandra"}, "backups": []}

    async def go():
        with patch("src.services.finder.concierge.build_concierge_llm", return_value=fake_model), \
             patch("src.services.finder.concierge.find_restaurants", new=AsyncMock(return_value=(summary, full))):
            events = [e async for e in run_concierge("x", [], None, "d1", None)]
        kinds = [e.event for e in events]
        assert kinds[-2:] == ["token", "done"]  # graceful fallback before done
    asyncio.run(go())


def test_bound_tool_names_match_dispatch():
    """Regression: the LLM-facing tool names MUST equal the strings the loop
    dispatches on (`find_restaurants` / `restaurant_details`). When they drifted
    to the Python func names (`_lc_find`), every tool call fell through to the
    'unknown tool' branch — no card, and the model hallucinated restaurants."""
    assert _lc_find.name == "find_restaurants"
    assert _lc_details.name == "restaurant_details"


def test_loop_dedups_repeated_pick():
    """Two find_restaurants calls returning the same slug → only one card."""
    c1 = MagicMock(tool_calls=[{"name": "find_restaurants", "args": {"query": "biryani"}, "id": "t1"}], content="")
    c2 = MagicMock(tool_calls=[{"name": "find_restaurants", "args": {"query": "best biryani"}, "id": "t2"}], content="")
    final = MagicMock(tool_calls=[], content="Try Khane Khas.")
    fake_model = MagicMock()
    fake_model.bind_tools.return_value = fake_model
    fake_model.ainvoke = AsyncMock(side_effect=[c1, c2, final])
    summary = {"pick": {"name": "Khane Khas"}, "confidence": "public-only"}
    full = {"pick": {"slug": "khane-khas", "name": "Khane Khas", "area": "Bandra West"}, "backups": []}

    async def go():
        with patch("src.services.finder.concierge.build_concierge_llm", return_value=fake_model), \
             patch("src.services.finder.concierge.find_restaurants", new=AsyncMock(return_value=(summary, full))):
            events = [e async for e in run_concierge("biryani", [], None, "d1", None)]
        assert [e.event for e in events].count("card") == 1
    asyncio.run(go())

def test_loop_emits_card_then_done():
    tool_call = MagicMock(tool_calls=[{"name": "find_restaurants", "args": {"query": "biryani in bandra"}, "id": "t1"}], content="")
    final = MagicMock(tool_calls=[], content="Try Khane Khas in Bandra West.")
    fake_model = MagicMock()
    fake_model.bind_tools.return_value = fake_model
    fake_model.ainvoke = AsyncMock(side_effect=[tool_call, final])
    summary = {"pick": {"name": "Khane Khas"}, "confidence": "public-only"}
    full = {"pick": {"slug": "khane-khas", "name": "Khane Khas", "area": "Bandra West"}, "backups": []}

    async def go():
        with patch("src.services.finder.concierge.build_concierge_llm", return_value=fake_model), \
             patch("src.services.finder.concierge.find_restaurants", new=AsyncMock(return_value=(summary, full))):
            events = [e async for e in run_concierge("biryani in bandra", [], None, "d1", None)]
        kinds = [e.event for e in events]
        assert "card" in kinds and kinds[-1] == "done"
    asyncio.run(go())
