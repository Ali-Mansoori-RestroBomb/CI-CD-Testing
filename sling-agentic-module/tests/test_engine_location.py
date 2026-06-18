import asyncio
from src.services.finder.engine.location import resolve_anchor
from src.services.finder.engine.types import LocationFrame

async def fake_geocode(name):
    return {"bandra": (19.06, 72.83), "juhu beach": (19.10, 72.83)}.get(name.lower())

def R(frame, gps): return asyncio.run(resolve_anchor(frame, gps, geocode=fake_geocode))

def test_here_uses_gps():
    a = R(LocationFrame(mode="here"), (19.30, 72.87))
    assert a.mode == "here" and (a.lat, a.lng) == (19.30, 72.87) and a.max_radius_km == 7.0

def test_unspecified_defaults_to_here_gps():
    a = R(LocationFrame(mode="unspecified"), (19.30, 72.87))
    assert a.mode == "here" and a.lat == 19.30

def test_there_area_geocodes_to_coords():
    a = R(LocationFrame(mode="there", place_name="Bandra", place_kind="area"), (19.30, 72.87))
    assert a.mode == "there" and (a.lat, a.lng) == (19.06, 72.83)

def test_landmark_uses_tight_radius():
    a = R(LocationFrame(mode="there", place_name="Juhu beach", place_kind="landmark"), (None, None))
    assert (a.lat, a.lng) == (19.10, 72.83) and a.max_radius_km == 4.0

def test_no_gps_and_unresolved_place_returns_none_to_ask():
    a = R(LocationFrame(mode="there", place_name="Nowhereville", place_kind="area"), (None, None))
    assert a is None

def test_no_gps_unspecified_returns_none_to_ask():
    a = R(LocationFrame(mode="unspecified"), (None, None))
    assert a is None
