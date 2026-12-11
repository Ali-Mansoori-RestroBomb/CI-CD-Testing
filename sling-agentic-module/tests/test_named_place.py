import pytest
from src.services.finder import named_place as NP


# ── resolve_place (fake catalog) ─────────────────────────────────────────────
# The LLM extracts the clean venue name; this module only RESOLVES it.

class _Cur:
    def __init__(self, docs): self._d = docs
    async def to_list(self, length=None): return self._d[:length] if length else self._d


class FakeColl:
    """Mocks both the exact-name find() and name_search's $search aggregate()."""
    def __init__(self, docs): self.docs = docs

    def find(self, q, proj=None):
        import re
        rx = q.get("name", {}).get("$regex", "")
        pat = re.compile(rx, re.I)
        out = [d for d in self.docs
               if pat.search(d["name"]) and (d.get("sources") or {}).get("google")]
        return _Cur(out)

    def aggregate(self, pipeline):
        # crude $search autocomplete: apostrophe-insensitive substring on name,
        # google-sourced only (mirrors name_search._build_pipeline filter)
        def _n(s): return (s or "").lower().replace("'", "").replace("’", "")
        q = _n(pipeline[0]["$search"]["autocomplete"]["query"])
        out = []
        for d in self.docs:
            if q in _n(d["name"]) and (d.get("sources") or {}).get("google"):
                g = (d.get("sources") or {}).get("google") or {}
                out.append({"finderSlug": d["finderSlug"], "name": d["name"],
                            "area": d.get("area"), "priceBand": d.get("priceBand"),
                            "sources": {"google": {"rating": g.get("rating")}}})
        return _Cur(out)


CATALOG = [
    {"finderSlug": "tight-house-bw", "name": "Tight House", "area": "Borivali West",
     "sources": {"google": {"rating": 4.0, "userRatingsTotal": 1999}}},
    {"finderSlug": "therapy-bw", "name": "THERAPY Borivali", "area": "Borivali West",
     "sources": {"google": {"rating": 4.2, "userRatingsTotal": 800}}},
    {"finderSlug": "dessert-therapy-juhu", "name": "Dessert Therapy", "area": "Juhu",
     "sources": {"google": {"rating": 4.5, "userRatingsTotal": 1200}}},
    {"finderSlug": "cafe-panvel", "name": "Cafe", "area": "Panvel",
     "sources": {"google": {"rating": 3.9, "userRatingsTotal": 50}}},
    {"finderSlug": "chadhas-mb", "name": "Chadha's The North Indian Food Corner",
     "area": "Mira Bhayandar", "sources": {"google": {"rating": 4.1, "userRatingsTotal": 300}}},
    {"finderSlug": "pasta-hub", "name": "Pasta Hub - Mumbai", "area": "Kandivali West",
     "sources": {"google": {"rating": 4.8, "userRatingsTotal": 400}}},
    {"finderSlug": "waffle-you", "name": "Waffle & You", "area": "Andheri",
     "sources": {"google": {"rating": 4.3, "userRatingsTotal": 600}}},
]


@pytest.mark.asyncio
async def test_resolve_exact_name():
    r = await NP.resolve_place(FakeColl(CATALOG), "Tight House")
    assert r and r["slug"] == "tight-house-bw"


@pytest.mark.asyncio
async def test_resolve_prefers_area_hint():
    # "Therapy" + area "borivali" → Borivali one, not Dessert Therapy (Juhu)
    r = await NP.resolve_place(FakeColl(CATALOG), "Therapy", "borivali")
    assert r and r["slug"] == "therapy-bw"


@pytest.mark.asyncio
async def test_resolve_apostrophe_insensitive():
    # user types "chadhas" → matches "Chadha's The North Indian Food Corner"
    r = await NP.resolve_place(FakeColl(CATALOG), "chadhas", "mira road")
    assert r and r["slug"] == "chadhas-mb"


@pytest.mark.asyncio
async def test_resolve_prefix_match():
    # "pasta hub" → "Pasta Hub - Mumbai"
    r = await NP.resolve_place(FakeColl(CATALOG), "pasta hub")
    assert r and r["slug"] == "pasta-hub"


@pytest.mark.asyncio
async def test_resolve_single_common_word_does_not_hijack():
    # a stray "you" must NOT match "Waffle & You" (single word → prefix only)
    r = await NP.resolve_place(FakeColl(CATALOG), "you")
    assert r is None


@pytest.mark.asyncio
async def test_resolve_unknown_name_returns_none():
    r = await NP.resolve_place(FakeColl(CATALOG), "nonexistent place xyz")
    assert r is None


@pytest.mark.asyncio
async def test_resolve_too_short_returns_none():
    assert await NP.resolve_place(FakeColl(CATALOG), "x") is None


def test_strong_match_typo_tolerance():
    # Atlas already returns the right doc for a typo; _strong_match must accept it.
    assert NP._strong_match("chadhass", "Chadha's The North Indian Food Corner")
    assert NP._strong_match("monoply", "Monopoly Restaurant And Juice House")
    assert NP._strong_match("therpy", "THERAPY Borivali")
    assert NP._strong_match("tight hous", "Tight House")
    # but a genuinely different name must NOT fuzzy-match
    assert not NP._strong_match("chadhass", "Chacha's Cafe")
    assert not NP._strong_match("pizza", "Paradise Biryani")


@pytest.mark.asyncio
async def test_resolve_rejects_bare_category_word():
    # defense-in-depth: even if the LLM slips and hands us "food"/"pizza", we
    # must not resolve to a place literally named that.
    cat = CATALOG + [
        {"finderSlug": "food-x", "name": "Food", "area": "X",
         "sources": {"google": {"rating": 4.0, "userRatingsTotal": 10}}},
        {"finderSlug": "pizza-x", "name": "Pizza", "area": "Y",
         "sources": {"google": {"rating": 4.0, "userRatingsTotal": 10}}},
    ]
    assert await NP.resolve_place(FakeColl(cat), "food") is None
    assert await NP.resolve_place(FakeColl(cat), "pizza", "bandra") is None
