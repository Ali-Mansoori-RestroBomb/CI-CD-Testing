"""Tests for the review-count ABORT-GUARD baked into scripts/backfill_about.py.

The backfill writes surgical `$set`s under sources.google.* and must NEVER reduce
a doc's review count or drop its reviewHistogram. Because we can't dry-run during
a live scrape, the guard runs continuously: per area, snapshot the review signal of
the touched docs BEFORE applying, re-read AFTER, and ABORT the whole run (raise
ReviewClobberError → non-zero exit) the instant any doc loses review signal.
"""
import pytest

from scripts.backfill_about import (
    review_signal,
    assert_no_review_loss,
    apply_backfill,
    ReviewClobberError,
)


# ── pure helpers ────────────────────────────────────────────────────────────
def test_review_signal_counts_and_histogram():
    doc = {"sources": {"google": {"reviews": [1, 2, 3], "reviewHistogram": {"5": 10}}}}
    s = review_signal(doc)
    assert s["reviews"] == 3 and s["hasHistogram"] is True
    assert review_signal({})["reviews"] == 0 and review_signal({})["hasHistogram"] is False


def test_review_signal_defensive_against_none_subtrees():
    assert review_signal({"sources": None})["reviews"] == 0
    assert review_signal({"sources": {"google": None}})["hasHistogram"] is False
    assert review_signal({"sources": {"google": {"reviews": None}}})["reviews"] == 0
    # empty histogram is falsy → not present
    assert review_signal({"sources": {"google": {"reviewHistogram": {}}}})["hasHistogram"] is False


def test_assert_no_review_loss_clean():
    before = {"P1": {"reviews": 60, "hasHistogram": True}}
    after = {"P1": {"reviews": 60, "hasHistogram": True}}
    assert assert_no_review_loss(before, after) == []


def test_assert_no_review_loss_detects_drop():
    before = {"P1": {"reviews": 60, "hasHistogram": True}, "P2": {"reviews": 10, "hasHistogram": True}}
    after = {"P1": {"reviews": 0, "hasHistogram": False}, "P2": {"reviews": 10, "hasHistogram": True}}
    bad = assert_no_review_loss(before, after)
    assert bad == ["P1"]


def test_assert_no_review_loss_detects_histogram_only_loss():
    before = {"P1": {"reviews": 60, "hasHistogram": True}}
    after = {"P1": {"reviews": 60, "hasHistogram": False}}  # reviews kept, histogram gone
    assert assert_no_review_loss(before, after) == ["P1"]


def test_assert_no_review_loss_ignores_gains():
    before = {"P1": {"reviews": 10, "hasHistogram": False}}
    after = {"P1": {"reviews": 60, "hasHistogram": True}}  # gained both → fine
    assert assert_no_review_loss(before, after) == []


# ── async fake collection (mirrors tests/test_backfill_about.py shape) ───────
class FakeColl:
    """Minimal async Mongo collection over an in-memory dict keyed by placeId.

    `update_fn(doc, set_dict)` lets a test sabotage what the $set actually does
    to the stored doc so the guard's before/after comparison can be exercised.
    """

    def __init__(self, docs, update_fn=None):
        # docs: list of full docs (each has sources.google.placeId)
        self.docs = {d["sources"]["google"]["placeId"]: d for d in docs}
        self.update_fn = update_fn or self._default_apply

    @staticmethod
    def _default_apply(doc, set_dict):
        # Honest surgical $set: set dotted paths, never touches reviews/histogram.
        for dotted, val in set_dict.items():
            parts = dotted.split(".")
            cur = doc
            for p in parts[:-1]:
                cur = cur.setdefault(p, {})
            cur[parts[-1]] = val

    def _pid_of(self, query):
        return query.get("sources.google.placeId")

    async def update_one(self, query, update, **kw):
        pid = self._pid_of(query)
        doc = self.docs.get(pid)
        if doc is None:
            return  # no-op (matched=0), never inserts (upsert=False)
        self.update_fn(doc, update["$set"])

    async def find(self, query, projection=None):
        pids = set(query["sources.google.placeId"]["$in"])
        return _Cursor([d for pid, d in self.docs.items() if pid in pids])


class _Cursor:
    def __init__(self, docs):
        self._docs = docs

    async def to_list(self, length=None):
        return list(self._docs)


def _doc(place_id, reviews=60, histogram=True):
    g = {"placeId": place_id}
    if reviews is not None:
        g["reviews"] = [{"text": f"r{i}"} for i in range(reviews)]
    if histogram:
        g["reviewHistogram"] = {"5": reviews}
    return {"sources": {"google": g}, "area": "Bandra West"}


def _rec(place_id, about=None):
    raw = {
        "about": about if about is not None else [],
        "complete_address": {"city": "Mumbai"},
        "order_online": [],
        "reservations": [],
        "menu": {},
    }
    return type("R", (), {"raw": raw, "source": "google", "source_id": place_id})()


# ── integration: honest run keeps reviews → completes ───────────────────────
@pytest.mark.asyncio
async def test_apply_backfill_with_guard_completes_when_reviews_intact():
    coll = FakeColl([_doc("P1", reviews=60), _doc("P2", reviews=12)])

    async def fake_scrape_fn(area):
        return [_rec("P1"), _rec("P2")]

    n = await apply_backfill(coll, ["Bandra West"], scrape_fn=fake_scrape_fn)
    assert n == 2
    # reviews + histogram preserved
    assert len(coll.docs["P1"]["sources"]["google"]["reviews"]) == 60
    assert coll.docs["P1"]["sources"]["google"]["reviewHistogram"] == {"5": 60}
    # about-derived field was written (surgical update ran)
    assert "attributes" in coll.docs["P1"]["sources"]["google"]


# ── SABOTAGE: an update that drops reviews must ABORT the run ────────────────
@pytest.mark.asyncio
async def test_apply_backfill_guard_aborts_on_review_clobber():
    def clobbering_apply(doc, set_dict):
        # Honest surgical part…
        FakeColl._default_apply(doc, set_dict)
        # …plus a regression that WIPES the deep review set.
        doc["sources"]["google"]["reviews"] = []
        doc["sources"]["google"].pop("reviewHistogram", None)

    coll = FakeColl([_doc("P1", reviews=60)], update_fn=clobbering_apply)

    async def fake_scrape_fn(area):
        return [_rec("P1")]

    with pytest.raises(ReviewClobberError) as ei:
        await apply_backfill(coll, ["Bandra West"], scrape_fn=fake_scrape_fn)
    assert "P1" in str(ei.value)


@pytest.mark.asyncio
async def test_no_safety_check_bypasses_guard():
    def clobbering_apply(doc, set_dict):
        FakeColl._default_apply(doc, set_dict)
        doc["sources"]["google"]["reviews"] = []

    coll = FakeColl([_doc("P1", reviews=60)], update_fn=clobbering_apply)

    async def fake_scrape_fn(area):
        return [_rec("P1")]

    # bypass on → no raise even though reviews were wiped
    n = await apply_backfill(coll, ["Bandra West"], scrape_fn=fake_scrape_fn, safety_check=False)
    assert n == 1
