from src.ingest.about_parser import parse_about


def _section(sid, name, options):
    return {"id": sid, "name": name,
            "options": [{"name": o, "enabled": True} for o in options]}


REALISTIC_ABOUT = [
    _section("service_options", "Service options",
             ["Delivery", "Dine-in", "Takeaway"]),
    _section("offerings", "Offerings",
             ["Vegetarian options", "Halal food", "Serves alcohol", "Beer", "Cocktails"]),
    _section("amenities", "Amenities",
             ["Free Wi-Fi", "Air-conditioned"]),
    _section("accessibility", "Accessibility",
             ["Wheelchair-accessible entrance"]),
    _section("planning", "Planning",
             ["Accepts reservations"]),
    _section("atmosphere", "Atmosphere",
             ["Cosy", "Romantic"]),
    _section("crowd", "Crowd",
             ["Family-friendly"]),
    _section("children", "Children",
             ["Good for kids"]),
    _section("parking", "Parking",
             ["Valet parking"]),
    _section("popular_for", "Popular for",
             ["Dinner"]),
]


def test_parse_about_realistic():
    out = parse_about(REALISTIC_ABOUT)

    assert set(["delivery", "dine_in", "takeaway"]) <= set(out["serviceOptions"])
    assert set(["vegetarian_options", "halal"]) <= set(out["dietary"])
    assert out["servesAlcohol"] is True
    assert set(["wifi", "air_conditioning"]) <= set(out["amenities"])
    assert out["wheelchairAccessible"] is True
    assert out["acceptsReservations"] is True
    assert set(["cosy", "romantic"]) <= set(out["atmosphere"])
    assert "family_friendly" in out["crowd"]
    assert out["goodForKids"] is True
    assert "valet" in out["parking"]
    assert "dinner" in out["mealTimes"]


def test_parse_about_cozy_normalises():
    out = parse_about([_section("atmosphere", "Atmosphere", ["Cozy"])])
    assert "cosy" in out["atmosphere"]


def test_parse_about_none():
    assert parse_about(None) == {}


def test_parse_about_empty():
    assert parse_about([]) == {}


def test_parse_about_only_unknown_options():
    fixture = [
        _section("service_options", "Service options", ["Teleportation pickup"]),
        _section("offerings", "Offerings", ["Quantum tasting menu"]),
        _section("atmosphere", "Atmosphere", ["Indescribable"]),
    ]
    assert parse_about(fixture) == {}


def test_parse_about_disabled_option_ignored():
    fixture = [
        {"id": "service_options", "name": "Service options",
         "options": [{"name": "Delivery", "enabled": False}]},
    ]
    assert parse_about(fixture) == {}


def test_parse_about_missing_enabled_treated_present():
    fixture = [
        {"id": "service_options", "name": "Service options",
         "options": [{"name": "Delivery"}]},
    ]
    assert "delivery" in parse_about(fixture)["serviceOptions"]


def test_parse_about_defensive_against_malformed_items():
    fixture = [
        {},
        {"id": "service_options"},
        {"id": "service_options", "options": None},
        {"id": "service_options", "options": [{"name": "Dine-in", "enabled": True}]},
    ]
    out = parse_about(fixture)
    assert "dine_in" in out["serviceOptions"]
