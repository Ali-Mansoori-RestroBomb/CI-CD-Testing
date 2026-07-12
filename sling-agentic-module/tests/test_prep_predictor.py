"""_build_predictions must forecast PER-DAY demand, not per-order-line quantity.

Regression: it averaged items.quantity across order LINES, so a dish selling
40/day in qty-1 lines predicted 'Make 2'. Predictions now sum per business day
and average across the observed same-weekday days.
"""
from src.orchestrator.prep_predictor import _build_predictions, PREP_BUFFER_PCT
from math import ceil


def _line(name, qty, hour, day):
    return {"name": name, "menuItemId": f"id-{name}", "qty": qty, "hour": hour, "day": day}


def test_predicts_daily_total_not_per_line_average():
    # 3 Fridays; Vada Pav sells 10/day as ten qty-1 lunch lines.
    orders = []
    for day in ("2026-06-26", "2026-07-03", "2026-07-10"):
        orders += [_line("Vada Pav", 1, 12, day) for _ in range(10)]
    preds = _build_predictions(orders)
    lunch = {p["name"]: p for p in preds["Lunch"]}
    vp = lunch["Vada Pav"]
    assert vp["avg_qty"] == 10.0  # per-DAY average — not 1.0 per line
    assert vp["predicted_qty"] == ceil(10 * (1 + PREP_BUFFER_PCT / 100))


def test_item_sold_on_one_of_three_days_averages_over_active_days():
    # Store traded on 3 Fridays (other items prove the days were active);
    # Pasta sold 9 only on one of them → 9/3 = 3 per Friday.
    orders = []
    for day in ("2026-06-26", "2026-07-03", "2026-07-10"):
        orders.append(_line("Chai", 5, 12, day))
    orders.append(_line("Pasta", 9, 12, "2026-07-03"))
    preds = _build_predictions(orders)
    lunch = {p["name"]: p for p in preds["Lunch"]}
    assert lunch["Pasta"]["avg_qty"] == 3.0
    assert lunch["Pasta"]["predicted_qty"] == ceil(3 * (1 + PREP_BUFFER_PCT / 100))


def test_confidence_reflects_days_sold():
    orders = []
    for day in ("2026-06-26", "2026-07-03", "2026-07-10"):
        orders.append(_line("Chai", 5, 12, day))      # 3 days → high
    orders.append(_line("Pasta", 4, 12, "2026-06-26"))
    orders.append(_line("Pasta", 4, 12, "2026-07-03"))  # 2 days → medium
    orders.append(_line("Cake", 6, 12, "2026-07-10"))   # 1 day → low
    preds = _build_predictions(orders)
    lunch = {p["name"]: p for p in preds["Lunch"]}
    assert lunch["Chai"]["confidence"] == "high"
    assert lunch["Pasta"]["confidence"] == "medium"
    assert lunch["Cake"]["confidence"] == "low"


def test_negligible_items_still_filtered():
    # 1 unit across 3 active days → avg 0.33 < 0.5 → dropped.
    orders = []
    for day in ("2026-06-26", "2026-07-03", "2026-07-10"):
        orders.append(_line("Chai", 5, 12, day))
    orders.append(_line("Rare Dish", 1, 12, "2026-06-26"))
    preds = _build_predictions(orders)
    lunch = {p["name"]: p for p in preds["Lunch"]}
    assert "Rare Dish" not in lunch


def test_slots_are_independent_days():
    # Same day: 6 chai at breakfast, 12 at lunch — slots keep separate dailies.
    orders = [
        _line("Chai", 6, 9, "2026-07-10"),
        _line("Chai", 12, 12, "2026-07-10"),
    ]
    preds = _build_predictions(orders)
    bf = {p["name"]: p for p in preds["Breakfast"]}
    lunch = {p["name"]: p for p in preds["Lunch"]}
    assert bf["Chai"]["avg_qty"] == 6.0
    assert lunch["Chai"]["avg_qty"] == 12.0
