# Sling Advisor (Phase 3A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A proactive "**what needs you today**" — Sling composes cheap live signals into a **ranked** list of issues, each with a grounded one-line *why* and a **one-tap action** (reusing Phase 2's confirm-gated write tools), surfaced on the dashboard.

**Architecture:** A new `compute_advisor(restaurant_id)` orchestrator gathers signals via cheap Mongo reads (low stock, unpaid bills, dead hours, menu dogs), normalizes each into an **AdvisorItem** {title, why, ₹impact, urgency, confidence, action}, scores them (`materiality × urgency × confidence`), and returns the top-N. Persisted 24h via the existing `report_cache`. A brain `GET /brain/advisor/{rid}` route → Node proxy → a dashboard card. Deterministic (warm Hinglish templates, **no per-item LLM**) so it's cheap, testable, and reliable.

**Tech Stack:** Python 3 / FastAPI (brain) · Node/Express (proxy) · React (dashboard card) · `pytest`, `node --test`.

## Global Constraints

- **Deterministic + cheap:** signals come from Mongo reads (reuse `query_inventory`, `query_orders`); item titles are warm Hinglish **templates**, no per-item LLM call. (An optional LLM polish is a later refinement, out of scope here.)
- **One-tap actions reuse Phase 2:** an item's `action.tool` is an existing write-tool name (`tool_add_ingredient_stock`, `tool_create_offer`, …) with prefilled `params`; executing it goes through the **existing `POST /brain/ask/confirm`** path (confirm-gated, audited). The Advisor never executes anything itself.
- **Scoring:** `priority = log1p(impact_inr) × urgency × confidence`. Rank desc, return top-N (default 5).
- **Persist 24h** via `report_cache.cached_report(rid, "advisor", 24*3600, compute, refresh)` (Mongo `brain_report_cache`) — `refresh=true` recomputes.
- **Plan-gate** the Node route like other brain routes: `requireOwnerOrManager` + `requireActivePlan` + `requirePlanFeature` (reuse `digest` or `brainAsk`).
- **Reuse, don't rebuild:** `_get_db`, `_parse_rid`, `query_inventory`, `query_orders` from `src.tools.owner_tools`; the route + cache patterns from `routes/menu_doctor.py`.

## File Structure
- Create `sling-agentic-module/src/orchestrator/advisor.py` — AdvisorItem helpers, signal gatherers, `compute_advisor`.
- Create `sling-agentic-module/src/routes/advisor.py` — `GET /brain/advisor/{rid}` (cached).
- Modify `sling-agentic-module/src/app.py` — register the router.
- Modify `server/src/services/brainClient.js` — `advisor` proxy method.
- Modify `server/src/routes/brain.routes.js` — mount `GET /:rid/brain/advisor`.
- Modify `server/src/controllers/brain.controller.js` — advisor controller.
- Create `client/src/components/owner/AdvisorCard.jsx` + wire into the dashboard.
- Tests: `tests/test_advisor.py` (brain), `server/src/controllers/brainAdvisor.test.js` (Node).

---

### Task 1: AdvisorItem scoring + normalization

**Files:** Create `sling-agentic-module/src/orchestrator/advisor.py`; Test `sling-agentic-module/tests/test_advisor.py`.

**Interfaces — Produces:** `_score(item: dict) -> float`; `_rank(items: list[dict], top_n: int = 5) -> list[dict]` (sets each item's `priority`, sorts desc, truncates).

- [ ] **Step 1: Write the failing test**
```python
# tests/test_advisor.py
from src.orchestrator.advisor import _score, _rank

def test_score_weights_impact_urgency_confidence():
    hi = _score({"impact_inr": 1000, "urgency": 1.0, "confidence": 1.0})
    lo = _score({"impact_inr": 1000, "urgency": 0.2, "confidence": 0.5})
    assert hi > lo > 0
    assert _score({"impact_inr": 0, "urgency": 1.0, "confidence": 1.0}) == 0  # no ₹ at stake → 0

def test_rank_sorts_and_truncates():
    items = [
        {"id": "a", "impact_inr": 100, "urgency": 0.5, "confidence": 0.5},
        {"id": "b", "impact_inr": 2000, "urgency": 1.0, "confidence": 1.0},
        {"id": "c", "impact_inr": 500, "urgency": 0.9, "confidence": 0.8},
    ]
    ranked = _rank(items, top_n=2)
    assert [r["id"] for r in ranked] == ["b", "c"]
    assert all("priority" in r for r in ranked)
```

- [ ] **Step 2: Run to verify fail** — `cd sling-agentic-module && <VENV>/python -m pytest tests/test_advisor.py -q` → FAIL.

- [ ] **Step 3: Implement**
```python
# src/orchestrator/advisor.py
"""Sling Advisor — composes cheap live signals into a ranked 'what needs you today' list.

Deterministic: signals from Mongo reads, warm Hinglish templates, no per-item LLM. Each item may
carry a one-tap action (a Phase-2 write tool + prefilled params) executed via /brain/ask/confirm.
"""

import math

import structlog

from src.tools.owner_tools import query_inventory, query_orders

log = structlog.get_logger()


def _score(item: dict) -> float:
    impact = float(item.get("impact_inr") or 0)
    urgency = float(item.get("urgency") or 0.5)
    confidence = float(item.get("confidence") or 0.5)
    return math.log1p(max(0.0, impact)) * urgency * confidence


def _rank(items: list[dict], top_n: int = 5) -> list[dict]:
    for it in items:
        it["priority"] = round(_score(it), 4)
    return sorted(items, key=lambda x: x["priority"], reverse=True)[:top_n]
```

- [ ] **Step 4: Run to verify pass** → 2 passed.

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add sling-agentic-module/src/orchestrator/advisor.py sling-agentic-module/tests/test_advisor.py
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(advisor): AdvisorItem scoring + ranking (materiality × urgency × confidence)"
```

---

### Task 2: Signal gatherers (low-stock + unpaid bills)

**Files:** Modify `sling-agentic-module/src/orchestrator/advisor.py`; extend `tests/test_advisor.py`.

**Interfaces — Produces:** `async def _low_stock_items(restaurant_id) -> list[dict]` and `async def _unpaid_item(restaurant_id) -> list[dict]`, each returning AdvisorItems. Consumes `query_inventory`, `query_orders`.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_advisor.py — append
import asyncio
from unittest.mock import patch, AsyncMock
from src.orchestrator import advisor as adv

def test_low_stock_items_flags_negative_and_low():
    inv = {"ingredients": [
        {"id": "i1", "name": "Avocado", "currentStock": -0.25, "unit": "piece", "minimumStock": 5, "low": True},
        {"id": "i2", "name": "Cheese", "currentStock": 20, "unit": "kg", "minimumStock": 5, "low": False},
    ]}
    async def go():
        with patch.object(adv, "query_inventory", new=AsyncMock(return_value=inv)):
            return await adv._low_stock_items("r1")
    items = asyncio.run(go())
    assert len(items) == 1                                  # only the low one
    it = items[0]
    assert it["category"] == "stock" and "Avocado" in it["title"]
    assert it["action"]["tool"] == "tool_add_ingredient_stock"
    assert it["action"]["params"]["ingredient_id"] == "i1"
    assert it["action"]["params"]["quantity"] > 0           # tops up toward minimum

def test_unpaid_item_from_orders():
    async def go():
        with patch.object(adv, "query_orders", new=AsyncMock(return_value={"unpaid_orders": 3, "unpaid_amount": 880})):
            return await adv._unpaid_item("r1")
    items = asyncio.run(go())
    assert len(items) == 1 and items[0]["impact_inr"] == 880 and "3" in items[0]["title"]

def test_unpaid_item_empty_when_none():
    async def go():
        with patch.object(adv, "query_orders", new=AsyncMock(return_value={"unpaid_orders": 0, "unpaid_amount": 0})):
            return await adv._unpaid_item("r1")
    assert asyncio.run(go()) == []
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — append to `advisor.py`:
```python
async def _low_stock_items(restaurant_id: str) -> list[dict]:
    inv = await query_inventory(restaurant_id)
    items: list[dict] = []
    for ing in inv.get("ingredients", []):
        cur = ing.get("currentStock", 0) or 0
        mn = ing.get("minimumStock", 0) or 0
        if not ing.get("low") and cur > 0:
            continue
        out = cur <= 0
        topup = max(mn - cur, 1) if mn else max(1, -cur + 1)
        items.append({
            "id": f"stock:{ing.get('id') or ing.get('name')}",
            "category": "stock",
            "title": (f"⚠️ {ing['name']} khatam ({cur} {ing.get('unit','')}) — reorder karo, warna dishes ruk jayengi"
                      if out else f"{ing['name']} kam hai ({cur}/{mn} {ing.get('unit','')}) — top up kar lo"),
            "impact_inr": 400 if out else 120,
            "urgency": 1.0 if out else 0.5,
            "confidence": 0.9,
            "action": {
                "label": f"Add {round(topup, 2)} {ing.get('unit','')} {ing['name']}",
                "tool": "tool_add_ingredient_stock",
                "params": {"restaurant_id": restaurant_id, "ingredient_id": ing.get("id", ""),
                           "quantity": round(topup, 2), "ingredient_name": ing["name"], "unit": ing.get("unit", "")},
            },
        })
    return items


async def _unpaid_item(restaurant_id: str) -> list[dict]:
    data = await query_orders(restaurant_id, payment_status="unpaid")
    n = int(data.get("unpaid_orders") or 0)
    amt = float(data.get("unpaid_amount") or 0)
    if n <= 0:
        return []
    return [{
        "id": "payments:unpaid",
        "category": "payments",
        "title": f"💸 {n} bill unpaid — ₹{round(amt)} pending. Follow up karo.",
        "impact_inr": amt,
        "urgency": 0.7,
        "confidence": 0.85,
        "action": None,  # info item for now (no write tool); a nudge tool lands later
    }]
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (`feat(advisor): low-stock + unpaid-bills signal gatherers`)

---

### Task 3: Dead-hour signal + `compute_advisor`

**Files:** Modify `sling-agentic-module/src/orchestrator/advisor.py`; extend `tests/test_advisor.py`.

**Interfaces — Produces:** `async def _dead_hour_items(restaurant_id) -> list[dict]` (from `query_orders(group_by="hour")`); `async def compute_advisor(restaurant_id: str) -> dict` returning `{"items": [...top-N ranked...], "generated_at": None}` — gathers all gatherers concurrently (each wrapped so one failure doesn't sink the list), ranks, returns.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_advisor.py — append
def test_dead_hour_item_flags_slow_slot():
    orders = {"orders_by_group": [
        {"hour": "14:00", "orders": 1, "revenue": 120},
        {"hour": "20:00", "orders": 30, "revenue": 6000},
    ]}
    async def go():
        with patch.object(adv, "query_orders", new=AsyncMock(return_value=orders)):
            return await adv._dead_hour_items("r1")
    items = asyncio.run(go())
    assert items and items[0]["category"] == "dead_hour"
    assert items[0]["action"]["tool"] == "tool_create_offer"

def test_compute_advisor_composes_and_ranks():
    inv = {"ingredients": [{"id": "i1", "name": "Avocado", "currentStock": -1, "unit": "piece", "minimumStock": 5, "low": True}]}
    async def go():
        with patch.object(adv, "_low_stock_items", new=AsyncMock(return_value=[{"id":"stock:i1","category":"stock","impact_inr":400,"urgency":1.0,"confidence":0.9,"title":"t","action":None}])), \
             patch.object(adv, "_unpaid_item", new=AsyncMock(return_value=[])), \
             patch.object(adv, "_dead_hour_items", new=AsyncMock(return_value=[])), \
             patch.object(adv, "_menu_dog_items", new=AsyncMock(return_value=[])):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert isinstance(out["items"], list) and out["items"][0]["category"] == "stock"
    assert "priority" in out["items"][0]

def test_compute_advisor_survives_a_failing_signal():
    async def boom(*a, **k):
        raise RuntimeError("db down")
    async def go():
        with patch.object(adv, "_low_stock_items", new=AsyncMock(side_effect=boom)), \
             patch.object(adv, "_unpaid_item", new=AsyncMock(return_value=[{"id":"payments:unpaid","category":"payments","impact_inr":500,"urgency":0.7,"confidence":0.8,"title":"t","action":None}])), \
             patch.object(adv, "_dead_hour_items", new=AsyncMock(return_value=[])), \
             patch.object(adv, "_menu_dog_items", new=AsyncMock(return_value=[])):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert out["items"] and out["items"][0]["category"] == "payments"  # the good signal still shows
```

- [ ] **Step 2: Run to verify fail** → FAIL (`_dead_hour_items`, `_menu_dog_items`, `compute_advisor` missing).

- [ ] **Step 3: Implement** — append. Include a `_menu_dog_items` stub that returns `[]` for now (menu_doctor wiring is Task-optional; keep the interface so `compute_advisor` composes it):
```python
import asyncio


async def _dead_hour_items(restaurant_id: str) -> list[dict]:
    data = await query_orders(restaurant_id, group_by="hour")
    groups = [g for g in data.get("orders_by_group", []) if g.get("orders", 0) > 0]
    if len(groups) < 3:
        return []
    slowest = min(groups, key=lambda g: g.get("orders", 0))
    busiest = max(groups, key=lambda g: g.get("orders", 0))
    if slowest["orders"] * 3 > busiest["orders"]:   # only if genuinely dead vs peak
        return []
    hr = slowest.get("hour", "")
    return [{
        "id": f"dead_hour:{hr}",
        "category": "dead_hour",
        "title": f"🕐 {hr} ke aas-paas dead hour (sirf {slowest['orders']} orders) — ek offer se bharo",
        "impact_inr": float(busiest.get("revenue", 0)) * 0.15,
        "urgency": 0.4,
        "confidence": 0.6,
        "action": {
            "label": f"Create a {hr} happy-hour offer",
            "tool": "tool_create_offer",
            "params": {"restaurant_id": restaurant_id, "label": f"{hr} Special", "offer_type": "percentage", "value": 15},
        },
    }]


async def _menu_dog_items(restaurant_id: str) -> list[dict]:
    # Placeholder — menu_doctor composition lands in a follow-on; keep the interface stable.
    return []


async def _gather(coro):
    try:
        return await coro
    except Exception as e:
        log.warning("advisor_signal_failed", error=str(e))
        return []


async def compute_advisor(restaurant_id: str) -> dict:
    results = await asyncio.gather(
        _gather(_low_stock_items(restaurant_id)),
        _gather(_unpaid_item(restaurant_id)),
        _gather(_dead_hour_items(restaurant_id)),
        _gather(_menu_dog_items(restaurant_id)),
    )
    items: list[dict] = [it for group in results for it in group]
    return {"items": _rank(items, top_n=5), "generated_at": None}
```

- [ ] **Step 4: Run to verify pass** → all pass.

- [ ] **Step 5: Commit** (`feat(advisor): dead-hour signal + compute_advisor (concurrent, fault-tolerant, ranked)`)

---

### Task 4: Brain route `GET /brain/advisor/{rid}` (24h cached)

**Files:** Create `sling-agentic-module/src/routes/advisor.py`; Modify `sling-agentic-module/src/app.py`; Test `tests/test_advisor_route.py`.

**Interfaces — Consumes:** `compute_advisor` (T3), `report_cache.cached_report`. Produces: `GET /brain/advisor/{restaurant_id}?refresh=` → the cached `{items, generated_at}`.

- [ ] **Step 1: Write the failing test** (TestClient; patch `compute_advisor` + `cached_report` to run the compute)
```python
# tests/test_advisor_route.py
from unittest.mock import patch, AsyncMock

def test_advisor_route_returns_ranked_items(client):
    fake = {"items": [{"id": "stock:i1", "category": "stock", "title": "t", "priority": 1.2}], "generated_at": None}
    async def fake_cached(rid, kind, ttl, compute, refresh=False):
        return await compute()
    with patch("src.routes.advisor.cached_report", new=fake_cached), \
         patch("src.routes.advisor.compute_advisor", new=AsyncMock(return_value=fake)):
        resp = client.get("/brain/advisor/666f6f6f6f6f6f6f6f6f6f6f")
    assert resp.status_code == 200
    body = resp.json()
    assert body["items"][0]["category"] == "stock"
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement**
```python
# src/routes/advisor.py
from typing import Any
from fastapi import APIRouter, Query
from src.orchestrator.advisor import compute_advisor
from src.services.report_cache import cached_report

router = APIRouter()
_TTL_SECONDS = 24 * 3600


@router.get("/brain/advisor/{restaurant_id}")
async def advisor_route(restaurant_id: str, refresh: bool = Query(False)) -> dict[str, Any]:
    return await cached_report(
        restaurant_id, "advisor", _TTL_SECONDS,
        lambda: compute_advisor(restaurant_id), refresh,
    )
```
In `src/app.py`, near the other brain routers: `from src.routes.advisor import router as advisor_router` and `app.include_router(advisor_router, tags=["brain"])`.

- [ ] **Step 4: Run to verify pass** → passed. Also run the full advisor suite.

- [ ] **Step 5: Commit** (`feat(advisor): GET /brain/advisor route (24h report_cache)`)

---

### Task 5: Node proxy + plan-gated route

**Files:** Modify `server/src/services/brainClient.js`, `server/src/controllers/brain.controller.js`, `server/src/routes/brain.routes.js`; Test `server/src/controllers/brainAdvisor.test.js`.

**Interfaces — Produces:** `GET /api/v1/restaurants/:restaurantId/brain/advisor` (owner/manager, active plan, `brainAsk` feature) → proxies the brain's advisor JSON.

- [ ] **Step 1: Write the failing test**
```js
// server/src/controllers/brainAdvisor.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as ctrl from './brain.controller.js';
const mockRes = () => ({ statusCode:200, body:null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} });

describe('brain advisor proxy', () => {
  test('returns advisor items from the brain', async () => {
    // stub brainClient.advisor via the controller's brain import — see Step 3 note
    const req = { user:{ role:'owner', restaurantId:'69a9a9afd8c7faa0e4f76bf3' }, params:{ restaurantId:'69a9a9afd8c7faa0e4f76bf3' } };
    const res = mockRes();
    ctrl.__setBrainForTest?.({ advisor: async () => ({ items:[{ id:'stock:i1', category:'stock', title:'t' }] }) });
    await ctrl.getAdvisor(req, res, (e)=>{throw e;});
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.items[0].category, 'stock');
  });
});
```

- [ ] **Step 2: Run to verify fail** — `cd server && node --test src/controllers/brainAdvisor.test.js` → FAIL.

- [ ] **Step 3: Implement**
- `brainClient.js` (near the other `get`-based proxies, ~line 210): add `advisor: (restaurantId) => get(\`/brain/advisor/${restaurantId}\`),`
- `brain.controller.js`: add a small test seam + controller:
```js
let _brain = brain;                        // top: `import brain from '../services/brainClient.js'` already exists
export function __setBrainForTest(b) { _brain = b; }

export async function getAdvisor(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const data = await _brain.advisor(restaurantId);
    if (!data) return res.status(502).json({ error: 'Advisor temporarily unavailable' });
    res.json(data);
  } catch (err) { next(err); }
}
```
(If `assertOwnerOrManagerAccess` isn't already imported in this controller, import it as the other brain controllers do.)
- `brain.routes.js`: `router.get('/:restaurantId/brain/advisor', requireOwnerOrManager, requireActivePlan, requirePlanFeature('brainAsk'), brainController.getAdvisor);` matching the file's existing middleware imports/usage.

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (`feat(server): brain advisor proxy route (plan-gated)`)

---

### Task 6: Dashboard "What needs you today" card

**Files:** Create `client/src/components/owner/AdvisorCard.jsx`; Modify the dashboard page to render it; add an API helper in `client/src/api/`.

**Interfaces — Consumes:** `GET /restaurants/:rid/brain/advisor`. Renders the ranked items; each item's `action` (if present) shows a button that fires the existing confirm endpoint (`POST /restaurants/:rid/brain/ask/confirm` with `{tool, params, actionId}`) — reusing the Phase-2 write path.

- [ ] **Step 1: Write the failing test**
```jsx
// client/src/components/owner/__tests__/AdvisorCard.test.jsx  (vitest, jsdom)
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import AdvisorCard from '../AdvisorCard.jsx';

vi.mock('../../../api/advisor', () => ({
  fetchAdvisor: () => Promise.resolve({ items: [
    { id: 'stock:i1', category: 'stock', title: '⚠️ Avocado khatam — reorder karo', action: { label: 'Add 6 piece Avocado' } },
  ] }),
}));

describe('AdvisorCard', () => {
  it('renders the top advisor items with their action label', async () => {
    render(<AdvisorCard restaurantId="r1" />);
    expect(await screen.findByText(/Avocado khatam/)).toBeInTheDocument();
    expect(await screen.findByText(/Add 6 piece Avocado/)).toBeInTheDocument();
  });
});
```
(Run vitest under the repo's Node-22 x64 toolchain per the finder-PWA note; if the dashboard has no vitest set up, verify via `esbuild.transformSync` parse + a manual render check instead and note it.)

- [ ] **Step 2: Run to verify fail** → FAIL (component missing).

- [ ] **Step 3: Implement** — `api/advisor.js`:
```js
import api from './axios';   // match the dashboard's existing axios instance import
export const fetchAdvisor = (restaurantId) =>
  api.get(`/restaurants/${restaurantId}/brain/advisor`).then((r) => r.data);
export const confirmAdvisorAction = (restaurantId, action) =>
  api.post(`/restaurants/${restaurantId}/brain/ask/confirm`, {
    actionId: `advisor_${action.tool}_${Date.now()}`, tool: action.tool, params: action.params, sessionId: 'advisor',
  }).then((r) => r.data);
```
`AdvisorCard.jsx` — fetch on mount, render up to 5 items (title + severity dot + an action button when `action?.tool`, calling `confirmAdvisorAction`, then optimistically remove the item). Use inline SVG icons, never emoji-as-icon (the titles' emoji are content, that's fine). Match the dashboard's existing card styling (see `TodayReportCard.jsx`). Render it near the top of the owner dashboard (below the greeting), only when `items.length > 0`.

- [ ] **Step 4: Run to verify pass** → passed (or parse-verified).

- [ ] **Step 5: Commit** (`feat(client): dashboard Advisor card — top actions with one-tap confirm`)

---

## Final verification
```bash
cd sling-agentic-module && <VENV>/python -m pytest tests/test_advisor.py tests/test_advisor_route.py -q
cd ../server && MONGOMS_ARCH=arm64 node --test src/controllers/brainAdvisor.test.js
```
**Manual (stack running):** dashboard shows a "What needs you today" card ranked by priority; a stock item's "Add …" button pops the confirm and, on confirm, actually adds stock (Phase-2 path). Low-signal restaurants show no card.

## Notes for 3B/3C/3D (out of scope here)
- **3B Advice Ledger:** persist each shown item + owner outcome (acted/dismissed) to a Supabase `advice_ledger` table (append-only, like churn's write pattern) → next brief references "last time you did X → result Y".
- **3C Proactive WhatsApp:** add an Advisor brief to the existing **7 AM pulse cron** (`cron.service.js`) via a `deliverAdvisor`-style function on the same `whatsappGateway.whatsappSend` + `PLATFORM_INSTANCE_KEY` rail; reply-to-approve maps an inbound reply to `/brain/ask/confirm`.
- **3D Predictive:** fold `expected_stock` depletion-clock + festival/weather signals into new gatherers that pre-draft the action.
- **Menu-doctor dog signal:** wire `_menu_dog_items` to `get_menu_doctor` (24h-cached) — quick follow-on.
- **complaint_patterns** has no cache wrapper — wrap in `cached_report` before composing it.
