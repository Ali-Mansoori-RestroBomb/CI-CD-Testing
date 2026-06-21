from src.services.finder.engine.rank import relevant, rank, vibe_score, score_one
from src.services.finder.engine.types import Candidate, Intent

def _c(name, cuisines, dist, **extra):
    doc = {"name": name, "slug": name.lower(), "cuisines": cuisines, "geo": {}}
    doc.update(extra)
    return Candidate(doc=doc, distance_km=dist)

HEALTH = _c("Heena's", ["Health food restaurant"], 1.3)
BAR = _c("BangTan", ["Lounge bar", "Pub"], 0.5, attributes={"ambience": ["lively", "loud"]})
COZY = _c("Cozy Cafe", ["Cafe"], 2.0, attributes={"ambience": ["cozy", "quiet", "romantic"]})

def test_cuisine_gate_drops_offcategory():
    intent = Intent(categories=["health food"])
    assert relevant(HEALTH, intent) is True
    assert relevant(BAR, intent) is False        # bar is not health food

def test_vibe_is_ranked_not_gated():
    # vibe no longer hard-gates (tags are sparse) — both pass, but the cozy place
    # scores higher for a cozy intent, so it ranks first.
    intent = Intent(mood=["cozy", "romantic"])
    assert relevant(COZY, intent) is True and relevant(BAR, intent) is True
    assert vibe_score(COZY.doc, intent) > vibe_score(BAR.doc, intent)
    r = rank([BAR, COZY], intent, shown=set())
    assert r.pick["name"] == "Cozy Cafe"         # cozy match outranks the closer bar

def test_vibe_score_matches_ambience_occasion_audience():
    doc = {"attributes": {"ambience": ["cozy", "romantic"], "audience": ["couples"],
                          "indian_occasions": ["first_date"]}}
    full = Intent(ambience=["cozy", "romantic"], audience=["couples"], occasion="first_date")
    assert vibe_score(doc, full) == 1.0          # every expressed dimension matches
    none = Intent(ambience=["lively"], occasion="office_lunch")
    assert vibe_score(doc, none) == 0.0

def test_pure_discovery_passes_any_eatery():
    intent = Intent()                            # "surprise me"
    assert relevant(HEALTH, intent) and relevant(BAR, intent)

def test_rank_picks_nearest_relevant_and_excludes_shown():
    intent = Intent(categories=["health food"])
    PRO = _c("Pro Diet", ["Health food restaurant"], 2.3)
    r = rank([BAR, PRO, HEALTH], intent, shown=set())
    assert r.pick["name"] == "Heena's"           # nearest relevant; bar dropped
    r2 = rank([BAR, PRO, HEALTH], intent, shown={"heena's"})
    assert r2.pick["name"] == "Pro Diet"         # exclude-shown walks to next

def test_rank_no_match_when_nothing_relevant():
    r = rank([BAR], Intent(categories=["health food"]), shown=set())
    assert r.no_match is True and r.pick is None

def test_rank_stamps_distance_km_onto_pick_and_alternatives():
    """distanceKm must be present on the returned pick doc and each alternative doc."""
    near = _c("Near Place", ["Health food restaurant"], 0.8)
    far  = _c("Far Place",  ["Health food restaurant"], 3.2)
    intent = Intent(categories=["health food"])
    r = rank([far, near], intent, shown=set())
    assert r.pick is not None
    assert r.pick["name"] == "Near Place"
    assert r.pick["distanceKm"] == 0.8
    assert len(r.alternatives) == 1
    assert r.alternatives[0]["distanceKm"] == 3.2


# ── dish precision + venue-vs-occasion guards ──────────────────────────────

def test_dish_match_outranks_nearer_same_bucket():
    # 'pav bhaji' grounds to broad street-food buckets; the place that actually LISTS pav
    # bhaji as a signature dish beats the closer bhelpuri house that only shares the bucket.
    intent = Intent(categories=["street food", "snack bar"], dish_terms=["pav bhaji"])
    near = _c("Bhelpuri House", ["Snack bar"], 0.1, attributes={"signature_dishes": ["bhelpuri", "panipuri"]})
    far  = _c("Sai Pavbhaji", ["Restaurant"], 0.8, attributes={"signature_dishes": ["pav bhaji", "vada pav"]})
    assert rank([near, far], intent, set()).pick["name"] == "Sai Pavbhaji"

def test_dessert_only_is_not_a_meal_hero():
    cake = _c("The Cake Gallery", ["Cake shop", "Dessert shop"], 0.1, rating=4.7)
    rest = _c("Real Restaurant", ["Restaurant"], 0.5, rating=4.0)
    assert rank([cake, rest], Intent(), set()).pick["name"] == "Real Restaurant"

def test_dessert_hero_ok_when_dessert_is_asked():
    cake = _c("The Cake Gallery", ["Cake shop"], 0.3, rating=4.7, attributes={"signature_dishes": ["cake"]})
    rest = _c("Real Restaurant", ["Restaurant"], 0.1, rating=4.0)
    intent = Intent(categories=["dessert shop"], dish_terms=["cake"])
    assert rank([cake, rest], intent, set()).pick["name"] == "The Cake Gallery"

def test_snack_stall_is_not_a_date_hero():
    intent = Intent(occasion="first_date", ambience=["cozy", "romantic"], audience=["couples"])
    stall = _c("Jai Ambe Bhelpuri House", ["Snack bar", "Fast food restaurant"], 0.1, rating=4.3)
    fine  = _c("Malinis Fine Dine", ["Fine dining restaurant"], 0.9, rating=4.0)
    assert rank([stall, fine], intent, set()).pick["name"] == "Malinis Fine Dine"

def test_name_signal_catches_mislabeled_sweet_shop_for_a_date():
    # Google tags this sweet shop a plain 'Restaurant'; the NAME is the venue-type backstop.
    intent = Intent(occasion="first_date", ambience=["romantic"], audience=["couples"])
    sweet = _c("Thanjimaharaj Jain Sweet & Farshan", ["Restaurant"], 0.1, rating=4.6)
    fine  = _c("Malinis Fine Dine", ["Fine dining restaurant"], 0.9, rating=4.0)
    assert rank([sweet, fine], intent, set()).pick["name"] == "Malinis Fine Dine"

def test_dish_match_exempts_a_quick_venue():
    # A snacks corner that genuinely serves the asked dish stays eligible (guard skips it).
    intent = Intent(dish_terms=["pav bhaji"])
    snacks = _c("Sai Darbar Snacks Corner", ["Restaurant"], 0.1, attributes={"signature_dishes": ["pav bhaji"]})
    assert rank([snacks], intent, set()).pick["name"] == "Sai Darbar Snacks Corner"

def test_dish_score_matches_cuisine_style_term():
    from src.services.finder.engine.rank import _dish_score
    intent = Intent(dish_terms=["korean"])
    korean = {"cuisines": ["Fast food restaurant", "Korean restaurant"], "attributes": {}}
    other = {"cuisines": ["Asian restaurant"], "attributes": {"signature_dishes": ["sushi"]}}
    assert _dish_score(korean, intent) == 1.0       # 'korean' IS its cuisine -> specialist
    assert _dish_score(other, intent) == 0.0

def test_nonveg_gate_helpers():
    from src.services.finder.engine.retrieve import _nonveg_intent, _veg_only
    assert _nonveg_intent(Intent(dish_terms=["kolhapuri mutton"])) is True
    assert _nonveg_intent(Intent(dish_terms=["paneer tikka"])) is False        # tikka is not meat
    assert _nonveg_intent(Intent(categories=["non vegetarian restaurant"])) is True
    # all-veg signature dishes -> veg-only even with no explicit veg tag (Google region tag)
    veg = {"cuisines": ["South Indian restaurant"], "attributes": {"signature_dishes": ["dosa", "idli", "pav bhaji"]}}
    assert _veg_only(veg) is True
    nonveg = {"cuisines": ["Non Vegetarian Restaurant"], "attributes": {"signature_dishes": ["mutton"]}}
    assert _veg_only(nonveg) is False
    assert _veg_only({"cuisines": ["Vegetarian restaurant"], "attributes": {}}) is True

def test_veg_diner_drops_meat_dish_joint_keeps_mixed():
    from src.services.finder.engine.retrieve import _diet_blocks
    veg = ["pure_veg"]
    # wings/fried-chicken joint tagged only 'Fast food restaurant' -> blocked for a veg diner
    burger = {"cuisines": ["Fast food restaurant"], "attributes": {"signature_dishes": ["wings", "fried chicken", "burgers"]}}
    assert _diet_blocks(burger, veg) is True
    # a North Indian place with paneer/dal alongside butter chicken -> kept (veg can eat)
    mixed = {"cuisines": ["North Indian restaurant"], "attributes": {"signature_dishes": ["butter chicken", "dal makhani", "paneer"]}}
    assert _diet_blocks(mixed, veg) is False
    assert _diet_blocks({"cuisines": ["Vegetarian restaurant"], "attributes": {}}, veg) is False
    assert _diet_blocks(burger, []) is False             # non-veg diner -> never blocked
