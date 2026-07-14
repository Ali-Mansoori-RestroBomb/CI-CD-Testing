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


from unittest.mock import AsyncMock as _AM
def test_upsell_log_route(client):
    with patch("src.routes.floor.log_upsell", new=_AM()) as lg:
        resp = client.post("/brain/floor/upsell/log", json={"restaurant_id": "r1", "item_id": "i1", "item_name": "Pancake"})
    assert resp.status_code == 200 and resp.json()["ok"] is True
    lg.assert_awaited_once()


def test_reconcile_route(client):
    with patch("src.routes.floor.reconcile_all_due", new=_AM(return_value=5)):
        resp = client.post("/brain/floor/upsell/reconcile", json={})
    assert resp.status_code == 200 and resp.json()["resolved"] == 5
