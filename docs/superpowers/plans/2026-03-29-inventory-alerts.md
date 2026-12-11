# Inventory Alerts — "Paneer Expires in 2 Days, Run an Offer Today"

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Detect expiring and low-stock ingredients, alert the owner via the dashboard and optionally WhatsApp, and suggest a concrete action (offer, reduce portion, reorder). Saves real money. Understood instantly by any owner. No training required.

**Current state:** `server/src/models/Ingredient.js` has `currentStock`, `minimumStock`, `costPerUnit`. `server/src/services/inventory.service.js` deducts stock on orders. No `expiryDate` field, no alert system. Pulse `inventory_warnings` array exists but is always empty.

**Architecture:** Add `expiryDate` to Ingredient model → Brain Python orchestrator queries low-stock + near-expiry ingredients → Stores alerts in Supabase `inventory_alerts` → Daily pulse `inventory_warnings` populated → Dashboard alert banner → Optional WhatsApp at 8 AM IST.

**Tech Stack:** Python / FastAPI / Motor | Node.js / Express / Mongoose | React 18 / Tailwind

---

## File Structure

### Node.js (`server/src/`)

| File | Change |
|------|--------|
| `models/Ingredient.js` | Add `expiryDate` (Date, optional) field |
| `controllers/inventory.controller.js` | Include `expiryDate` in create/update endpoints |

### Python — Brain (`sling-agentic-module/src/`)

| File | Responsibility |
|------|---------------|
| `orchestrator/inventory_alerts.py` | Query low-stock + expiring, store alerts, return summary |
| `routes/inventory.py` | `GET /brain/inventory-alerts/{restaurant_id}` |
| `orchestrator/pulse.py` | Populate `inventory_warnings` from inventory alerts |

### React — Dashboard (`client/src/`)

| File | Change |
|------|--------|
| `components/owner/InventoryAlertBanner.jsx` | New: alert strip at top of inventory/dashboard page |
| `pages/owner/Inventory.jsx` | Mount `InventoryAlertBanner` |

---

## Task 1: Add expiryDate to Ingredient Model

**Files:** `server/src/models/Ingredient.js`

- [ ] **Step 1: Add field to schema**

```javascript
expiryDate: { type: Date, default: null },
```

Add after `costPerUnit` field in the Ingredient schema.

- [ ] **Step 2: Verify server starts**

```bash
cd server && npm run dev 2>&1 | head -5
```

- [ ] **Step 3: Commit**

---

## Task 2: Create Inventory Alerts Orchestrator

**Files:** `sling-agentic-module/src/orchestrator/inventory_alerts.py`

- [ ] **Step 1: Create the module**

```python
"""Inventory Alerts — low stock + near-expiry detection and action suggestions."""

from __future__ import annotations

import json
from datetime import datetime, timedelta

import structlog
from anthropic import AsyncAnthropic
from bson import ObjectId

from src.config.database import get_mongo_client
from src.config.settings import settings
from src.services.supabase_client import _get_pool

log = structlog.get_logger()

EXPIRY_WARNING_DAYS = 3
LOW_STOCK_MULTIPLIER = 1.5  # alert when stock < minimumStock * 1.5


def _get_db():
    client = get_mongo_client()
    return client.get_default_database() if client else None


def _parse_rid(r):
    try:
        return ObjectId(r) if len(str(r)) == 24 else r
    except Exception:
        return r


async def _query_low_stock(restaurant_id: str) -> list[dict]:
    """Return ingredients with stock below 1.5× minimum."""
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    coll = db["ingredients"]
    cursor = coll.find(
        {
            "restaurantId": rid,
            "isActive": {"$ne": False},
            "minimumStock": {"$exists": True, "$gt": 0},
            "$expr": {"$lt": ["$currentStock", {"$multiply": ["$minimumStock", LOW_STOCK_MULTIPLIER]}]},
        },
        {"name": 1, "currentStock": 1, "minimumStock": 1, "unit": 1, "costPerUnit": 1},
    )
    items = await cursor.to_list(length=100)
    return [
        {
            "id": str(i["_id"]),
            "name": i["name"],
            "current_stock": float(i.get("currentStock") or 0),
            "minimum_stock": float(i.get("minimumStock") or 0),
            "unit": i.get("unit", "unit"),
            "cost_per_unit": float(i.get("costPerUnit") or 0),
            "alert_type": "low_stock",
            "severity": "critical" if i.get("currentStock", 0) <= 0 else "warning",
        }
        for i in items
    ]


async def _query_expiring(restaurant_id: str) -> list[dict]:
    """Return ingredients expiring within EXPIRY_WARNING_DAYS."""
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    now = datetime.utcnow()
    expiry_cutoff = now + timedelta(days=EXPIRY_WARNING_DAYS)

    coll = db["ingredients"]
    cursor = coll.find(
        {
            "restaurantId": rid,
            "isActive": {"$ne": False},
            "expiryDate": {"$exists": True, "$ne": None, "$lte": expiry_cutoff},
        },
        {"name": 1, "expiryDate": 1, "currentStock": 1, "unit": 1, "costPerUnit": 1},
    )
    items = await cursor.to_list(length=100)
    return [
        {
            "id": str(i["_id"]),
            "name": i["name"],
            "expiry_date": i["expiryDate"].isoformat() if i.get("expiryDate") else None,
            "days_until_expiry": max(0, (i["expiryDate"] - now).days) if i.get("expiryDate") else None,
            "current_stock": float(i.get("currentStock") or 0),
            "unit": i.get("unit", "unit"),
            "cost_per_unit": float(i.get("costPerUnit") or 0),
            "alert_type": "expiring",
            "severity": "critical" if i.get("expiryDate") and (i["expiryDate"] - now).days <= 1 else "warning",
        }
        for i in items
        if i.get("expiryDate")
    ]


async def _generate_action(alert: dict, restaurant_name: str) -> str:
    """One-line action suggestion using Haiku."""
    if not settings.anthropic_api_key:
        if alert["alert_type"] == "expiring":
            return f"Use {alert['name']} before {alert.get('days_until_expiry', '?')} days — run an offer or increase portion size."
        return f"Reorder {alert['name']} — only {alert['current_stock']} {alert['unit']} left."

    if alert["alert_type"] == "expiring":
        prompt = f"{alert['name']} expires in {alert.get('days_until_expiry', '?')} days at {restaurant_name}. One specific action (max 12 words):"
    else:
        prompt = f"{alert['name']} stock is critically low ({alert['current_stock']} {alert['unit']} left). One specific action (max 12 words):"

    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        resp = await client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=60,
            messages=[{"role": "user", "content": prompt}],
        )
        return "".join(b.text for b in resp.content if hasattr(b, "text")).strip()
    except Exception:
        return ""


async def _store_alerts(restaurant_id: str, alerts: list[dict]) -> None:
    pool = await _get_pool()
    if not pool:
        return
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    INSERT INTO inventory_alerts (restaurant_id, generated_at, alerts)
                    VALUES (%s, now(), %s::jsonb)
                    ON CONFLICT (restaurant_id) DO UPDATE SET
                        alerts = EXCLUDED.alerts, generated_at = now()
                    """,
                    (restaurant_id, json.dumps(alerts)),
                )
    except Exception as e:
        log.warning("store_inventory_alerts_failed", error=str(e))


async def get_inventory_alerts(restaurant_id: str) -> dict:
    """Main entry: query low stock + expiring, generate actions, store, return."""
    db = _get_db()
    restaurant_name = "your restaurant"
    if db:
        r = await db["restaurants"].find_one({"_id": _parse_rid(restaurant_id)}, {"name": 1})
        if r:
            restaurant_name = r.get("name", restaurant_name)

    low_stock = await _query_low_stock(restaurant_id)
    expiring = await _query_expiring(restaurant_id)
    all_alerts = expiring + low_stock  # expiring first — more urgent

    # Generate actions (limit LLM calls to 5)
    for alert in all_alerts[:5]:
        alert["action"] = await _generate_action(alert, restaurant_name)

    await _store_alerts(restaurant_id, all_alerts)

    return {
        "total": len(all_alerts),
        "critical": sum(1 for a in all_alerts if a.get("severity") == "critical"),
        "expiring": expiring,
        "low_stock": low_stock,
        "all_alerts": all_alerts,
    }
```

- [ ] **Step 2: Verify importable**

```bash
cd sling-agentic-module && python -c "from src.orchestrator.inventory_alerts import get_inventory_alerts; print('ok')"
```

- [ ] **Step 3: Commit**

---

## Task 3: Create Supabase Table + FastAPI Route

- [ ] **Step 1: Create `inventory_alerts` table in Supabase**

```sql
CREATE TABLE IF NOT EXISTS inventory_alerts (
    restaurant_id TEXT PRIMARY KEY,
    generated_at  TIMESTAMPTZ DEFAULT now(),
    alerts        JSONB DEFAULT '[]'
);
```

- [ ] **Step 2: Create route file `sling-agentic-module/src/routes/inventory.py`**

```python
"""Inventory alert routes."""
from fastapi import APIRouter
from src.orchestrator.inventory_alerts import get_inventory_alerts

router = APIRouter()

@router.get("/brain/inventory-alerts/{restaurant_id}")
async def inventory_alerts_route(restaurant_id: str):
    return await get_inventory_alerts(restaurant_id)
```

- [ ] **Step 3: Register in `app.py`**

```python
from src.routes.inventory import router as inventory_router
app.include_router(inventory_router)
```

- [ ] **Step 4: Commit**

---

## Task 4: Plug into Daily Pulse

**Files:** `sling-agentic-module/src/orchestrator/pulse.py`

- [ ] **Step 1: Import and call inventory alerts in `generate_pulse`**

```python
from src.orchestrator.inventory_alerts import get_inventory_alerts

# Inside generate_pulse(), after existing queries:
try:
    inv_result = await get_inventory_alerts(restaurant_id)
    inventory_warnings = [
        f"⚠️ {a['name']}: {a.get('action', 'needs attention')}"
        for a in (inv_result.get("all_alerts") or [])[:3]
    ]
except Exception:
    inventory_warnings = []
```

Replace the existing `inventory_warnings = []` line.

- [ ] **Step 2: Commit**

---

## Task 5: Node.js Gateway + Dashboard Alert Banner

**Files:** `server/src/services/brainClient.js`, `server/src/controllers/brain.controller.js`, `server/src/routes/brain.routes.js`, `client/src/components/owner/InventoryAlertBanner.jsx`

- [ ] **Step 1: Add `getInventoryAlerts` to brainClient.js**

```javascript
export async function getInventoryAlerts(restaurantId) {
  try {
    const res = await brainFetch(`/brain/inventory-alerts/${restaurantId}`);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 2: Add controller + route**

```javascript
// controller
export async function getInventoryAlerts(req, res) {
  const restaurantId = req.user.restaurantId.toString();
  const result = await brainClient.getInventoryAlerts(restaurantId);
  if (!result) return res.status(503).json({ error: 'Brain unavailable' });
  return res.json(result);
}

// route
router.get('/inventory-alerts', requireOwnerOrManager, getInventoryAlerts);
```

- [ ] **Step 3: Create `InventoryAlertBanner.jsx`**

```jsx
import { useEffect, useState } from 'react';
import api from '../../api/ownerApi';

export default function InventoryAlertBanner() {
  const [alerts, setAlerts] = useState(null);

  useEffect(() => {
    api.get('/brain/inventory-alerts').then(r => setAlerts(r.data)).catch(() => {});
  }, []);

  if (!alerts || alerts.total === 0) return null;

  return (
    <div className={`rounded-xl px-4 py-3 mb-4 flex items-start gap-3 ${alerts.critical > 0 ? 'bg-red-50 border border-red-200' : 'bg-amber-50 border border-amber-200'}`}>
      <span className="text-xl mt-0.5">{alerts.critical > 0 ? '🚨' : '⚠️'}</span>
      <div>
        <p className="font-semibold text-sm text-gray-800">
          {alerts.critical > 0 ? `${alerts.critical} critical` : `${alerts.total}`} inventory alert{alerts.total > 1 ? 's' : ''}
        </p>
        <div className="mt-1 space-y-0.5">
          {alerts.all_alerts.slice(0, 3).map((a, i) => (
            <p key={i} className="text-xs text-gray-600">
              • <strong>{a.name}</strong>: {a.action || (a.alert_type === 'expiring' ? `expires in ${a.days_until_expiry}d` : 'low stock')}
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Mount in Inventory page and Dashboard**

- [ ] **Step 5: Commit**
