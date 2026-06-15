"""D1: Verify Supabase JWT gating on /finder/feedback (CONTRIB-1)."""
import jwt
import pytest
from fastapi.testclient import TestClient
from src.app import app
from src.services.finder import auth_verify


SECRET = "test-secret"


def _token(sub="user-123", **over):
    payload = {"sub": sub, "aud": "authenticated", "exp": 9999999999}
    payload.update(over)
    return jwt.encode(payload, SECRET, algorithm="HS256")


def test_verify_valid(monkeypatch):
    monkeypatch.setenv("SUPABASE_JWT_SECRET", SECRET)
    assert auth_verify.verify_supabase_jwt(_token("u1")) == "u1"


def test_verify_rejects_bad_sig(monkeypatch):
    monkeypatch.setenv("SUPABASE_JWT_SECRET", SECRET)
    bad = jwt.encode({"sub": "u1", "aud": "authenticated", "exp": 9999999999}, "WRONG", algorithm="HS256")
    assert auth_verify.verify_supabase_jwt(bad) is None


def test_verify_rejects_expired(monkeypatch):
    monkeypatch.setenv("SUPABASE_JWT_SECRET", SECRET)
    assert auth_verify.verify_supabase_jwt(_token(exp=1)) is None


def test_feedback_requires_auth(monkeypatch):
    monkeypatch.setenv("SUPABASE_JWT_SECRET", SECRET)
    client = TestClient(app)
    r = client.post("/finder/feedback", headers={"X-Finder-Device-Id": "d1"},
                    json={"restaurantId": "x", "type": "tag", "vibeTag": "cozy",
                          "occasion": "date"})
    assert r.status_code == 401


def test_feedback_accepts_valid_token(monkeypatch):
    monkeypatch.setenv("SUPABASE_JWT_SECRET", SECRET)
    monkeypatch.setenv("FINDER_ANALYTICS_STORE", "supabase")
    # patch the feedback service so we don't hit Supabase; assert it's called with the user_id
    called = {}

    def fake_submit(req, device_id, user_id=None):
        called["user_id"] = user_id
        from src.models.finder import FeedbackResponse
        return FeedbackResponse(ok=True, newScore=1)

    monkeypatch.setattr("src.routes.finder.feedback_svc", fake_submit)
    client = TestClient(app)
    r = client.post("/finder/feedback",
                    headers={"X-Finder-Device-Id": "d1",
                             "Authorization": f"Bearer {_token('user-9')}"},
                    json={"restaurantId": "x", "type": "tag", "vibeTag": "cozy",
                          "occasion": "date"})
    assert r.status_code == 200
    assert called["user_id"] == "user-9"
