import asyncio
from datetime import datetime, timezone, timedelta
from unittest.mock import patch, MagicMock, AsyncMock

from bson import ObjectId

from src.orchestrator import advice_ledger as al
from tests.conftest import FAKE_RID, FakeCollection, LoggingFakeDatabase

def _fake_coll(open_docs):
    coll = MagicMock()
    cur = MagicMock(); cur.to_list = AsyncMock(return_value=open_docs)
    coll.find = MagicMock(return_value=cur)
    coll.update_one = AsyncMock()
    return coll

def test_daily_loss_only_accrues_for_stock_and_dead_hour():
    assert al._daily_loss({"category": "stock", "impact_inr": 400}) == 400
    assert al._daily_loss({"category": "dead_hour", "impact_inr": 90}) == 90
    assert al._daily_loss({"category": "payments", "impact_inr": 880}) == 0

def test_persisted_item_escalates_with_accrued_loss():
    now = datetime(2026, 7, 7, tzinfo=timezone.utc)
    open_docs = [{"_id": "d1", "itemId": "stock:i1", "firstSeenAt": now - timedelta(days=3),
                  "dailyLoss": 400, "resolvedAt": None}]
    items = [{"id": "stock:i1", "category": "stock", "impact_inr": 400, "urgency": 1.0, "title": "Avocado khatam"}]
    async def go():
        with patch.object(al, "_coll", return_value=_fake_coll(open_docs)):
            return await al.review_and_record("r1", items, now=now)
    out = asyncio.run(go())
    it = items[0]
    assert it.get("escalated") is True
    assert it["days_pending"] == 3 and it["accrued_loss_inr"] == 1200   # 400/day × 3
    assert "3 din" in it["title"] and "1200" in it["title"]
    assert out["acknowledgments"] == []                                  # nothing resolved

def test_resolved_item_yields_acknowledgment():
    now = datetime(2026, 7, 7, tzinfo=timezone.utc)
    open_docs = [{"_id": "d1", "itemId": "stock:i1", "category": "stock", "label": "Avocado",
                  "firstSeenAt": now - timedelta(days=2), "dailyLoss": 400, "resolvedAt": None}]
    items = [{"id": "payments:unpaid", "category": "payments", "impact_inr": 500, "urgency": 0.7, "title": "unpaid"}]
    async def go():
        coll = _fake_coll(open_docs)
        with patch.object(al, "_coll", return_value=coll):
            res = await al.review_and_record("r1", items, now=now)
            return res, coll
    out, coll = asyncio.run(go())
    assert out["acknowledgments"] and "✅" in out["acknowledgments"][0]
    assert coll.update_one.await_count >= 1  # resolvedAt was set via update_one

def test_no_mongo_degrades_gracefully():
    items = [{"id": "x", "category": "stock", "impact_inr": 400, "urgency": 1.0, "title": "t"}]
    async def go():
        with patch.object(al, "_coll", return_value=None):
            return await al.review_and_record("r1", items)
    out = asyncio.run(go())
    assert out == {"acknowledgments": []} and items[0].get("escalated") is None

def test_get_history_returns_every_suggestion_ever():
    docs = [{"itemId": "stock:i1", "resolvedAt": "x"}, {"itemId": "payments:unpaid", "resolvedAt": None}]
    coll = MagicMock()
    cur = MagicMock(); cur.sort = MagicMock(return_value=cur); cur.to_list = AsyncMock(return_value=docs)
    coll.find = MagicMock(return_value=cur)
    async def go():
        with patch.object(al, "_coll", return_value=coll):
            allh = await al.get_history("r1")
            await al.get_history("r1", include_resolved=False)
            return allh, coll
    allh, coll = asyncio.run(go())
    assert len(allh) == 2                                          # resolved + open, nothing dropped
    assert coll.find.call_args_list[-1][0][0].get("resolvedAt") is None  # open-only filter applied


def test_item_label_prefers_ingredient_name():
    it = {'id': 'stock:6a3618029aeb6f102d024835',
          'title': '⚠️ Tomato Ketchup khatam (-270 piece) — reorder karo',
          'action': {'params': {'ingredient_name': 'Tomato Ketchup'}}}
    assert al._item_label(it) == 'Tomato Ketchup'


def test_item_label_falls_back_to_cleaned_title():
    it = {'id': 'stock:abc', 'title': '⚠️ Oregano Flakes khatam (-79 piece) — reorder karo'}
    assert al._item_label(it) == 'Oregano Flakes'


def test_resolved_ack_uses_label_not_id():
    # Labeled row → ack carries the label (full flow, not just the formatter).
    now = datetime(2026, 7, 7, tzinfo=timezone.utc)
    open_docs = [{"_id": "d1", "itemId": "stock:6a3618029aeb6f102d024835", "category": "stock",
                  "label": "Tomato Ketchup", "firstSeenAt": now - timedelta(days=1),
                  "dailyLoss": 400, "resolvedAt": None}]
    async def go():
        with patch.object(al, "_coll", return_value=_fake_coll(open_docs)):
            return await al.review_and_record("r1", [], now=now)
    out = asyncio.run(go())
    assert len(out["acknowledgments"]) == 1
    assert 'Tomato Ketchup' in out["acknowledgments"][0]
    assert '6a3618029aeb6f102d024835' not in out["acknowledgments"][0]


def _fake_ing_coll(named_docs):
    """named_docs: list of {'_id': ..., 'name': ...} the ingredients lookup returns."""
    coll = MagicMock()
    cur = MagicMock(); cur.to_list = AsyncMock(return_value=named_docs)
    coll.find = MagicMock(return_value=cur)
    return coll


def test_legacy_row_without_label_resolves_ingredient_name():
    # Legacy ledger row (pre-label) whose id tail is an ingredient ObjectId —
    # the ack must show the ingredient's NAME, looked up at ack time.
    now = datetime(2026, 7, 7, tzinfo=timezone.utc)
    oid = "6a34779c7461c4c3d8ece946"
    open_docs = [{"_id": "d1", "itemId": f"stock:{oid}", "category": "stock",
                  "firstSeenAt": now - timedelta(days=2), "dailyLoss": 400, "resolvedAt": None}]
    async def go():
        with patch.object(al, "_coll", return_value=_fake_coll(open_docs)), \
             patch.object(al, "_get_db", return_value=MagicMock()), \
             patch.object(al, "_ing_coll", return_value=_fake_ing_coll([{"_id": oid, "name": "Maida"}])):
            return await al.review_and_record("r1", [], now=now)
    out = asyncio.run(go())
    assert len(out["acknowledgments"]) == 1
    assert "Maida" in out["acknowledgments"][0]
    assert oid not in out["acknowledgments"][0]


def test_legacy_row_unresolvable_is_dropped_not_shown_raw():
    # If no label and the id can't be resolved to a name, DROP the ack —
    # never render a raw ObjectId to the owner.
    now = datetime(2026, 7, 7, tzinfo=timezone.utc)
    open_docs = [{"_id": "d1", "itemId": "stock:6a34779c7461c4c3d8ece946", "category": "stock",
                  "firstSeenAt": now - timedelta(days=2), "dailyLoss": 400, "resolvedAt": None}]
    async def go():
        with patch.object(al, "_coll", return_value=_fake_coll(open_docs)), \
             patch.object(al, "_get_db", return_value=MagicMock()), \
             patch.object(al, "_ing_coll", return_value=_fake_ing_coll([])):
            return await al.review_and_record("r1", [], now=now)
    out = asyncio.run(go())
    assert out["acknowledgments"] == []


def test_legacy_row_resolves_name_from_v2_ingredients_when_flag_set():
    # Real inventory_source path (not mocked _ing_coll) — proves the v2 collection is used.
    now = datetime(2026, 7, 7, tzinfo=timezone.utc)
    oid = "6a34779c7461c4c3d8ece946"
    open_docs = [{"_id": "d1", "itemId": f"stock:{oid}", "category": "stock",
                  "firstSeenAt": now - timedelta(days=2), "dailyLoss": 400, "resolvedAt": None}]
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID), "flags": {"inventoryV2": True}}],
        "ingredients_v2": [{"_id": ObjectId(oid), "name": "Maida"}],
        "ingredients": [],
    })
    async def go():
        with patch.object(al, "_coll", return_value=_fake_coll(open_docs)), \
             patch.object(al, "_get_db", return_value=db):
            return await al.review_and_record(FAKE_RID, [], now=now)
    out = asyncio.run(go())
    assert len(out["acknowledgments"]) == 1
    assert "Maida" in out["acknowledgments"][0]
    assert "ingredients" not in db.accessed
    assert "ingredients_v2" in db.accessed


def test_legacy_row_resolves_name_from_legacy_ingredients_when_flag_unset():
    now = datetime(2026, 7, 7, tzinfo=timezone.utc)
    oid = "6a34779c7461c4c3d8ece946"
    open_docs = [{"_id": "d1", "itemId": f"stock:{oid}", "category": "stock",
                  "firstSeenAt": now - timedelta(days=2), "dailyLoss": 400, "resolvedAt": None}]
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID)}],
        "ingredients": [{"_id": ObjectId(oid), "name": "Besan"}],
        "ingredients_v2": [],
    })
    async def go():
        with patch.object(al, "_coll", return_value=_fake_coll(open_docs)), \
             patch.object(al, "_get_db", return_value=db):
            return await al.review_and_record(FAKE_RID, [], now=now)
    out = asyncio.run(go())
    assert len(out["acknowledgments"]) == 1
    assert "Besan" in out["acknowledgments"][0]
    assert "ingredients_v2" not in db.accessed
    assert "ingredients" in db.accessed


def test_same_ingredient_under_two_prefixes_acks_once():
    # stock:<id> and depletion:<id> both resolving → one ack, not two.
    now = datetime(2026, 7, 7, tzinfo=timezone.utc)
    open_docs = [
        {"_id": "d1", "itemId": "stock:i9", "category": "stock", "label": "Maida",
         "firstSeenAt": now - timedelta(days=2), "dailyLoss": 400, "resolvedAt": None},
        {"_id": "d2", "itemId": "depletion:i9", "category": "stock", "label": "Maida",
         "firstSeenAt": now - timedelta(days=1), "dailyLoss": 0, "resolvedAt": None},
    ]
    async def go():
        with patch.object(al, "_coll", return_value=_fake_coll(open_docs)):
            return await al.review_and_record("r1", [], now=now)
    out = asyncio.run(go())
    assert len(out["acknowledgments"]) == 1
    assert "Maida" in out["acknowledgments"][0]
    assert "2 din" in out["acknowledgments"][0]  # keeps the longer-standing row's days


def test_acknowledgments_capped_at_three():
    now = datetime(2026, 7, 7, tzinfo=timezone.utc)
    open_docs = [
        {"_id": f"d{i}", "itemId": f"stock:i{i}", "category": "stock", "label": f"Ing{i}",
         "firstSeenAt": now - timedelta(days=i + 1), "dailyLoss": 100, "resolvedAt": None}
        for i in range(6)
    ]
    async def go():
        coll = _fake_coll(open_docs)
        with patch.object(al, "_coll", return_value=coll):
            res = await al.review_and_record("r1", [], now=now)
            return res, coll
    out, coll = asyncio.run(go())
    assert len(out["acknowledgments"]) == 3
    # ...but ALL six rows still get resolvedAt stamped in the ledger.
    assert coll.update_one.await_count == 6


class _RaisingRestaurantsCollection(FakeCollection):
    """Same shape as FakeCollection, but `find_one` raises — simulates the
    `restaurants.find_one` lookup inside `inventory_source`/`is_inventory_v2`
    failing (e.g. a transient Mongo error)."""

    async def find_one(self, *args, **kwargs):
        raise RuntimeError("mongo unavailable")


class _RestaurantsLookupFailsDatabase(LoggingFakeDatabase):
    """LoggingFakeDatabase whose `restaurants` collection raises on find_one,
    every other collection behaves normally."""

    def __getitem__(self, name: str):
        self.accessed.append(name)
        if name == "restaurants":
            return _RaisingRestaurantsCollection(self._collections.get(name, []))
        return FakeCollection(self._collections.get(name, []))


def test_source_lookup_failure_keeps_best_effort_contract_and_does_not_abort():
    # Fix round 1, Finding M1: `_lookup_ingredient_names` used to call
    # `_ing_coll` (which triggers `restaurants.find_one` via
    # `inventory_source`) OUTSIDE its own try/except. If that lookup raised,
    # the exception propagated out of `review_and_record` *after* open rows
    # had already been stamped `resolvedAt` but *before* escalation/upserts
    # ran for the items still in this brief — breaking the documented
    # "best-effort: failures return {}" contract and silently skipping that
    # run's escalation (the caller in advisor.py swallows the exception).
    # The fix moves the `_ing_coll` call inside the try.
    #
    # This proves, with the source lookup raising throughout: (1) the
    # function returns cleanly (`{}`-shaped, no acknowledgments — the
    # unresolved legacy row can't be named, so it is dropped rather than
    # shown raw) instead of raising, and (2) execution reaches and completes
    # the escalation/upsert pass for the CURRENT item — the pass that a
    # pre-fix raise would have skipped entirely.
    now = datetime(2026, 7, 7, tzinfo=timezone.utc)
    oid = "6a34779c7461c4c3d8ece946"
    open_docs = [{"_id": "d1", "itemId": f"stock:{oid}", "category": "stock",
                  "firstSeenAt": now - timedelta(days=2), "dailyLoss": 400, "resolvedAt": None}]
    current_items = [{"id": "stock:i9", "category": "stock", "impact_inr": 300,
                       "urgency": 0.8, "title": "Maida kam hai",
                       "action": {"params": {"ingredient_name": "Maida"}}}]
    db = _RestaurantsLookupFailsDatabase({"restaurants": [{"_id": ObjectId(FAKE_RID)}]})

    async def go():
        coll = _fake_coll(open_docs)
        with patch.object(al, "_coll", return_value=coll), \
             patch.object(al, "_get_db", return_value=db):
            res = await al.review_and_record(FAKE_RID, current_items, now=now)
            return res, coll

    out, coll = asyncio.run(go())
    # Best-effort contract held: no exception escaped, and the unresolvable
    # legacy row produced no acknowledgment rather than a raw-id one.
    assert out == {"acknowledgments": []}
    # Execution continued past the failed lookup: the current item's
    # upsert ran too, not just the old row's resolvedAt stamp. Two calls —
    # one to mark `d1` resolved, one to upsert `stock:i9` — proves the
    # function did not abort at the raise.
    assert coll.update_one.await_count == 2


def test_record_stores_label_for_ack(monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock, MagicMock
    coll = MagicMock()
    cur = MagicMock(); cur.to_list = AsyncMock(return_value=[])
    coll.find = MagicMock(return_value=cur)
    coll.update_one = AsyncMock()
    monkeypatch.setattr(al, '_coll', lambda: coll)
    item = {'id': 'stock:i1', 'category': 'stock', 'impact_inr': 400,
            'title': '⚠️ Onion khatam', 'action': {'params': {'ingredient_name': 'Onion'}}}
    asyncio.run(al.review_and_record('r1', [item]))
    # the upsert $set must carry the human label
    _, kwargs = coll.update_one.call_args
    set_doc = coll.update_one.call_args[0][1]['$set']
    assert set_doc['label'] == 'Onion'
