# Dead Hour Offers — Automatic Offer When Cafe Is Empty

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the restaurant hits a "dead hour" (few or no orders in the current slot), the brain automatically fires a time-limited offer (e.g., "20% off next 90 min"). Zero owner action. Revenue happens anyway. This is the feature owners forward to friends with "yaar ye toh chahiye."

**Dead hour definition:** Current hour has ≤ N average orders across the last 14 same-weekday-same-hour data points. N defaults to 3 but is configurable per restaurant.

**Architecture:** Node.js cron checks hourly → calls Brain `POST /brain/dead-hour/check` → Brain queries order history, detects dead slot, generates offer params → Brain calls Node.js internal API to create the Offer → Node.js broadcasts push notification to owner → Offer auto-expires after 90 min.

**Tech Stack:** Python / FastAPI / Motor / Anthropic Haiku | Node.js / Express / cron / push.service.js | React Dashboard (notification)

---

## File Structure

### Python — Brain (`sling-agentic-module/src/`)

| File | Responsibility |
|------|---------------|
| `orchestrator/dead_hour.py` | Detect dead hour, pick best offer items, generate offer params |
| `routes/dead_hour.py` | `POST /brain/dead-hour/check` |

### Node.js (`server/src/`)

| File | Change |
|------|--------|
| `services/cron.service.js` | Add `startDeadHourOfferCron()` — runs every hour |
| `controllers/brain.internal.controller.js` | Add `createAutoOffer()` write-back handler |
| `routes/brain.internal.routes.js` | Add `POST /brain-internal/offers/auto-create` |
| `services/brainClient.js` | Add `checkDeadHour(restaurantId)` |

---

## Task 1: Create Dead Hour Orchestrator

**Files:** `sling-agentic-module/src/orchestrator/dead_hour.py`

- [ ] **Step 1: Create the module**

```python
"""Dead Hour Offers — detect slow periods, auto-generate and fire a time-limited offer."""

from __future__ import annotations

import json
from datetime import datetime, timedelta

import httpx
import structlog
from anthropic import AsyncAnthropic
from bson import ObjectId

from src.config.database import get_mongo_client
from src.config.settings import settings

log = structlog.get_logger()

DEAD_HOUR_THRESHOLD = 3   # avg orders/hour below this = dead
OFFER_DURATION_MINUTES = 90
COOLDOWN_HOURS = 3         # don't fire again within 3 hours


def _get_db():
    client = get_mongo_client()
    return client.get_default_database() if client else None


def _parse_rid(restaurant_id: str):
    try:
        return ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return restaurant_id


async def _is_dead_hour(restaurant_id: str, current_hour_utc: int) -> bool:
    """Check if current UTC hour is a dead slot based on last 14 days same-weekday."""
    db = _get_db()
    if db is None:
        return False
    rid = _parse_rid(restaurant_id)
    now = datetime.utcnow()
    weekday = now.weekday()

    # Collect orders from the same weekday + same hour for past 14 weeks
    pipeline = [
        {"$match": {
            "restaurantId": rid,
            "status": {"$in": ["served", "delivered"]},
            "createdAt": {"$gte": now - timedelta(days=98)},
        }},
        {"$project": {
            "hour": {"$hour": "$createdAt"},
            "weekday": {"$dayOfWeek": "$createdAt"},  # 1=Sun ... 7=Sat
        }},
        {"$match": {
            "hour": current_hour_utc,
            "weekday": (weekday + 2) % 7 + 1,  # convert Python weekday to Mongo
        }},
        {"$count": "total"},
    ]
    coll = db["orders"]
    result = await coll.aggregate(pipeline).to_list(length=1)
    total = result[0]["total"] if result else 0
    avg_per_occurrence = total / 14  # 14 same weekdays
    return avg_per_occurrence <= DEAD_HOUR_THRESHOLD


async def _get_slow_items(restaurant_id: str) -> list[dict]:
    """Return items with below-avg orders in last 7 days — candidates for the offer."""
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    since = datetime.utcnow() - timedelta(days=7)

    pipeline = [
        {"$match": {"restaurantId": rid, "status": {"$in": ["served", "delivered"]}, "createdAt": {"$gte": since}}},
        {"$unwind": "$items"},
        {"$group": {"_id": "$items.menuItemId", "name": {"$first": "$items.name"}, "qty": {"$sum": "$items.quantity"}, "avg_price": {"$avg": "$items.price"}}},
        {"$sort": {"qty": 1}},
        {"$limit": 10},
    ]
    coll = db["orders"]
    items = await coll.aggregate(pipeline).to_list(length=10)
    return [{"id": str(d["_id"]), "name": d["name"], "avg_price": round(float(d.get("avg_price") or 0), 2)} for d in items]


async def _generate_offer_params(restaurant_name: str, slow_items: list[dict]) -> dict:
    """Use Haiku to pick the best offer type + value for dead hour."""
    if not settings.anthropic_api_key or not slow_items:
        return {
            "label": f"Dead Hour Special — {OFFER_DURATION_MINUTES} mins only!",
            "type": "percentage",
            "value": 20,
            "item_ids": [],
            "reason": "auto",
        }

    item_list = "\n".join(f"- {d['name']} (avg ₹{d['avg_price']})" for d in slow_items[:5])
    prompt = f"""Restaurant: {restaurant_name}
Slow-selling items right now:
{item_list}

It's a quiet hour. Generate a time-limited offer to drive orders in the next {OFFER_DURATION_MINUTES} minutes.
Output JSON only (no markdown):
{{"label": "...", "type": "percentage|fixed", "value": <number>, "item_names": ["..."], "whatsapp_message": "..."}}

Rules: value between 15-30 for percentage, 20-50 for fixed. Label max 40 chars. WhatsApp message max 100 chars."""

    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        resp = await client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=200,
            messages=[{"role": "user", "content": prompt}],
        )
        raw = "".join(b.text for b in resp.content if hasattr(b, "text"))
        parsed = json.loads(raw)
        name_set = set(parsed.get("item_names", []))
        item_ids = [d["id"] for d in slow_items if d["name"] in name_set]
        return {
            "label": parsed.get("label", "Dead Hour Special!"),
            "type": parsed.get("type", "percentage"),
            "value": int(parsed.get("value", 20)),
            "item_ids": item_ids,
            "whatsapp_message": parsed.get("whatsapp_message", ""),
            "reason": "dead_hour",
        }
    except Exception as e:
        log.warning("dead_hour_llm_error", error=str(e))
        return {"label": "Quiet Hour Special!", "type": "percentage", "value": 20, "item_ids": [], "reason": "dead_hour"}


async def _call_node_create_offer(restaurant_id: str, offer_params: dict) -> bool:
    """POST to Node.js internal API to create the offer."""
    internal_secret = settings.brain_internal_secret
    node_url = settings.node_internal_url  # e.g., http://localhost:5000
    if not internal_secret or not node_url:
        log.warning("dead_hour_no_node_config")
        return False
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(
                f"{node_url}/brain-internal/offers/auto-create",
                json={"restaurant_id": restaurant_id, "offer": offer_params, "duration_minutes": OFFER_DURATION_MINUTES},
                headers={"x-brain-secret": internal_secret},
            )
            return resp.status_code == 200
    except Exception as e:
        log.warning("dead_hour_node_call_failed", error=str(e))
        return False


async def check_and_fire(restaurant_id: str) -> dict:
    """
    Main entry: detect dead hour → generate offer → fire via Node.js.
    Returns {"fired": bool, "offer": dict|None, "reason": str}
    """
    now = datetime.utcnow()
    current_hour = now.hour

    # Check operating hours (skip 0-7 UTC = ~5:30 AM - 12:30 PM IST ... adjust to ~22:00-07:00 IST blackout)
    ist_hour = (current_hour + 5) % 24  # rough IST
    if ist_hour < 10 or ist_hour >= 23:
        return {"fired": False, "reason": "outside_operating_hours"}

    is_dead = await _is_dead_hour(restaurant_id, current_hour)
    if not is_dead:
        return {"fired": False, "reason": "not_dead_hour"}

    # Fetch restaurant info
    db = _get_db()
    restaurant_name = "Your Restaurant"
    if db:
        r = await db["restaurants"].find_one({"_id": _parse_rid(restaurant_id)}, {"name": 1})
        if r:
            restaurant_name = r.get("name", restaurant_name)

    slow_items = await _get_slow_items(restaurant_id)
    offer_params = await _generate_offer_params(restaurant_name, slow_items)
    fired = await _call_node_create_offer(restaurant_id, offer_params)

    return {"fired": fired, "offer": offer_params if fired else None, "reason": "dead_hour"}
```

- [ ] **Step 2: Verify importable**

```bash
cd sling-agentic-module && python -c "from src.orchestrator.dead_hour import check_and_fire; print('ok')"
```

- [ ] **Step 3: Commit**

---

## Task 2: FastAPI Route

**Files:** `sling-agentic-module/src/routes/dead_hour.py`

- [ ] **Step 1: Create route**

```python
"""Dead Hour Offer routes."""
from __future__ import annotations
from fastapi import APIRouter
from pydantic import BaseModel
from src.orchestrator.dead_hour import check_and_fire

router = APIRouter()

class DeadHourRequest(BaseModel):
    restaurant_id: str

@router.post("/brain/dead-hour/check")
async def check_dead_hour(req: DeadHourRequest):
    return await check_and_fire(req.restaurant_id)
```

- [ ] **Step 2: Register in `app.py`**

```python
from src.routes.dead_hour import router as dead_hour_router
app.include_router(dead_hour_router)
```

- [ ] **Step 3: Commit**

---

## Task 3: Node.js — Internal Offer Creation

**Files:** `server/src/controllers/brain.internal.controller.js`, `server/src/routes/brain.internal.routes.js`

- [ ] **Step 1: Add `createAutoOffer` to internal controller**

```javascript
export async function createAutoOffer(req, res) {
  const secret = req.headers['x-brain-secret'];
  if (secret !== process.env.BRAIN_INTERNAL_SECRET) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const { restaurant_id, offer, duration_minutes } = req.body;
  if (!restaurant_id || !offer) return res.status(400).json({ error: 'Missing fields' });

  try {
    const restaurant = await Restaurant.findById(restaurant_id).select('name owner.phone plan').lean();
    if (!restaurant || !restaurant.plan?.isActive) {
      return res.status(404).json({ error: 'Restaurant not found or inactive' });
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + (duration_minutes || 90) * 60 * 1000);

    const newOffer = await Offer.create({
      restaurantId: restaurant_id,
      label: offer.label,
      type: offer.type,
      value: offer.value,
      itemIds: offer.item_ids || [],
      isActive: true,
      startAt: now,
      endAt: expiresAt,
      maxUses: 50,
      usageCount: 0,
      code: `BRAIN${Date.now().toString(36).toUpperCase()}`,
    });

    // Push notification to owner
    try {
      await sendOwnerPushNotification(restaurant_id, {
        title: '🧠 Dead Hour Offer Fired',
        body: `"${offer.label}" is live for ${duration_minutes} min`,
      });
    } catch (e) {
      // non-fatal
    }

    return res.json({ success: true, offer_id: newOffer._id });
  } catch (err) {
    console.error('[brain-internal] createAutoOffer error:', err.message);
    return res.status(500).json({ error: 'Failed to create offer' });
  }
}
```

- [ ] **Step 2: Add route in internal routes**

```javascript
router.post('/offers/auto-create', createAutoOffer);
```

- [ ] **Step 3: Commit**

---

## Task 4: Node.js — Dead Hour Cron

**Files:** `server/src/services/cron.service.js`

- [ ] **Step 1: Add `startDeadHourOfferCron`**

```javascript
export function startDeadHourOfferCron() {
  // Run at :05 each hour
  cron.schedule('5 * * * *', async () => {
    try {
      const restaurants = await Restaurant.find(
        { 'plan.isActive': true, 'plan.tier': { $in: ['growth', 'pro', 'enterprise', 'custom'] } },
        { _id: 1 }
      ).lean();

      for (const r of restaurants) {
        try {
          await brainClient.checkDeadHour(r._id.toString());
        } catch (e) {
          // per-restaurant failure is non-fatal
        }
      }
    } catch (e) {
      console.error('[dead-hour] cron error:', e.message);
    }
  });
  console.log('[cron] Dead hour offer cron started (:05 each hour)');
}
```

- [ ] **Step 2: Add `checkDeadHour` to brainClient.js**

```javascript
export async function checkDeadHour(restaurantId) {
  try {
    const res = await brainFetch('/brain/dead-hour/check', {
      method: 'POST',
      body: JSON.stringify({ restaurant_id: restaurantId }),
    });
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 3: Call `startDeadHourOfferCron()` in server.js**

- [ ] **Step 4: Commit**

---

## Task 5: Settings Config in Python

- [ ] **Step 1: Add `brain_internal_secret` and `node_internal_url` to `src/config/settings.py`**

```python
brain_internal_secret: str = Field(default="", env="BRAIN_INTERNAL_SECRET")
node_internal_url: str = Field(default="http://localhost:5000", env="NODE_INTERNAL_URL")
```

- [ ] **Step 2: Add to `sling-agentic-module/.env.example`**

```
BRAIN_INTERNAL_SECRET=change-me-in-production
NODE_INTERNAL_URL=http://localhost:5000
```

- [ ] **Step 3: Commit**

---

## Task 6: Integration Test

- [ ] **Step 1: Manually trigger dead hour check**

```bash
curl -X POST http://localhost:8000/brain/dead-hour/check \
  -H 'Content-Type: application/json' \
  -d '{"restaurant_id": "<test_id>"}'
```

- [ ] **Step 2: Verify offer created in MongoDB**

```js
// In mongo shell or compass
db.offers.find({ code: /^BRAIN/ }).sort({ createdAt: -1 }).limit(1)
```

- [ ] **Step 3: Confirm offer expires after 90 min (check `endAt` field)**

- [ ] **Step 4: Commit any fixes**
