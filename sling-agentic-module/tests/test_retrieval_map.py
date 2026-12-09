"""Tests for retrieval_map.py — enrichment-aware category intent $or clauses.

Test plan (from the spec):
  1. clause covers all 4 evidence fields for ice_cream
  2. unknown intent → None
  3. vocabulary-honesty: every serves_as / derived.categories value in the
     table is drawn from the real closed vocab lists (cross-checked here)
"""
import pytest

from src.services.finder.retrieval_map import (
    DERIVED_CATEGORIES_VOCAB,
    SERVES_AS_VOCAB,
    _TABLE,
    enrichment_or_clause,
)


# ── Spec test 1 — clause covers all 4 evidence fields for ice_cream ──────────

def test_ice_cream_clause_covers_all_four_evidence_fields():
    """UK14-class fix generalised: the ice_cream clause must cover
    (1) cuisines, (2) serves_as, (3) derived.categories, (4) name."""
    clause = enrichment_or_clause("ice cream")
    assert clause is not None, "ice_cream must have a table entry"
    ors = clause.get("$or", [])
    assert len(ors) >= 4, f"Expected ≥4 $or legs, got {len(ors)}"

    # 1. cuisines $elemMatch
    cuisines_leg = next(
        (c for c in ors if "cuisines" in c and "$elemMatch" in c["cuisines"]),
        None,
    )
    assert cuisines_leg is not None, "Missing cuisines $elemMatch leg"

    # 2. attributes.serves_as $in
    serves_as_leg = next(
        (c for c in ors if "attributes.serves_as" in c), None
    )
    assert serves_as_leg is not None, "Missing attributes.serves_as leg"
    sa_vals = serves_as_leg["attributes.serves_as"].get("$in", [])
    assert "ice_cream" in sa_vals or "dessert" in sa_vals, (
        "serves_as leg must include ice_cream or dessert"
    )

    # 3. attributes.derived.categories $in
    derived_leg = next(
        (c for c in ors if "attributes.derived.categories" in c), None
    )
    assert derived_leg is not None, "Missing attributes.derived.categories leg"
    derived_vals = derived_leg["attributes.derived.categories"].get("$in", [])
    assert "ice cream" in derived_vals, (
        "derived.categories leg must include 'ice cream'"
    )

    # 4. name regex
    name_leg = next((c for c in ors if "name" in c), None)
    assert name_leg is not None, "Missing name regex leg"


# ── Spec test 2 — unknown intent → None ──────────────────────────────────────

def test_unknown_intent_returns_none():
    assert enrichment_or_clause("foo_nonexistent_intent_xyz") is None


def test_empty_string_returns_none():
    assert enrichment_or_clause("") is None


def test_none_like_intent_returns_none():
    # An intent with no table entry and no alias returns None (sushi/ramen now
    # map to 'japanese' — use genuinely unmapped cuisines).
    assert enrichment_or_clause("fondue") is None
    assert enrichment_or_clause("ethiopian") is None


# ── Spec test 3 — vocabulary-honesty: every serves_as / derived value ─────────
# This test iterates the WHOLE table and asserts every serves_as $in value is
# in SERVES_AS_VOCAB and every derived.categories $in value is in
# DERIVED_CATEGORIES_VOCAB.

def _collect_field_values(field_key: str) -> list[tuple[str, str]]:
    """Return [(intent, value), ...] for every value in any $in leg whose
    key matches `field_key` across all table entries."""
    hits: list[tuple[str, str]] = []
    for intent, clause in _TABLE.items():
        for leg in clause.get("$or", []):
            v = leg.get(field_key)
            if isinstance(v, dict):
                for val in v.get("$in", []):
                    if val:  # skip empty strings
                        hits.append((intent, val))
    return hits


def test_vocab_honesty_serves_as():
    """Every attributes.serves_as value in the table must be in the real vocab."""
    bad: list[tuple[str, str]] = []
    for intent, val in _collect_field_values("attributes.serves_as"):
        if val not in SERVES_AS_VOCAB:
            bad.append((intent, val))
    assert not bad, (
        f"Invented serves_as values found (not in real vocab): {bad}\n"
        f"Real vocab: {sorted(SERVES_AS_VOCAB)}"
    )


def test_vocab_honesty_derived_categories():
    """Every attributes.derived.categories value in the table must be in the
    real vocab from derive_tags._IDENTITY_CATEGORY_SIGNALS +
    _SERVES_CATEGORY_SIGNALS."""
    bad: list[tuple[str, str]] = []
    for intent, val in _collect_field_values("attributes.derived.categories"):
        if val not in DERIVED_CATEGORIES_VOCAB:
            bad.append((intent, val))
    assert not bad, (
        f"Invented derived.categories values found (not in real vocab): {bad}\n"
        f"Real vocab: {sorted(DERIVED_CATEGORIES_VOCAB)}"
    )


# ── Additional sanity tests ───────────────────────────────────────────────────

def test_all_table_entries_have_four_legs():
    """Every table entry must have at least 4 $or legs (cuisines / serves_as /
    derived.categories / name) — even if some legs produce an empty $in."""
    intents_below_four = [
        intent for intent, clause in _TABLE.items()
        if len(clause.get("$or", [])) < 4
    ]
    assert not intents_below_four, (
        f"These intents have fewer than 4 $or legs: {intents_below_four}"
    )


def test_alias_routes_correctly():
    """Aliases like 'chocolate' and 'kulfi' route to existing table entries."""
    assert enrichment_or_clause("chocolate") is not None
    assert enrichment_or_clause("kulfi") is not None


def test_bbq_and_grilled_both_covered():
    clause_bbq = enrichment_or_clause("bbq")
    clause_grilled = enrichment_or_clause("grilled")
    assert clause_bbq is not None
    assert clause_grilled is not None


def test_seafood_clause_covers_derived_categories():
    clause = enrichment_or_clause("seafood")
    assert clause is not None
    ors = clause["$or"]
    derived_leg = next(
        (c for c in ors if "attributes.derived.categories" in c), None
    )
    assert derived_leg is not None, "seafood must have a derived.categories leg"
    assert "seafood" in derived_leg["attributes.derived.categories"].get("$in", [])
