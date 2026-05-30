import asyncio
from unittest.mock import patch, AsyncMock
from src.services.finder.concierge_tools import find_restaurants, _summarize

def test_summarize_compacts_pick():
    full = {"pick": {"slug": "x", "name": "X", "area": "Bandra", "cuisines": ["Bar"], "priceBand": "mid"},
            "backups": [{"slug": "y", "name": "Y", "area": "Bandra"}],
            "confidence": "public-only", "relaxed": [], "no_match": None}
    s = _summarize(full)
    assert s["pick"]["name"] == "X"
    assert s["confidence"] == "public-only"
    assert "bookingUrls" not in s["pick"]  # compact — no heavy fields

def test_find_restaurants_returns_summary_and_full():
    fake = {"pick": {"slug": "x", "name": "X", "area": "Bandra", "cuisines": [], "priceBand": "mid"},
            "backups": [], "confidence": "public-only", "relaxed": [], "no_match": None,
            "why": "great", "recId": 1}
    async def go():
        with patch("src.services.finder.concierge_tools.recommend", new=AsyncMock()) as m:
            from src.models.finder import RecommendResponse
            m.return_value = RecommendResponse(**{**fake, "query_struct": {"raw": "x"}})
            summary, full = await find_restaurants("biryani in bandra", device_id="d1")
            assert summary["pick"]["name"] == "X"
            assert full["pick"]["slug"] == "x"
    asyncio.run(go())
