"""Tests for StructuredQuery.price_intent — P3.1 bidirectional price axis.

Key rule (dual-axis crux): experience words like 'fine dining' or 'romantic'
do NOT set price_intent. Only explicit price language does. This keeps price
and experience as independent axes so the engine can show a spread when the
user says "fine dining in bandra" without a price word.
"""
from src.services.finder.query_understanding import understand


def test_cheap_intent():
    q = understand("cheap fine dining in bandra")
    assert q.price_intent == "cheap"


def test_premium_intent():
    assert understand("money no object dinner in juhu").price_intent == "premium"
    assert understand("best splurge restaurant").price_intent == "premium"


def test_fine_dining_alone_is_not_a_price():
    # THE dual-axis rule: experience word with no price word → None (show a spread)
    assert understand("fine dining in bandra").price_intent is None
    assert understand("romantic dinner in khar").price_intent is None


def test_no_price_words():
    assert understand("biryani in andheri").price_intent is None


def test_numeric_budget_soft_lean_cheap():
    # a low explicit ceiling implies cheap when no explicit word
    q = understand("dinner under 300 in dadar")
    assert q.price_intent == "cheap"
