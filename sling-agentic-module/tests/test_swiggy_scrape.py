import json
from pathlib import Path
from src.ingest.swiggy_scrape import parse_listing_json

DATA = json.loads((Path(__file__).parent / "fixtures/swiggy_sample.json").read_text())

def test_parse_swiggy_listing():
    results = list(parse_listing_json(DATA))
    assert len(results) == 2  # third entry skipped (missing latLong)
    r = results[0]
    assert r.source == "swiggy"
    assert r.source_id
    assert r.lat and r.lng

def test_parse_extracts_rating_as_float():
    results = list(parse_listing_json(DATA))
    ratings = {r.rating for r in results}
    assert 4.5 in ratings
    assert 4.3 in ratings

def test_parse_skips_missing_lat_lng():
    payload = {"data": {"cards": [{"card": {"card": {"info": {"id": "x", "name": "Y"}}}}]}}
    assert list(parse_listing_json(payload)) == []
