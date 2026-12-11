"""Tests for concierge_tools — including Fix 2 (strip) and Fix 4 (whitelist shape)."""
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
    """Fix 4: restaurant_details reads legacy sources.google shape (pre-A4 docs)."""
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
        # Fix 4: rating/reviewCount/openHours must be populated from the legacy shape
        assert summary["rating"] == 4.3
        assert summary["reviewCount"] == 210
        assert summary["openHours"] == "11-23"
    asyncio.run(go())


def test_restaurant_details_reads_new_whitelist_shape():
    """Fix 4: restaurant_details reads A4 whitelist shape — google at top level."""
    from src.services.finder.concierge_tools import restaurant_details
    # A4 doc: google fields promoted to top level, sources.google absent
    doc = {
        "name": "Bawri", "area": "Bandra", "cuisines": ["North Indian"],
        "priceBand": "premium", "perHeadInr": 1800,
        # A4 whitelist shape — google at top level
        "google": {"rating": 4.7, "reviewCount": 890, "openHours": "12-1"},
        # No sources.google key at all
        "attributes": {
            "signature_dishes": ["Laal Maas"],
            "bar": True, "group_friendly": True,
        },
    }
    async def go():
        with patch("src.services.finder.concierge_tools.get_restaurant", new=AsyncMock(return_value=doc)):
            summary, full = await restaurant_details("bawri")
        assert summary["found"] is True
        # Fix 4: must read from doc["google"], not doc["sources"]["google"]
        assert summary["rating"] == 4.7, "rating must be read from doc.google (A4 shape)"
        assert summary["reviewCount"] == 890
        assert summary["openHours"] == "12-1"
        assert summary["bar"] is True
    asyncio.run(go())


def test_restaurant_details_prefers_top_level_google_over_sources():
    """Fix 4: when both doc.google and sources.google exist, top-level wins."""
    from src.services.finder.concierge_tools import restaurant_details
    doc = {
        "name": "Test Place", "area": "Colaba", "cuisines": ["Continental"],
        "priceBand": "mid", "perHeadInr": 900,
        "google": {"rating": 4.5, "reviewCount": 300, "openHours": "10-22"},
        "sources": {"google": {"rating": 3.1, "reviewCount": 50}},  # stale
        "attributes": {},
    }
    async def go():
        with patch("src.services.finder.concierge_tools.get_restaurant", new=AsyncMock(return_value=doc)):
            summary, _ = await restaurant_details("test-place")
        assert summary["rating"] == 4.5, "top-level google must win over sources.google"
        assert summary["reviewCount"] == 300
    asyncio.run(go())

def test_find_restaurants_open_now_appends_to_query():
    import asyncio
    from unittest.mock import patch
    from src.services.finder.concierge_tools import find_restaurants
    from src.models.finder import RecommendResponse
    captured = {}

    async def fake_recommend(req, device_id):
        captured["raw"] = req.rawQuery
        return RecommendResponse(pick=None, backups=[], confidence="no_match",
                                 query_struct={"raw": req.rawQuery}, recId=0,
                                 why="", relaxed=[])

    async def go():
        with patch("src.services.finder.concierge_tools.recommend", new=fake_recommend):
            await find_restaurants("ice cream", device_id="d1", area="mira road", open_now=True)
            assert captured["raw"].endswith("open now")
            await find_restaurants("ice cream", device_id="d1", area="mira road", open_now=False)
            assert not captured["raw"].endswith("open now")
    asyncio.run(go())
