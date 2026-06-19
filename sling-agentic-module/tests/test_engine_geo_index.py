import asyncio
from scripts import migrate_finder_2dsphere as M

class FakeColl:
    def __init__(self): self.indexes = []
    async def create_index(self, keys, **kw):
        self.indexes.append((tuple(keys), kw)); return "ok"
class FakeDB:
    def __init__(self):
        self.finderrestaurants = FakeColl()

def test_ensure_geo_index_creates_2dsphere():
    db = FakeDB()
    asyncio.run(M.ensure_geo_index(db))
    assert any("2dsphere" in str(k) for k, _ in db.finderrestaurants.indexes)
