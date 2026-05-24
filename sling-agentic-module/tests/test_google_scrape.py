import json
from pathlib import Path
from src.ingest.google_scrape import parse_scraper_output

FIXTURE = json.loads((Path(__file__).parent / "fixtures/google_sample.json").read_text())

def test_parse_scraper_output_yields_restaurants():
    results = list(parse_scraper_output(FIXTURE))
    assert len(results) == 3  # 4 in fixture, one is malformed and gets skipped
    r = results[0]
    assert r.source == "google"
    assert r.source_id  # place id
    assert 0 <= (r.rating or 0) <= 5

def test_parse_scraper_output_skips_missing_coords():
    bad = [{"title": "X", "place_id": "p1"}]  # no lat/lng
    assert list(parse_scraper_output(bad)) == []

def test_parse_extracts_neighborhood_as_area():
    results = list(parse_scraper_output(FIXTURE))
    assert any(r.area == "Lower Parel" for r in results)
    assert any(r.area == "Bandra West" for r in results)
