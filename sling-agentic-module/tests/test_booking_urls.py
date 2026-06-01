from src.services.finder.orchestrator import _booking_urls


def _doc(website=None, zurl=None):
    g = {"phone": "022 1234 5678", "placeId": "ChIJtest"}
    if website:
        g["website"] = website
    src = {"google": g}
    if zurl:
        src["zomato"] = {"url": zurl}
    return {"name": "Test Diner", "area": "Bandra West", "finderSlug": "test-diner-bandra",
            "geo": {"coordinates": [72.83, 19.06]}, "sources": src}


def test_no_search_fallbacks_emitted():
    b = _booking_urls(_doc())
    assert b.zomato_search is None and b.eazydiner_search is None   # the bad UX, gone
    assert b.google_maps and "place_id" in b.google_maps or "query_place_id" in b.google_maps
    assert b.directions is not None


def test_website_surfaced_when_present():
    b = _booking_urls(_doc(website="https://testdiner.com"))
    assert b.website == "https://testdiner.com"
    # junk / non-http website is dropped
    assert _booking_urls(_doc(website="n/a")).website is None


def test_direct_zomato_still_used():
    b = _booking_urls(_doc(zurl="/mumbai/test-diner-bandra/info"))
    assert b.zomato == "https://www.zomato.com/mumbai/test-diner-bandra/info"
