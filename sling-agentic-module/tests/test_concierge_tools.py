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

def test_restaurant_details_returns_extended_fields():
    from src.services.finder.concierge_tools import restaurant_details
    doc = {
        "name": "Rasile", "area": "Mira Road", "cuisines": ["North Indian"],
        "priceBand": "value", "perHeadInr": 400,
        "sources": {"google": {"rating": 4.3, "reviewCount": 210, "openHours": "11-23"}},
        "attributes": {
            "signature_dishes": ["Dal Makhani", "Kulcha", "Lassi", "Extra"],
            "ambience": ["lively"], "bar": False, "group_friendly": True,
            "specialty_cuisine": "punjabi", "audience": ["families", "kids"],
        },
    }
    async def go():
        with patch("src.services.finder.concierge_tools.get_restaurant", new=AsyncMock(return_value=doc)):
            summary, full = await restaurant_details("rasile")
        assert summary["found"] is True
        assert summary["signatureDishes"] == ["Dal Makhani", "Kulcha", "Lassi"]  # capped 3
        assert summary["perHeadInr"] == 400
        assert summary["group_friendly"] is True
        assert summary["kid_friendly"] is True          # derived from audience
        assert summary["specialty"] == "punjabi"
    asyncio.run(go())
