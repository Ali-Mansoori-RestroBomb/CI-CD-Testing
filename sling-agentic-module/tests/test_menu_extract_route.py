"""Route-level guarantees for POST /brain/menu/extract."""

from __future__ import annotations

import base64

from fastapi import FastAPI
from fastapi.testclient import TestClient

import src.routes.menu_extract as route_mod


class _FakeRouter:
    instances: list["_FakeRouter"] = []

    def __init__(self, *a, **kw):
        self.closed = False
        _FakeRouter.instances.append(self)

    async def close(self):
        self.closed = True


def _client(monkeypatch, result=None):
    _FakeRouter.instances = []
    seen = {}

    async def fake_extract(**kw):
        seen.update(kw)
        return result or {"ok": True, "page_quality": {"legible": True, "issues": []},
                          "categories": [], "items": [], "usage": {}}

    monkeypatch.setattr(route_mod, "LLMRouter", _FakeRouter)
    monkeypatch.setattr(route_mod, "extract_menu_file", fake_extract)
    app = FastAPI()
    app.include_router(route_mod.router)
    return TestClient(app), seen


def _body(**over):
    body = {"restaurant_id": "r1", "file_index": 0, "mime_type": "image/jpeg",
            "filename": "p1.jpg", "data_b64": base64.b64encode(b"jpegbytes").decode()}
    body.update(over)
    return body


def test_decodes_and_passes_bytes(monkeypatch):
    client, seen = _client(monkeypatch)
    res = client.post("/brain/menu/extract", json=_body())
    assert res.status_code == 200
    assert seen["data"] == b"jpegbytes"
    assert seen["mime_type"] == "image/jpeg"
    assert seen["filename"] == "p1.jpg"


def test_fresh_router_per_request_and_closed(monkeypatch):
    """Spec §5.4: never the process-wide marketing singleton."""
    client, _ = _client(monkeypatch)
    client.post("/brain/menu/extract", json=_body())
    client.post("/brain/menu/extract", json=_body())
    assert len(_FakeRouter.instances) == 2
    assert all(r.closed for r in _FakeRouter.instances)


def test_failure_result_is_still_200(monkeypatch):
    client, _ = _client(monkeypatch, result={"ok": False, "error_code": "rate_limited", "message": "x"})
    res = client.post("/brain/menu/extract", json=_body())
    assert res.status_code == 200
    assert res.json()["error_code"] == "rate_limited"


def test_invalid_base64_is_400(monkeypatch):
    client, _ = _client(monkeypatch)
    res = client.post("/brain/menu/extract", json=_body(data_b64="!!!not-base64!!!"))
    assert res.status_code == 400


def test_disallowed_mime_is_422(monkeypatch):
    client, _ = _client(monkeypatch)
    res = client.post("/brain/menu/extract", json=_body(mime_type="image/gif"))
    assert res.status_code == 422


def test_file_index_out_of_range_is_422(monkeypatch):
    client, _ = _client(monkeypatch)
    assert client.post("/brain/menu/extract", json=_body(file_index=10)).status_code == 422


def test_route_is_registered_on_the_app():
    from src.app import app
    # FastAPI >= 0.141 wraps include_router() routes in _IncludedRouter, so
    # app.routes has no .path for them; the OpenAPI schema is the stable view.
    assert "/brain/menu/extract" in app.openapi()["paths"]
