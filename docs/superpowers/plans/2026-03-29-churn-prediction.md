# Churn Prediction — "Your Regular Amit Hasn't Come in 3 Weeks"

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every day, the brain scans customer order history, identifies regulars who are overdue (based on their personal visit frequency), and surfaces them on the dashboard as a "at risk" list with their name, favourite order, and days since last visit. Owner immediately knows exactly who to reach out to. Creates emotional response — the owner already knows Amit.

**Churn logic:** A customer is "at risk" if their days-since-last-order exceeds 1.5× their average order gap. A customer is "churned" if it exceeds 3× their average gap. Only applies to customers with ≥ 3 orders (enough frequency data).

**Current state:** `Customer.js` has `phone`, `name`, `orderCount`, `lastOrderAt`. Orders have timestamps. No frequency analysis, no churn scoring, no dashboard feature.

**Architecture:** Brain Python orchestrator queries MongoDB for all customers with ≥3 orders → computes personal frequency → scores churn risk → stores in Supabase `customer_scores` → Dashboard Churn Panel shows at-risk list → Pulse `alerts` section includes churn summary.

**Tech Stack:** Python / FastAPI / Motor / Supabase | Node.js / Express | React 18 / Tailwind

---

## File Structure

### Python — Brain (`sling-agentic-module/src/`)

| File | Responsibility |
|------|---------------|
| `orchestrator/churn.py` | Query customers, compute frequency, score risk, store in Supabase |
| `routes/churn.py` | `GET /brain/churn/{restaurant_id}` |

### Node.js (`server/src/`)

| File | Change |
|------|--------|
| `controllers/brain.controller.js` | Add `getChurnReport()` |
| `routes/brain.routes.js` | Add `GET /churn` |
| `services/brainClient.js` | Add `getChurnReport(restaurantId)` |
| `services/cron.service.js` | Add `startChurnScanCron()` — runs at 2 AM IST daily |

### React — Dashboard (`client/src/`)

| File | Responsibility |
|------|---------------|
| `components/owner/ChurnPanel.jsx` | Customer at-risk list widget |
| `pages/owner/Customers.jsx` | Mount `ChurnPanel` (or create if not exists) |

---

## Task 1: Supabase Table

- [ ] **Step 1: Create `customer_scores` table in Supabase SQL editor**

```sql
CREATE TABLE IF NOT EXISTS customer_scores (
    id                  BIGSERIAL PRIMARY KEY,
    restaurant_id       TEXT NOT NULL,
    phone               TEXT NOT NULL,
    name                TEXT,
    segment             TEXT,        -- 'loyal', 'at_risk', 'churned', 'new'
    order_count         INT DEFAULT 0,
    avg_gap_days        FLOAT,
    last_order_at       TIMESTAMPTZ,
    days_since_last     INT,
    churn_score         FLOAT,       -- 0-1, higher = more likely churned
    fav_item_name       TEXT,
    updated_at          TIMESTAMPTZ DEFAULT now(),
    UNIQUE(restaurant_id, phone)
);
CREATE INDEX IF NOT EXISTS customer_scores_restaurant ON customer_scores(restaurant_id, segment);
```

- [ ] **Step 2: Commit**

---

## Task 2: Create Churn Orchestrator

**Files:** `sling-agentic-module/src/orchestrator/churn.py`

- [ ] **Step 1: Create the module**

```python
"""Churn Prediction — score customer order frequency and detect at-risk regulars."""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from typing import Any

import structlog
from bson import ObjectId

from src.config.database import get_mongo_client
from src.services.supabase_client import _get_pool

log = structlog.get_logger()

MIN_ORDERS_FOR_SCORING = 3
AT_RISK_MULTIPLIER = 1.5
CHURNED_MULTIPLIER = 3.0


def _get_db():
    client = get_mongo_client()
    return client.get_default_database() if client else None


def _parse_rid(r):
    try:
        return ObjectId(r) if len(str(r)) == 24 else r
    except Exception:
        return r


async def _get_customer_order_history(restaurant_id: str) -> list[dict]:
    """
    For each customer with ≥ MIN_ORDERS_FOR_SCORING, return:
    phone, name, order_count, order_timestamps (sorted asc), fav_item_name
    """
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    since = datetime.utcnow() - timedelta(days=180)  # last 6 months

    # Aggregate orders by customer phone
    pipeline = [
        {"$match": {
            "restaurantId": rid,
            "status": {"$in": ["served", "delivered"]},
            "customerPhone": {"$exists": True, "$ne": ""},
            "createdAt": {"$gte": since},
        }},
        {"$sort": {"createdAt": 1}},
        {"$group": {
            "_id": "$customerPhone",
            "name": {"$last": "$customerName"},
            "order_count": {"$sum": 1},
            "timestamps": {"$push": "$createdAt"},
            "item_names": {"$push": {"$arrayElemAt": ["$items.name", 0]}},
        }},
        {"$match": {"order_count": {"$gte": MIN_ORDERS_FOR_SCORING}}},
    ]
    coll = db["orders"]
    return await coll.aggregate(pipeline).to_list(length=2000)


def _compute_frequency(timestamps: list[datetime]) -> float | None:
    """Compute average days between orders."""
    if len(timestamps) < 2:
        return None
    sorted_ts = sorted(timestamps)
    gaps = [(sorted_ts[i+1] - sorted_ts[i]).days for i in range(len(sorted_ts)-1)]
    return sum(gaps) / len(gaps) if gaps else None


def _get_fav_item(item_names: list[str]) -> str | None:
    from collections import Counter
    if not item_names:
        return None
    c = Counter([n for n in item_names if n])
    return c.most_common(1)[0][0] if c else None


def _score_customer(order_count: int, avg_gap: float | None, last_ts: datetime, now: datetime) -> tuple[float, str]:
    """Return (churn_score 0-1, segment)."""
    if avg_gap is None or avg_gap <= 0:
        return 0.0, "new"

    days_since = (now - last_ts).days
    ratio = days_since / avg_gap

    if ratio >= CHURNED_MULTIPLIER:
        return min(1.0, ratio / CHURNED_MULTIPLIER), "churned"
    elif ratio >= AT_RISK_MULTIPLIER:
        return (ratio - AT_RISK_MULTIPLIER) / (CHURNED_MULTIPLIER - AT_RISK_MULTIPLIER), "at_risk"
    elif order_count >= 8:
        return 0.0, "loyal"
    else:
        return 0.0, "regular"


async def _store_scores(restaurant_id: str, scores: list[dict]) -> None:
    pool = await _get_pool()
    if not pool:
        return
    if not scores:
        return
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                for s in scores:
                    await cur.execute(
                        """
                        INSERT INTO customer_scores
                            (restaurant_id, phone, name, segment, order_count, avg_gap_days,
                             last_order_at, days_since_last, churn_score, fav_item_name, updated_at)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,now())
                        ON CONFLICT (restaurant_id, phone) DO UPDATE SET
                            name=EXCLUDED.name, segment=EXCLUDED.segment,
                            order_count=EXCLUDED.order_count, avg_gap_days=EXCLUDED.avg_gap_days,
                            last_order_at=EXCLUDED.last_order_at, days_since_last=EXCLUDED.days_since_last,
                            churn_score=EXCLUDED.churn_score, fav_item_name=EXCLUDED.fav_item_name,
                            updated_at=now()
                        """,
                        (
                            restaurant_id, s["phone"], s["name"], s["segment"],
                            s["order_count"], s["avg_gap_days"], s["last_order_at"],
                            s["days_since_last"], s["churn_score"], s["fav_item"],
                        ),
                    )
    except Exception as e:
        log.warning("store_customer_scores_failed", error=str(e))


async def run_churn_scan(restaurant_id: str) -> dict:
    """
    Scan all customers, score churn risk, store in Supabase.
    Returns summary + at_risk list.
    """
    now = datetime.utcnow()
    customers = await _get_customer_order_history(restaurant_id)

    scores = []
    for c in customers:
        timestamps = c.get("timestamps") or []
        avg_gap = _compute_frequency(timestamps)
        last_ts = timestamps[-1] if timestamps else now
        days_since = (now - last_ts).days
        churn_score, segment = _score_customer(c["order_count"], avg_gap, last_ts, now)

        scores.append({
            "phone": str(c["_id"]),
            "name": c.get("name") or "",
            "segment": segment,
            "order_count": c["order_count"],
            "avg_gap_days": round(avg_gap, 1) if avg_gap else None,
            "last_order_at": last_ts,
            "days_since_last": days_since,
            "churn_score": round(churn_score, 3),
            "fav_item": _get_fav_item(c.get("item_names") or []),
        })

    await _store_scores(restaurant_id, scores)

    at_risk = sorted(
        [s for s in scores if s["segment"] == "at_risk"],
        key=lambda x: x["days_since_last"],
        reverse=True,
    )[:10]

    churned = [s for s in scores if s["segment"] == "churned"]
    loyal = [s for s in scores if s["segment"] == "loyal"]

    return {
        "scanned": len(scores),
        "at_risk_count": len([s for s in scores if s["segment"] == "at_risk"]),
        "churned_count": len(churned),
        "loyal_count": len(loyal),
        "at_risk": [
            {
                "name": s["name"] or s["phone"][-4:],
                "phone": s["phone"],
                "days_since_last": s["days_since_last"],
                "avg_gap_days": s["avg_gap_days"],
                "fav_item": s["fav_item"],
                "order_count": s["order_count"],
            }
            for s in at_risk
        ],
    }


async def get_churn_report(restaurant_id: str) -> dict | None:
    """Fetch latest churn report from Supabase (does not re-scan)."""
    pool = await _get_pool()
    if not pool:
        return None
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    SELECT phone, name, segment, order_count, avg_gap_days,
                           days_since_last, churn_score, fav_item_name, updated_at
                    FROM customer_scores
                    WHERE restaurant_id = %s
                    ORDER BY churn_score DESC
                    LIMIT 200
                    """,
                    (restaurant_id,),
                )
                rows = await cur.fetchall()
                if not rows:
                    return None

                at_risk = [dict(r) for r in rows if r["segment"] == "at_risk"]
                return {
                    "at_risk": at_risk[:10],
                    "at_risk_count": len(at_risk),
                    "churned_count": sum(1 for r in rows if r["segment"] == "churned"),
                    "loyal_count": sum(1 for r in rows if r["segment"] == "loyal"),
                    "scanned": len(rows),
                    "last_updated": rows[0]["updated_at"].isoformat() if rows else None,
                }
    except Exception as e:
        log.warning("get_churn_report_failed", error=str(e))
        return None
```

- [ ] **Step 2: Verify importable**

```bash
cd sling-agentic-module && python -c "from src.orchestrator.churn import run_churn_scan; print('ok')"
```

- [ ] **Step 3: Commit**

---

## Task 3: FastAPI Route

**Files:** `sling-agentic-module/src/routes/churn.py`

- [ ] **Step 1: Create route**

```python
"""Churn prediction routes."""
from fastapi import APIRouter
from pydantic import BaseModel
from src.orchestrator.churn import run_churn_scan, get_churn_report

router = APIRouter()


@router.get("/brain/churn/{restaurant_id}")
async def churn_report(restaurant_id: str, refresh: bool = False):
    if refresh:
        return await run_churn_scan(restaurant_id)
    cached = await get_churn_report(restaurant_id)
    if cached:
        return cached
    return await run_churn_scan(restaurant_id)


class ChurnScanRequest(BaseModel):
    restaurant_id: str

@router.post("/brain/churn/scan")
async def churn_scan(req: ChurnScanRequest):
    return await run_churn_scan(req.restaurant_id)
```

- [ ] **Step 2: Register in `app.py`**

```python
from src.routes.churn import router as churn_router
app.include_router(churn_router)
```

- [ ] **Step 3: Commit**

---

## Task 4: Node.js Gateway + Cron

**Files:** `server/src/services/brainClient.js`, `server/src/controllers/brain.controller.js`, `server/src/routes/brain.routes.js`, `server/src/services/cron.service.js`

- [ ] **Step 1: Add to brainClient.js**

```javascript
export async function getChurnReport(restaurantId, refresh = false) {
  try {
    const res = await brainFetch(`/brain/churn/${restaurantId}${refresh ? '?refresh=true' : ''}`);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 2: Add controller**

```javascript
export async function getChurnReport(req, res) {
  const restaurantId = req.user.restaurantId.toString();
  const refresh = req.query.refresh === 'true';
  const report = await brainClient.getChurnReport(restaurantId, refresh);
  if (!report) return res.status(503).json({ error: 'Brain unavailable' });
  return res.json(report);
}
```

- [ ] **Step 3: Add route**

```javascript
router.get('/churn', requireOwnerOrManager, getChurnReport);
```

- [ ] **Step 4: Add `startChurnScanCron` in cron.service.js**

```javascript
export function startChurnScanCron() {
  // 2 AM IST = 20:30 UTC previous day
  cron.schedule('30 20 * * *', async () => {
    try {
      const restaurants = await Restaurant.find(
        { 'plan.isActive': true, 'plan.tier': { $in: ['growth', 'pro', 'enterprise', 'custom'] } },
        { _id: 1 }
      ).lean();
      for (const r of restaurants) {
        try {
          await brainClient.post(`/brain/churn/scan`, { restaurant_id: r._id.toString() });
        } catch (e) { /* non-fatal */ }
      }
    } catch (e) {
      console.error('[churn] cron error:', e.message);
    }
  });
  console.log('[cron] Churn scan cron started (2 AM IST)');
}
```

- [ ] **Step 5: Call `startChurnScanCron()` in server.js**

- [ ] **Step 6: Commit**

---

## Task 5: Dashboard — ChurnPanel Component

**Files:** `client/src/components/owner/ChurnPanel.jsx`

- [ ] **Step 1: Create the component**

```jsx
import { useEffect, useState } from 'react';
import api from '../../api/ownerApi';

export default function ChurnPanel() {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/brain/churn').then(r => setReport(r.data)).catch(() => {}).finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="h-32 bg-gray-100 rounded-2xl animate-pulse" />;
  if (!report || report.at_risk_count === 0) return null;

  return (
    <div className="bg-orange-50 border border-orange-200 rounded-2xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <span className="text-xl">⏰</span>
        <div>
          <p className="font-semibold text-gray-800">Customers at risk</p>
          <p className="text-xs text-gray-500">{report.at_risk_count} regulars overdue for a visit</p>
        </div>
      </div>
      <div className="space-y-2">
        {report.at_risk.slice(0, 5).map((c, i) => (
          <div key={i} className="bg-white rounded-xl px-3 py-2 flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-gray-800">{c.name || `Customer ···${c.phone?.slice(-4)}`}</p>
              {c.fav_item && <p className="text-xs text-gray-400">Loves: {c.fav_item}</p>}
            </div>
            <div className="text-right">
              <p className="text-sm font-semibold text-orange-600">{c.days_since_last}d ago</p>
              <p className="text-xs text-gray-400">usually every {Math.round(c.avg_gap_days)}d</p>
            </div>
          </div>
        ))}
      </div>
      {report.at_risk_count > 5 && (
        <p className="text-xs text-center text-gray-400 mt-2">+{report.at_risk_count - 5} more</p>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Mount in Customers page or Dashboard**

- [ ] **Step 3: Verify build**

```bash
cd client && npm run build 2>&1 | tail -5
```

- [ ] **Step 4: Commit**
