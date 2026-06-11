"""Conversation ledger (spec §6.2): sticky axes, numbered rail, ordinal
resolution (English + Hinglish), rejection memory. Pure cores — no DB."""
from src.services.finder.session import merge_ledger, resolve_position


def test_ledger_accumulates_and_never_erases():
    led = merge_ledger(None, area="Mira Road", mood="date_night")
    led = merge_ledger(led, dietary="veg", area=None, mood="")
    assert led["area"] == "Mira Road"        # None never erases
    assert led["mood"] == "date_night"       # "" never erases
    assert led["dietary"] == "veg"


def test_rail_replaces_and_rejected_appends_dedup():
    led = merge_ledger(None, rail=[{"slug": "a"}], rejected=["a"])
    led = merge_ledger(led, rail=[{"slug": "b"}, {"slug": "c"}], rejected=["a", "c"])
    assert [e["slug"] for e in led["rail"]] == ["b", "c"]
    assert led["rejected"] == ["a", "c"]


def test_positions_resolve_english_and_hinglish():
    led = {"rail": [{"slug": "a", "name": "A"}, {"slug": "b", "name": "B"},
                    {"slug": "c", "name": "C"}]}
    assert resolve_position(led, "what is best in the 1st spot") == "a"
    assert resolve_position(led, "2nd wala kaisa hai") == "b"
    assert resolve_position(led, "woh pehla one") == "a"
    assert resolve_position(led, "teesra option dikha") == "c"
    assert resolve_position(led, "sushi in bandra") is None
    assert resolve_position({}, "1st one") is None


def test_position_beyond_rail_returns_none():
    assert resolve_position({"rail": [{"slug": "a"}]}, "3rd one") is None
