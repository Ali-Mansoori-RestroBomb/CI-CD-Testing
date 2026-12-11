from unittest.mock import patch, MagicMock, AsyncMock
from fastapi.testclient import TestClient
from src.app import app
from src.services.finder.feedback import _rate_limit_ok

client = TestClient(app)


@patch("src.services.finder.restaurant_detail._db")
def test_restaurant_detail_returns_doc(mock_db):
    fake_db = MagicMock()
    fake_db.finderrestaurants.find_one = AsyncMock(
        return_value={"_id": "mongoid", "finderSlug": "olive", "name": "Olive", "area": "Bandra"}
    )
    mock_db.return_value = fake_db
    res = client.get("/finder/restaurant/olive")
    assert res.status_code == 200
    body = res.json()
    assert body["name"] == "Olive"


@patch("src.services.finder.restaurant_detail._db")
def test_restaurant_detail_404(mock_db):
    fake_db = MagicMock()
    fake_db.finderrestaurants.find_one = AsyncMock(return_value=None)
    mock_db.return_value = fake_db
    res = client.get("/finder/restaurant/missing")
    assert res.status_code == 404


def test_rate_limit_allows_under_threshold(monkeypatch):
    def fake_count(user_id, hours, ftype):
        # 2/hr, 5/day — both under their limits (5/hr, 20/day)
        return 2 if hours == 1 else 5
    monkeypatch.setattr("src.services.finder.feedback._event_count_window", fake_count)
    assert _rate_limit_ok("u-1", "tag") is True


def test_rate_limit_blocks_hourly(monkeypatch):
    monkeypatch.setattr(
        "src.services.finder.feedback._event_count_window",
        lambda u, h, t: 6,  # 6/hr — over the 5/hr cap
    )
    assert _rate_limit_ok("u-1", "share") is False
