# Customer Identity & Memory — "Welcome Back Priya"

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a returning customer scans the QR and enters their phone number, the PWA greets them by name ("Welcome back, Priya! 🙏"), shows their last order, and pre-selects their usual mood preference. After each order, the brain updates the customer's profile with new preferences. Demo this at a live counter and the owner's face changes — this is the moment.

**Current state:** `server/src/models/Customer.js` exists with `phone`, `name`, `orderCount`, `lastOrderAt`, `lastOrderId`. The PWA has `POST /public/customers/identify` and `GET /public/customers/suggestions`. No persistent AI memory, no greeting, no "last order" recall.

**Architecture:** Customer identifies (phone) → Node.js enriches response with brain memory → Brain returns greeting + last_items + mood_preference → PWA shows personalised welcome screen. After order completes: Node.js calls Brain `POST /brain/customer/update-memory` with order data → Brain stores in Supabase `customer_memory`.

**Tech Stack:** Python / FastAPI / Supabase PostgreSQL | Node.js / Express | React (customer-pwa) / Tailwind

---

## File Structure

### Python — Brain (`sling-agentic-module/src/`)

| File | Responsibility |
|------|---------------|
| `orchestrator/customer_memory.py` | Read/write customer memory in Supabase, generate greeting |
| `routes/customer.py` | `GET /brain/customer/{restaurant_id}/{phone}`, `POST /brain/customer/update` |

### Node.js (`server/src/`)

| File | Change |
|------|--------|
| `controllers/public.controller.js` | Enrich `identifyCustomer()` response with brain memory |
| `controllers/orders.controller.js` (or wherever order is marked served/delivered) | Call brain `updateCustomerMemory` after order completes |
| `services/brainClient.js` | Add `getCustomerMemory`, `updateCustomerMemory` |

### Customer PWA (`customer-pwa/src/`)

| File | Change |
|------|--------|
| `layouts/CustomerSessionLayout.jsx` | After identify, if brain memory exists → show `ReturningCustomerView` |
| `components/returning/ReturningCustomerView.jsx` | New: "Welcome back" screen with last order + quick reorder |

---

## Task 1: Supabase Table

- [ ] **Step 1: Create `customer_memory` table**

```sql
CREATE TABLE IF NOT EXISTS customer_memory (
    id              BIGSERIAL PRIMARY KEY,
    restaurant_id   TEXT NOT NULL,
    phone           TEXT NOT NULL,
    name            TEXT,
    visit_count     INT DEFAULT 0,
    last_visit_at   TIMESTAMPTZ,
    last_order_items JSONB DEFAULT '[]',
    fav_items       JSONB DEFAULT '[]',
    fav_categories  JSONB DEFAULT '[]',
    preferred_mood  TEXT,
    allergens       JSONB DEFAULT '[]',
    notes           TEXT,
    updated_at      TIMESTAMPTZ DEFAULT now(),
    UNIQUE(restaurant_id, phone)
);
CREATE INDEX IF NOT EXISTS customer_memory_lookup ON customer_memory (restaurant_id, phone);
```

- [ ] **Step 2: Commit**

---

## Task 2: Create Customer Memory Orchestrator

**Files:** `sling-agentic-module/src/orchestrator/customer_memory.py`

- [ ] **Step 1: Create the module**

```python
"""Customer Identity & Memory — Supabase-backed customer profiles."""

from __future__ import annotations

import json
from datetime import datetime
from typing import Any

import structlog

from src.services.supabase_client import _get_pool

log = structlog.get_logger()


async def get_customer_memory(restaurant_id: str, phone: str) -> dict | None:
    """Fetch customer memory. Returns None if not found."""
    pool = await _get_pool()
    if not pool:
        return None
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    SELECT name, visit_count, last_visit_at, last_order_items,
                           fav_items, fav_categories, preferred_mood, allergens, notes
                    FROM customer_memory
                    WHERE restaurant_id = %s AND phone = %s
                    """,
                    (restaurant_id, _normalize_phone(phone)),
                )
                row = await cur.fetchone()
                if not row:
                    return None
                return {
                    "name": row["name"],
                    "visit_count": row["visit_count"],
                    "last_visit_at": row["last_visit_at"].isoformat() if row["last_visit_at"] else None,
                    "last_order_items": row["last_order_items"] or [],
                    "fav_items": row["fav_items"] or [],
                    "fav_categories": row["fav_categories"] or [],
                    "preferred_mood": row["preferred_mood"],
                    "allergens": row["allergens"] or [],
                    "notes": row["notes"],
                }
    except Exception as e:
        log.warning("get_customer_memory_failed", error=str(e))
        return None


async def update_customer_memory(
    restaurant_id: str,
    phone: str,
    name: str,
    order_items: list[dict],
) -> None:
    """Upsert customer memory after an order completes."""
    pool = await _get_pool()
    if not pool:
        return
    phone_norm = _normalize_phone(phone)

    # Build updated fav_items: count item frequencies
    try:
        existing = await get_customer_memory(restaurant_id, phone_norm)
        fav_counts: dict[str, dict] = {}

        if existing:
            for item in existing.get("fav_items") or []:
                fav_counts[item["id"]] = item

        for item in order_items:
            iid = str(item.get("menuItemId", item.get("id", "")))
            if not iid:
                continue
            if iid in fav_counts:
                fav_counts[iid]["count"] = fav_counts[iid].get("count", 1) + 1
            else:
                fav_counts[iid] = {"id": iid, "name": item.get("name", ""), "count": 1}

        fav_items = sorted(fav_counts.values(), key=lambda x: x["count"], reverse=True)[:10]
        last_order_items = [
            {"id": str(i.get("menuItemId", "")), "name": i.get("name", ""), "qty": i.get("quantity", 1)}
            for i in order_items[:6]
        ]

        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    INSERT INTO customer_memory
                        (restaurant_id, phone, name, visit_count, last_visit_at, last_order_items, fav_items, updated_at)
                    VALUES (%s, %s, %s, 1, now(), %s::jsonb, %s::jsonb, now())
                    ON CONFLICT (restaurant_id, phone) DO UPDATE SET
                        name = COALESCE(EXCLUDED.name, customer_memory.name),
                        visit_count = customer_memory.visit_count + 1,
                        last_visit_at = now(),
                        last_order_items = EXCLUDED.last_order_items,
                        fav_items = EXCLUDED.fav_items,
                        updated_at = now()
                    """,
                    (
                        restaurant_id,
                        phone_norm,
                        name or None,
                        json.dumps(last_order_items),
                        json.dumps(fav_items),
                    ),
                )
    except Exception as e:
        log.warning("update_customer_memory_failed", error=str(e))


def build_greeting(memory: dict, restaurant_name: str) -> dict:
    """Build greeting payload from memory."""
    name = memory.get("name") or "there"
    visit_count = memory.get("visit_count") or 0
    last_items = memory.get("last_order_items") or []

    if visit_count == 0:
        greeting = f"Welcome to {restaurant_name}! 🙏"
        subtext = "Let's get you something delicious."
    elif visit_count == 1:
        greeting = f"Welcome back, {name}! 👋"
        subtext = "Great to see you again."
    elif visit_count < 5:
        greeting = f"Hey {name}! 😊"
        subtext = f"Visit #{visit_count + 1} — you're becoming a regular!"
    else:
        greeting = f"Welcome back, {name}! 🌟"
        subtext = f"Visit #{visit_count + 1} — you're one of our favourites."

    return {
        "greeting": greeting,
        "subtext": subtext,
        "last_order_items": last_items,
        "preferred_mood": memory.get("preferred_mood"),
        "is_returning": visit_count > 0,
        "visit_count": visit_count,
    }


def _normalize_phone(phone: str) -> str:
    digits = "".join(c for c in str(phone) if c.isdigit())
    return digits[-10:] if len(digits) >= 10 else digits
```

- [ ] **Step 2: Verify importable**

```bash
cd sling-agentic-module && python -c "from src.orchestrator.customer_memory import get_customer_memory; print('ok')"
```

- [ ] **Step 3: Commit**

---

## Task 3: FastAPI Routes

**Files:** `sling-agentic-module/src/routes/customer.py`

- [ ] **Step 1: Create the route file**

```python
"""Customer memory routes."""
from __future__ import annotations
from fastapi import APIRouter
from pydantic import BaseModel
from src.orchestrator.customer_memory import get_customer_memory, update_customer_memory, build_greeting

router = APIRouter()


@router.get("/brain/customer/{restaurant_id}/{phone}")
async def get_memory(restaurant_id: str, phone: str, restaurant_name: str = ""):
    memory = await get_customer_memory(restaurant_id, phone)
    if not memory:
        return {"is_returning": False}
    return {
        "is_returning": True,
        "memory": memory,
        "greeting": build_greeting(memory, restaurant_name or "the restaurant"),
    }


class UpdateMemoryRequest(BaseModel):
    restaurant_id: str
    phone: str
    name: str = ""
    order_items: list[dict] = []


@router.post("/brain/customer/update")
async def update_memory(req: UpdateMemoryRequest):
    await update_customer_memory(req.restaurant_id, req.phone, req.name, req.order_items)
    return {"ok": True}
```

- [ ] **Step 2: Register in `app.py`**

```python
from src.routes.customer import router as customer_router
app.include_router(customer_router)
```

- [ ] **Step 3: Commit**

---

## Task 4: Node.js — Enrich Customer Identify

**Files:** `server/src/services/brainClient.js`, `server/src/controllers/public.controller.js`

- [ ] **Step 1: Add brain helpers to brainClient.js**

```javascript
export async function getCustomerMemory(restaurantId, phone, restaurantName = '') {
  try {
    const name = encodeURIComponent(restaurantName);
    const res = await brainFetch(`/brain/customer/${restaurantId}/${phone}?restaurant_name=${name}`);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}

export async function updateCustomerMemory(restaurantId, phone, name, orderItems) {
  try {
    const res = await brainFetch('/brain/customer/update', {
      method: 'POST',
      body: JSON.stringify({ restaurant_id: restaurantId, phone, name, order_items: orderItems }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
```

- [ ] **Step 2: Enrich `identifyCustomer` in public.controller.js**

In the `identifyCustomer` function, after saving/fetching the customer record, add:

```javascript
// Enrich with brain memory (non-blocking)
let brainMemory = null;
try {
  const restaurantId = req.params.restaurantId || customer.restaurantId.toString();
  const restaurant = await Restaurant.findById(restaurantId).select('name').lean();
  brainMemory = await brainClient.getCustomerMemory(
    restaurantId, phone, restaurant?.name || ''
  );
} catch (e) {
  // brain is optional — non-fatal
}

return res.json({
  customer: { /* existing fields */ },
  brain: brainMemory || { is_returning: false },
});
```

- [ ] **Step 3: Call `updateCustomerMemory` when order is marked served/delivered**

In the order status update handler (wherever `status: 'served'` or `status: 'delivered'` is set), add after saving:

```javascript
// Update brain customer memory (fire and forget)
if (['served', 'delivered'].includes(newStatus) && order.customerPhone) {
  brainClient.updateCustomerMemory(
    order.restaurantId.toString(),
    order.customerPhone,
    order.customerName,
    order.items,
  ).catch(() => {});
}
```

- [ ] **Step 4: Commit**

---

## Task 5: PWA — Returning Customer Welcome View

**Files:** `customer-pwa/src/components/returning/ReturningCustomerView.jsx`

- [ ] **Step 1: Create the component**

```jsx
// customer-pwa/src/components/returning/ReturningCustomerView.jsx
export default function ReturningCustomerView({ greeting, lastItems, onContinue, onReorder }) {
  return (
    <div className="min-h-screen bg-gradient-to-b from-orange-50 to-white flex flex-col items-center justify-center px-6 text-center">
      <div className="text-5xl mb-4">🙏</div>
      <h1 className="text-2xl font-bold text-gray-900">{greeting.greeting}</h1>
      <p className="text-gray-500 mt-1 mb-8">{greeting.subtext}</p>

      {lastItems?.length > 0 && (
        <div className="w-full max-w-sm mb-6">
          <p className="text-sm font-medium text-gray-600 mb-2 text-left">Last time you had</p>
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 divide-y divide-gray-50">
            {lastItems.slice(0, 3).map((item, i) => (
              <div key={i} className="flex items-center justify-between px-4 py-3">
                <span className="text-sm text-gray-800">{item.name}</span>
                <span className="text-xs text-gray-400">×{item.qty}</span>
              </div>
            ))}
          </div>
          {onReorder && (
            <button
              onClick={() => onReorder(lastItems)}
              className="w-full mt-3 py-3 bg-orange-500 text-white rounded-2xl font-semibold text-sm active:scale-95 transition-transform"
            >
              Reorder the same
            </button>
          )}
        </div>
      )}

      <button
        onClick={onContinue}
        className="w-full max-w-sm py-3 border border-gray-200 rounded-2xl text-gray-600 text-sm"
      >
        Browse menu →
      </button>
    </div>
  );
}
```

- [ ] **Step 2: Integrate into CustomerSessionLayout.jsx**

After the `identifyCustomer` API response, check `response.brain.is_returning`. If true, set a new view state `view = 'returning'` and render `<ReturningCustomerView>`. On continue/reorder, transition to `view = 'menu'`.

- [ ] **Step 3: Verify PWA builds**

```bash
cd customer-pwa && npm run build 2>&1 | tail -5
```

- [ ] **Step 4: Commit**
