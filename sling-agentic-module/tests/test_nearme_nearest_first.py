from src.services.finder.orchestrator import _sort_by_distance


def _doc(name, lng, lat):
    return {"name": name, "geo": {"coordinates": [lng, lat]}}


def test_sort_by_distance_orders_closest_first():
    user_lat, user_lng = 19.30, 72.87
    docs = [
        _doc("far", 72.95, 19.38),     # ~10km
        _doc("near", 72.872, 19.301),  # ~0.2km
        _doc("mid", 72.89, 19.32),     # ~3km
    ]
    out = _sort_by_distance(docs, user_lat, user_lng)
    assert [d["name"] for d in out] == ["near", "mid", "far"]


def test_sort_by_distance_tolerates_missing_coords():
    out = _sort_by_distance([{"name": "no-geo"}, {"name": "ok", "geo": {"coordinates": [72.87, 19.30]}}],
                            19.30, 72.87)
    # missing-coord docs sink to the end, never crash
    assert out[0]["name"] == "ok"
