# Sling Accountability Ledger (Phase 3B) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Sling **remembers and holds the owner accountable** — the Advisor tracks each issue across days; an issue you keep ignoring **escalates with the accrued ₹ loss** ("⏰ 3 din se pending — Avocado khatam, ~₹X ka nuksan"), and when you finally fix it, Sling **acknowledges** it ("✅ theek kiya — badhiya"). The follow-through loop, without needing reply-tracking.

**Architecture:** A per-restaurant `advice_ledger` (Mongo) records each shown AdvisorItem's lifecycle {firstSeenAt, lastSeenAt, timesShown, dailyLoss, resolvedAt}. `review_and_record(rid, items)` — called inside `compute_advisor` before ranking — (1) **escalates** items that have persisted ≥ N days (rewrites the title with days-pending + accrued loss, bumps urgency so it ranks higher), (2) **records** the current items, and (3) detects **resolved** items (previously open, now gone) → returns acknowledgments. Surfaced on the dashboard card + the WhatsApp brief.

**Tech Stack:** Python 3 (brain, Mongo via `get_mongo_client`) · Node (WhatsApp formatter) · React (card) · `pytest`, `node --test`, vitest.

## Global Constraints

- **No confirm-interception / no reply-tracking** — accountability is derived purely from whether an item *persists* across briefs (a resolved item simply disappears from the next brief; a persisting item accrues loss). Reply-based "you said ok" is a later slice (3C-2).
- **Escalate after `ESCALATE_AFTER_DAYS = 2`** for *accruing* categories only (stock, dead_hour). Unpaid ₹ is static (already pending, not accruing daily) — never fabricate a growing loss for it.
- **`review_and_record` mutates the items in place (escalation) BEFORE `_rank`** so the urgency bump affects ranking; it records the gathered items + returns `{"acknowledgments": [...]}`.
- **Append-only history:** the ledger is a durable record of **every suggestion ever given, even if never accepted** — entries are NEVER deleted; a resolved issue only gets `resolvedAt` set (an issue the owner never fixes keeps `resolvedAt = null` forever, retained). `get_history()` returns the complete list so we always know what we've told each restaurant to date.
- **Degrade gracefully:** no Mongo → return items unchanged + empty acknowledgments (never raise; the Advisor must still work).
- **Deterministic + cheap:** Mongo reads/writes only, warm Hinglish templates, no LLM.
- Reuse `get_mongo_client` (like `report_cache._coll`); collection `advice_ledger`, indexed `(restaurantId, itemId)`.

## File Structure
- Create `sling-agentic-module/src/orchestrator/advice_ledger.py`.
- Modify `sling-agentic-module/src/orchestrator/advisor.py` — call `review_and_record` in `compute_advisor`.
- Modify `server/src/services/whatsapp/advisorDelivery.js` — prepend acknowledgments to the brief.
- Modify `client/src/components/owner/AdvisorCard.jsx` — show acknowledgments.
- Tests: `tests/test_advice_ledger.py`, extend `tests/test_advisor.py`, `advisorDelivery.test.js`, `AdvisorCard.test.jsx`.

---

### Task 1: `advice_ledger.py` — loss, escalation, resolution

**Files:** Create `sling-agentic-module/src/orchestrator/advice_ledger.py`; Test `sling-agentic-module/tests/test_advice_ledger.py`.

**Interfaces — Produces:**
- `_daily_loss(item: dict) -> float` — ₹/day an unfixed item costs (stock/dead_hour → its `impact_inr`; else 0).
- `async def review_and_record(restaurant_id, items, now=None) -> dict` — mutates `items` (escalates persisted ones), upserts history, marks resolved; returns `{"acknowledgments": list[str]}`.
- `async def get_history(restaurant_id, include_resolved=True) -> list[dict]` — the full append-only advice history (every suggestion ever given — resolved or still-open), newest-first. `include_resolved=False` → only still-open (never-done) ones.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_advice_ledger.py
import asyncio
from datetime import datetime, timezone, timedelta
from unittest.mock import patch, MagicMock, AsyncMock
from src.orchestrator import advice_ledger as al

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
    open_docs = [{"_id": "d1", "itemId": "stock:i1", "category": "stock",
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
```

- [ ] **Step 2: Run to verify fail** — `cd sling-agentic-module && <VENV>/python -m pytest tests/test_advice_ledger.py -q` → FAIL.

- [ ] **Step 3: Implement**
```python
# src/orchestrator/advice_ledger.py
"""Accountability ledger — tracks each Advisor item across days.

Persisted issues escalate with accrued ₹ loss; resolved issues yield an acknowledgment. Derived
purely from persistence (no reply-tracking). Mongo collection `advice_ledger`, one doc per
(restaurantId, itemId): {firstSeenAt, lastSeenAt, timesShown, dailyLoss, resolvedAt}.
"""

from datetime import datetime, timezone

import structlog

log = structlog.get_logger()

ESCALATE_AFTER_DAYS = 2
_indexed = False


def _coll():
    from src.config.database import get_mongo_client
    client = get_mongo_client()
    return None if client is None else client.get_default_database()["advice_ledger"]


def _daily_loss(item: dict) -> float:
    # Only stock-outs and dead hours keep costing money each day they're unfixed.
    if item.get("category") in ("stock", "dead_hour"):
        return float(item.get("impact_inr") or 0)
    return 0.0


def _resolved_ack(doc: dict, days: int) -> str:
    name = str(doc.get("itemId", "")).split(":", 1)[-1]
    if days >= 1:
        return f"✅ {name} theek ho gaya ({days} din baad) — badhiya! Aur ₹ bachega ab."
    return f"✅ {name} theek ho gaya — badhiya!"


async def review_and_record(restaurant_id: str, items: list[dict], now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    coll = _coll()
    if coll is None:
        return {"acknowledgments": []}

    current_ids = {it["id"] for it in items}
    try:
        open_docs = await coll.find({"restaurantId": restaurant_id, "resolvedAt": None}).to_list(length=300)
    except Exception as e:
        log.warning("advice_ledger_read_failed", error=str(e)[:120])
        return {"acknowledgments": []}
    by_id = {d.get("itemId"): d for d in open_docs}

    acknowledgments: list[str] = []
    # Resolved: open entries that are no longer in the current brief.
    for d in open_docs:
        if d.get("itemId") not in current_ids:
            first = d.get("firstSeenAt") or now
            if first.tzinfo is None:
                first = first.replace(tzinfo=timezone.utc)
            days = max(0, (now - first).days)
            try:
                await coll.update_one({"_id": d["_id"]}, {"$set": {"resolvedAt": now}})
            except Exception:
                pass
            acknowledgments.append(_resolved_ack(d, days))

    # Current: escalate persisted, upsert history.
    for it in items:
        prev = by_id.get(it["id"])
        daily = _daily_loss(it)
        if prev:
            first = prev.get("firstSeenAt") or now
            if first.tzinfo is None:
                first = first.replace(tzinfo=timezone.utc)
            days = max(0, (now - first).days)
            if days >= ESCALATE_AFTER_DAYS and daily > 0:
                accrued = round(daily * days)
                it["escalated"] = True
                it["days_pending"] = days
                it["accrued_loss_inr"] = accrued
                it["title"] = f"⏰ {days} din se pending — {it['title']} (ab tak ~₹{accrued} ka nuksan)"
                it["urgency"] = min(1.0, float(it.get("urgency") or 0.5) + 0.2)
            try:
                await coll.update_one({"_id": prev["_id"]},
                                      {"$set": {"lastSeenAt": now}, "$inc": {"timesShown": 1}})
            except Exception:
                pass
        else:
            try:
                await coll.update_one(
                    {"restaurantId": restaurant_id, "itemId": it["id"]},
                    {"$set": {"restaurantId": restaurant_id, "itemId": it["id"],
                              "category": it.get("category"), "firstSeenAt": now,
                              "lastSeenAt": now, "dailyLoss": daily, "resolvedAt": None},
                     "$inc": {"timesShown": 1}},
                    upsert=True,
                )
            except Exception:
                pass

    return {"acknowledgments": acknowledgments}


async def get_history(restaurant_id: str, include_resolved: bool = True) -> list[dict]:
    """Every suggestion ever given to this restaurant — durable, append-only, newest-first.
    Nothing is deleted, so this always answers 'what have we told them to date'."""
    coll = _coll()
    if coll is None:
        return []
    query: dict = {"restaurantId": restaurant_id}
    if not include_resolved:
        query["resolvedAt"] = None
    try:
        return await coll.find(query).sort("firstSeenAt", -1).to_list(length=1000)
    except Exception as e:
        log.warning("advice_ledger_history_failed", error=str(e)[:120])
        return []
```

- [ ] **Step 4: Run to verify pass** — `... -m pytest tests/test_advice_ledger.py -q` → passed.

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add sling-agentic-module/src/orchestrator/advice_ledger.py sling-agentic-module/tests/test_advice_ledger.py
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(advisor): accountability ledger — escalate persisted issues with accrued loss + acknowledge resolved"
```

---

### Task 2: Wire the ledger into `compute_advisor`

**Files:** Modify `sling-agentic-module/src/orchestrator/advisor.py`; extend `tests/test_advisor.py`.

**Interfaces — Consumes:** `review_and_record` (T1). `compute_advisor` now: gather → **`review_and_record` (escalate + record)** → `_rank` → return `{"items", "acknowledgments", "generated_at"}`.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_advisor.py — append
from unittest.mock import patch as _patch, AsyncMock as _AM

def test_compute_advisor_includes_acknowledgments():
    async def go():
        with _patch.object(adv, "_low_stock_items", new=_AM(return_value=[{"id":"stock:i1","category":"stock","impact_inr":400,"urgency":1.0,"confidence":0.9,"title":"t","action":None}])), \
             _patch.object(adv, "_unpaid_item", new=_AM(return_value=[])), \
             _patch.object(adv, "_dead_hour_items", new=_AM(return_value=[])), \
             _patch.object(adv, "_menu_dog_items", new=_AM(return_value=[])), \
             _patch.object(adv, "review_and_record", new=_AM(return_value={"acknowledgments": ["✅ Milk theek ho gaya"]})):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert out["acknowledgments"] == ["✅ Milk theek ho gaya"]
    assert out["items"][0]["category"] == "stock"

def test_compute_advisor_ledger_failure_does_not_sink_list():
    async def boom(*a, **k):
        raise RuntimeError("ledger down")
    async def go():
        with _patch.object(adv, "_low_stock_items", new=_AM(return_value=[{"id":"stock:i1","category":"stock","impact_inr":400,"urgency":1.0,"confidence":0.9,"title":"t","action":None}])), \
             _patch.object(adv, "_unpaid_item", new=_AM(return_value=[])), \
             _patch.object(adv, "_dead_hour_items", new=_AM(return_value=[])), \
             _patch.object(adv, "_menu_dog_items", new=_AM(return_value=[])), \
             _patch.object(adv, "review_and_record", new=_AM(side_effect=boom)):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert out["items"] and out["items"][0]["category"] == "stock"     # list survives
    assert out["acknowledgments"] == []
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — in `advisor.py`, add `from src.orchestrator.advice_ledger import review_and_record` and update `compute_advisor`:
```python
async def compute_advisor(restaurant_id: str) -> dict:
    results = await asyncio.gather(
        _gather(_low_stock_items(restaurant_id)),
        _gather(_unpaid_item(restaurant_id)),
        _gather(_dead_hour_items(restaurant_id)),
        _gather(_menu_dog_items(restaurant_id)),
    )
    items: list[dict] = [it for group in results for it in group]
    acknowledgments: list[str] = []
    try:
        review = await review_and_record(restaurant_id, items)   # escalates items in place + records
        acknowledgments = review.get("acknowledgments", [])
    except Exception as e:
        log.warning("advisor_ledger_failed", error=str(e))
    return {"items": _rank(items, top_n=5), "acknowledgments": acknowledgments, "generated_at": None}
```

- [ ] **Step 4: Run to verify pass** — `... -m pytest tests/test_advisor.py -q` → all pass.

- [ ] **Step 5: Commit** (`feat(advisor): compute_advisor runs the accountability ledger (escalate + acknowledge)`)

---

### Task 3: Surface acknowledgments (WhatsApp brief + dashboard card)

**Files:** Modify `server/src/services/whatsapp/advisorDelivery.js`, `client/src/components/owner/AdvisorCard.jsx`; extend `advisorDelivery.test.js` + `AdvisorCard.test.jsx`.

**Interfaces — Consumes:** `advisor.acknowledgments` (a `string[]`). The WhatsApp brief prepends them above the items; the card shows them as a green "done since last time" line.

- [ ] **Step 1: Write the failing tests**
```js
// advisorDelivery.test.js — add
test('brief prepends acknowledgments above the items', () => {
  const msg = formatAdvisorWhatsApp('Sip & Kush', {
    acknowledgments: ['✅ Milk theek ho gaya — badhiya!'],
    items: [{ title: '⚠️ Avocado khatam' }],
  });
  const ackIdx = msg.indexOf('Milk theek');
  const itemIdx = msg.indexOf('Avocado khatam');
  assert.ok(ackIdx > -1 && itemIdx > -1 && ackIdx < itemIdx);   // ack appears before items
});
```
```jsx
// AdvisorCard.test.jsx — add (vi.mock fetchAdvisor to include acknowledgments)
it('renders acknowledgments', async () => {
  // fetchAdvisor mock returns { acknowledgments: ['✅ Milk theek ho gaya'], items: [...] }
  render(<AdvisorCard restaurantId="r1" />);
  expect(await screen.findByText(/Milk theek ho gaya/)).toBeInTheDocument();
});
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement**
- `formatAdvisorWhatsApp`: build an `acks` block from `advisor.acknowledgments` (if any) and place it **above** the items list. Still return `null` only when there are no items AND no acknowledgments (an ack-only brief — "you fixed everything, nice" — is worth sending). Keep the item numbering.
- `AdvisorCard`: read `data.acknowledgments` alongside `data.items`; render each as a small green row above the item list; the card renders when `items.length > 0 || acknowledgments.length > 0`.

- [ ] **Step 4: Run to verify pass** — Node test + vitest pass.

- [ ] **Step 5: Commit** (`feat(sling): surface accountability acknowledgments in the WhatsApp brief + dashboard card`)

---

## Final verification
```bash
cd sling-agentic-module && <VENV>/python -m pytest tests/test_advice_ledger.py tests/test_advisor.py -q
cd ../server && MONGOMS_ARCH=arm64 node --test src/services/whatsapp/advisorDelivery.test.js
cd ../client && npx vitest run src/components/owner/__tests__/AdvisorCard.test.jsx
```
**Manual:** first day an item shows normally; leave it unfixed and re-generate (or `?refresh=true`) across ≥2 "days" (or seed a `firstSeenAt` back-dated in `advice_ledger`) → the title escalates with "⏰ N din se pending — … ~₹X ka nuksan" and ranks higher; fix it → next brief drops it and shows "✅ … theek ho gaya".

## Notes for later
- **3C-2 reply-tracking:** an inbound WhatsApp "haan/ok" reply records an *intent* on the ledger entry; if the item still persists next day, the reminder gains the "aapne kaha tha karenge" sting on top of the loss.
- **Sharper loss:** `_daily_loss` for stock currently uses the flat `impact_inr` proxy — refine to (recipe-linked affected-dish revenue/day) once that join is cheap.
- **Ledger as history:** entries are never deleted (only `resolvedAt` set) → a queryable advice history for a future "your wins this month" view.
