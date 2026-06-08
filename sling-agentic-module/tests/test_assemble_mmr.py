from src.services.finder.ranking.assemble import (
    _facets, _facet_sim, mmr_diverse, _jaccard,
)


def _doc(slug, cuisines, area, price_tier, vibe, score):
    return {
        "finderSlug": slug, "name": slug, "cuisines": cuisines, "area": area,
        "attributes": {"price_tier": price_tier, "ambience": vibe},
        "_score": {"score": score},
    }


def test_jaccard():
    assert _jaccard(set(), set()) == 0.0
    assert _jaccard({"a"}, {"a"}) == 1.0
    assert _jaccard({"a", "b"}, {"b", "c"}) == 1 / 3


def test_facet_sim_identical_is_one():
    a = _facets(_doc("x", ["north indian"], "Bandra", "mid", ["cozy"], 1.0))
    assert _facet_sim(a, a) == 1.0


def test_facet_sim_fully_different_is_low():
    a = _facets(_doc("a", ["north indian"], "Bandra", "value", ["cozy"], 1.0))
    b = _facets(_doc("b", ["sushi"], "Andheri", "luxury", ["lively"], 1.0))
    assert _facet_sim(a, b) < 0.05


def test_mmr_prefers_a_different_facet_over_a_near_clone_of_the_hero():
    hero = _doc("hero", ["north indian"], "Bandra", "mid", ["cozy"], 1.0)
    clone = _doc("clone", ["north indian"], "Bandra", "mid", ["cozy"], 0.98)
    other = _doc("other", ["sushi"], "Andheri", "luxury", ["lively"], 0.90)
    picks = mmr_diverse(hero, [clone, other], k=1)
    assert [p["finderSlug"] for p in picks] == ["other"]


def test_mmr_excludes_hero_and_caps_at_k():
    hero = _doc("hero", ["north indian"], "Bandra", "mid", ["cozy"], 1.0)
    pool = [hero] + [_doc(f"c{i}", ["thai"], "Worli", "premium", ["chic"], 0.9 - i * 0.1) for i in range(5)]
    picks = mmr_diverse(hero, pool, k=3)
    assert len(picks) == 3
    assert "hero" not in [p["finderSlug"] for p in picks]


def test_mmr_three_backups_are_mutually_diverse_when_pool_allows():
    hero = _doc("hero", ["north indian"], "Bandra", "mid", ["cozy"], 1.0)
    pool = [
        _doc("ni2", ["north indian"], "Bandra", "mid", ["cozy"], 0.95),
        _doc("sushi", ["sushi"], "Andheri", "luxury", ["lively"], 0.80),
        _doc("cafe", ["cafe"], "Worli", "value", ["chill"], 0.78),
        _doc("ni3", ["north indian"], "Bandra", "mid", ["cozy"], 0.93),
    ]
    picks = mmr_diverse(hero, pool, k=3)
    slugs = [p["finderSlug"] for p in picks]
    assert "sushi" in slugs and "cafe" in slugs


def test_mmr_tags_alt_reason():
    hero = _doc("hero", ["north indian"], "Bandra", "luxury", ["cozy"], 1.0)
    cheaper = _doc("cheap", ["north indian"], "Bandra", "value", ["cozy"], 0.9)
    picks = mmr_diverse(hero, [cheaper], k=1)
    assert picks[0].get("_alt_reason")
