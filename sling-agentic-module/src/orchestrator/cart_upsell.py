"""
Context-aware cart upsell — Sling's "waiter's ear" brain.

Given the current cart, rank the WHOLE menu for what to upsell, blending:
  • margin        — recipe-cost-derived profit (high margin → push)
  • slow-mover    — low 14-day velocity (move dead stock)
  • converts      — historical accept-rate for this item (relearning loop)
  • time-of-day   — is this category right for the hour? (coffee at 9am, dessert at 9pm)
  • weather        — hot day → cold drinks/ice cream; cold/rain → chai/soup
  • basket-pair   — does it complement what's already in the cart? (main → beverage/dessert)

`rank_cart_upsell` is a PURE function over already-fetched docs so it is unit-testable;
`compute_cart_upsell` is the thin async shell that fetches menu / costs / velocity / weather.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone

from src.orchestrator.menu_doctor import _get_recipe_costs
from src.orchestrator.upsell_learning import get_upsell_stats
from src.services.external_context import get_weather
from src.tools.owner_tools import _get_db, _parse_rid

IST = timezone(timedelta(hours=5, minutes=30))

# ── category bucketing (India-aware) ─────────────────────────────────────────
# Menu categories are freeform ("Hot Coffee", "Sundaes & Desserts", "Sizzlers",
# "Breads", "Biryani", …). We bucket by keyword on category+name. Order matters —
# first match wins — so specific Indian buckets (bread/rice/raita/dessert/starter)
# are checked before the broad "main".
_BUCKET_KEYWORDS = [
    ("beverage_cold", ("cold coffee", "iced", "cold drink", "shake", "smoothie", "juice",
                        "soda", "lemonade", "mojito", "cooler", "frappe", "cold brew",
                        "lassi", "chaas", "buttermilk", "masala soda", "mocktail", "thums",
                        "coke", "pepsi", "sprite", "falooda", "jaljeera")),
    ("beverage_hot", ("hot coffee", "cappuccino", "latte", "espresso", "americano", "flat white",
                      "tea", "chai", "hot chocolate", "filter coffee")),
    ("bread", ("roti", "naan", "paratha", "kulcha", "chapati", "chapatti", "laccha", "rumali",
               "phulka", "bread basket", "garlic bread", "tandoori roti", "missi")),
    ("rice", ("biryani", "pulao", "pulav", "fried rice", "jeera rice", "steamed rice",
              "rice", "khichdi", "pilaf")),
    ("raita", ("raita", "boondi", "dahi", "curd")),
    ("dessert", ("dessert", "sundae", "ice cream", "cake", "brownie", "pastry", "pastries",
                 "waffle", "sweet", "cookie", "cheesecake", "gulab jamun", "rasmalai",
                 "kulfi", "halwa", "jalebi", "phirni", "kheer", "rabri", "malai")),
    ("starter", ("starter", "papad", "papadum", "poppadom", "tikka", "kebab", "kabab",
                 "tandoori", "pakora", "samosa", "spring roll", "chaat", "fries", "nachos",
                 "wings", "finger", "bites", "appetiz", "soup", "salad", "tikki", "cutlet")),
    ("breakfast", ("breakfast", "egg", "omelette", "benedict", "toast", "cereal", "poha",
                   "upma", "idli", "dosa", "pancake")),
    ("main", ("main", "sizzler", "pizza", "pasta", "burger", "sandwich", "noodle", "curry",
              "gravy", "sabzi", "dal", "paneer", "chicken", "mutton", "fish", "prawn",
              "thali", "continental", "bowl", "wrap", "roll", "masala", "butter", "korma",
              "kadai", "handi", "makhani")),
]


# Match keywords as WHOLE WORDS — naive substring matching misfires badly
# ("platter" contains "latte", "veggie" contains "egg", "sprite"/"spritzer" etc.).
_BUCKET_PATTERNS = [
    (b, re.compile(r"\b(?:" + "|".join(re.escape(k) for k in kws) + r")\b"))
    for b, kws in _BUCKET_KEYWORDS
]


def bucket_of(category: str, name: str) -> str:
    hay = f"{category or ''} {name or ''}".lower()
    for b, pat in _BUCKET_PATTERNS:
        if pat.search(hay):
            return b
    return "other"


# ── captain's "what's missing" scan (India-aware) ────────────────────────────
# A gravy with no bread/rice is incomplete; a table with no drink is money left on
# the counter; spicy/biryani wants raita; a finished meal wants meetha. Gaps are
# returned in push-priority order (drink first — highest margin & earliest ask).
_FOOD_BUCKETS = {"main", "starter", "bread", "rice", "breakfast"}
_BEV_BUCKETS = {"beverage_cold", "beverage_hot"}


def course_gaps(cart_buckets: set[str]) -> list[str]:
    has_food = bool(cart_buckets & _FOOD_BUCKETS)
    gaps = []
    if has_food and not (cart_buckets & _BEV_BUCKETS):
        gaps.append("beverage")                                  # drink first — 70-80% margin on chai/coffee
    if "main" in cart_buckets and not (cart_buckets & {"bread", "rice"}):
        gaps.append("bread_rice")                                # a gravy without roti/rice is adhura
    if (cart_buckets & {"main", "rice"}) and "raita" not in cart_buckets:
        gaps.append("raita")                                     # spicy/biryani → raita se rahat
    if has_food and "dessert" not in cart_buckets:
        gaps.append("dessert")                                   # meetha — the after-meal ask
    return gaps


# Which open gap a candidate's bucket fills.
_BUCKET_FILLS = {
    "beverage_cold": "beverage", "beverage_hot": "beverage",
    "bread": "bread_rice", "rice": "bread_rice",
    "raita": "raita", "dessert": "dessert",
}
_GAP_REASON = {
    "beverage": "table pe drink nahi — offer karo",
    "bread_rice": "roti/rice ke bina adhura",
    "raita": "spicy hai — raita se rahat",
    "dessert": "meetha ho jaaye?",
}


def _time_fit(bucket: str, hour: int) -> float:
    """0..1 — is this bucket appropriate for the hour?"""
    if 6 <= hour < 11:      # morning
        return {"beverage_hot": 1.0, "breakfast": 1.0, "beverage_cold": 0.5, "dessert": 0.4}.get(bucket, 0.35)
    if 11 <= hour < 16:     # lunch
        return {"main": 1.0, "beverage_cold": 0.8, "snack": 0.7, "dessert": 0.6, "beverage_hot": 0.5}.get(bucket, 0.4)
    if 16 <= hour < 20:     # evening / tea-time
        return {"beverage_hot": 0.9, "snack": 0.9, "beverage_cold": 0.8, "dessert": 0.8, "main": 0.5}.get(bucket, 0.4)
    if 20 <= hour < 24:     # dinner / night
        return {"main": 1.0, "dessert": 0.9, "beverage_cold": 0.6, "snack": 0.6}.get(bucket, 0.4)
    return 0.3              # late night / pre-dawn — nothing is a strong fit


def _weather_fit(bucket: str, condition: str | None) -> float:
    """0..1 — neutral 0.5 when weather is unknown so it never penalises."""
    if not condition:
        return 0.5
    if condition == "hot":
        return {"beverage_cold": 1.0, "dessert": 0.9, "snack": 0.5, "beverage_hot": 0.15}.get(bucket, 0.5)
    if condition in ("cold", "rain"):
        return {"beverage_hot": 1.0, "snack": 0.8, "main": 0.7, "beverage_cold": 0.2, "dessert": 0.4}.get(bucket, 0.5)
    return 0.5


# Which candidate buckets complement what's already in the cart (India-aware).
_COMPLEMENT = {
    "main": {"beverage_cold", "beverage_hot", "dessert", "starter", "bread", "rice", "raita"},
    "breakfast": {"beverage_hot", "beverage_cold", "dessert"},
    "beverage_hot": {"dessert", "starter"},
    "beverage_cold": {"dessert", "starter"},
    "starter": {"beverage_cold", "beverage_hot", "main"},
    "bread": {"main", "raita"},
    "rice": {"main", "raita"},
    "raita": {"main", "rice"},
    "dessert": {"beverage_hot"},
}


def _pair_fit(cand_bucket: str, cart_buckets: set[str]) -> float:
    """0..1 — complements the basket? penalise pure redundancy."""
    if not cart_buckets:
        return 0.5
    if any(cand_bucket in _COMPLEMENT.get(cb, set()) for cb in cart_buckets):
        return 1.0
    if cand_bucket in cart_buckets and len(cart_buckets) == 1:
        return 0.25   # same as the only thing in cart → redundant
    return 0.5


def _bev_fit(cand_bucket: str, cart_buckets: set[str]) -> float:
    """
    Which DRINK suits the food. Hot coffee/tea pairs with breakfast & dessert — NOT with a
    savory main (nobody takes cappuccino with pizza/pasta/biryani). Cold drinks pair with
    almost everything. Non-beverage candidates are neutral.
    """
    if cand_bucket not in _BEV_BUCKETS:
        return 0.5
    savory_main = bool(cart_buckets & {"main", "starter", "rice"})
    sweet_ctx = bool(cart_buckets & {"breakfast", "dessert"})
    if not (savory_main or sweet_ctx):
        return 0.5        # no food context → let time/weather pick the drink
    if cand_bucket == "beverage_hot":
        if savory_main:
            return 0.12   # any savory main in the cart → cappuccino/tea is odd (pizza, pasta…)
        return 1.0        # pure breakfast / dessert context → coffee is perfect
    return 0.9            # cold drink — safe with savory or sweet


def rank_cart_upsell(candidates, cart_ids, hour, condition, stats, top_n=2, candidate_order=None):
    """
    Pure ranking. `candidates`: [{id,name,price,category,margin,velocity}].

    Two modes:
      • candidate_order given (id -> 0-based rank from real co-occurrence): BUYING PATTERN
        is primary. We only rank items that are actually bought with this cart, and context
        (time / weather / margin) is a secondary tie-breaker. This never invents an item
        nobody pairs with the cart.
      • candidate_order None: full-menu fallback (new venue, no order history). Context ranks,
        but a heavy main is hard-penalised when the cart already has a main, so we never push
        "a second main" as an add-on.
    """
    cart_set = {str(c) for c in (cart_ids or [])}
    cart_buckets = {bucket_of(c.get("category", ""), c.get("name", ""))
                    for c in candidates if str(c["id"]) in cart_set}
    has_main_in_cart = "main" in cart_buckets
    gaps = course_gaps(cart_buckets)
    gap_rank = {g: i for i, g in enumerate(gaps)}      # 0 = top-priority open gap
    use_pattern = bool(candidate_order)

    def bk(c):
        return bucket_of(c.get("category", ""), c.get("name", ""))

    if use_pattern:
        pool = [c for c in candidates
                if str(c["id"]) in candidate_order and str(c["id"]) not in cart_set and c.get("price", 0) > 0]
        n = max(1, len(candidate_order))
    else:
        pool = [c for c in candidates if str(c["id"]) not in cart_set and c.get("price", 0) > 0]
        n = 1

    # Captain's "koi drink?" — a drink is ALWAYS a safe ask, so if the cart has no beverage
    # and none of the buying-pattern candidates is one, inject the best-fit drink anyway.
    injected = set()
    if use_pattern and "beverage" in gap_rank and not any(bk(c) in _BEV_BUCKETS for c in pool):
        bevs = [c for c in candidates
                if str(c["id"]) not in cart_set and bk(c) in _BEV_BUCKETS and c.get("price", 0) > 0]
        if bevs:
            # cart-fit dominates — a savory cart should get a cold drink, not hot coffee
            best = max(bevs, key=lambda c: 2 * _bev_fit(bk(c), cart_buckets)
                       + _time_fit(bk(c), hour) + _weather_fit(bk(c), condition))
            pool.append(best)
            injected.add(str(best["id"]))

    if not pool:
        return []
    max_m = max((c.get("margin", 0) for c in pool), default=0) or 1
    max_v = max((c.get("velocity", 0) for c in pool), default=0) or 1

    scored = []
    for c in pool:
        cid = str(c["id"])
        b = bk(c)
        margin_n = max(0.0, c.get("margin", 0)) / max_m
        slow_n = 1 - (c.get("velocity", 0) / max_v)
        rate = stats.get(c["id"], {}).get("rate", 0.5)
        time_n = _time_fit(b, hour)
        wx_n = _weather_fit(b, condition)
        bev_n = _bev_fit(b, cart_buckets)                    # right drink for the food (cold vs hot)
        context = 0.30 * time_n + 0.24 * wx_n + 0.24 * margin_n + 0.12 * slow_n + 0.10 * rate

        # Course-gap fill: does this complete the order? top gap = strongest.
        fills = _BUCKET_FILLS.get(b)
        gap_n, gap_reason = 0.0, ""
        if fills and fills in gap_rank:
            gap_n = max(0.4, 1.0 - 0.25 * gap_rank[fills])   # 1.0, .75, .5, .4…
            gap_reason = _GAP_REASON.get(fills, "")

        if use_pattern:
            # Injected drinks aren't from co-occurrence → neutral buying-pattern weight.
            pair_rank = 0.5 if cid in injected else (n - candidate_order[cid]) / n
            score = 0.38 * pair_rank + 0.26 * gap_n + 0.22 * bev_n + 0.14 * context
            top_pattern = (cid not in injected) and pair_rank >= (n - 0.5) / n
        else:
            pair_n = _pair_fit(b, cart_buckets)
            score = 0.24 * pair_n + 0.26 * gap_n + 0.18 * bev_n + 0.14 * time_n + 0.12 * wx_n + 0.06 * margin_n
            if b == "main" and has_main_in_cart:
                score *= 0.35                              # don't push a second main as an add-on
            top_pattern = False

        # Reason priority: filling a real Indian course-gap is the most captain-like.
        wx_reason = ("garmi mein thanda" if condition == "hot"
                     else "thand/baarish — garam chalega" if condition in ("cold", "rain") else "")
        if gap_reason:
            reason = gap_reason
        elif top_pattern:
            reason = "aksar saath jaata hai"
        else:
            factors = {
                "weather": (wx_n if condition else 0.0, wx_reason),
                "time": (time_n, "abhi ke time pe chalta hai"),
                "margin": (margin_n, "margin acha"),
                "pattern": (0.55 if use_pattern else 0.0, "iske saath jamega"),
            }
            key = max(factors, key=lambda k: factors[k][0])
            reason = factors[key][1] or "iske saath jamega"
        scored.append({"id": c["id"], "name": c["name"], "price": c["price"],
                       "score": round(score, 3), "reason": reason})
    scored.sort(key=lambda x: x["score"], reverse=True)
    return scored[:top_n]


async def compute_cart_upsell(restaurant_id: str, cart_item_ids: list[str],
                              hour: int | None = None, candidate_ids: list[str] | None = None,
                              top_n: int = 2) -> dict:
    db = _get_db()
    if db is None:
        return {"suggestions": []}
    rid = _parse_rid(restaurant_id)
    items = await db["menuitems"].find(
        {"restaurantId": rid, "isAvailable": {"$ne": False}},
        {"name": 1, "price": 1, "category": 1},
    ).to_list(length=2000)
    if not items:
        return {"suggestions": []}

    try:
        cost_map = await _get_recipe_costs(restaurant_id)
    except Exception:
        cost_map = {}
    since = datetime.now(timezone.utc) - timedelta(days=14)
    vel_rows = await db["orders"].aggregate([
        {"$match": {"restaurantId": rid, "createdAt": {"$gte": since}}},
        {"$unwind": "$items"},
        {"$group": {"_id": "$items.menuItemId", "n": {"$sum": 1}}},
    ]).to_list(length=5000)
    vel = {str(r["_id"]): r["n"] for r in vel_rows if r.get("_id") is not None}

    candidates = []
    for it in items:
        iid = str(it["_id"])
        price = it.get("price", 0) or 0
        cost = cost_map.get(iid, 0) or 0
        candidates.append({
            "id": iid, "name": it.get("name", "?"), "price": price,
            "category": it.get("category", ""),
            "margin": max(0.0, price - cost), "velocity": vel.get(iid, 0),
        })

    stats = await get_upsell_stats(restaurant_id)
    weather = await get_weather(restaurant_id)
    condition = (weather or {}).get("condition")
    if hour is None:
        hour = datetime.now(IST).hour

    # Buying-pattern candidates (co-occurrence) come from the client, in priority order.
    order = None
    if candidate_ids:
        order = {str(cid): i for i, cid in enumerate(candidate_ids)}

    suggestions = rank_cart_upsell(candidates, cart_item_ids, hour, condition, stats,
                                   top_n=top_n, candidate_order=order)
    return {
        "suggestions": suggestions,
        "context": {"hour": hour, "weather": condition,
                    "temp_c": (weather or {}).get("temp_c")},
    }
