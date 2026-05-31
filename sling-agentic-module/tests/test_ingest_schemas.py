import pytest
from src.ingest.schemas import IngestedRestaurant, EnrichedAttributes

def test_ingested_restaurant_minimum_fields():
    r = IngestedRestaurant(
        name="Test Cafe",
        area="Bandra West",
        city="mumbai",
        lat=19.0596,
        lng=72.8295,
        source="osm",
        source_id="123"
    )
    assert r.name == "Test Cafe"
    assert r.geo == {"type": "Point", "coordinates": [72.8295, 19.0596]}
    assert r.finder_slug.startswith("test-cafe-bandra-west")

def test_enriched_attributes_defaults():
    a = EnrichedAttributes()
    assert a.dj is False
    assert a.noise_level == "moderate"
    assert a.enrichment.confidence == 0.0


def test_merge_stores_diverse_reviews_and_histogram():
    from src.ingest.dedup import merge_records
    from src.ingest.schemas import IngestedRestaurant
    pool = ([{"Name": f"u{i}", "Rating": 5, "Description": f"great {i}", "When": "x"} for i in range(40)]
            + [{"Name": "c1", "Rating": 1, "Description": "stale", "When": "x"}])
    rec = IngestedRestaurant(
        name="Test", area="Bandra West", city="mumbai", lat=19.06, lng=72.83,
        cuisines=["Cafe"], source="google", source_id="abc123",
        rating=4.4, review_count=2000,
        raw={"reviews_per_rating": {"1": 50, "2": 40, "3": 100, "4": 500, "5": 1310},
             "user_reviews_extended": pool},
    )
    doc = merge_records([rec])
    assert doc["reviewHistogram"] == {"1": 50, "2": 40, "3": 100, "4": 500, "5": 1310}
    stored = doc["sources"]["google"]["reviews"]   # reviews live under the source
    assert len(stored) > 8
    assert any(r["rating"] == 1 for r in stored)
