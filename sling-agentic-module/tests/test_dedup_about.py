from src.ingest.schemas import IngestedRestaurant
from src.ingest.dedup import merge_records
from src.ingest.about_parser import parse_about


ABOUT = [
    {"id": "service_options", "name": "Service options",
     "options": [{"name": "Delivery", "enabled": True},
                 {"name": "Dine-in", "enabled": True}]},
    {"id": "offerings", "name": "Offerings",
     "options": [{"name": "Vegetarian options", "enabled": True},
                 {"name": "Serves alcohol", "enabled": True}]},
    {"id": "atmosphere", "name": "Atmosphere",
     "options": [{"name": "Cosy", "enabled": True}]},
]


def _google_rec():
    return IngestedRestaurant(
        name="Olive Bar & Kitchen", area="Bandra West", city="mumbai",
        lat=19.06, lng=72.83, source="google", source_id="g-place-123",
        rating=4.4, review_count=3200,
        raw={
            "about": ABOUT,
            "link": "https://www.google.com/maps/place/?cid=12345",
            "cid": "12345",
            "complete_address": {"borough": "Bandra West", "city": "Mumbai",
                                 "postal_code": "400050"},
            "order_online": [{"link": "https://order.example/olive"},
                             {"link": "https://swiggy.example/olive"}],
            "reservations": [{"link": "https://book.example/olive"}],
            "menu": {"link": "https://menu.example/olive"},
            "plus_code": "7JCJ+2X Mumbai",
            "user_reviews": [
                {"id": "r1", "rating": 5, "text": "Great"},
                {"id": "r2", "rating": 1, "text": "Bad"},
            ],
            "reviews_per_rating": {"1": 100, "2": 50, "3": 200, "4": 800, "5": 2050},
        },
    )


def test_dedup_captures_about_and_friends():
    merged = merge_records([_google_rec()])
    g = merged["sources"]["google"]

    # New captures
    assert g["about"] == ABOUT
    assert g["attributes"] == parse_about(ABOUT)
    assert g["completeAddress"] == {"borough": "Bandra West", "city": "Mumbai",
                                    "postal_code": "400050"}
    assert g["orderOnline"] == ["https://order.example/olive",
                                "https://swiggy.example/olive"]
    assert g["reservationLinks"] == ["https://book.example/olive"]
    assert g["menuLink"] == "https://menu.example/olive"
    # URL-direct future-proofing: capture the Maps place URL + CID.
    assert g["url"] == "https://www.google.com/maps/place/?cid=12345"
    assert g["cid"] == "12345"

    # Sanity: attributes carry real signal
    assert "delivery" in g["attributes"]["serviceOptions"]
    assert g["attributes"]["servesAlcohol"] is True

    # No regression on existing google captures
    assert "reviews" in g
    assert len(g["reviews"]) == 2
    assert g["reviewHistogram"] == {"1": 100, "2": 50, "3": 200, "4": 800, "5": 2050}
    assert g["placeId"] == "g-place-123"

    # The google-source attributes must NOT collide with top-level enrichment.
    assert "attributes" not in merged


def test_dedup_about_defensive_when_raw_missing_keys():
    rec = IngestedRestaurant(
        name="Plain Cafe", area="Bandra West", city="mumbai",
        lat=19.06, lng=72.83, source="google", source_id="g-bare",
        rating=4.0, review_count=10, raw={},
    )
    g = merge_records([rec])["sources"]["google"]
    assert g["about"] == []
    assert g["attributes"] == {}
    assert g["completeAddress"] == {}
    assert g["orderOnline"] == []
    assert g["reservationLinks"] == []
    assert g["menuLink"] == ""
    assert g["url"] == ""
    assert g["cid"] == ""


def test_dedup_menu_link_as_string():
    rec = IngestedRestaurant(
        name="Str Menu Cafe", area="Bandra West", city="mumbai",
        lat=19.06, lng=72.83, source="google", source_id="g-str",
        rating=4.0, review_count=10,
        raw={"menu": "https://plainmenu.example"},
    )
    g = merge_records([rec])["sources"]["google"]
    assert g["menuLink"] == "https://plainmenu.example"
