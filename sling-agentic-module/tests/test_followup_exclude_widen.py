from src.services.finder.orchestrator import _exclude_seen


def test_exclude_seen_adds_nin_and_is_pure():
    f = {"city": "mumbai", "status": "active"}
    out = _exclude_seen(f, ["a", "b"])
    assert {"finderSlug": {"$nin": ["a", "b"]}} in out["$and"]
    assert "$and" not in f  # original not mutated


def test_exclude_seen_noop_without_slugs():
    f = {"city": "mumbai"}
    assert _exclude_seen(f, []) == f


def test_exclude_seen_appends_to_existing_and():
    f = {"$and": [{"x": 1}]}
    out = _exclude_seen(f, ["a"])
    assert {"x": 1} in out["$and"] and {"finderSlug": {"$nin": ["a"]}} in out["$and"]
    assert f["$and"] == [{"x": 1}]  # original list untouched
