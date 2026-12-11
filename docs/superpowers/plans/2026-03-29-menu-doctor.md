# Menu Doctor — Star / Workhorse / Puzzle / Dog Dashboard

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Menu Doctor page on the owner dashboard that shows every dish classified into 4 quadrants (Star / Workhorse / Puzzle / Dog), with an AI-generated one-line insight + action per underperforming dish. Owners will screenshot this and show it to their cook, their partner, their supplier. It's instantly shareable.

**Quadrant definitions:**
- **Star** — high popularity + high profit margin → promote harder, keep recipe tight
- **Workhorse** — high popularity + low profit margin → upsell an add-on, re-cost the recipe
- **Puzzle** — low popularity + high profit margin → fix visibility, add photo, reposition
- **Dog** — low popularity + low profit margin → remove or rethink entirely

**Current state:** `server/src/controllers/analytics.controller.js` has `getMenuMatrix()` which returns quadrant data. No AI insights, no dedicated UI page. The brain knows nothing about it yet.

**Architecture:** Brain Python orchestrator calls MongoDB directly → computes matrix → calls Haiku LLM for per-dish insights on Puzzle + Dog items → stores result in Supabase `menu_doctor_reports` → Node.js proxy route → Dashboard `MenuDoctor.jsx` page.

**Tech Stack:** Python / FastAPI / Motor / Anthropic Haiku | Node.js / Express | React 18 / Tailwind CSS

---

## File Structure

### Python — Brain (`sling-agentic-module/src/`)

| File | Responsibility |
|------|---------------|
| `orchestrator/menu_doctor.py` | Query orders + recipes + ingredients, compute quadrants, call LLM for insights |
| `routes/menu_doctor.py` | `GET /brain/menu-doctor/{restaurant_id}` |

### Node.js (`server/src/`)

| File | Change |
|------|--------|
| `controllers/brain.controller.js` | Add `getMenuDoctor()` proxy |
| `routes/brain.routes.js` | Add `GET /menu-doctor` route |
| `services/brainClient.js` | Add `getMenuDoctor(restaurantId)` |

### React — Dashboard (`client/src/`)

| File | Responsibility |
|------|---------------|
| `pages/owner/MenuDoctor.jsx` | Full page: 4 quadrants, dish cards, AI insights |
| `components/owner/MenuDoctorQuadrant.jsx` | Single quadrant card with dish list |

---

## Task 1: Create Menu Doctor Orchestrator

**Files:** `sling-agentic-module/src/orchestrator/menu_doctor.py`

- [ ] **Step 1: Create the module**

```python
"""Menu Doctor — classify dishes into Star/Workhorse/Puzzle/Dog with AI insights."""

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

QUADRANT_LABELS = {
    "star": "⭐ Star",
    "workhorse": "🔄 Workhorse",
    "puzzle": "🧩 Puzzle",
    "dog": "🐕 Dog",
}

QUADRANT_DESCRIPTIONS = {
    "star": "High sales + high margin. Protect and promote.",
    "workhorse": "High sales + low margin. Reduce cost or add upsells.",
    "puzzle": "Low sales + high margin. Fix visibility — better photo, better placement.",
    "dog": "Low sales + low margin. Reconsider or remove.",
}


def _get_db():
    client = get_mongo_client()
    if client is None:
        return None
    return client.get_default_database()


def _parse_rid(restaurant_id: str):
    try:
        return ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return restaurant_id


async def _get_dish_stats(restaurant_id: str, days: int = 30) -> list[dict]:
    """Return per-dish: name, total_qty, total_revenue from last N days."""
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    since = datetime.utcnow() - timedelta(days=days)

    pipeline = [
        {"$match": {"restaurantId": rid, "status": {"$in": ["served", "delivered"]}, "createdAt": {"$gte": since}}},
        {"$unwind": "$items"},
        {"$group": {
            "_id": "$items.menuItemId",
            "name": {"$first": "$items.name"},
            "total_qty": {"$sum": "$items.quantity"},
            "total_revenue": {"$sum": {"$multiply": ["$items.price", "$items.quantity"]}},
        }},
    ]
    coll = db["orders"]
    return await coll.aggregate(pipeline).to_list(length=500)


async def _get_recipe_costs(restaurant_id: str) -> dict[str, float]:
    """Return menuItemId -> calculatedCost map."""
    db = _get_db()
    if db is None:
        return {}
    rid = _parse_rid(restaurant_id)
    coll = db["recipes"]
    recipes = await coll.find(
        {"restaurantId": rid, "calculatedCost": {"$exists": True, "$gt": 0}},
        {"menuItemId": 1, "calculatedCost": 1},
    ).to_list(length=500)
    return {str(r["menuItemId"]): float(r["calculatedCost"]) for r in recipes}


def _classify_dishes(dish_stats: list[dict], cost_map: dict[str, float]) -> dict[str, list[dict]]:
    """Classify dishes into 4 quadrants. Returns {star:[], workhorse:[], puzzle:[], dog:[]}."""
    if not dish_stats:
        return {"star": [], "workhorse": [], "puzzle": [], "dog": []}

    # Compute avg popularity and avg margin
    total_qty_all = sum(d["total_qty"] for d in dish_stats)
    avg_qty = total_qty_all / len(dish_stats) if dish_stats else 0

    margins = []
    for d in dish_stats:
        did = str(d["_id"])
        cost = cost_map.get(did, 0)
        revenue_per_unit = d["total_revenue"] / d["total_qty"] if d["total_qty"] > 0 else 0
        margin_pct = ((revenue_per_unit - cost) / revenue_per_unit * 100) if revenue_per_unit > 0 else 0
        d["cost"] = cost
        d["margin_pct"] = round(margin_pct, 1)
        margins.append(margin_pct)

    avg_margin = sum(margins) / len(margins) if margins else 40.0

    quadrants: dict[str, list] = {"star": [], "workhorse": [], "puzzle": [], "dog": []}
    for d in dish_stats:
        high_pop = d["total_qty"] >= avg_qty
        high_margin = d["margin_pct"] >= avg_margin
        if high_pop and high_margin:
            q = "star"
        elif high_pop and not high_margin:
            q = "workhorse"
        elif not high_pop and high_margin:
            q = "puzzle"
        else:
            q = "dog"
        quadrants[q].append({
            "id": str(d["_id"]),
            "name": d["name"],
            "qty": d["total_qty"],
            "revenue": round(d["total_revenue"], 2),
            "margin_pct": d["margin_pct"],
            "quadrant": q,
        })

    # Sort each quadrant by qty desc
    for q in quadrants:
        quadrants[q].sort(key=lambda x: x["revenue"], reverse=True)

    return quadrants


async def _generate_insights(restaurant_name: str, quadrants: dict) -> dict[str, str]:
    """Call Haiku to generate one-line insight for Puzzle + Dog items. Returns {item_id: insight}."""
    if not settings.anthropic_api_key:
        return {}

    puzzle_dogs = [
        d for q in ["puzzle", "dog"]
        for d in quadrants.get(q, [])
    ]
    if not puzzle_dogs:
        return {}

    dish_list = "\n".join(
        f"- {d['name']} ({d['quadrant'].upper()}): {d['qty']} orders, {d['margin_pct']}% margin"
        for d in puzzle_dogs[:15]
    )

    prompt = f"""You are a restaurant menu consultant for "{restaurant_name}".

These dishes need attention (last 30 days):
{dish_list}

For each dish, write ONE specific action (max 10 words). Focus on what the owner can do THIS WEEK.
Output JSON only: {{"dish_name": "action"}}
No markdown fences."""

    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        resp = await client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=400,
            messages=[{"role": "user", "content": prompt}],
        )
        raw = "".join(b.text for b in resp.content if hasattr(b, "text"))
        parsed = json.loads(raw)
        # Map dish name → insight
        name_map = {d["name"]: d["id"] for d in puzzle_dogs}
        return {name_map[k]: v for k, v in parsed.items() if k in name_map}
    except Exception as e:
        log.warning("menu_doctor_llm_error", error=str(e))
        return {}


async def _store_report(restaurant_id: str, report: dict) -> None:
    pool = await _get_pool()
    if not pool:
        return
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    INSERT INTO menu_doctor_reports (restaurant_id, generated_at, content)
                    VALUES (%s, now(), %s::jsonb)
                    ON CONFLICT (restaurant_id) DO UPDATE SET
                        content = EXCLUDED.content,
                        generated_at = now()
                    """,
                    (restaurant_id, json.dumps(report)),
                )
    except Exception as e:
        log.warning("store_menu_doctor_failed", error=str(e))


async def get_menu_doctor(restaurant_id: str, force_refresh: bool = False) -> dict:
    """
    Return menu doctor report. Uses cached Supabase result unless force_refresh=True.
    Generates fresh if no cache or force_refresh.
    """
    if not force_refresh:
        cached = await _get_cached_report(restaurant_id)
        if cached:
            return cached

    db = _get_db()
    restaurant_name = "Your Restaurant"
    if db:
        rid = _parse_rid(restaurant_id)
        r = await db["restaurants"].find_one({"_id": rid}, {"name": 1})
        if r:
            restaurant_name = r.get("name", restaurant_name)

    dish_stats = await _get_dish_stats(restaurant_id, days=30)
    cost_map = await _get_recipe_costs(restaurant_id)
    quadrants = _classify_dishes(dish_stats, cost_map)
    insights = await _generate_insights(restaurant_name, quadrants)

    # Attach insights to dishes
    for q_dishes in quadrants.values():
        for d in q_dishes:
            d["ai_insight"] = insights.get(d["id"])

    report = {
        "restaurant_name": restaurant_name,
        "period_days": 30,
        "quadrant_descriptions": QUADRANT_DESCRIPTIONS,
        "quadrants": quadrants,
        "summary": {
            "total_dishes": sum(len(v) for v in quadrants.values()),
            "star_count": len(quadrants["star"]),
            "workhorse_count": len(quadrants["workhorse"]),
            "puzzle_count": len(quadrants["puzzle"]),
            "dog_count": len(quadrants["dog"]),
        },
    }

    await _store_report(restaurant_id, report)
    return report


async def _get_cached_report(restaurant_id: str) -> dict | None:
    pool = await _get_pool()
    if not pool:
        return None
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    SELECT content, generated_at FROM menu_doctor_reports
                    WHERE restaurant_id = %s
                      AND generated_at > now() - interval '24 hours'
                    """,
                    (restaurant_id,),
                )
                row = await cur.fetchone()
                return row["content"] if row else None
    except Exception as e:
        log.warning("get_menu_doctor_cache_failed", error=str(e))
        return None
```

- [ ] **Step 2: Verify importable**

```bash
cd sling-agentic-module && python -c "from src.orchestrator.menu_doctor import get_menu_doctor; print('ok')"
```

- [ ] **Step 3: Commit**

---

## Task 2: Create Supabase Table

- [ ] **Step 1: Create `menu_doctor_reports` table in Supabase**

Run in Supabase SQL editor:

```sql
CREATE TABLE IF NOT EXISTS menu_doctor_reports (
    restaurant_id TEXT PRIMARY KEY,
    generated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    content       JSONB NOT NULL
);
```

- [ ] **Step 2: Commit**

---

## Task 3: Create FastAPI Route

**Files:** `sling-agentic-module/src/routes/menu_doctor.py`

- [ ] **Step 1: Create route file**

```python
"""Menu Doctor routes."""
from __future__ import annotations
from fastapi import APIRouter
from src.orchestrator.menu_doctor import get_menu_doctor
from src.services.audit_log import log_brain_action

router = APIRouter()


@router.get("/brain/menu-doctor/{restaurant_id}")
async def menu_doctor_route(restaurant_id: str, refresh: bool = False):
    report = await get_menu_doctor(restaurant_id, force_refresh=refresh)
    await log_brain_action(restaurant_id, "menu_doctor", pipeline="orchestrator")
    return report
```

- [ ] **Step 2: Register router in `sling-agentic-module/src/app.py`**

```python
from src.routes.menu_doctor import router as menu_doctor_router
app.include_router(menu_doctor_router)
```

- [ ] **Step 3: Verify route is reachable**

```bash
curl http://localhost:8000/brain/menu-doctor/<test_restaurant_id>
```

- [ ] **Step 4: Commit**

---

## Task 4: Node.js Gateway

**Files:** `server/src/services/brainClient.js`, `server/src/controllers/brain.controller.js`, `server/src/routes/brain.routes.js`

- [ ] **Step 1: Add `getMenuDoctor` to brainClient.js**

```javascript
export async function getMenuDoctor(restaurantId, refresh = false) {
  try {
    const url = `/brain/menu-doctor/${restaurantId}${refresh ? '?refresh=true' : ''}`;
    const res = await brainFetch(url);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 2: Add `getMenuDoctor` controller**

```javascript
export async function getMenuDoctor(req, res) {
  try {
    const restaurantId = req.user.restaurantId.toString();
    const refresh = req.query.refresh === 'true';
    const report = await brainClient.getMenuDoctor(restaurantId, refresh);
    if (!report) return res.status(503).json({ error: 'Brain service unavailable' });
    return res.json(report);
  } catch (err) {
    console.error('[brain] getMenuDoctor error:', err.message);
    return res.status(500).json({ error: 'Failed to load menu doctor' });
  }
}
```

- [ ] **Step 3: Add route**

```javascript
router.get('/menu-doctor', requireOwnerOrManager, getMenuDoctor);
```

- [ ] **Step 4: Commit**

---

## Task 5: Dashboard — MenuDoctor Page

**Files:** `client/src/pages/owner/MenuDoctor.jsx`, `client/src/components/owner/MenuDoctorQuadrant.jsx`

- [ ] **Step 1: Create MenuDoctorQuadrant component**

```jsx
// client/src/components/owner/MenuDoctorQuadrant.jsx
const STYLES = {
  star:      { bg: 'bg-amber-50',  border: 'border-amber-200',  badge: 'bg-amber-100 text-amber-700',  icon: '⭐' },
  workhorse: { bg: 'bg-blue-50',   border: 'border-blue-200',   badge: 'bg-blue-100 text-blue-700',    icon: '🔄' },
  puzzle:    { bg: 'bg-purple-50', border: 'border-purple-200', badge: 'bg-purple-100 text-purple-700', icon: '🧩' },
  dog:       { bg: 'bg-red-50',    border: 'border-red-200',    badge: 'bg-red-100 text-red-700',      icon: '🐕' },
};

export default function MenuDoctorQuadrant({ quadrant, dishes, description }) {
  const s = STYLES[quadrant];
  return (
    <div className={`${s.bg} border ${s.border} rounded-2xl p-4`}>
      <div className="flex items-center gap-2 mb-1">
        <span className="text-xl">{s.icon}</span>
        <span className="font-semibold text-gray-800 capitalize">{quadrant}</span>
        <span className={`ml-auto text-xs px-2 py-0.5 rounded-full font-medium ${s.badge}`}>{dishes.length}</span>
      </div>
      <p className="text-xs text-gray-500 mb-3">{description}</p>
      <div className="space-y-2">
        {dishes.slice(0, 6).map(d => (
          <div key={d.id} className="bg-white rounded-xl p-2.5">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-gray-800 truncate">{d.name}</p>
              <span className="text-xs text-gray-400 ml-2 shrink-0">{d.qty} sold</span>
            </div>
            <div className="flex items-center justify-between mt-0.5">
              <span className="text-xs text-gray-500">{d.margin_pct}% margin</span>
              {d.ai_insight && (
                <span className="text-xs text-violet-600 italic truncate ml-2">{d.ai_insight}</span>
              )}
            </div>
          </div>
        ))}
        {dishes.length > 6 && (
          <p className="text-xs text-gray-400 text-center pt-1">+{dishes.length - 6} more</p>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Create MenuDoctor page**

```jsx
// client/src/pages/owner/MenuDoctor.jsx
import { useEffect, useState } from 'react';
import MenuDoctorQuadrant from '../../components/owner/MenuDoctorQuadrant';
import api from '../../api/ownerApi';

export default function MenuDoctor() {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = async (refresh = false) => {
    try {
      if (refresh) setRefreshing(true);
      const r = await api.get(`/brain/menu-doctor${refresh ? '?refresh=true' : ''}`);
      setReport(r.data);
    } catch {
      // silent
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => { load(); }, []);

  if (loading) return (
    <div className="p-6">
      <div className="grid grid-cols-2 gap-4">
        {[1,2,3,4].map(i => <div key={i} className="h-64 bg-gray-100 rounded-2xl animate-pulse" />)}
      </div>
    </div>
  );

  if (!report) return (
    <div className="p-6 text-center text-gray-400">Menu Doctor unavailable. Brain service may be offline.</div>
  );

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Menu Doctor</h1>
          <p className="text-sm text-gray-500 mt-0.5">Last 30 days · {report.summary.total_dishes} dishes analysed</p>
        </div>
        <button
          onClick={() => load(true)}
          disabled={refreshing}
          className="text-sm text-violet-600 border border-violet-200 px-3 py-1.5 rounded-lg hover:bg-violet-50 disabled:opacity-50"
        >
          {refreshing ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {['star', 'workhorse', 'puzzle', 'dog'].map(q => (
          <MenuDoctorQuadrant
            key={q}
            quadrant={q}
            dishes={report.quadrants[q] || []}
            description={report.quadrant_descriptions[q]}
          />
        ))}
      </div>

      <p className="text-xs text-gray-400 text-center mt-6">powered by Atikan Brain</p>
    </div>
  );
}
```

- [ ] **Step 3: Add route in `client/src/App.jsx`**

```jsx
<Route path="menu-doctor" element={<MenuDoctor />} />
```

- [ ] **Step 4: Add to sidebar nav in `OwnerLayout.jsx`**

Add a nav item with label "Menu Doctor" linking to `/menu-doctor`.

- [ ] **Step 5: Verify client builds**

```bash
cd client && npm run build 2>&1 | tail -5
```

- [ ] **Step 6: Commit**
