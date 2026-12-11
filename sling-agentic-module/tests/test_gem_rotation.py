from src.services.finder import card_enrich


def _doc(slug, gem, reviews=100, score=0.9):
    return {
        "finderSlug": slug, "name": slug, "cuisines": ["cafe"], "area": "Bandra",
        "priceBand": "mid",
        "attributes": {"price_tier": "mid", "ambience": ["cozy"], "gem_signal": gem},
        "sources": {"google": {"rating": 4.4, "reviewCount": reviews}},
        "_score": {"score": score},
    }


def test_top_gems_returns_in_band_sorted_excluding_hero():
    hero = _doc("hero", 0.9)
    pool = [
        _doc("g1", 0.8), _doc("g2", 0.7), _doc("g3", 0.65), _doc("g4", 0.62),
        _doc("toolow", 0.5, reviews=10),      # out of review band
        _doc("toomany", 0.95, reviews=5000),  # out of review band
        _doc("nogem", 0.0),                   # no gem signal
    ]
    gems = card_enrich.top_gems(hero, pool, n=3)
    assert [g["finderSlug"] for g in gems] == ["g1", "g2", "g3"]
    assert "hero" not in [g["finderSlug"] for g in gems]
    assert "toolow" not in [g["finderSlug"] for g in gems]
    assert "toomany" not in [g["finderSlug"] for g in gems]


def test_fair_slate_gem_override_is_reserved():
    hero = _doc("hero", 0.3, reviews=2000)  # hero not itself a gem
    g_default = _doc("g_default", 0.9)
    g_override = _doc("g_override", 0.6)
    other = _doc("other", 0.0, score=0.85)
    slate = card_enrich.fair_slate(hero, [g_default, g_override, other], k=3, gem_override=g_override)
    slugs = [d["finderSlug"] for d in slate]
    assert "g_override" in slugs
    assert next(d for d in slate if d["finderSlug"] == "g_override")["_alt_reason"] == "a local gem"


def test_fair_slate_gem_override_none_is_legacy_best_gem():
    hero = _doc("hero", 0.3, reviews=2000)
    g_default = _doc("g_default", 0.9)
    other = _doc("other", 0.0, score=0.85)
    slate = card_enrich.fair_slate(hero, [g_default, other], k=3)  # no override
    assert "g_default" in [d["finderSlug"] for d in slate]


def test_premium_spread_gem_override_is_reserved():
    class Q:
        price_intent = None
    hero = _doc("hero", 0.3, reviews=2000)
    g_override = _doc("g_override", 0.6)
    cheap = {**_doc("cheap", 0.0), "attributes": {"price_tier": "value", "ambience": [], "gem_signal": 0.0}}
    lux = {**_doc("lux", 0.0), "attributes": {"price_tier": "luxury", "ambience": [], "gem_signal": 0.0}}
    slate = card_enrich.premium_spread_slate(hero, [g_override, cheap, lux], Q(), k=3, gem_override=g_override)
    slugs = [d["finderSlug"] for d in slate]
    assert "g_override" in slugs
