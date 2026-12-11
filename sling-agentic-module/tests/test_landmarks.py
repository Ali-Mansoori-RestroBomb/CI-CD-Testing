"""Landmark gazetteer + resolution — the foundation of landmark-aware search."""
from src.services.finder.landmarks import (
    detect_landmark_intent, resolve_landmark, nearest_of_category,
    strip_landmark_phrase, haversine_km, plan_landmark_turn,
)

# Mira Road East (the user's reported location).
MIRA = (19.28, 72.87)


def _u(c): return {"role": "user", "content": c}
def _a(c): return {"role": "assistant", "content": c}


def test_category_beach_intent():
    i = detect_landmark_intent("Want to drink beer near beach")
    assert i and i["kind"] == "category" and i["category"] == "beach"


def test_named_beach_wins_over_category():
    i = detect_landmark_intent("beer near juhu beach")
    assert i and i["kind"] == "named" and i["entry"]["name"] == "Juhu Beach"


def test_near_me_is_not_a_landmark():
    assert detect_landmark_intent("best biryani near me") is None
    assert detect_landmark_intent("cheap eats nearby") is None


def test_plain_area_query_is_not_a_landmark():
    # "in bandra" is an area, not a 'near <landmark>' clause.
    assert detect_landmark_intent("biryani in bandra") is None


def test_mall_named_and_category():
    named = detect_landmark_intent("cafe near phoenix mall")
    assert named and named["kind"] == "named" and "Phoenix" in named["entry"]["name"]
    cat = detect_landmark_intent("coffee near a mall")
    assert cat and cat["kind"] == "category" and cat["category"] == "mall"


def test_airport_and_temple_and_station():
    assert detect_landmark_intent("bar near the airport")["entry"]["category"] == "airport"
    assert detect_landmark_intent("sweets near siddhivinayak")["entry"]["name"] == "Siddhivinayak Temple"
    assert detect_landmark_intent("snacks near dadar station")["entry"]["name"] == "Dadar Station"


def test_nearest_beaches_to_mira_road():
    near = nearest_of_category("beach", *MIRA, k=4)
    names = [e["name"] for e in near]
    # Gorai is the closest beach to Mira Road; Uttan is in the near set.
    assert names[0] == "Gorai Beach"
    assert "Uttan Beach" in names
    # Juhu is ~22km south — NOT among the two nearest.
    assert "Juhu Beach" not in names[:2]


def test_ambiguous_name_resolves_to_nearest():
    # "phoenix" → Kurla (north) vs Lower Parel (south); from Mira Road the
    # northern Kurla branch is nearer.
    e = resolve_landmark("near phoenix", *MIRA)
    assert e["name"] == "Phoenix Marketcity Kurla"


def test_strip_landmark_phrase_keeps_food_intent():
    assert strip_landmark_phrase("Want to drink beer near beach") == "Want to drink beer"
    assert strip_landmark_phrase("cozy cafe near carter road") == "cozy cafe"


def test_haversine_sanity():
    # Mira Road → Gorai beach is roughly 9-12 km.
    d = haversine_km(*MIRA, 19.24, 72.78)
    assert 6 < d < 16


def test_nearest_without_location_returns_prominent():
    near = nearest_of_category("beach", None, None, k=3)
    assert len(near) == 3 and all(e["category"] == "beach" for e in near)


# ── plan_landmark_turn — the exact bug flow the user reported ────────────────

def test_flow_turn1_beach_no_location_falls_through():
    # "beer near beach" with no location yet → learn location first (return None;
    # the normal flow asks the area / 'near me').
    assert plan_landmark_turn("Want to drink beer near beach", [], None, None) is None


def test_flow_turn3_near_me_then_asks_which_beach_nearest():
    history = [_u("Want to drink beer near beach"), _a("Which area are you in?")]
    plan = plan_landmark_turn("near me", history, *MIRA)
    assert plan and plan["type"] == "ask" and plan["category"] == "beach"
    # nearest-first: Gorai leads, Juhu (far) is not offered first.
    assert plan["options"][0] == "Gorai Beach"
    assert "Uttan Beach" in plan["options"]


def test_flow_turn5_pick_beach_searches_with_original_food_intent():
    history = [
        _u("Want to drink beer near beach"),
        _a("Which area are you in?"),
        _u("near me"),
        _a("Which beach? Here are the closest to you:"),
    ]
    plan = plan_landmark_turn("near Gorai Beach", history, *MIRA)
    assert plan and plan["type"] == "search"
    assert plan["entry"]["name"] == "Gorai Beach"
    # food intent carried from turn 1 (the chip itself had no food words).
    assert "beer" in plan["query"].lower()


def test_does_not_reask_which_after_already_asking():
    # We already asked "Which beach?"; the user replies with something that's not
    # a beach pick → don't loop on the same question.
    history = [
        _u("beer near beach"), _a("Which area are you in?"),
        _u("near me"), _a("Which beach? Here are the closest to you:"),
    ]
    assert plan_landmark_turn("actually something cheap", history, *MIRA) is None


def test_named_landmark_searches_immediately():
    plan = plan_landmark_turn("bar near juhu beach", [], *MIRA)
    assert plan and plan["type"] == "search" and plan["entry"]["name"] == "Juhu Beach"
    assert "bar" in plan["query"].lower()


def test_which_area_clarifier_is_not_treated_as_a_which_landmark_ask():
    # The generic "Which area are you in?" must NOT block the pending-beach ask.
    history = [_u("rooftop near beach"), _a("Which area are you in?")]
    plan = plan_landmark_turn("near me", history, *MIRA)
    assert plan and plan["type"] == "ask" and plan["category"] == "beach"


def test_bare_beach_name_after_context_resolves_to_that_beach():
    # The reported bug: user typed bare "Juhu" and got a Gorai result. In a
    # beach context, "Juhu" must resolve to Juhu Beach, never reuse Gorai.
    history = [
        _u("Want to drink beer near beach"),
        _a("Which beach? Here are the closest to you:"),
        _u("near Gorai Beach"),
        _a("Couldn't find a good spot right by Gorai Beach. Want to try a nearby beach instead?"),
    ]
    plan = plan_landmark_turn("Juhu", history, *MIRA)
    assert plan and plan["type"] == "search"
    assert plan["entry"]["name"] == "Juhu Beach"
    assert "beer" in plan["query"].lower()


def test_bare_gorai_resolves_in_beach_context():
    history = [_u("beer near beach"), _a("Which beach? Here are the closest to you:")]
    plan = plan_landmark_turn("Gorai", history, *MIRA)
    assert plan and plan["type"] == "search" and plan["entry"]["name"] == "Gorai Beach"


def test_bare_juhu_without_landmark_context_is_not_hijacked():
    # No landmark context → bare "Juhu" is just an area; the landmark guard
    # stays out of the way (returns None → normal flow).
    assert plan_landmark_turn("Juhu", [], *MIRA) is None
    assert plan_landmark_turn("biryani in juhu", [], *MIRA) is None


# ── Sub-areas (granularity within big areas) ─────────────────────────────────

def test_subzone_search_resolves():
    assert plan_landmark_turn("cafe in bkc", [], *MIRA)["entry"]["name"] == "BKC"
    assert plan_landmark_turn("bar in lokhandwala", [], *MIRA)["entry"]["name"] == "Lokhandwala"
    assert plan_landmark_turn("coffee in hiranandani", [], *MIRA)["entry"]["name"] == "Hiranandani Gardens"
    assert plan_landmark_turn("brunch in kamala mills", [], *MIRA)["entry"]["name"] == "Kamala Mills"


def test_subzone_narrow_chip_bare_name_resolves():
    # tapping a "BKC" narrow-it chip after a big-area search → search BKC
    plan = plan_landmark_turn("BKC", [_u("good place in bandra")], *MIRA)
    assert plan and plan["type"] == "search" and plan["entry"]["name"] == "BKC"


def test_detect_big_area_for_narrow_chips():
    from src.services.finder.landmarks import detect_big_area
    assert detect_big_area("good place in bandra") == "bandra"
    assert detect_big_area("biryani in andheri") == "andheri"
    assert detect_big_area("cafe in bkc") is None              # already a sub-zone
    assert detect_big_area("biryani in mira road") is None     # not a big area


def test_subzones_for_bandra():
    from src.services.finder.landmarks import subzones_for
    names = [e["name"] for e in subzones_for("Bandra West")]
    assert "BKC" in names and "Pali Hill" in names
