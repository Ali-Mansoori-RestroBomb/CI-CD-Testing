# tests/test_engine_voice.py
from src.services.finder.engine.voice import _facts, chips
from src.services.finder.engine.types import RankResult, Intent

PICK = {"name":"Heena's","area":"Mira Road","cuisines":["Health food restaurant"],
        "distanceKm":1.3,"rating":4.5}

def test_facts_are_grounded_no_invention():
    f = _facts(RankResult(pick=PICK), Intent(categories=["health food"]), "veg · Mahavir Nagar")
    assert "Heena's" in f and "Mira Road" in f and "1.3" in f
    # explicit ask (a cuisine) -> the diner's general taste is NOT injected (no bleed)
    assert "Mahavir Nagar" not in f

def test_taste_never_silently_injected_into_voice():
    # taste is asked about explicitly (taste-confirm branch), never silently put in the
    # voice — so even a pure-discovery answer does not leak the diner's usual taste.
    f = _facts(RankResult(pick=PICK), Intent(), "veg · Mahavir Nagar")
    assert "Mahavir Nagar" not in f

def test_facts_include_language_directive():
    f = _facts(RankResult(pick=PICK), Intent(categories=["health food"]), "", language="hi-en")
    assert "hi-en" in f and "Hinglish" in f

def test_chips_after_pick_offer_useful_next_steps():
    cs = [c["value"] for c in chips(RankResult(pick=PICK), Intent())]
    assert "show me more options" in cs and any("cheaper" in c or "500" in c for c in cs)

def test_chips_on_no_match_offer_widen():
    cs = [c["value"] for c in chips(RankResult(no_match=True), Intent(categories=["health food"]))]
    assert "widen the search" in cs
