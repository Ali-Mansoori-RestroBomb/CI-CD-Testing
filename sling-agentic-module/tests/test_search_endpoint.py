import pytest
from fastapi.testclient import TestClient
from src.app import app
from src.services.finder import name_search
from src.routes import finder as finder_routes


@pytest.fixture
def client(monkeypatch):
    class FakeDB:
        finderrestaurants = object()

    async def fake_search(coll, q, limit=8):
        if len(q.strip()) < 2:
            return []
        return [{"slug": "bastian-bandra", "name": "Bastian", "area": "Bandra West",
                 "rating": 4.5, "photoUrl": "http://x/p.jpg", "priceBand": "premium"}]

    monkeypatch.setattr(name_search, "search_restaurants", fake_search)
    monkeypatch.setattr(finder_routes, "_group_db", lambda: FakeDB())
    return TestClient(app)


def test_search_returns_results(client):
    r = client.get("/finder/search?q=bastian")
    assert r.status_code == 200
    body = r.json()
    assert body["results"][0]["slug"] == "bastian-bandra"
    assert body["results"][0]["name"] == "Bastian"


def test_search_short_query_empty(client):
    assert client.get("/finder/search?q=a").json()["results"] == []


def test_search_no_query_empty(client):
    assert client.get("/finder/search").json()["results"] == []
