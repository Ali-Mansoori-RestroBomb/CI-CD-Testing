from src.services.finder.concierge_planner import (
    decide_turn, is_smalltalk, is_more, is_different, is_pick_question,
    AREA_CHIPS, VIBE_CHIPS,
)
from src.models.finder import StructuredQuery


def _q(**kw):
    return StructuredQuery(raw=kw.pop("raw", "x"), **kw)


def test_smalltalk_detection():
    assert is_smalltalk("hi") and is_smalltalk("thanks!") and is_smalltalk("what can you do")
    assert not is_smalltalk("biryani in bandra")


def test_more_and_different():
    assert is_more("show me more options") and not is_more("something cheaper")
    assert is_different("a different one") and not is_different("more")


def test_pick_question_vs_new_search():
    assert is_pick_question("what's the best dish of idlay")
    assert is_pick_question("whats good here")
    assert is_pick_question("must try?")
    assert is_pick_question("is it good for family")
    assert not is_pick_question("cozy date night in bandra")
    assert not is_pick_question("show me more options")
    assert not is_pick_question("biryani in andheri")


def test_chat_when_smalltalk_and_empty():
    d = decide_turn(_q(raw="hi"), message="hi", has_coords=False, clarify_count=0)
    assert d["mode"] == "CHAT"
    assert d["chips"]


def test_clarify_area_when_no_location():
    d = decide_turn(_q(raw="biryani", signature_dish_tokens=["biryani"]),
                    message="biryani", has_coords=False, clarify_count=0)
    assert d["mode"] == "CLARIFY" and d["ask"] == "area"
    assert any("near me" in c["value"].lower() for c in d["chips"])
    assert d["question"]


def test_clarify_vibe_when_location_but_no_intent():
    d = decide_turn(_q(raw="bandra", area="Bandra"), message="something in bandra",
                    has_coords=False, clarify_count=0)
    assert d["mode"] == "CLARIFY" and d["ask"] == "vibe"
    assert {c["value"] for c in d["chips"]} & {"date night", "with friends", "family dinner"}


def test_answer_when_location_and_intent():
    d = decide_turn(_q(raw="biryani in bandra", area="Bandra", signature_dish_tokens=["biryani"]),
                    message="biryani in bandra", has_coords=False, clarify_count=0)
    assert d["mode"] == "ANSWER"


def test_answer_when_coords_and_vibe():
    d = decide_turn(_q(raw="romantic near me", occasion="date"),
                    message="romantic near me", has_coords=True, clarify_count=0)
    assert d["mode"] == "ANSWER"


def test_clarify_cap_forces_answer():
    d = decide_turn(_q(raw="bandra", area="Bandra"), message="hmm",
                    has_coords=False, clarify_count=2)
    assert d["mode"] == "ANSWER"
