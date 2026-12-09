import json
from pathlib import Path
from unittest.mock import patch, MagicMock
from src.ingest.osm_fetch import fetch_area, parse_osm_elements

FIXTURE = json.loads((Path(__file__).parent / "fixtures/osm_bandra.json").read_text())


def test_parse_osm_elements_yields_restaurants():
    results = list(parse_osm_elements(FIXTURE["elements"]))
    assert len(results) > 0
    r = results[0]
    assert r.source == "osm"
    assert r.city == "mumbai"
    assert -90 <= r.lat <= 90
    assert r.name != ""


def test_parse_osm_skips_unnamed():
    elements = [{"type": "node", "id": 1, "lat": 19.0, "lon": 72.0, "tags": {"amenity": "restaurant"}}]
    assert list(parse_osm_elements(elements)) == []


@patch("src.ingest.osm_fetch.httpx.Client")
def test_fetch_area_calls_overpass(mock_client):
    mock_response = MagicMock()
    mock_response.json.return_value = FIXTURE
    mock_response.raise_for_status = MagicMock()
    mock_client.return_value.__enter__.return_value.post.return_value = mock_response

    results = fetch_area("Bandra West", city="mumbai")
    assert len(results) == len(list(parse_osm_elements(FIXTURE["elements"])))
