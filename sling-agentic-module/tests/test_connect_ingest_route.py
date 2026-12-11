# sling-agentic-module/tests/test_connect_ingest_route.py
import os
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from src.routes.connect_ingest import router

def _app():
    a = FastAPI()
    a.include_router(router)
    return a

def test_missing_key_returns_403(monkeypatch):
    monkeypatch.setenv("BRAIN_INTERNAL_KEY", "secret-test-key")
    client = TestClient(_app())
    res = client.post("/internal/connect/aggregate", json={"importId": "x"})
    assert res.status_code == 403

def test_wrong_key_returns_403(monkeypatch):
    monkeypatch.setenv("BRAIN_INTERNAL_KEY", "secret-test-key")
    client = TestClient(_app())
    res = client.post("/internal/connect/aggregate", json={"importId": "x"},
                      headers={"X-Brain-Internal-Key": "wrong"})
    assert res.status_code == 403

def test_correct_key_and_localhost_returns_200(monkeypatch):
    monkeypatch.setenv("BRAIN_INTERNAL_KEY", "secret-test-key")
    monkeypatch.setenv("CONNECT_GATEWAY_ALLOWED_IPS", "127.0.0.1,::1,testclient")
    client = TestClient(_app())
    res = client.post("/internal/connect/aggregate", json={"importId": "imp1"},
                      headers={"X-Brain-Internal-Key": "secret-test-key"})
    assert res.status_code == 200
    body = res.json()
    assert body["importId"] == "imp1"

def test_env_unset_returns_403(monkeypatch):
    monkeypatch.delenv("BRAIN_INTERNAL_KEY", raising=False)
    client = TestClient(_app())
    res = client.post("/internal/connect/aggregate", json={"importId": "x"},
                      headers={"X-Brain-Internal-Key": "anything"})
    assert res.status_code == 403


def test_client_none_is_rejected_fail_closed(monkeypatch):
    # Fail-closed: when request.client cannot be determined, reject (not allow).
    import pytest
    from fastapi import HTTPException
    from src.routes.connect_ingest import _check_auth

    monkeypatch.setenv("BRAIN_INTERNAL_KEY", "secret-test-key")
    monkeypatch.setenv("CONNECT_GATEWAY_ALLOWED_IPS", "127.0.0.1,::1")

    class _Req:
        client = None  # simulate ASGI server that didn't populate client

    with pytest.raises(HTTPException) as ei:
        _check_auth(_Req(), "secret-test-key")
    assert ei.value.status_code == 403
    assert ei.value.detail == "ip_not_allowed"


def test_disallowed_ip_rejected(monkeypatch):
    import pytest
    from fastapi import HTTPException
    from src.routes.connect_ingest import _check_auth

    monkeypatch.setenv("BRAIN_INTERNAL_KEY", "secret-test-key")
    monkeypatch.setenv("CONNECT_GATEWAY_ALLOWED_IPS", "127.0.0.1")

    class _Client:
        host = "10.1.2.3"

    class _Req:
        client = _Client()

    with pytest.raises(HTTPException) as ei:
        _check_auth(_Req(), "secret-test-key")
    assert ei.value.status_code == 403
    assert ei.value.detail == "ip_not_allowed"


def test_no_mongo_returns_unwired_not_faked(monkeypatch):
    # With Mongo uninitialised (test app), the route must NOT fake a run.
    monkeypatch.setenv("BRAIN_INTERNAL_KEY", "secret-test-key")
    monkeypatch.setenv("CONNECT_GATEWAY_ALLOWED_IPS", "127.0.0.1,::1,testclient")
    client = TestClient(_app())
    res = client.post("/internal/connect/aggregate", json={"importId": "imp1"},
                      headers={"X-Brain-Internal-Key": "secret-test-key"})
    assert res.status_code == 200
    body = res.json()
    assert body["importId"] == "imp1"
    assert body["wired"] is False
    assert body["reason"] == "mongo_client_unavailable"
