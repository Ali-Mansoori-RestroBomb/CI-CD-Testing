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
