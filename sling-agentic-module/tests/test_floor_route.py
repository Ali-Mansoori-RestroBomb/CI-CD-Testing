# tests/test_floor_route.py
from unittest.mock import patch, AsyncMock


def test_floor_route_returns_signals(client):
    payload = {"signals": [{"id": "pace:busy", "type": "pace", "severity": "momentum",
                            "urgency": 0.6, "message": "Peak chal raha hai", "sub": "", "action": None}]}
    with patch("src.routes.floor.compute_floor_signals", new=AsyncMock(return_value=payload)):
        resp = client.post("/brain/floor/signals", json={"restaurant_id": "r1", "role": "manager"})
    assert resp.status_code == 200
    assert resp.json()["signals"][0]["type"] == "pace"

def test_floor_route_defaults_role_floor(client):
    seen = {}
    async def fake(rid, role):
        seen["role"] = role
        return {"signals": []}
    with patch("src.routes.floor.compute_floor_signals", new=fake):
        client.post("/brain/floor/signals", json={"restaurant_id": "r1"})
    assert seen["role"] == "floor"
