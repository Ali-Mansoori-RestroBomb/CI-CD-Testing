from src.ingest.schemas import IngestedRestaurant
from src.ingest.dedup import find_matches, merge_records, haversine_m

def _r(name, lat=19.06, lng=72.83, source="osm", sid="1"):
    return IngestedRestaurant(name=name, area="Bandra West", city="mumbai",
                              lat=lat, lng=lng, source=source, source_id=sid)

def test_haversine_known_distance():
    # Bandra to Andheri ≈ 8.5km
    d = haversine_m(19.0596, 72.8295, 19.1136, 72.8697)
    assert 5_000 < d < 10_000

def test_find_matches_groups_same_place():
    a = _r("Bombay Canteen", source="osm", sid="1")
    b = _r("The Bombay Canteen", lat=19.0598, lng=72.8298, source="zomato", sid="z42")
    c = _r("Olive Bar & Kitchen", source="google", sid="g99")
    groups = find_matches([a, b, c])
    assert len(groups) == 2
    canteen_group = next(g for g in groups if any("Canteen" in r.name for r in g))
    assert len(canteen_group) == 2

def test_merge_records_combines_sources():
    a = _r("Bombay Canteen", source="osm", sid="1")
    b = _r("The Bombay Canteen", source="zomato", sid="z42")
    b.rating = 4.5
    b.review_count = 1200
    merged = merge_records([a, b])
    assert merged["name"] == "The Bombay Canteen"  # longer name wins
    assert "osm" in merged["sources"]
    assert "zomato" in merged["sources"]
    assert merged["sources"]["zomato"]["rating"] == 4.5
