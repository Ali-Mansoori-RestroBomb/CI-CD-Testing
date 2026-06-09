from src.services.finder.ranking.assemble import hero_tier, result_band, tier_label


def _r(slug, score):
    return {"finderSlug": slug, "name": slug, "_score": {"score": score}}


def test_hero_tier_groups_coequal_top_capped_at_7():
    ranked = [_r(f"a{i}", 1.0 - i * 0.01) for i in range(12)]
    t = hero_tier(ranked)
    assert len(t) == 7
    assert t[0]["finderSlug"] == "a0"


def test_hero_tier_excludes_far_below():
    ranked = [_r("top", 1.0), _r("near", 0.9), _r("far", 0.4), _r("farther", 0.2)]
    t = hero_tier(ranked)
    assert [d["finderSlug"] for d in t] == ["top", "near"]


def test_hero_tier_handles_thin_pool():
    assert [d["finderSlug"] for d in hero_tier([_r("only", 1.0)])] == ["only"]
    assert hero_tier([]) == []


def test_result_band_slices_by_index():
    ranked = [_r(f"a{i}", 1.0 - i * 0.01) for i in range(30)]
    assert [d["finderSlug"] for d in result_band(ranked, 0)] == [f"a{i}" for i in range(5)]
    assert [d["finderSlug"] for d in result_band(ranked, 1)] == [f"a{i}" for i in range(5, 10)]
    assert [d["finderSlug"] for d in result_band(ranked, 5)] == [f"a{i}" for i in range(25, 30)]
    assert result_band(ranked, 6) == []


def test_tier_label_is_transparent():
    assert tier_label(0) == "our top 5"
    assert "10" in tier_label(1)
    assert "30" in tier_label(5)
