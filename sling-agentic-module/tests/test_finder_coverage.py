from fastapi.testclient import TestClient
from src.app import app

client = TestClient(app)

def test_coverage_mumbai_lat_lng():
    res = client.post("/finder/coverage/check", json={"lat": 19.06, "lng": 72.83})
    assert res.status_code == 200
    body = res.json()
    assert body["city"] == "mumbai"
    assert body["isLive"] is True

def test_coverage_other_city_lat_lng_offers_waitlist():
    # Delhi
    res = client.post("/finder/coverage/check", json={"lat": 28.61, "lng": 77.21})
    body = res.json()
    assert body["isLive"] is False
    assert "coming soon" in body["message"].lower()

def test_coverage_city_hint():
    res = client.post("/finder/coverage/check", json={"cityHint": "Bengaluru"})
    body = res.json()
    assert body["isLive"] is False
    assert body["city"] == "bengaluru"

def test_waitlist_insert(monkeypatch):
    from src.services.finder import coverage
    captured = {}

    async def fake_insert(payload):
        captured.update(payload)
        return 7

    monkeypatch.setattr(coverage, "_insert_waitlist", fake_insert)

    res = client.post(
        "/finder/waitlist",
        json={"city": "bengaluru", "phone": "+919999999999", "sourceQuery": "good biryani in koramangala"},
        headers={"X-Finder-Device-Id": "dev-1"},
    )
    body = res.json()
    assert body["ok"] is True
    assert body["position"] == 7
    assert captured["city"] == "bengaluru"
    assert captured["deviceId"] == "dev-1"
