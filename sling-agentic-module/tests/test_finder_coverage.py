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

def _fake_db(captured):
    class FakeColl:
        async def update_one(self, flt, update, upsert=False):
            captured.update(flt)
            captured.update(update.get("$set", {}))
            captured.update(update.get("$setOnInsert", {}))
        async def count_documents(self, q):
            return 7
    class FakeDB:
        finderwaitlists = FakeColl()
    return FakeDB()


def test_waitlist_insert(monkeypatch):
    from src.services.finder import coverage
    captured = {}
    monkeypatch.setattr(coverage, "_db", lambda: _fake_db(captured))
    res = client.post(
        "/finder/waitlist",
        json={"city": "bengaluru", "phone": "+91 99999 99999", "lat": 12.97, "lng": 77.59,
              "sourceQuery": "good biryani in koramangala"},
        headers={"X-Finder-Device-Id": "dev-1"},
    )
    body = res.json()
    assert body["ok"] is True and body["position"] == 7
    assert captured["city"] == "bengaluru"
    assert captured["deviceId"] == "dev-1"
    assert captured["lat"] == 12.97


def test_waitlist_rejects_junk_phone(monkeypatch):
    from src.services.finder import coverage
    monkeypatch.setattr(coverage, "_db", lambda: _fake_db({}))
    for junk in ["+", ".", "0", "123", "5876543210", "987654321"]:
        res = client.post("/finder/waitlist", json={"city": "pune", "phone": junk},
                          headers={"X-Finder-Device-Id": "d"})
        assert res.status_code == 422, f"{junk!r} should be rejected"


def test_waitlist_requires_location(monkeypatch):
    from src.services.finder import coverage
    monkeypatch.setattr(coverage, "_db", lambda: _fake_db({}))
    # no real city and no coords → rejected
    res = client.post("/finder/waitlist", json={"city": "unknown", "phone": "9876543210"},
                      headers={"X-Finder-Device-Id": "d"})
    assert res.status_code == 422
    # coords present → accepted even with placeholder city
    res = client.post("/finder/waitlist",
                      json={"city": "unknown", "phone": "9876543210", "lat": 18.5, "lng": 73.8},
                      headers={"X-Finder-Device-Id": "d"})
    assert res.status_code == 200
