# Prep Quantity Predictor — "Prep 30 Biryani, 15 Paneer Tikka Today"

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every morning at 8 AM IST, the kitchen gets a predicted prep list: how many of each dish to prep today, based on day-of-week + time-slot patterns from the last 4 weeks. Every owner has thrown food away. This stops that. Tangible, daily, measurable savings.

**Architecture:** Brain Python orchestrator analyzes last 28 days of orders grouped by (day_of_week, hour_slot) → builds per-dish demand model → predicts today's quantities per time slot → stores in Supabase `prep_predictions` → Node.js proxy → Dashboard "Prep Today" page → Optional WhatsApp at 8 AM IST to owner/kitchen.

**Tech Stack:** Python / FastAPI / Motor / Supabase | Node.js / Express / cron / whatsapp.service.js | React 18 / Tailwind

---

## File Structure

### Python — Brain (`sling-agentic-module/src/`)

| File | Responsibility |
|------|---------------|
| `orchestrator/prep_predictor.py` | Analyze order history, compute predictions, store in Supabase |
| `routes/prep.py` | `GET /brain/prep/{restaurant_id}`, `POST /brain/prep/generate` |

### Node.js (`server/src/`)

| File | Change |
|------|--------|
| `services/brainClient.js` | Add `getPrepPrediction`, `generatePrepPrediction` |
| `controllers/brain.controller.js` | Add `getPrepToday()` |
| `routes/brain.routes.js` | Add `GET /prep-today` |
| `services/cron.service.js` | Add `startPrepPredictorCron()` — generate at 5 AM IST, WhatsApp at 8 AM IST |

### React — Dashboard (`client/src/`)

| File | Responsibility |
|------|---------------|
| `pages/owner/PrepToday.jsx` | Kitchen prep sheet: time slots + item quantities |
| `components/owner/PrepSlotCard.jsx` | Single time-slot prep list card |

---

## Task 1: Supabase Table

- [ ] **Step 1: Create `prep_predictions` table**

```sql
CREATE TABLE IF NOT EXISTS prep_predictions (
    restaurant_id   TEXT NOT NULL,
    pred_date       DATE NOT NULL,
    content         JSONB NOT NULL,
    generated_at    TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (restaurant_id, pred_date)
);
```

- [ ] **Step 2: Commit**

---

## Task 2: Create Prep Predictor Orchestrator

**Files:** `sling-agentic-module/src/orchestrator/prep_predictor.py`

- [ ] **Step 1: Create the module**

```python
"""Prep Quantity Predictor — forecast per-dish demand by time slot for today."""

from __future__ import annotations

import json
from collections import defaultdict
from datetime import date, datetime, timedelta
from math import ceil

import structlog
from bson import ObjectId

from src.config.database import get_mongo_client
from src.services.supabase_client import _get_pool

log = structlog.get_logger()

LOOKBACK_WEEKS = 4
PREP_BUFFER_PCT = 15   # add 15% buffer to predictions
TIME_SLOTS = [
    ("Breakfast", 7, 11),
    ("Lunch", 11, 15),
    ("Evening", 15, 18),
    ("Dinner", 18, 22),
    ("Late Night", 22, 24),
]


def _get_db():
    client = get_mongo_client()
    return client.get_default_database() if client else None


def _parse_rid(r):
    try:
        return ObjectId(r) if len(str(r)) == 24 else r
    except Exception:
        return r


def _get_slot(hour: int) -> str:
    for name, start, end in TIME_SLOTS:
        if start <= hour < end:
            return name
    return "Other"


async def _get_historical_orders(restaurant_id: str, weekday: int) -> list[dict]:
    """
    Get all orders from the last LOOKBACK_WEEKS weeks on the same weekday.
    weekday: 0=Monday ... 6=Sunday (Python convention)
    """
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    since = datetime.utcnow() - timedelta(weeks=LOOKBACK_WEEKS)

    # MongoDB $dayOfWeek: 1=Sunday ... 7=Saturday
    # Python weekday 0=Mon ... 6=Sun → MongoDB: Mon=2, Tue=3, ... Sun=1
    mongo_dow = (weekday + 2) % 7 + 1

    pipeline = [
        {"$match": {
            "restaurantId": rid,
            "status": {"$in": ["served", "delivered"]},
            "createdAt": {"$gte": since},
            "$expr": {"$eq": [{"$dayOfWeek": "$createdAt"}, mongo_dow]},
        }},
        {"$unwind": "$items"},
        {"$project": {
            "name": "$items.name",
            "menuItemId": "$items.menuItemId",
            "qty": "$items.quantity",
            "hour": {"$add": [{"$hour": "$createdAt"}, 5]},  # rough IST
        }},
    ]
    coll = db["orders"]
    return await coll.aggregate(pipeline).to_list(length=5000)


def _build_predictions(orders: list[dict]) -> dict:
    """
    Aggregate orders by (slot, item), compute avg across weeks, add buffer.
    Returns {slot_name: [{id, name, predicted_qty, confidence}]}
    """
    # slot -> item_id -> [qty_per_occurrence]
    slot_item: dict[str, dict[str, dict]] = defaultdict(lambda: defaultdict(lambda: {"name": "", "quantities": []}))

    for o in orders:
        hour = int(o.get("hour") or 0) % 24
        slot = _get_slot(hour)
        iid = str(o.get("menuItemId") or o.get("name") or "unknown")
        name = o.get("name") or "Unknown"
        qty = int(o.get("qty") or 1)
        slot_item[slot][iid]["name"] = name
        slot_item[slot][iid]["quantities"].append(qty)

    predictions: dict[str, list] = {}
    for slot_name, _, _ in TIME_SLOTS:
        items = slot_item.get(slot_name, {})
        slot_preds = []
        for iid, data in items.items():
            qtys = data["quantities"]
            if not qtys:
                continue
            avg = sum(qtys) / len(qtys)
            occurrences = len(qtys)
            # confidence based on how many samples we have
            confidence = "high" if occurrences >= LOOKBACK_WEEKS * 3 else "medium" if occurrences >= LOOKBACK_WEEKS else "low"
            predicted = ceil(avg * (1 + PREP_BUFFER_PCT / 100))
            slot_preds.append({
                "id": iid,
                "name": data["name"],
                "predicted_qty": predicted,
                "avg_qty": round(avg, 1),
                "confidence": confidence,
            })
        # Sort by predicted qty desc, only show items with meaningful demand
        slot_preds = [p for p in slot_preds if p["avg_qty"] >= 0.5]
        slot_preds.sort(key=lambda x: x["predicted_qty"], reverse=True)
        predictions[slot_name] = slot_preds[:15]  # top 15 per slot

    return predictions


async def _store_prediction(restaurant_id: str, pred_date: date, content: dict) -> None:
    pool = await _get_pool()
    if not pool:
        return
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    INSERT INTO prep_predictions (restaurant_id, pred_date, content)
                    VALUES (%s, %s, %s::jsonb)
                    ON CONFLICT (restaurant_id, pred_date) DO UPDATE SET
                        content = EXCLUDED.content, generated_at = now()
                    """,
                    (restaurant_id, pred_date.isoformat(), json.dumps(content)),
                )
    except Exception as e:
        log.warning("store_prep_prediction_failed", error=str(e))


async def generate_prep_prediction(restaurant_id: str, for_date: date | None = None) -> dict:
    """Generate and store prep prediction for today (or specified date)."""
    if for_date is None:
        for_date = date.today()

    weekday = for_date.weekday()
    orders = await _get_historical_orders(restaurant_id, weekday)

    predictions = _build_predictions(orders)

    total_items = sum(len(v) for v in predictions.values())
    total_qty = sum(p["predicted_qty"] for slot in predictions.values() for p in slot)

    content = {
        "date": for_date.isoformat(),
        "weekday": for_date.strftime("%A"),
        "predictions": predictions,
        "summary": {
            "total_unique_items": total_items,
            "total_predicted_qty": total_qty,
            "data_weeks": LOOKBACK_WEEKS,
            "buffer_pct": PREP_BUFFER_PCT,
        },
    }
    await _store_prediction(restaurant_id, for_date, content)
    return content


async def get_prep_prediction(restaurant_id: str, for_date: date | None = None) -> dict | None:
    """Fetch prep prediction from Supabase."""
    if for_date is None:
        for_date = date.today()
    pool = await _get_pool()
    if not pool:
        return None
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    "SELECT content FROM prep_predictions WHERE restaurant_id = %s AND pred_date = %s",
                    (restaurant_id, for_date.isoformat()),
                )
                row = await cur.fetchone()
                return row["content"] if row else None
    except Exception as e:
        log.warning("get_prep_prediction_failed", error=str(e))
        return None
```

- [ ] **Step 2: Verify importable**

```bash
cd sling-agentic-module && python -c "from src.orchestrator.prep_predictor import generate_prep_prediction; print('ok')"
```

- [ ] **Step 3: Commit**

---

## Task 3: FastAPI Route

**Files:** `sling-agentic-module/src/routes/prep.py`

- [ ] **Step 1: Create route**

```python
"""Prep prediction routes."""
from __future__ import annotations
from datetime import date
from fastapi import APIRouter
from pydantic import BaseModel
from src.orchestrator.prep_predictor import generate_prep_prediction, get_prep_prediction

router = APIRouter()


@router.get("/brain/prep/{restaurant_id}")
async def get_prep(restaurant_id: str, date_str: str | None = None):
    d = date.fromisoformat(date_str) if date_str else None
    result = await get_prep_prediction(restaurant_id, d)
    if result:
        return result
    # Generate on the fly
    return await generate_prep_prediction(restaurant_id, d)


class PrepGenRequest(BaseModel):
    restaurant_id: str
    date: str | None = None

@router.post("/brain/prep/generate")
async def generate_prep(req: PrepGenRequest):
    d = date.fromisoformat(req.date) if req.date else None
    return await generate_prep_prediction(req.restaurant_id, d)
```

- [ ] **Step 2: Register in `app.py`**

```python
from src.routes.prep import router as prep_router
app.include_router(prep_router)
```

- [ ] **Step 3: Commit**

---

## Task 4: Node.js Gateway + Cron + WhatsApp

**Files:** `server/src/services/brainClient.js`, `server/src/services/cron.service.js`, `server/src/controllers/brain.controller.js`, `server/src/routes/brain.routes.js`

- [ ] **Step 1: Add to brainClient.js**

```javascript
export async function getPrepPrediction(restaurantId, dateStr) {
  try {
    const qs = dateStr ? `?date_str=${dateStr}` : '';
    const res = await brainFetch(`/brain/prep/${restaurantId}${qs}`);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}

export async function generatePrepPrediction(restaurantId) {
  try {
    const res = await brainFetch('/brain/prep/generate', {
      method: 'POST',
      body: JSON.stringify({ restaurant_id: restaurantId }),
    });
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 2: Add controller + route**

```javascript
export async function getPrepToday(req, res) {
  const restaurantId = req.user.restaurantId.toString();
  const prediction = await brainClient.getPrepPrediction(restaurantId);
  if (!prediction) return res.status(503).json({ error: 'Brain unavailable' });
  return res.json(prediction);
}
// route
router.get('/prep-today', requireOwnerOrManager, getPrepToday);
```

- [ ] **Step 3: Add `startPrepPredictorCron` to cron.service.js**

```javascript
export function startPrepPredictorCron() {
  // 5 AM IST = 23:30 UTC prev day — generate predictions
  cron.schedule('30 23 * * *', async () => {
    try {
      const restaurants = await Restaurant.find(
        { 'plan.isActive': true },
        { _id: 1, name: 1, 'owner.phone': 1 }
      ).lean();
      for (const r of restaurants) {
        try {
          await brainClient.generatePrepPrediction(r._id.toString());
        } catch (e) { /* non-fatal */ }
      }
    } catch (e) {
      console.error('[prep] generate cron error:', e.message);
    }
  });

  // 8 AM IST = 02:30 UTC — WhatsApp the prep sheet to owner
  cron.schedule('30 2 * * *', async () => {
    try {
      const restaurants = await Restaurant.find(
        { 'plan.isActive': true, 'plan.tier': { $in: ['growth', 'pro', 'enterprise', 'custom'] }, 'owner.phone': { $exists: true, $ne: '' } },
        { _id: 1, name: 1, 'owner.phone': 1 }
      ).lean();
      for (const r of restaurants) {
        try {
          const prediction = await brainClient.getPrepPrediction(r._id.toString());
          if (!prediction?.predictions) continue;
          const msg = formatPrepWhatsApp(r.name, prediction);
          await sendWhatsApp(r.owner.phone, msg);
        } catch (e) { /* non-fatal */ }
      }
    } catch (e) {
      console.error('[prep] whatsapp cron error:', e.message);
    }
  });

  console.log('[cron] Prep predictor cron started (5 AM generate, 8 AM WhatsApp IST)');
}

function formatPrepWhatsApp(restaurantName, prediction) {
  const lines = [
    `*🍳 ${restaurantName} — Today's Prep Sheet*`,
    `_${prediction.weekday}, ${prediction.date}_`,
    '',
  ];
  const slots = ['Lunch', 'Dinner'];  // most relevant slots
  for (const slot of slots) {
    const items = prediction.predictions[slot];
    if (!items?.length) continue;
    lines.push(`*${slot}:*`);
    items.slice(0, 5).forEach(i => lines.push(`  • ${i.name} — ${i.predicted_qty} portions`));
    lines.push('');
  }
  lines.push('_powered by Atikan Brain_');
  return lines.join('\n');
}
```

- [ ] **Step 4: Call `startPrepPredictorCron()` in server.js**

- [ ] **Step 5: Commit**

---

## Task 5: Dashboard — PrepToday Page

**Files:** `client/src/pages/owner/PrepToday.jsx`, `client/src/components/owner/PrepSlotCard.jsx`

- [ ] **Step 1: Create PrepSlotCard**

```jsx
// client/src/components/owner/PrepSlotCard.jsx
const CONFIDENCE_COLORS = {
  high: 'text-green-600',
  medium: 'text-amber-600',
  low: 'text-gray-400',
};

export default function PrepSlotCard({ slot, items }) {
  if (!items?.length) return null;
  return (
    <div className="bg-white border border-gray-100 rounded-2xl overflow-hidden">
      <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-100">
        <p className="font-semibold text-sm text-gray-700">{slot}</p>
      </div>
      <div className="divide-y divide-gray-50">
        {items.map((item, i) => (
          <div key={i} className="flex items-center justify-between px-4 py-2.5">
            <p className="text-sm text-gray-800">{item.name}</p>
            <div className="flex items-center gap-3">
              <span className={`text-xs ${CONFIDENCE_COLORS[item.confidence]}`}>
                {item.confidence === 'high' ? '●' : item.confidence === 'medium' ? '◐' : '○'}
              </span>
              <span className="text-base font-bold text-gray-900 w-8 text-right">{item.predicted_qty}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Create PrepToday page**

```jsx
// client/src/pages/owner/PrepToday.jsx
import { useEffect, useState } from 'react';
import PrepSlotCard from '../../components/owner/PrepSlotCard';
import api from '../../api/ownerApi';

const SLOTS = ['Breakfast', 'Lunch', 'Evening', 'Dinner', 'Late Night'];

export default function PrepToday() {
  const [pred, setPred] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/brain/prep-today').then(r => setPred(r.data)).catch(() => {}).finally(() => setLoading(false));
  }, []);

  if (loading) return (
    <div className="p-6 space-y-4">
      {[1, 2, 3].map(i => <div key={i} className="h-40 bg-gray-100 rounded-2xl animate-pulse" />)}
    </div>
  );

  if (!pred) return (
    <div className="p-6 text-center text-gray-400">Prep predictor unavailable. Brain service may be offline.</div>
  );

  const activeSlots = SLOTS.filter(s => pred.predictions?.[s]?.length > 0);

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Today's Prep Sheet</h1>
        <p className="text-sm text-gray-500 mt-0.5">
          {pred.weekday} · Based on last {pred.summary?.data_weeks} weeks · +{pred.summary?.buffer_pct}% buffer
        </p>
      </div>

      <div className="mb-4 flex gap-4 text-sm text-gray-500">
        <span className="flex items-center gap-1"><span className="text-green-600">●</span> High confidence</span>
        <span className="flex items-center gap-1"><span className="text-amber-600">◐</span> Medium</span>
        <span className="flex items-center gap-1"><span className="text-gray-400">○</span> Low</span>
      </div>

      <div className="space-y-4">
        {activeSlots.map(slot => (
          <PrepSlotCard key={slot} slot={slot} items={pred.predictions[slot]} />
        ))}
      </div>

      {activeSlots.length === 0 && (
        <div className="text-center py-16 text-gray-400">
          <p className="text-4xl mb-3">📊</p>
          <p>Not enough order history yet. Come back after a few weeks of orders.</p>
        </div>
      )}

      <p className="text-xs text-center text-gray-400 mt-6">powered by Atikan Brain</p>
    </div>
  );
}
```

- [ ] **Step 3: Add route in App.jsx**

```jsx
<Route path="prep-today" element={<PrepToday />} />
```

- [ ] **Step 4: Add to sidebar nav**

- [ ] **Step 5: Verify build**

```bash
cd client && npm run build 2>&1 | tail -5
```

- [ ] **Step 6: Commit**
