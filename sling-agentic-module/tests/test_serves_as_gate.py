from src.services.finder.orchestrator import (
    intent_serves_as, apply_serves_as_gate,
)
from src.models.finder import StructuredQuery


def _d(slug, serves):
    return {"finderSlug": slug, "attributes": {"serves_as": serves}}


def test_intent_serves_as_dessert():
    allowed = intent_serves_as(StructuredQuery(raw="thick shake in mira road"))
    assert allowed and "ice_cream" in allowed and "dessert" in allowed
    assert intent_serves_as(StructuredQuery(raw="biryani in andheri")) is None


def test_gate_excludes_savory_bakery_keeps_unenriched():
    allowed = intent_serves_as(StructuredQuery(raw="dessert near me"))
    ranked = [
        _d("anand-pav", ["bakery_savory", "savory_snack"]),  # excluded
        _d("super-dairy", ["dessert", "ice_cream"]),          # kept
        _d("unknown", []),                                     # kept (un-enriched)
    ]
    kept = apply_serves_as_gate(ranked, allowed)
    slugs = {d["finderSlug"] for d in kept}
    assert "anand-pav" not in slugs
    assert {"super-dairy", "unknown"} <= slugs


def test_gate_noop_when_no_intent():
    ranked = [_d("a", ["full_meal"])]
    assert apply_serves_as_gate(ranked, None) == ranked
