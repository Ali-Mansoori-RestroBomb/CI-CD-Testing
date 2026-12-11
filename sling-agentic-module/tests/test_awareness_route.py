"""Route tests — POST /brain/awareness/profile/generate, GET /brain/awareness/profile/{rid}."""

from unittest.mock import patch, AsyncMock


def test_generate_route_computes_and_saves(client):
    prof = {"restaurantId": "r1", "spotSemantics": {"kind": "slot"}}
    with patch("src.routes.awareness.compute_profile", new=AsyncMock(return_value=prof)), \
         patch("src.routes.awareness.save_profile", new=AsyncMock()) as save:
        resp = client.post("/brain/awareness/profile/generate", json={"restaurant_id": "r1"})
    assert resp.status_code == 200
    assert resp.json()["spotSemantics"]["kind"] == "slot"
    save.assert_awaited_once()


def test_get_route_reads(client):
    with patch("src.routes.awareness.get_profile", new=AsyncMock(return_value={"spotSemantics": {"kind": "seat"}})):
        resp = client.get("/brain/awareness/profile/r1")
    assert resp.status_code == 200 and resp.json()["spotSemantics"]["kind"] == "seat"


def test_get_route_missing_returns_null(client):
    with patch("src.routes.awareness.get_profile", new=AsyncMock(return_value=None)):
        resp = client.get("/brain/awareness/profile/r1")
    assert resp.status_code == 200 and resp.json()["profile"] is None


from unittest.mock import patch as _patch, AsyncMock as _AM

def test_live_route_returns_snapshot(client):
    snap = {"restaurantId": "r1", "openSpots": 3, "mode": "busy", "alerts": [], "spotKindNow": "slot"}
    with _patch("src.routes.awareness.compute_live_state", new=_AM(return_value=snap)):
        resp = client.get("/brain/awareness/live/r1")
    assert resp.status_code == 200
    assert resp.json()["mode"] == "busy" and resp.json()["openSpots"] == 3
