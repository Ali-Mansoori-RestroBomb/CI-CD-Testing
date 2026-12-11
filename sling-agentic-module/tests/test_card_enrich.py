from src.models.finder import RestaurantOut


def test_restaurant_out_has_card_fields_with_defaults():
    r = RestaurantOut(slug="x", name="X", area="Bandra", cuisines=["North Indian"],
                      priceBand="mid")
    assert r.signatureDishes == []
    assert r.whyLine is None
    assert r.reason is None
    r2 = RestaurantOut(slug="y", name="Y", area="Bandra", cuisines=[], priceBand="mid",
                       signatureDishes=["Dal Makhani"], whyLine="known for Dal Makhani",
                       reason="cheaper")
    assert r2.signatureDishes == ["Dal Makhani"]
    assert r2.whyLine == "known for Dal Makhani"
    assert r2.reason == "cheaper"


from src.services.finder.card_enrich import why_line, diverse_alternates, _clean_cuisine, fair_slate


def _doc(slug, price="mid", rating=None, cuisines=None, dishes=None, ambience=None, area="Bandra"):
    return {
        "finderSlug": slug, "name": slug, "area": area, "priceBand": price,
        "cuisines": cuisines or [],
        "sources": {"google": {"rating": rating}},
        "attributes": {"signature_dishes": dishes or [], "ambience": ambience or []},
    }


def test_clean_cuisine_strips_generic_suffix():
    assert _clean_cuisine(["North Indian restaurant"]) == "North Indian"
    assert _clean_cuisine(["Restaurant", "Punjabi restaurant"]) == "Punjabi"
    assert _clean_cuisine([]) == "spot"


def test_why_line_prefers_dish_then_ambience_then_rating_then_price():
    assert why_line(_doc("a", rating=4.3, cuisines=["North Indian restaurant"],
                         dishes=["Dal Makhani"])) == "known for Dal Makhani, 4.3★ in Bandra"
    assert why_line(_doc("b", rating=4.1, cuisines=["Cafe"], ambience=["cozy"])) \
        == "cozy Cafe in Bandra, 4.1★"
    assert why_line(_doc("c", rating=4.0, cuisines=["Bar"])) == "Bar in Bandra, 4.0★"
    assert why_line(_doc("d", cuisines=["Pizza restaurant"])) == "Pizza in Bandra, mid-priced"


def test_why_line_never_asserts_missing_fields():
    line = why_line(_doc("e", cuisines=["Chinese restaurant"]))
    assert "★" not in line and "known for" not in line


def test_diverse_alternates_picks_differing_axes_and_tags_reason():
    hero = _doc("hero", price="mid", rating=4.2, cuisines=["North Indian restaurant"])
    cands = [
        _doc("cheap", price="value", rating=4.0, cuisines=["North Indian restaurant"]),
        _doc("posh", price="premium", rating=4.6, cuisines=["North Indian restaurant"]),
        _doc("thai", price="mid", rating=4.1, cuisines=["Thai restaurant"]),
        _doc("samey", price="mid", rating=4.1, cuisines=["North Indian restaurant"]),
    ]
    out = diverse_alternates(hero, cands, k=3)
    assert len(out) == 3
    reasons = [c["_alt_reason"] for c in out]
    assert reasons[0] == "cheaper"
    assert reasons[1] == "fancier"
    assert reasons[2] == "Thai"


def test_diverse_alternates_falls_back_to_rank_order_when_nothing_differs():
    hero = _doc("hero", price="mid", rating=4.2, cuisines=["North Indian restaurant"])
    cands = [_doc(f"same{i}", price="mid", rating=4.0, cuisines=["North Indian restaurant"])
             for i in range(3)]
    out = diverse_alternates(hero, cands, k=3)
    assert len(out) == 3
    assert all(c["_alt_reason"] == "also good" for c in out)


def test_diverse_alternates_handles_fewer_than_k():
    hero = _doc("hero")
    out = diverse_alternates(hero, [_doc("only", price="value")], k=3)
    assert len(out) == 1
    assert out[0]["_alt_reason"] == "cheaper"


def test_to_out_populates_dishes_why_and_reason():
    from src.services.finder.orchestrator import _to_out
    doc = {
        "finderSlug": "rasile", "name": "Rasile", "area": "Mira Road",
        "priceBand": "value", "perHeadInr": 400, "cuisines": ["North Indian restaurant"],
        "sources": {"google": {"rating": 4.3, "reviewCount": 210, "photoUrls": ["http://p"]}},
        "attributes": {"signature_dishes": ["Dal Makhani", "Kulcha", "Lassi", "Extra"]},
        "_alt_reason": "cheaper",
    }
    out = _to_out(doc)
    assert out.signatureDishes == ["Dal Makhani", "Kulcha", "Lassi"]  # capped at 3
    assert out.whyLine == "known for Dal Makhani, 4.3★ in Mira Road"
    assert out.reason == "cheaper"


def _c(slug, tier="mid", rating=4.0, gem=0.0, count=120, cuisines=None):
    return {"finderSlug": slug, "priceBand": tier, "cuisines": cuisines or ["Cafe"],
            "attributes": {"gem_signal": gem},
            "sources": {"google": {"rating": rating, "reviewCount": count}}}


def test_fair_slate_guarantees_a_gem():
    hero = _c("hero", rating=4.5)
    cands = [_c("ok1", rating=4.3), _c("ok2", rating=4.2),
             _c("gemmy", rating=4.4, gem=0.8, count=150)]  # the in-band gem
    slate = fair_slate(hero, cands, k=3)
    assert any(d["finderSlug"] == "gemmy" for d in slate)
    assert any(d.get("_alt_reason") == "a local gem" for d in slate)


def test_fair_slate_gem_must_be_in_band():
    hero = _c("hero", rating=4.5)
    # High gem_signal but 4000 reviews → NOT in the moderate band → not forced.
    cands = [_c("famous", rating=4.4, gem=0.9, count=4000), _c("ok", rating=4.2)]
    slate = fair_slate(hero, cands, k=2)
    assert not any(d.get("_alt_reason") == "a local gem" for d in slate)


def test_why_line_names_gem():
    doc = {"area": "Mira Road", "priceBand": "value", "cuisines": ["Ice cream shop"],
           "attributes": {"gem_signal": 0.75, "signature_dishes": ["kulfi falooda"]},
           "sources": {"google": {"rating": 4.6}}}
    line = why_line(doc)
    assert line.lower().startswith("a local gem")
    assert "kulfi falooda" in line


def test_why_line_unchanged_for_non_gem():
    doc = {"area": "Bandra", "priceBand": "mid", "cuisines": ["Cafe"],
           "attributes": {"gem_signal": 0.1, "signature_dishes": ["cold coffee"]},
           "sources": {"google": {"rating": 4.2}}}
    assert not why_line(doc).lower().startswith("a local gem")


def test_fair_slate_skips_forced_gem_when_hero_is_gem():
    """When the hero is itself an in-band gem, the slate must NOT stack a second
    forced gem — it falls back to diverse_alternates so a 'different angle' pick
    keeps its slot (I1 fix from the Stage C final review)."""
    hero = _c("hero-gem", rating=4.7, gem=0.8, count=150)  # hero IS a gem
    cands = [_c("cheaper1", tier="value", rating=4.2),
             _c("other-gem", rating=4.4, gem=0.9, count=140),
             _c("diff", cuisines=["Biryani"], rating=4.1)]
    slate = fair_slate(hero, cands, k=3)
    # No slot should be tagged "a local gem" — the guarantee is met by the hero.
    assert not any(d.get("_alt_reason") == "a local gem" for d in slate)


from src.services.finder.card_enrich import premium_spread_slate, _tier
from src.models.finder import StructuredQuery


def _pc(slug, tier4, rating=4.2, gem=0.0, count=120):
    # tier4 lives on attributes.price_tier (4-tier); priceBand mirrors 3-tier-ish
    pb = "premium" if tier4 in ("premium", "luxury") else tier4
    return {"finderSlug": slug, "priceBand": pb, "cuisines": ["Restaurant"],
            "attributes": {"price_tier": tier4, "gem_signal": gem},
            "sources": {"google": {"rating": rating, "reviewCount": count}}}


def test_tier_prefers_4tier_attribute():
    assert _tier(_pc("a", "luxury")) == 3
    assert _tier(_pc("b", "value")) == 0
    # falls back to top-level priceBand when no attribute price_tier
    assert _tier({"priceBand": "premium", "attributes": {}}) == 2


def test_spread_guarantees_cheaper_and_premium_when_no_price_intent():
    q = StructuredQuery(raw="fine dining in bandra", price_intent=None)
    hero = _pc("hero", "premium", rating=4.6)
    cands = [_pc("cheapish", "value", rating=4.3),
             _pc("luxe", "luxury", rating=4.4),
             _pc("midish", "mid", rating=4.2)]
    slate = premium_spread_slate(hero, cands, q, k=3)
    tiers = {_tier(d) for d in slate}
    assert any(t < _tier(hero) for t in tiers)   # a cheaper-tier angle present
    assert any(t >= 2 for t in tiers)             # a premium/luxury angle present


def test_spread_noop_when_price_intent_set():
    # explicit price → behave like fair_slate (no forced spread)
    q = StructuredQuery(raw="cheap fine dining", price_intent="cheap")
    hero = _pc("hero", "value")
    cands = [_pc("a", "value"), _pc("b", "value")]
    slate = premium_spread_slate(hero, cands, q, k=2)
    assert len(slate) <= 2  # just delegates to fair_slate; no premium forced in


def test_spread_keeps_gem_when_one_exists():
    from src.services.finder.card_enrich import premium_spread_slate, _tier
    from src.models.finder import StructuredQuery
    q = StructuredQuery(raw="fine dining in bandra", price_intent=None)
    hero = _pc("hero", "premium", rating=4.6)
    cands = [_pc("cheapish", "value", rating=4.2),
             _pc("luxe", "luxury", rating=4.3),
             _pc("gemmy", "mid", rating=4.5, gem=0.8, count=150)]  # in-band gem
    slate = premium_spread_slate(hero, cands, q, k=3)
    assert any(d.get("_alt_reason") == "a local gem" for d in slate)
    # and the spread guarantee still holds
    tiers = {_tier(d) for d in slate}
    assert any(t < _tier(hero) for t in tiers)
