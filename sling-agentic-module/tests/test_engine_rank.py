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
