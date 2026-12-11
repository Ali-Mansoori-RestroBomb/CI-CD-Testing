from src.services.finder.event_area import coarse_area, strip_coords

def test_strip_coords_removes_precise_location():
    props = {"query": "biryani", "lat": 19.06, "lng": 72.83, "device": "ios"}
    out = strip_coords(props)
    assert "lat" not in out and "lng" not in out
    assert out["query"] == "biryani" and out["device"] == "ios"

def test_coarse_area_is_lowercased_slug():
    assert coarse_area("Bandra West") == "bandra_west"
    assert coarse_area(None) is None
