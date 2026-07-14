# tests/test_cart_upsell.py
"""Pure-ranking tests for the context-aware, India-aware cart upsell (no DB / no network)."""
from src.orchestrator.cart_upsell import bucket_of, course_gaps, rank_cart_upsell

MENU = [
    {"id": "coffee_hot", "name": "Cappuccino", "price": 180, "category": "Hot Coffee", "margin": 120, "velocity": 40},
    {"id": "coffee_cold", "name": "Iced Latte", "price": 200, "category": "Cold Coffee", "margin": 130, "velocity": 5},
    {"id": "dessert", "name": "Chocolate Brownie", "price": 160, "category": "Sundaes & Desserts", "margin": 110, "velocity": 8},
    {"id": "soup", "name": "Tomato Soup", "price": 140, "category": "Continental", "margin": 90, "velocity": 3},
    {"id": "pancake", "name": "Pancakes", "price": 220, "category": "Breakfast", "margin": 100, "velocity": 20},
    # Indian items for course-gap tests
    {"id": "curry", "name": "Paneer Butter Masala", "price": 320, "category": "Main Course", "margin": 200, "velocity": 30},
    {"id": "naan", "name": "Butter Naan", "price": 60, "category": "Breads", "margin": 45, "velocity": 50},
    {"id": "raita", "name": "Boondi Raita", "price": 90, "category": "Accompaniments", "margin": 60, "velocity": 10},
    {"id": "lassi", "name": "Sweet Lassi", "price": 120, "category": "Beverages", "margin": 90, "velocity": 15},
]
NO_STATS: dict = {}


def test_excludes_items_already_in_cart():
    out = rank_cart_upsell(MENU, ["coffee_hot"], hour=13, condition=None, stats=NO_STATS, top_n=5)
    assert all(s["id"] != "coffee_hot" for s in out)


def test_bucketing_reads_category_and_name():
    assert bucket_of("Cold Coffee", "Iced Latte") == "beverage_cold"
    assert bucket_of("Sundaes & Desserts", "Brownie") == "dessert"
    assert bucket_of("Breakfast", "Pancakes") in ("breakfast", "dessert")  # pancake keyword overlaps
    assert bucket_of("Hot Coffee", "Cappuccino") == "beverage_hot"


def test_hot_weather_pushes_cold_over_hot():
    # On a hot day the cold drink should outrank the hot one.
    out = rank_cart_upsell(MENU, [], hour=14, condition="hot", stats=NO_STATS, top_n=len(MENU))
    order = [s["id"] for s in out]
    assert order.index("coffee_cold") < order.index("coffee_hot")
    assert any(s["id"] == "coffee_cold" and "thanda" in s["reason"] for s in out)


def test_cold_weather_pushes_hot_over_cold():
    out = rank_cart_upsell(MENU, [], hour=14, condition="cold", stats=NO_STATS, top_n=5)
    order = [s["id"] for s in out]
    assert order.index("coffee_hot") < order.index("coffee_cold")


def test_basket_pair_boosts_complement():
    # Cart has a hot coffee → a dessert (its complement) should rank above another hot coffee-ish item.
    out = rank_cart_upsell(MENU, ["coffee_hot"], hour=18, condition=None, stats=NO_STATS, top_n=5)
    ids = [s["id"] for s in out]
    assert "dessert" in ids[:2]


def test_morning_favours_breakfast_and_coffee():
    out = rank_cart_upsell(MENU, [], hour=8, condition=None, stats=NO_STATS, top_n=2)
    ids = [s["id"] for s in out]
    assert any(i in ids for i in ("pancake", "coffee_hot", "coffee_cold"))


def test_returns_empty_when_no_pool():
    out = rank_cart_upsell([], [], hour=12, condition=None, stats=NO_STATS)
    assert out == []


# ── candidate_order mode: buying pattern is primary, never invent an off-pattern item ──

def test_candidate_order_restricts_to_real_matches():
    # Only coffee_cold + dessert are real co-occurrence matches; the sizzler-less menu must
    # never surface soup/coffee_hot even though margin/time might otherwise favour them.
    order = {"coffee_cold": 0, "dessert": 1}
    out = rank_cart_upsell(MENU, ["pancake"], hour=21, condition=None, stats=NO_STATS,
                           top_n=5, candidate_order=order)
    ids = {s["id"] for s in out}
    assert ids <= {"coffee_cold", "dessert"}
    assert "soup" not in ids and "coffee_hot" not in ids


def test_candidate_order_buying_pattern_leads():
    # coffee_cold is both the top co-occurrence match AND fills the open drink gap → leads,
    # and the captain reason leads with the course-gap ("no drink on this table yet").
    order = {"coffee_cold": 0, "dessert": 1}
    out = rank_cart_upsell(MENU, ["pancake"], hour=15, condition=None, stats=NO_STATS,
                           top_n=2, candidate_order=order)
    assert out[0]["id"] == "coffee_cold"
    assert out[0]["reason"] == "table pe drink nahi — offer karo"


# ── India-aware course-gap scan ──────────────────────────────────────────────

def test_bucketing_indian_items():
    assert bucket_of("Breads", "Butter Naan") == "bread"
    assert bucket_of("Beverages", "Sweet Lassi") == "beverage_cold"
    assert bucket_of("Accompaniments", "Boondi Raita") == "raita"
    assert bucket_of("Main Course", "Paneer Butter Masala") == "main"


def test_course_gaps_curry_wants_bread_drink_raita():
    gaps = course_gaps({"main"})
    assert gaps[0] == "beverage"            # drink first (highest margin)
    assert "bread_rice" in gaps and "raita" in gaps and "dessert" in gaps


def test_bread_gap_boosts_naan_for_a_curry():
    # Cart = a gravy main; among real pairings the bread should surface with the captain reason.
    order = {"naan": 0, "dessert": 1}
    out = rank_cart_upsell(MENU, ["curry"], hour=20, condition=None, stats=NO_STATS,
                           top_n=2, candidate_order=order)
    naan = next(s for s in out if s["id"] == "naan")
    assert naan["reason"] == "roti/rice ke bina adhura"


def test_drink_injected_when_cart_has_no_beverage():
    # Buying-pattern candidates are only bread — but a curry with no drink is money left on
    # the counter, so Sling injects a best-fit beverage even though it's not a top pairing.
    order = {"naan": 0}
    out = rank_cart_upsell(MENU, ["curry"], hour=13, condition=None, stats=NO_STATS,
                           top_n=3, candidate_order=order)
    bevs = {"coffee_hot", "coffee_cold", "lassi"}
    injected = [s for s in out if s["id"] in bevs]
    assert injected, "a beverage should be injected for the drink gap"
    assert injected[0]["reason"] == "table pe drink nahi — offer karo"


def test_fullmenu_penalises_second_main():
    # Cart already has a main → a heavy main must not be pushed as an add-on (no candidate_order).
    cart_with_main = MENU + [{"id": "pizza", "name": "Margherita", "price": 300,
                              "category": "Pizza", "margin": 200, "velocity": 10}]
    out = rank_cart_upsell(cart_with_main, ["pizza"], hour=21, condition=None, stats=NO_STATS, top_n=5)
    # soup is bucket 'main'(continental) — should rank below the beverages/dessert, not on top.
    assert out[0]["id"] != "soup"
