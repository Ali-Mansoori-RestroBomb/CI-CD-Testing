# tests/test_finder_taste_concierge.py
from src.services.finder.concierge import _facts_block, _recognition_line
from src.services.finder.taste import TasteProfile


def test_facts_block_includes_taste_hint_when_present():
    card = {"name": "X", "area": "Bandra", "cuisines": ["cafe"]}
    block = _facts_block(card, "i'm hungry", taste_hint="veg · mostly mahavir nagar")
    assert "veg · mostly mahavir nagar" in block


def test_facts_block_omits_taste_line_when_empty():
    card = {"name": "X", "area": "Bandra"}
    block = _facts_block(card, "i'm hungry")
    assert "usual taste" not in block.lower()


def test_recognition_line_present_when_known():
    p = TasteProfile(device_id="d", dietary=["veg"], cuisines={"cafe": 4},
                     areas={"mahavir nagar": 5}, turn_count=5)
    line = _recognition_line(p)
    assert line and ("veg" in line.lower() or "mahavir" in line.lower())


def test_recognition_line_empty_for_new_device():
    assert _recognition_line(TasteProfile(device_id="d", turn_count=1)) == ""
    assert _recognition_line(None) == ""
