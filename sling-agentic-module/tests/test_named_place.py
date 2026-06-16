import pytest
from src.services.finder import named_place as NP


# ── detect_candidate (pure) ──────────────────────────────────────────────────

@pytest.mark.parametrize("msg,expect_name,expect_lead", [
    ("how is Therapy borivali?", "Therapy borivali", True),
    ("tell me about Tight House", "Tight House", True),
    ("Therapy borivali", "Therapy borivali", False),
    ("how about Tight House", "Tight House", True),
    ("pasta hub mahavir nagar", "pasta hub mahavir nagar", False),
    ("how chadhas in mira road?", "chadhas in mira road", True),   # bare "how" stripped
    ("whats tight house like", "tight house like", True),
])
def test_detect_fires_on_named_place(msg, expect_name, expect_lead):
    cand, lead = NP.detect_candidate(msg)
    assert cand == expect_name
    assert lead is expect_lead


@pytest.mark.parametrize("msg", [
    "biryani", "cafe", "clubs", "ice cream", "drinks",
    "cozy date night", "something cheaper under 500", "best cafe near me",
    "", "  ", "ok",
    "how are you", "hey", "hello there", "thanks", "what should i eat",  # greetings/chit-chat
])
def test_detect_skips_category_and_vibe(msg):
    cand = NP.detect_candidate(msg)[0]
    assert cand is None


# ── resolve_place (fake catalog) ─────────────────────────────────────────────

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
    {"finderSlug": "waffle-you", "name": "Waffle & You", "area": "Andheri",
     "sources": {"google": {"rating": 4.3, "userRatingsTotal": 600}}},
]


@pytest.mark.asyncio
async def test_resolve_connector_split_and_apostrophe():
    # "how chadhas in mira road?" → strip "how" → "chadhas in mira road"
    # → split on " in " → name "chadhas" → apostrophe-insensitive match.
    col = FakeColl(CATALOG)
    cand, lead = NP.detect_candidate("how chadhas in mira road?")
    r = await NP.resolve_place(col, cand, lead)
    assert r and r["slug"] == "chadhas-mb"


@pytest.mark.asyncio
async def test_resolve_greeting_does_not_hijack():
    # "how are you" → strip "how are" → "you" → must NOT match "Waffle & You"
    col = FakeColl(CATALOG)
    cand, lead = NP.detect_candidate("how are you")
    r = await NP.resolve_place(col, cand, lead) if cand else None
    assert r is None


@pytest.mark.asyncio
async def test_resolve_exact_name():
    col = FakeColl(CATALOG)
    r = await NP.resolve_place(col, "Tight House", had_lead=True)
    assert r and r["slug"] == "tight-house-bw"


@pytest.mark.asyncio
async def test_resolve_prefers_area_hint():
    # "Therapy borivali" must pick the Borivali one, not Dessert Therapy (Juhu)
    col = FakeColl(CATALOG)
    r = await NP.resolve_place(col, "Therapy borivali", had_lead=False)
    assert r and r["slug"] == "therapy-bw"


@pytest.mark.asyncio
async def test_resolve_skips_category_word():
    # "cafe in borivali" must NOT match the literal place named "Cafe"
    col = FakeColl(CATALOG)
    r = await NP.resolve_place(col, "cafe in borivali", had_lead=False)
    assert r is None


@pytest.mark.asyncio
async def test_resolve_no_match_returns_none():
    col = FakeColl(CATALOG)
    r = await NP.resolve_place(col, "nonexistent place xyz", had_lead=True)
    assert r is None
