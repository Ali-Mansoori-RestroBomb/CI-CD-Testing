"""Tests for tiers.py — honest geo tiers (spec §3.5/§5.2).

Tests from the plan:
  1. split + hero-from-highest
  2. empty-here-falls-to-nearby
  3. thin-flag
  4. unknown-distance-never-here
  5. serve_from_tiers fills from nearby when here is thin, never from trip
"""
from src.services.finder.tiers import NEARBY_KM, THIN_BELOW, build_tiers, serve_from_tiers, HERE_KM


def _c(slug: str, dist: float | None, score: float = 1.0) -> dict:
    """Minimal candidate doc with distance_km in _score."""
    return {
        "finderSlug": slug,
        "name": slug,
        "_score": {"score": score, "distance_km": dist},
    }


# ── Plan spec tests ───────────────────────────────────────────────────────────


def test_split_and_hero_from_highest_tier():
    """Candidates are split correctly; hero comes from the highest non-empty tier."""
    candidates = [
        _c("here1",    1.5),
        _c("nearby1",  5.0),
        _c("trip1",   12.0),
    ]
    result = build_tiers(candidates)
    assert [c["finderSlug"] for c in result["here"]] == ["here1"]
    assert [c["finderSlug"] for c in result["nearby"]] == ["nearby1"]
    assert [c["finderSlug"] for c in result["trip"]] == ["trip1"]
    assert result["hero_tier"] == "here"


def test_empty_here_falls_to_nearby():
    """When here is empty, hero_tier must be 'nearby'."""
    candidates = [
        _c("nearby1",  4.0),
        _c("trip1",   20.0),
    ]
    result = build_tiers(candidates)
    assert result["here"] == []
    assert len(result["nearby"]) == 1
    assert result["hero_tier"] == "nearby"


def test_thin_flag():
    """thin=True when fewer than THIN_BELOW (3) local candidates."""
    # Only 1 local candidate → thin
    candidates = [_c("here1", 1.0)]
    result = build_tiers(candidates)
    assert len(result["here"]) < THIN_BELOW
    assert result["thin"] is True

    # 3 or more local candidates → not thin
    candidates = [_c(f"nearby{i}", 3.0 + i) for i in range(THIN_BELOW)]
    result = build_tiers(candidates)
    assert result["thin"] is False


def test_unknown_distance_never_here():
    """A candidate with distance_km=None MUST land in trip, not here or nearby."""
    candidates = [
        _c("unknown_dist", None),
        _c("here1",        1.0),
    ]
    result = build_tiers(candidates)
    trip_slugs = [c["finderSlug"] for c in result["trip"]]
    assert "unknown_dist" in trip_slugs, "Unknown distance must land in trip"
    here_slugs = [c["finderSlug"] for c in result["here"]]
    assert "unknown_dist" not in here_slugs, "Unknown distance must NOT be in here"
    nearby_slugs = [c["finderSlug"] for c in result["nearby"]]
    assert "unknown_dist" not in nearby_slugs, "Unknown distance must NOT be in nearby"


def test_widen_available_when_thin_and_trip_exists():
    """widen_available=True when thin AND trip has candidates."""
    candidates = [
        _c("here1",  1.0),
        _c("trip1", 15.0),
    ]
    result = build_tiers(candidates)
    assert result["thin"] is True
    assert result["widen_available"] is True


def test_widen_available_false_when_not_thin():
    """widen_available=False when local pool is not thin."""
    candidates = [_c(f"nearby{i}", 3.0 + i) for i in range(THIN_BELOW)]
    candidates.append(_c("trip1", 15.0))
    result = build_tiers(candidates)
    assert result["thin"] is False
    assert result["widen_available"] is False


def test_widen_available_false_when_no_trip():
    """widen_available=False when thin but no trip candidates (nowhere to widen)."""
    candidates = [_c("here1", 0.5)]
    result = build_tiers(candidates)
    assert result["thin"] is True
    assert result["widen_available"] is False


# ── Boundary tests ────────────────────────────────────────────────────────────


def test_exact_here_boundary():
    """Candidate exactly at here_km qualifies as 'here'."""
    candidates = [_c("exact_here", HERE_KM)]
    result = build_tiers(candidates)
    assert len(result["here"]) == 1
    assert result["hero_tier"] == "here"


def test_exact_nearby_boundary():
    """Candidate exactly at nearby_km qualifies as 'nearby' (not trip)."""
    candidates = [_c("exact_nearby", NEARBY_KM)]
    result = build_tiers(candidates)
    assert len(result["nearby"]) == 1
    assert result["hero_tier"] == "nearby"


def test_just_over_nearby_goes_to_trip():
    """Candidate just over nearby_km boundary must land in trip."""
    candidates = [_c("just_trip", NEARBY_KM + 0.01)]
    result = build_tiers(candidates)
    assert len(result["trip"]) == 1
    assert result["hero_tier"] == "trip"


# ── serve_from_tiers tests ────────────────────────────────────────────────────


def test_serve_fills_from_nearby_when_here_is_thin():
    """serve_from_tiers fills from nearby (local) when hero=here but < 5."""
    candidates = [
        _c("here1",    1.0, score=0.9),
        _c("here2",    1.5, score=0.8),
        _c("nearby1",  4.0, score=0.7),
        _c("nearby2",  5.0, score=0.6),
        _c("nearby3",  6.0, score=0.5),
        _c("trip1",   15.0, score=0.4),
    ]
    tiers = build_tiers(candidates)
    serve, tier = serve_from_tiers(tiers, min_hero_size=5)
    slugs = [c["finderSlug"] for c in serve]
    # hero=here (2 docs), fills from nearby (up to 3 more) — NEVER from trip
    assert "here1" in slugs
    assert "here2" in slugs
    assert "nearby1" in slugs
    assert "trip1" not in slugs, "serve must NEVER include trip candidates"
    assert tier == "here"


def test_serve_never_fills_from_trip():
    """When hero=here but fills are needed, trip is still excluded."""
    candidates = [
        _c("here1",  0.5, score=1.0),
        _c("trip1", 20.0, score=0.9),  # high score but far away
    ]
    tiers = build_tiers(candidates)
    serve, tier = serve_from_tiers(tiers, min_hero_size=5)
    slugs = [c["finderSlug"] for c in serve]
    assert "trip1" not in slugs, "Trip candidates must never fill a thin here tier"
    assert tier == "here"


def test_serve_all_trip_when_no_local():
    """When no local candidates exist, all served come from trip."""
    candidates = [
        _c("trip1", 10.0, score=0.9),
        _c("trip2", 12.0, score=0.8),
    ]
    tiers = build_tiers(candidates)
    serve, tier = serve_from_tiers(tiers)
    slugs = [c["finderSlug"] for c in serve]
    assert "trip1" in slugs
    assert "trip2" in slugs
    assert tier == "trip"


def test_serve_empty_candidate_pool():
    """Empty candidates → empty tiers → serve_from_tiers returns empty."""
    tiers = build_tiers([])
    serve, tier = serve_from_tiers(tiers)
    assert serve == []
    assert tier == "trip"  # all-empty → hero_tier = "trip" (last fallback)


# ── centroid fill (area-named queries, no GPS) ───────────────────────────────

def test_fill_distances_from_centroid_makes_local_pool_local():
    from src.services.finder.tiers import fill_distances_from_centroid, build_tiers
    cands = [
        {"geo": {"coordinates": [72.850, 19.280]}, "_score": {"distance_km": None, "score": 1.0}},
        {"geo": {"coordinates": [72.856, 19.284]}, "_score": {"distance_km": None, "score": 0.9}},
        {"geo": {"coordinates": [0, 0]}, "_score": {"distance_km": None, "score": 0.8}},
    ]
    fill_distances_from_centroid(cands)
    # the two real-coord docs are within ~1km of their own centroid -> "here"
    assert cands[0]["_score"]["distance_km"] is not None
    assert cands[0]["_score"]["distance_km"] < 2.0
    # unknown coords stay None -> trip
    assert cands[2]["_score"]["distance_km"] is None
    t = build_tiers(cands)
    assert t["hero_tier"] == "here" and len(t["here"]) == 2 and len(t["trip"]) == 1


def test_pool_centroid_none_when_no_coords():
    from src.services.finder.tiers import pool_centroid
    assert pool_centroid([{"geo": {"coordinates": [0, 0]}}, {}]) is None


# ── widen=1 filter surgery ───────────────────────────────────────────────────

def test_strip_area_clause_only_touches_area_or():
    from src.services.finder.orchestrator import _strip_area_clause
    f = {"city": "mumbai", "$and": [
        {"$or": [{"area": {"$regex": "mira"}}, {"subArea": {"$regex": "mira"}}]},
        {"$or": [{"cuisines": {"$elemMatch": {"$regex": "sushi"}}},
                 {"name": {"$regex": "sushi"}}]},
    ]}
    out = _strip_area_clause(f)
    assert len(out["$and"]) == 1
    assert "cuisines" in str(out["$and"][0])
    # original untouched (deep copy)
    assert len(f["$and"]) == 2


def test_unknown_to_nearby_for_area_pools():
    from src.services.finder.tiers import build_tiers
    cands = [
        {"_score": {"distance_km": 0.5, "score": 1.0}},
        {"_score": {"distance_km": None, "score": 0.9}},   # in-area, no coords
    ]
    t = build_tiers(cands, unknown_to="nearby")
    assert len(t["nearby"]) == 1 and t["trip"] == []
    # default stays trip (GPS pools)
    t2 = build_tiers(cands)
    assert len(t2["trip"]) == 1


def test_named_area_tier_frame_ignores_gps_distance():
    # GPS says everything is 38km away (diner across town), but the query NAMED
    # the area: tiering must use the area-centroid frame (tier_distance_km).
    from src.services.finder.tiers import fill_tier_distances, build_tiers
    cands = [
        {"geo": {"coordinates": [72.850, 19.280]},
         "_score": {"distance_km": 38.2, "score": 1.0}},
        {"geo": {"coordinates": [72.856, 19.284]},
         "_score": {"distance_km": 38.9, "score": 0.9}},
    ]
    fill_tier_distances(cands)
    t = build_tiers(cands, unknown_to="nearby", key="tier_distance_km")
    assert t["hero_tier"] == "here"            # local to the NAMED area
    # card-facing GPS distance untouched
    assert cands[0]["_score"]["distance_km"] == 38.2
