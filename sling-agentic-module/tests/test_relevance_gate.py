"""Part B (2026-06-03) — multiplicative RELEVANCE GATE + cuisine matching.

Relevance must GATE quality, not merely add to it. A high-quality but
IRRELEVANT doc (North Indian for an "italian/pizza" ask) must be demoted
below a relevant-but-moderate doc.

Critical no-regression property: a VAGUE / VALUE / PREMIUM query with no
food/cuisine/dish intent → has_food_intent False → relevance factor 1.0 →
the gate is a no-op (quality + vibe decide exactly as before).
"""
from src.services.finder.scoring import _relevance_factor, score_one, REL_GATE_FLOOR
from src.models.finder import StructuredQuery


def _q(**kw):
    return StructuredQuery(raw=kw.pop("raw", "x"), **kw)


def _doc(cuisines=None, dishes=None, specialty=None, **extra):
    """Minimal doc shaped like the real scorer expects (cuisines top-level,
    enrichment fields under attributes.*)."""
    attrs = {
        "signature_dishes": dishes or [],
        "specialty_cuisine": specialty,
        "enrichment": {"confidence": 0.8},
    }
    attrs.update(extra.pop("attributes", {}))
    d = {
        "finderSlug": "x", "name": "x", "area": "Bandra", "priceBand": "mid",
        "cuisines": cuisines or [], "geo": {},
        "attributes": attrs,
        "sources": {"google": {"rating": 4.2, "reviewCount": 200}},
    }
    d.update(extra)
    return d


# ── _relevance_factor unit tests ──────────────────────────────────────────

def test_vague_query_no_gate():
    # no food/cuisine intent → relevance 1.0 (quality decides, no regression)
    assert _relevance_factor(_doc(cuisines=["North Indian restaurant"]), _q()) == 1.0


def test_value_query_no_gate():
    # paisa-vasool / value intent with NO cuisine or dish token → no gate
    assert _relevance_factor(_doc(cuisines=["North Indian restaurant"]),
                             _q(value_intent=True)) == 1.0


def test_premium_query_no_gate():
    # premium/fine-dining price intent, NO cuisine/dish token → no gate
    assert _relevance_factor(_doc(cuisines=["North Indian restaurant"]),
                             _q(price_intent="premium")) == 1.0


def test_cuisine_match_full():
    q = _q(cuisine_tokens=["italian"])
    assert _relevance_factor(_doc(cuisines=["Italian restaurant"]), q) == 1.0   # doc cuisine matches
    assert _relevance_factor(_doc(cuisines=["Pizza restaurant"]), _q(cuisine_tokens=["pizza"])) == 1.0


def test_dish_match_full():
    assert _relevance_factor(_doc(dishes=["pizza", "pasta"]),
                             _q(signature_dish_tokens=["pizza"])) == 1.0


def test_specialty_match_full():
    q = _q(specialty_cuisine_token="malvani")
    assert _relevance_factor(_doc(cuisines=["Seafood restaurant"], specialty="malvani"), q) == 1.0


def test_non_match_demoted():
    # query wants italian/pizza, doc is north indian with no pizza/pasta → demoted to the floor
    q = _q(cuisine_tokens=["italian"], signature_dish_tokens=["pizza", "pasta"])
    rf = _relevance_factor(_doc(cuisines=["North Indian restaurant"], dishes=["chole", "chaap"]), q)
    assert rf <= 0.4 and rf >= 0.3     # REL_GATE_FLOOR ~0.35
    assert rf == REL_GATE_FLOOR


# ── score_one integration: the gate flips an ordering ─────────────────────

def test_score_one_gate_demotes_irrelevant_highquality():
    # a high-quality NORTH INDIAN doc vs a moderate ITALIAN doc, query = italian
    # the italian one must win because the NI one is gated down
    q = _q(cuisine_tokens=["italian"], signature_dish_tokens=["pizza", "pasta"])
    ni = _doc(cuisines=["North Indian restaurant"], dishes=["chole"])
    ni["attributes"]["genuine_love"] = 0.9   # high quality
    ni["sources"] = {"google": {"rating": 4.8, "reviewCount": 3000}}
    it = _doc(cuisines=["Italian restaurant", "Pizza restaurant"], dishes=["pizza", "pasta"])
    it["attributes"]["genuine_love"] = 0.5   # moderate quality
    it["sources"] = {"google": {"rating": 4.3, "reviewCount": 800}}
    s_ni = score_one(ni, q)["score"]
    s_it = score_one(it, q)["score"]
    assert s_it > s_ni, f"italian {s_it} should beat gated north-indian {s_ni}"


def test_score_one_exposes_relevance_factor():
    q = _q(cuisine_tokens=["italian"])
    out = score_one(_doc(cuisines=["North Indian restaurant"]), q)
    assert out["relevance_factor"] == REL_GATE_FLOOR
    assert out["breakdown"]["relevance_factor"] == REL_GATE_FLOOR
    # a matching doc → 1.0
    out2 = score_one(_doc(cuisines=["Italian restaurant"]), q)
    assert out2["relevance_factor"] == 1.0


def test_score_one_vague_query_relevance_one():
    # vague query → relevance_factor 1.0 → unchanged composite
    q = _q()
    out = score_one(_doc(cuisines=["North Indian restaurant"]), q)
    assert out["relevance_factor"] == 1.0
