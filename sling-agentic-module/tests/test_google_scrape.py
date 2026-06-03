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


def test_parse_captures_histogram_and_extended_reviews():
    item = {
        "title": "Bawri", "latitude": 19.05, "longtitude": 72.84, "place_id": "abc123",
        "categories": ["Indian restaurant"], "review_rating": 4.4, "review_count": 2064,
        "reviews_per_rating": {"1": 50, "2": 40, "3": 120, "4": 600, "5": 1254},
        "user_reviews_extended": [
            {"Name": "A", "Rating": 5, "Description": "great", "When": "2 months ago"},
            {"Name": "B", "Rating": 1, "Description": "stale food", "When": "a week ago"},
        ],
    }
    out = list(parse_scraper_output([item]))
    assert len(out) == 1
    r = out[0]
    assert r.raw["reviews_per_rating"] == {"1": 50, "2": 40, "3": 120, "4": 600, "5": 1254}
    assert len(r.raw["user_reviews_extended"]) == 2


# ── Fix 2: metadata scrape timeout is env-configurable, default 240s ──────────
def test_metadata_timeout_defaults_to_240(monkeypatch):
    """With GOOGLE_MAPS_SCRAPER_METADATA_TIMEOUT unset, the metadata (non-extra-
    reviews) subprocess timeout is 240s — fast-fail on empty/hung queries instead
    of the old 900s waste."""
    from src.ingest.google_scrape import _metadata_timeout

    monkeypatch.delenv("GOOGLE_MAPS_SCRAPER_METADATA_TIMEOUT", raising=False)
    assert _metadata_timeout() == 240


def test_metadata_timeout_honors_env(monkeypatch):
    from src.ingest.google_scrape import _metadata_timeout

    monkeypatch.setenv("GOOGLE_MAPS_SCRAPER_METADATA_TIMEOUT", "300")
    assert _metadata_timeout() == 300
