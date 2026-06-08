import os
import importlib

from src.services.finder import card_enrich


def _doc(slug, cuisines, area, price_tier, vibe, score, rating=4.3, reviews=200, gem=0.0):
    return {
        "finderSlug": slug, "name": slug, "cuisines": cuisines, "area": area,
        "priceBand": "mid",
        "attributes": {"price_tier": price_tier, "ambience": vibe, "gem_signal": gem},
        "sources": {"google": {"rating": rating, "reviewCount": reviews}},
        "_score": {"score": score},
    }


def test_fair_slate_uses_mmr_filler_when_flag_on(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")
    hero = _doc("hero", ["north indian"], "Bandra", "mid", ["cozy"], 1.0)
    pool = [
        _doc("ni2", ["north indian"], "Bandra", "mid", ["cozy"], 0.95),
        _doc("sushi", ["sushi"], "Andheri", "luxury", ["lively"], 0.80),
        _doc("cafe", ["cafe"], "Worli", "value", ["chill"], 0.78),
        _doc("ni3", ["north indian"], "Bandra", "mid", ["cozy"], 0.93),
    ]
    slate = card_enrich.fair_slate(hero, pool, k=3)
    slugs = [d["finderSlug"] for d in slate]
    assert "hero" not in slugs
    assert "sushi" in slugs and "cafe" in slugs


def test_fair_slate_v1_path_unchanged_when_flag_off(monkeypatch):
    monkeypatch.delenv("FINDER_RANKING_V2", raising=False)
    hero = _doc("hero", ["north indian"], "Bandra", "mid", ["cozy"], 1.0)
    pool = [_doc(f"c{i}", ["thai"], "Worli", "premium", ["chic"], 0.9 - i * 0.05) for i in range(4)]
    slate = card_enrich.fair_slate(hero, pool, k=3)
    assert len(slate) == 3 and "hero" not in [d["finderSlug"] for d in slate]


def test_premium_spread_still_spans_tiers_with_mmr_filler(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")

    class Q:
        price_intent = None
    hero = _doc("hero", ["italian"], "Bandra", "premium", ["chic"], 1.0)
    pool = [
        _doc("cheap", ["italian"], "Bandra", "value", ["casual"], 0.7),
        _doc("lux", ["french"], "Worli", "luxury", ["fine"], 0.75, rating=4.6),
        _doc("mid", ["cafe"], "Andheri", "mid", ["cozy"], 0.72),
    ]
    slate = card_enrich.premium_spread_slate(hero, pool, Q(), k=3)
    tiers = {card_enrich._tier(d) for d in slate}
    assert min(tiers) == 0
    assert any(t >= 2 for t in tiers)
