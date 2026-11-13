"""Deterministic post-processing of one file's extraction (spec §6.4)."""

from __future__ import annotations

import pytest

from src.orchestrator.menu_extract_post import normalise_page, parse_price


@pytest.mark.parametrize("value,expected", [
    ("₹ 1,250", 1250.0),
    ("280/-", 280.0),
    ("Rs.90", 90.0),
    ("Rs 90.50", 90.5),
    (320, 320.0),
    (99.5, 99.5),
    ("Market price", None),
    ("MRP", None),
    ("Seasonal", None),
    ("0", None),
    (0, None),
    ("-50", None),
    ("", None),
    (None, None),
    (True, None),
    ("ask server", None),
])
def test_parse_price(value, expected):
    assert parse_price(value) == expected


def _page(**over):
    base = {
        "page_quality": {"legible": True, "issues": []},
        "categories": [{"ref": "c1", "name": "Starters", "source_page": 1}],
        "items": [],
        "variants": [],
    }
    base.update(over)
    return base


def _item(ref, name, price_text="100", cat="c1", conf=0.9, **extra):
    d = {"ref": ref, "category_ref": cat, "name": name, "price": None,
         "price_text": price_text, "confidence": conf, "is_veg": True,
         "source_page": 1}
    d.update(extra)  # lets a test override any default, including is_veg
    return d


def test_price_text_wins_over_model_number():
    out = normalise_page(_page(items=[_item("i1", "Tikka", price_text="₹ 1,250", price=125)]))
    assert out["items"][0]["price"] == 1250.0


def test_unreadable_price_is_null_and_warned_never_invented():
    out = normalise_page(_page(items=[_item("i1", "Tikka", price_text="Market price", price=300)]))
    item = out["items"][0]
    assert item["price"] is None
    assert "price_unreadable" in item["warnings"]


def test_unknown_category_goes_to_uncategorised():
    out = normalise_page(_page(items=[_item("i1", "Tikka", cat="nope")]))
    assert out["items"][0]["category_name"] == "Uncategorised"
    assert "uncategorised" in out["items"][0]["warnings"]


def test_orphan_variant_is_dropped():
    out = normalise_page(_page(
        items=[_item("i1", "Tikka")],
        variants=[{"item_ref": "ghost", "label": "Half", "price": 90}],
    ))
    assert out["items"][0]["variants"] == []


def test_single_variant_collapses_into_price():
    out = normalise_page(_page(
        items=[_item("i1", "Tikka", price_text=None)],
        variants=[{"item_ref": "i1", "label": "Full", "price": 320}],
    ))
    item = out["items"][0]
    assert item["variants"] == []
    assert item["price"] == 320.0


def test_multiple_variants_get_slug_keys_and_price_from_first():
    out = normalise_page(_page(
        items=[_item("i1", "Dal", price_text=None)],
        variants=[
            {"item_ref": "i1", "label": "Half", "price": 180},
            {"item_ref": "i1", "label": "Full", "price": "320/-"},
        ],
    ))
    item = out["items"][0]
    assert item["variants"] == [
        {"key": "half", "label": "Half", "price": 180.0},
        {"key": "full", "label": "Full", "price": 320.0},
    ]
    assert item["price"] == 180.0


def test_duplicate_variant_labels_get_unique_keys():
    out = normalise_page(_page(
        items=[_item("i1", "Lassi", price_text=None)],
        variants=[
            {"item_ref": "i1", "label": "Regular", "price": 60},
            {"item_ref": "i1", "label": "regular", "price": 80},
        ],
    ))
    assert [v["key"] for v in out["items"][0]["variants"]] == ["regular", "regular_2"]


def test_low_confidence_is_warned():
    out = normalise_page(_page(items=[_item("i1", "Tikka", conf=0.4)]))
    assert "low_confidence" in out["items"][0]["warnings"]


def test_confidence_garbage_becomes_zero():
    out = normalise_page(_page(items=[_item("i1", "Tikka", conf="high")]))
    assert out["items"][0]["confidence"] == 0.0


def test_outlier_flagged_only_with_enough_priced_items():
    few = normalise_page(_page(items=[_item("a", "A", "100"), _item("b", "B", "9000")]))
    assert "price_outlier" not in few["items"][1]["warnings"]

    many = normalise_page(_page(items=[
        _item("a", "A", "100"), _item("b", "B", "120"), _item("c", "C", "110"),
        _item("d", "D", "90"), _item("e", "E", "12000"),
    ]))
    assert "price_outlier" in many["items"][4]["warnings"]


def test_within_file_duplicates_are_dropped_case_insensitively():
    out = normalise_page(_page(items=[_item("a", "Paneer Tikka"), _item("b", "paneer  tikka")]))
    assert [i["ref"] for i in out["items"]] == ["a"]


def test_empty_names_and_refs_are_dropped():
    out = normalise_page(_page(items=[_item("a", "  "), _item("", "Real")]))
    assert out["items"] == []


def test_only_used_categories_are_returned():
    out = normalise_page(_page(
        categories=[{"ref": "c1", "name": "Starters"}, {"ref": "c2", "name": "Empty"}],
        items=[_item("a", "A")],
    ))
    assert [c["name"] for c in out["categories"]] == ["Starters"]


def test_page_quality_defaults_to_illegible_when_missing():
    out = normalise_page({"items": []})
    assert out["page_quality"] == {"legible": False, "issues": []}


def test_non_bool_is_veg_becomes_none():
    out = normalise_page(_page(items=[_item("a", "A", is_veg="yes")]))
    assert out["items"][0]["is_veg"] is None
