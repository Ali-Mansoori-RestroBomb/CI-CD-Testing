# tests/test_engine_place.py
import asyncio
import re
from src.services.finder.engine import place as P


class FakeCursor:
    def __init__(self, docs): self._docs = docs
    def limit(self, n): self._docs = self._docs[:n]; return self
    def __aiter__(self):
        async def gen():
            for d in self._docs:
                yield d
        return gen()


class FakeColl:
    def __init__(self, docs): self._docs = docs
    def find(self, flt, proj=None):
        rx = ((flt or {}).get("name") or {}).get("$regex")
        docs = self._docs
        if rx:
            pat = re.compile(rx, re.I)
            docs = [d for d in docs if pat.search(d.get("name", ""))]
        return FakeCursor(list(docs))


class FakeDB:
    def __init__(self, docs): self.finderrestaurants = FakeColl(docs)


DOCS = [
    {"name": "Chadha's The North Indian Food Corner", "finderSlug": "chadhas"},
    {"name": "Dilip juice centre", "finderSlug": "dilip"},
    {"name": "M3 Fast Food and Juice Centre", "finderSlug": "m3"},
    {"name": "Haji Ali Juice Centre", "finderSlug": "haji"},
    {"name": "Therapy Borivali", "finderSlug": "therapy"},
]


def _r(name):
    return asyncio.run(P.resolve_venue(FakeDB(DOCS), name))


def test_typo_in_first_word():
    assert _r("chadhass")["finderSlug"] == "chadhas"          # trailing typo
    assert _r("dillip juice center")["finderSlug"] == "dilip"  # typo + spelling variant

def test_apostrophe_insensitive():
    assert _r("chadhas")["finderSlug"] == "chadhas"

def test_partial_name_matches():
    assert _r("M3 fast food")["finderSlug"] == "m3"           # partial of longer name

def test_distinctive_anchor_not_common_word():
    # 'Dilip juice centre' must resolve to Dilip, NOT Haji Ali (both share juice+centre)
    assert _r("Dilip juice centre")["finderSlug"] == "dilip"

def test_no_confident_match_returns_none():
    assert _r("zzzqwer nonexistent place") is None
