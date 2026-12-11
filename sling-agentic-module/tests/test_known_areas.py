import asyncio
from src.services.finder import locations


class _FakeColl:
    def __init__(self, vals): self._vals = vals
    async def distinct(self, field):
        return self._vals.get(field, [])


class _FakeDB:
    def __init__(self, area, sub): self.finderrestaurants = _FakeColl({"area": area, "subArea": sub})


def test_known_areas_unions_area_and_subarea(monkeypatch):
    db = _FakeDB(["Bandra West", "Andheri"], ["Lokhandwala", "Andheri"])
    monkeypatch.setattr(locations, "_db", lambda: db)
    locations._known_cache.clear()
    try:
        out = asyncio.run(locations.known_areas())
        assert "bandra west" in out and "lokhandwala" in out
        assert out.count("andheri") == 1
    finally:
        locations._known_cache.clear()
