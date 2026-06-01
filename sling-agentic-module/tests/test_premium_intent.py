from src.services.finder.orchestrator import intent_serves_as, apply_serves_as_gate
from src.services.finder.query_understanding import understand
from src.models.finder import StructuredQuery


def _d(slug, serves):
    return {"finderSlug": slug, "attributes": {"serves_as": serves}}


def test_premium_intent_returns_serves_as_set():
    allowed = intent_serves_as(StructuredQuery(raw="fine dining in bandra"))
    assert allowed and "fine_dining" in allowed and "date_night" in allowed
    allowed2 = intent_serves_as(StructuredQuery(raw="romantic dinner in khar"))
    assert allowed2 and "fine_dining" in allowed2
    # non-premium, non-dessert → None
    assert intent_serves_as(StructuredQuery(raw="biryani in andheri")) is None


def test_premium_gate_excludes_pure_streetfood_keeps_unenriched():
    allowed = intent_serves_as(StructuredQuery(raw="fine dining in bandra"))
    ranked = [
        _d("dhaba", ["street_food", "full_meal"]),   # excluded (no premium experience overlap)
        _d("finediner", ["fine_dining", "date_night"]),  # kept
        _d("unknown", []),                            # kept (un-enriched)
    ]
    kept = {d["finderSlug"] for d in apply_serves_as_gate(ranked, allowed)}
    assert "dhaba" not in kept
    assert {"finediner", "unknown"} <= kept


def test_premium_words_map_to_occasion():
    assert understand("romantic dinner in khar").occasion == "date"
    assert understand("date night in bandra").occasion == "date"
    # anniversary/special occasion → indian_occasion anniversary_couple
    q = understand("anniversary dinner in juhu")
    assert q.indian_occasion == "anniversary_couple" or q.occasion == "date"
