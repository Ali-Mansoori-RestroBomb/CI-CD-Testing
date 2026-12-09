import jwt as _jwt
from unittest.mock import patch, MagicMock
from fastapi.testclient import TestClient
from src.app import app

client = TestClient(app)

_TEST_JWT_SECRET = "test-feedback-secret-32-bytes-long!!"


def _make_token(sub: str = "test-user-1") -> str:
    """Mint a valid Supabase-style HS256 JWT for tests."""
    return _jwt.encode(
        {"sub": sub, "aud": "authenticated", "exp": 9999999999},
        _TEST_JWT_SECRET,
        algorithm="HS256",
    )


@patch("src.services.finder.feedback._sb")
@patch.dict("os.environ", {"SUPABASE_JWT_SECRET": _TEST_JWT_SECRET,
                           "FINDER_ANALYTICS_STORE": "supabase"})
def test_feedback_tag_increments_score(mock_sb):
    fake = MagicMock()
    # _ensure_user(): look up by device_id → finds existing user with score 4
    fake.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [{"id": "u-1", "score": 4}]
    # _rate_limit_ok(): _event_count_window uses .count — set to 0 so rate limit passes
    fake.table.return_value.select.return_value.eq.return_value.eq.return_value.gte.return_value.execute.return_value.count = 0
    # _was_recommended(): also reads from recommendation_log — return falsy first lookup so it's treated as not-recommended
    # dedup check: no prior feedback for (user, restaurant, occasion, type)
    # then insert + update flow
    fake.table.return_value.insert.return_value.execute.return_value.data = [{"id": 1}]
    fake.table.return_value.update.return_value.eq.return_value.execute.return_value.data = [{"id": "u-1", "score": 5}]
    mock_sb.return_value = fake

    res = client.post(
        "/finder/feedback",
        json={
            "recId": 42, "restaurantId": "olive", "occasion": "date",
            "type": "tag", "vibeTag": "date_night_win",
        },
        headers={
            "X-Finder-Device-Id": "dev-1",
            "Authorization": f"Bearer {_make_token()}",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["newScore"] == 5


@patch("src.services.finder.feedback._sb")
@patch.dict("os.environ", {"FINDER_ANALYTICS_STORE": "supabase"})
def test_score_endpoint_returns_counts(mock_sb):
    fake = MagicMock()
    fake.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [{"id": "u-1", "score": 12}]
    fake.rpc.return_value.execute.return_value.data = [
        {"type": "tag", "count": 7},
        {"type": "share", "count": 4},
        {"type": "return", "count": 1},
    ]
    mock_sb.return_value = fake

    res = client.get("/finder/score", headers={"X-Finder-Device-Id": "dev-1"})
    body = res.json()
    assert body["score"] == 12
    assert body["tagCount"] == 7
    assert body["returnCount"] == 1
