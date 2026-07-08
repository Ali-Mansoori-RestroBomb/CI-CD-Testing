from src.orchestrator.advisor_predictive import days_left, _build_depletion

def test_days_left():
    assert days_left(10, 5) == 2.0
    assert days_left(10, 0) is None      # no drain → unknown
    assert days_left(10, None) is None

def test_build_depletion_flags_soon_to_deplete_only():
    ingredients = [
        {"_id": "i1", "name": "Milk", "currentStock": 3, "unit": "litre"},   # drain 2/day → 1.5 days → FLAG
        {"_id": "i2", "name": "Rice", "currentStock": 50, "unit": "kg"},     # drain 2/day → 25 days → no
        {"_id": "i3", "name": "Paneer", "currentStock": 0, "unit": "kg"},    # already empty → reactive, skip
        {"_id": "i4", "name": "Salt", "currentStock": 5, "unit": "kg"},      # no drain data → skip
    ]
    drain = {"i1": 2.0, "i2": 2.0, "i3": 1.0}
    items = _build_depletion("r1", ingredients, drain, lead_days=2)
    assert len(items) == 1
    it = items[0]
    assert it["id"] == "depletion:i1" and it["category"] == "depletion"
    assert "Milk" in it["title"]
    assert it["action"]["tool"] == "tool_add_ingredient_stock"
    assert it["action"]["params"]["ingredient_id"] == "i1"
    assert it["action"]["params"]["quantity"] > 0        # ~a week of drain

def test_build_depletion_today_is_urgent():
    items = _build_depletion("r1", [{"_id": "i1", "name": "Milk", "currentStock": 1, "unit": "litre"}],
                             {"i1": 4.0}, lead_days=2)   # 0.25 days → today
    assert items[0]["urgency"] >= 0.9 and "aaj" in items[0]["title"].lower()
