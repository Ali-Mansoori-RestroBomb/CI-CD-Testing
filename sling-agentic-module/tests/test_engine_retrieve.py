import asyncio
from src.services.finder.engine.retrieve import retrieve, _hard_filter
from src.services.finder.engine.types import SearchAnchor, Intent

def test_hard_filter_only_explicit_constraints_no_area():
    f = _hard_filter(Intent(dietary=["veg"], budget_max_inr=500))
    s = str(f)
    assert "area" not in s and "subArea" not in s          # NEVER area
    assert "veg" in s                                       # dietary hard filter present
    assert "600" in s                                       # budget cap present (500 * 1.2 tolerance = 600)

def test_hard_filter_empty_when_no_constraints():
    assert _hard_filter(Intent()) == {}

class FakeColl:
    def __init__(self, docs): self._docs = docs
    def aggregate(self, pipeline):
        # emulate $geoNear: return docs already with a distance field, nearest-first
        self.captured = pipeline
        async def gen():
            for d in self._docs: yield d
        return gen()
class FakeDB:
    def __init__(self, docs): self.finderrestaurants = FakeColl(docs)

def test_retrieve_returns_candidates_nearest_first():
    docs = [{"name":"A","geo":{"coordinates":[72.87,19.30]},"_dist_m":200.0},
            {"name":"B","geo":{"coordinates":[72.88,19.31]},"_dist_m":1500.0}]
    db = FakeDB(docs)
    a = SearchAnchor(19.30, 72.87, "here", 1.5, 7.0)
    out = asyncio.run(retrieve(db, a, Intent(), 1.5))
    assert [c.doc["name"] for c in out] == ["A","B"]
    assert out[0].distance_km == 0.2
    # the pipeline must use $geoNear with the anchor coords and a maxDistance
    assert any("$geoNear" in stage for stage in db.finderrestaurants.captured)
