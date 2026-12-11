import pytest
from unittest.mock import patch, MagicMock
from fastapi.testclient import TestClient
from src.app import app
from src.models.finder import StructuredQuery

client = TestClient(app)


@patch("src.services.finder.orchestrator.understand")
@patch("src.services.finder.orchestrator._db")
@patch("src.services.finder.orchestrator.explain")
@patch("src.services.finder.orchestrator._log_recommendation")
def test_recommend_returns_pick_plus_backups(mock_log, mock_explain, mock_db_fn, mock_understand):
    mock_understand.return_value = StructuredQuery(
        raw="cozy date bandra", occasion="date", area="Bandra West"
    )
    mock_explain.return_value = "Olive — cozy vibe, perfect for a date."

    async def fake_log(*args, **kwargs):
        return 42

    mock_log.side_effect = fake_log

    docs = [
        {
            "finderSlug": "olive", "name": "Olive", "area": "Bandra West",
            "cuisines": ["European"], "priceBand": "mid", "perHeadInr": 1500,
            "attributes": {
                "ambience": ["cozy"], "noiseLevel": "quiet",
                "enrichment": {"confidence": 0.9},
            },
            "sources": {"google": {"rating": 4.3, "reviewCount": 800}},
        },
        {
            "finderSlug": "bb", "name": "BB", "area": "Bandra West",
            "cuisines": ["Asian"], "priceBand": "mid",
            "attributes": {
                "ambience": ["lively"], "noiseLevel": "moderate",
                "enrichment": {"confidence": 0.7},
            },
            "sources": {"google": {"rating": 4.1, "reviewCount": 600}},
        },
        {
            "finderSlug": "cc", "name": "CC", "area": "Bandra West",
            "cuisines": ["Indian"], "priceBand": "mid",
            "attributes": {
                "ambience": ["chill"], "noiseLevel": "moderate",
                "enrichment": {"confidence": 0.6},
            },
            "sources": {"google": {"rating": 4.0, "reviewCount": 500}},
        },
    ]

    class FakeCursor:
        def __init__(self, items):
            self.items = items

        def limit(self, n):
            return self

        async def to_list(self, length):
            return self.items

    class FakeColl:
        def find(self, *a, **kw):
            return FakeCursor(docs)

    class FakeDB:
        finderrestaurants = FakeColl()

    mock_db_fn.return_value = FakeDB()

    res = client.post(
        "/finder/recommend",
        json={"rawQuery": "cozy date in bandra", "context": {}},
        headers={"X-Finder-Device-Id": "dev-1"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["pick"]["name"] == "Olive"
    assert len(body["backups"]) == 2
    assert body["confidence"] in ("public-only", "low-match")
    assert body["recId"] == 42
    assert "Olive" in body["why"]
