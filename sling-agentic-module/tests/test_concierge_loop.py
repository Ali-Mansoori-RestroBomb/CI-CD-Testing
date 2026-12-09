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


def test_no_location_does_not_search_and_asks():
    """A find_restaurants call with no area + no lat/lng must NOT hit the engine
    (which would guess Bandra) — it feeds back a 'need_location' result so the
    model asks the diner where they are."""
    c1 = MagicMock(tool_calls=[{"name": "find_restaurants", "args": {"query": "creamy"}, "id": "t1"}], content="")
    final = MagicMock(tool_calls=[], content="Which area of Mumbai are you in?")
    fake_model = MagicMock()
    fake_model.bind_tools.return_value = fake_model
    fake_model.ainvoke = AsyncMock(side_effect=[c1, final])
    find_mock = AsyncMock()

    async def go():
        with patch("src.services.finder.concierge.build_concierge_llm", return_value=fake_model), \
             patch("src.services.finder.concierge.find_restaurants", new=find_mock):
            events = [e async for e in run_concierge("something creamy", [], None, "d1", None)]
        find_mock.assert_not_called()                       # engine never hit
        kinds = [e.event for e in events]
        assert "card" not in kinds                          # no guessed pick
        assert kinds[-2:] == ["token", "done"]              # asked the question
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
    c1 = MagicMock(tool_calls=[{"name": "find_restaurants", "args": {"query": "biryani", "area": "bandra"}, "id": "t1"}], content="")
    c2 = MagicMock(tool_calls=[{"name": "find_restaurants", "args": {"query": "best biryani", "area": "bandra"}, "id": "t2"}], content="")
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
    tool_call = MagicMock(tool_calls=[{"name": "find_restaurants", "args": {"query": "biryani", "area": "bandra"}, "id": "t1"}], content="")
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


def test_propose_replies_emits_chips_and_ends_turn():
    """When the model calls propose_replies, the loop emits the message as a
    token, a `chips` event, then done — and never hits find_restaurants."""
    call = MagicMock(tool_calls=[{
        "name": "propose_replies",
        "args": {"message": "creamy like — which vibe?",
                 "chips": ["Dal Makhani", "Pasta", "Thick shake"]},
        "id": "p1"}], content="")
    fake_model = MagicMock()
    fake_model.bind_tools.return_value = fake_model
    fake_model.ainvoke = AsyncMock(side_effect=[call])
    find_mock = AsyncMock()

    async def go():
        with patch("src.services.finder.concierge.build_concierge_llm", return_value=fake_model), \
             patch("src.services.finder.concierge.find_restaurants", new=find_mock):
            events = [e async for e in run_concierge("something creamy in bandra", [], None, "d1", None)]
        find_mock.assert_not_called()
        kinds = [e.event for e in events]
        assert "chips" in kinds
        assert kinds[-1] == "done"
        chips_ev = next(e for e in events if e.event == "chips")
        import json as _j
        assert _j.loads(chips_ev.data)["chips"] == ["Dal Makhani", "Pasta", "Thick shake"]
    asyncio.run(go())


def test_empty_propose_replies_does_not_terminate_blank():
    """An empty propose_replies (no message, no chips) must NOT end the turn with
    a blank bubble — the loop continues so the next iteration can produce a reply."""
    empty = MagicMock(tool_calls=[{"name": "propose_replies", "args": {"message": "", "chips": []}, "id": "e1"}], content="")
    final = MagicMock(tool_calls=[], content="Here's a real answer.")
    fake_model = MagicMock()
    fake_model.bind_tools.return_value = fake_model
    fake_model.ainvoke = AsyncMock(side_effect=[empty, final])

    async def go():
        with patch("src.services.finder.concierge.build_concierge_llm", return_value=fake_model):
            events = [e async for e in run_concierge("hi", [], None, "d1", None)]
        kinds = [e.event for e in events]
        assert "chips" not in kinds
        assert kinds[-1] == "done"
        # the final real text turn was reached, not a blank terminal
        toks = [e for e in events if e.event == "token"]
        assert any("real answer" in e.data for e in toks)
    asyncio.run(go())


def test_mumbai_now_line_daypart_cues():
    from datetime import datetime, timezone, timedelta
    from src.services.finder.concierge import mumbai_now_line
    IST = timezone(timedelta(hours=5, minutes=30))
    late = datetime(2026, 5, 31, 3, 14, tzinfo=IST)
    assert "3:14 AM" in mumbai_now_line(late)
    assert "late night" in mumbai_now_line(late)
    lunch = datetime(2026, 5, 31, 13, 0, tzinfo=IST)
    assert "lunch" in mumbai_now_line(lunch).lower()
    dinner = datetime(2026, 5, 31, 20, 30, tzinfo=IST)
    assert "dinner" in mumbai_now_line(dinner).lower()
