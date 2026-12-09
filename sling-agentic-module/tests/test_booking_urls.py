from src.services.finder.orchestrator import _booking_urls


def _doc(website=None, zurl=None, order_online=None, reservation_links=None, menu_link=None):
    g = {"phone": "022 1234 5678", "placeId": "ChIJtest"}
    if website:
        g["website"] = website
    if order_online is not None:
        g["orderOnline"] = order_online
    if reservation_links is not None:
        g["reservationLinks"] = reservation_links
    if menu_link is not None:
        g["menuLink"] = menu_link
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


def test_ground_truth_order_online_used():
    b = _booking_urls(_doc(order_online=["https://swiggy.com/x", "https://zomato.com/order/y"]))
    assert b.order_online == "https://swiggy.com/x"


def test_ground_truth_reserve_used():
    b = _booking_urls(_doc(reservation_links=["https://book.example.com/reserve"]))
    assert b.reserve == "https://book.example.com/reserve"


def test_ground_truth_menu_used():
    b = _booking_urls(_doc(menu_link="https://testdiner.com/menu"))
    assert b.menu == "https://testdiner.com/menu"


def test_ground_truth_absent_is_none():
    b = _booking_urls(_doc())
    assert b.order_online is None
    assert b.reserve is None
    assert b.menu is None
    # existing fields unchanged
    assert b.google_maps is not None
    assert b.directions is not None


def test_ground_truth_empty_lists_are_none():
    b = _booking_urls(_doc(order_online=[], reservation_links=[]))
    assert b.order_online is None
    assert b.reserve is None
