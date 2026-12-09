from src.services.finder.orchestrator import _hero_for_band


def _r(slug, score):
    return {"finderSlug": slug, "name": slug, "area": "Bandra", "cuisines": ["x"],
            "_score": {"score": score}, "attributes": {}, "sources": {"google": {}}}


def test_band0_hero_rotates_with_seed(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")
    ranked = [_r(f"a{i}", 1.0 - i * 0.01) for i in range(12)]
    h0, _ = _hero_for_band(ranked, band_index=0, device_id="dev", day="2026-06-09", seed=0)
    h1, _ = _hero_for_band(ranked, band_index=0, device_id="dev", day="2026-06-09", seed=1)
    h2, _ = _hero_for_band(ranked, band_index=0, device_id="dev", day="2026-06-09", seed=2)
    picks = {h0["finderSlug"], h1["finderSlug"], h2["finderSlug"]}
    assert len(picks) >= 2
    assert all(s.startswith("a") for s in picks)


def test_deeper_band_is_in_order_no_rotation(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")
    ranked = [_r(f"a{i}", 1.0 - i * 0.05) for i in range(30)]
    hero, band = _hero_for_band(ranked, band_index=1, device_id="dev", day="d", seed=0)
    assert hero["finderSlug"] == "a5"
    assert [d["finderSlug"] for d in band] == [f"a{i}" for i in range(5, 10)]


def test_band0_band_is_best5(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")
    ranked = [_r(f"a{i}", 1.0 - i * 0.05) for i in range(30)]
    hero, band = _hero_for_band(ranked, band_index=0, device_id="dev", day="d", seed=0)
    assert len(band) == 5
    assert hero in band
