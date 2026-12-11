from unittest.mock import patch, AsyncMock


def test_advisor_route_returns_ranked_items(client):
    fake = {"items": [{"id": "stock:i1", "category": "stock", "title": "t", "priority": 1.2}], "generated_at": None}

    async def fake_cached(rid, kind, ttl, compute, refresh=False):
        return await compute()

    with patch("src.routes.advisor.cached_report", new=fake_cached), \
         patch("src.routes.advisor.compute_advisor", new=AsyncMock(return_value=fake)):
        resp = client.get("/brain/advisor/666f6f6f6f6f6f6f6f6f6f6f")
    assert resp.status_code == 200
    body = resp.json()
    assert body["items"][0]["category"] == "stock"
