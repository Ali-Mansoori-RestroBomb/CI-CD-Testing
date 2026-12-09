import asyncio
from src.services.finder.engine.retrieve import retrieve, _hard_filter
from src.services.finder.engine.types import SearchAnchor, Intent

def test_hard_filter_only_explicit_constraints_no_area():
    f = _hard_filter(Intent(dietary=["veg"], budget_max_inr=500))
    s = str(f)
    assert "area" not in s and "subArea" not in s          # NEVER area
    assert "dietary" not in s                               # dietary is NOT a Mongo filter (field empty)
    assert "600" in s                                       # budget cap present (500 * 1.2 tolerance = 600)

def test_diet_blocks_veg_only_excludes_pure_meat():
    from src.services.finder.engine.retrieve import _diet_blocks
    veg = ["veg"]
    assert _diet_blocks({"cuisines": ["Seafood restaurant"]}, veg)                 # pure meat -> blocked
    assert _diet_blocks({"cuisines": ["Kebab shop", "Mughlai restaurant"]}, veg)   # all non-veg -> blocked
    assert not _diet_blocks({"cuisines": ["North Indian restaurant", "Seafood"]}, veg)  # mixed -> kept (has veg)
    assert not _diet_blocks({"cuisines": ["Vegetarian restaurant"]}, veg)          # veg -> kept
    assert not _diet_blocks({"cuisines": ["Cafe"]}, veg)                           # general -> kept
    assert not _diet_blocks({"cuisines": []}, veg)                                 # unknown -> kept
    assert not _diet_blocks({"cuisines": ["Seafood restaurant"]}, [])              # no veg ask -> kept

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


def test_category_clause_pushes_cuisine_into_query():
    import re
    from src.services.finder.engine.retrieve import _category_clause
    from src.services.finder.engine.types import Intent
    assert _category_clause(Intent()) is None                       # no category -> no clause
    c = _category_clause(Intent(categories=["health food restaurant", "salad shop"]))
    assert "cuisines" in c                                          # matches on cuisines
    rx = c["cuisines"]["$regex"]
    # the regex must actually match the real catalog cuisine strings (re.escape
    # backslash-escapes spaces, but the regex still matches a literal space)
    assert re.search(rx, "Health food restaurant", re.I)
    assert re.search(rx, "Salad shop", re.I)
    assert not re.search(rx, "Lounge bar", re.I)                    # not an off-category

def test_retrieve_ands_category_into_geonear_query():
    import asyncio
    from src.services.finder.engine.retrieve import retrieve
    from src.services.finder.engine.types import SearchAnchor, Intent
    docs = [{"name":"H","geo":{"coordinates":[72.87,19.30]},"_dist_m":300.0}]
    db = FakeDB(docs)
    a = SearchAnchor(19.30, 72.87, "here", 1.5, 7.0)
    asyncio.run(retrieve(db, a, Intent(categories=["health food restaurant"]), 3.0))
    geonear = [s for s in db.finderrestaurants.captured if "$geoNear" in s][0]["$geoNear"]
    assert "cuisines" in str(geonear["query"])                      # category pushed into the geo query


def test_is_eatery_filters_non_food():
    from src.services.finder.engine.retrieve import _is_eatery
    assert _is_eatery({"cuisines": ["Fast food restaurant"]})
    assert _is_eatery({"cuisines": ["Cake shop"]})
    assert _is_eatery({"cuisines": ["Gift shop", "Cafe"]})      # mixed -> the food tag wins
    assert _is_eatery({"cuisines": []})                          # unknown -> keep
    assert not _is_eatery({"cuisines": ["Gift shop"]})          # the live bug: gift shop
    assert not _is_eatery({"cuisines": ["Beauty salon"]})
    assert not _is_eatery({"cuisines": ["Gym"]})
