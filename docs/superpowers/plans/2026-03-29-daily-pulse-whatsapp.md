# Daily Pulse — WhatsApp Delivery & Dashboard Card

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every morning at 7 AM IST, the restaurant owner receives a WhatsApp message with yesterday's performance — orders, revenue, top dishes, complaints, star rating — plus one AI-generated action. Dashboard shows the same pulse as a persistent card. This is the #1 sales hook: demo it live and the owner is sold.

**Current state:** `sling-agentic-module/src/orchestrator/pulse.py` generates the pulse and stores in Supabase `daily_pulses` table. Routes `GET /brain/pulse/{restaurant_id}` and `POST /brain/pulse/generate` exist. No WhatsApp delivery, no comparison with previous day, no dashboard card.

**Architecture:** Enhance pulse data (add comparison + star avg + dead hours flag) → Node.js cron calls Brain at 6 AM IST → Brain generates pulse → Node.js cron delivers WhatsApp to owner at 7 AM IST → Dashboard fetches and displays pulse card on the owner home page.

**Tech Stack:** Python / FastAPI / Motor / Anthropic Haiku | Node.js / Express / cron.service.js / whatsapp.service.js | React 18 / Tailwind

---

## File Structure

### Python — Brain (`sling-agentic-module/src/`)

| File | Change |
|------|--------|
| `orchestrator/pulse.py` | Enrich: add 7-day comparison, avg star rating, complaint count, dead hours detected |
| `routes/pulse.py` | No change needed |

### Node.js (`server/src/`)

| File | Change |
|------|--------|
| `services/cron.service.js` | Add `startDailyPulseCron()` — 6 AM IST generate, 7 AM IST WhatsApp delivery |
| `controllers/brain.controller.js` | Add `getPulse()` — GET proxy to brain |
| `routes/brain.routes.js` | Add `GET /pulse` route |

### React — Dashboard (`client/src/`)

| File | Change |
|------|--------|
| `components/owner/DailyPulseCard.jsx` | New: pulse card component |
| `pages/owner/Dashboard.jsx` | Mount `DailyPulseCard` at top of dashboard |

---

## Task 1: Enrich Pulse Data in Python

**Files:** `sling-agentic-module/src/orchestrator/pulse.py`

- [ ] **Step 1: Add `_query_previous_period_revenue` helper**

```python
async def _query_previous_period_revenue(restaurant_id: str) -> tuple[float, int]:
    """Query same weekday last week for comparison."""
    db = _get_db()
    if db is None:
        return 0.0, 0
    try:
        rid = ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return 0.0, 0

    now = datetime.utcnow()
    today_start = datetime(now.year, now.month, now.day)
    last_week_same_day = today_start - timedelta(days=8)
    last_week_same_day_end = today_start - timedelta(days=7)

    coll = db["orders"]
    cursor = coll.find(
        {
            "restaurantId": rid,
            "status": {"$in": ["served", "delivered"]},
            "createdAt": {"$gte": last_week_same_day, "$lt": last_week_same_day_end},
        },
        {"total": 1},
    )
    orders = await cursor.to_list(length=500)
    total = sum(float(o.get("total") or 0) for o in orders)
    return total, len(orders)
```

- [ ] **Step 2: Add `_query_avg_star_rating` helper**

```python
async def _query_avg_star_rating(restaurant_id: str) -> float | None:
    """Average star rating from yesterday's dish ratings."""
    db = _get_db()
    if db is None:
        return None
    try:
        rid = ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return None

    now = datetime.utcnow()
    today_start = datetime(now.year, now.month, now.day)
    yesterday_start = today_start - timedelta(days=1)

    coll = db["reviews"]
    cursor = coll.find(
        {
            "restaurantId": rid,
            "createdAt": {"$gte": yesterday_start, "$lt": today_start},
        },
        {"dishRatings": 1},
    )
    reviews = await cursor.to_list(length=200)
    all_stars = [
        dr["stars"]
        for r in reviews
        for dr in (r.get("dishRatings") or [])
        if dr.get("stars")
    ]
    return round(sum(all_stars) / len(all_stars), 1) if all_stars else None
```

- [ ] **Step 3: Add `_query_dead_hours` helper**

```python
async def _query_dead_hours(restaurant_id: str) -> list[str]:
    """Find time slots (last 7 days) with <3 avg orders. Returns list like ['14:00-16:00']."""
    db = _get_db()
    if db is None:
        return []
    try:
        rid = ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return []

    now = datetime.utcnow()
    seven_days_ago = now - timedelta(days=7)

    pipeline = [
        {"$match": {"restaurantId": rid, "createdAt": {"$gte": seven_days_ago}, "status": {"$in": ["served", "delivered"]}}},
        {"$group": {"_id": {"$hour": "$createdAt"}, "count": {"$sum": 1}}},
    ]
    coll = db["orders"]
    result = await coll.aggregate(pipeline).to_list(length=24)
    hour_map = {r["_id"]: r["count"] for r in result}
    dead = []
    for h in range(8, 22):  # only check 8 AM - 10 PM
        avg = hour_map.get(h, 0) / 7
        if avg < 3:
            dead.append(f"{h:02d}:00-{h+1:02d}:00")
    return dead[:3]  # top 3 dead slots
```

- [ ] **Step 4: Update `generate_pulse` to include all new data**

In `generate_pulse()`, after existing queries add:

```python
    prev_revenue, prev_order_count = await _query_previous_period_revenue(restaurant_id)
    avg_star = await _query_avg_star_rating(restaurant_id)
    dead_hours = await _query_dead_hours(restaurant_id)

    # Revenue comparison
    revenue_delta_pct = None
    if prev_revenue > 0:
        revenue_delta_pct = round(((revenue - prev_revenue) / prev_revenue) * 100, 1)
```

Update the `content` dict:

```python
    content = {
        "date": pulse_date.isoformat(),
        "highlights": highlights,
        "predictions": [],
        "alerts": [],
        "actions": actions,
        "inventory_warnings": inventory_warnings,
        "summary": summary_text.strip() if summary_text else None,
        "order_count": order_count,
        "revenue": revenue,
        "prev_revenue": prev_revenue,
        "prev_order_count": prev_order_count,
        "revenue_delta_pct": revenue_delta_pct,
        "avg_star_rating": avg_star,
        "dead_hours": dead_hours,
        "complaint_count": complaint_count,
        "top_items": top_items,
        "low_performers": low_performers[:5],
    }
```

- [ ] **Step 5: Verify pulse.py is importable**

```bash
cd sling-agentic-module && python -c "from src.orchestrator.pulse import generate_pulse; print('ok')"
```

- [ ] **Step 6: Commit**

---

## Task 2: Format WhatsApp Message in Python

**Files:** `sling-agentic-module/src/orchestrator/pulse.py`

- [ ] **Step 1: Add `format_pulse_whatsapp` function**

```python
def format_pulse_whatsapp(restaurant_name: str, content: dict) -> str:
    """Format pulse content as a WhatsApp message."""
    date_str = content.get("date", "")
    orders = content.get("order_count", 0)
    revenue = content.get("revenue", 0)
    delta = content.get("revenue_delta_pct")
    avg_star = content.get("avg_star_rating")
    complaints = content.get("complaint_count", 0)
    top_items = content.get("top_items", [])
    actions = content.get("actions", [])
    dead_hours = content.get("dead_hours", [])

    lines = [f"*🧠 {restaurant_name} — Daily Pulse*", f"_{date_str}_", ""]

    # Revenue
    delta_str = ""
    if delta is not None:
        arrow = "📈" if delta >= 0 else "📉"
        delta_str = f" ({arrow} {delta:+.0f}% vs last {_day_name(date_str)})"
    lines.append(f"💰 Revenue: ₹{revenue:.0f}{delta_str}")
    lines.append(f"🧾 Orders: {orders}")

    if avg_star is not None:
        lines.append(f"⭐ Avg rating: {avg_star}/5")

    if complaints > 0:
        lines.append(f"⚠️ Complaints: {complaints}")

    if top_items:
        lines.append("")
        lines.append("*Top dishes:*")
        for d in top_items[:3]:
            lines.append(f"  • {d['name']} — {d['quantity']} sold (₹{d['revenue']:.0f})")

    if dead_hours:
        lines.append("")
        lines.append(f"💤 Slow slots: {', '.join(dead_hours[:2])}")

    if actions:
        lines.append("")
        lines.append("*Action for today:*")
        lines.append(f"  → {actions[0]}")

    lines.append("")
    lines.append("_powered by Atikan Brain_")
    return "\n".join(lines)


def _day_name(date_str: str) -> str:
    try:
        d = date.fromisoformat(date_str)
        return (d - timedelta(days=7)).strftime("%A")
    except Exception:
        return "week"
```

- [ ] **Step 2: Export the function (it's already in the module — no changes needed)**

- [ ] **Step 3: Commit**

---

## Task 3: Node.js — Add Pulse Cron + WhatsApp Delivery

**Files:** `server/src/services/cron.service.js`

- [ ] **Step 1: Add `startDailyPulseCron` function**

Add after the existing `startPeakHourPrepWhatsAppCron` function:

```javascript
export function startDailyPulseCron() {
  // 6 AM IST = 00:30 UTC — generate pulse for all active restaurants
  cron.schedule('30 0 * * *', async () => {
    try {
      const restaurants = await Restaurant.find(
        { 'plan.isActive': true },
        { _id: 1, name: 1, 'owner.phone': 1, timezone: 1 }
      ).lean();
      for (const r of restaurants) {
        try {
          await brainClient.generatePulse(r._id.toString());
        } catch (e) {
          console.error(`[pulse] generate failed for ${r._id}:`, e.message);
        }
      }
    } catch (e) {
      console.error('[pulse] cron error:', e.message);
    }
  }, { timezone: 'Asia/Kolkata' });

  // 7 AM IST = 01:30 UTC — deliver WhatsApp to owners
  cron.schedule('30 1 * * *', async () => {
    try {
      const restaurants = await Restaurant.find(
        { 'plan.isActive': true, 'owner.phone': { $exists: true, $ne: '' } },
        { _id: 1, name: 1, 'owner.phone': 1 }
      ).lean();
      for (const r of restaurants) {
        try {
          const pulse = await brainClient.getPulse(r._id.toString());
          if (!pulse || !pulse.order_count) continue;
          const msg = formatPulseWhatsApp(r.name, pulse);
          await sendWhatsApp(r.owner.phone, msg);
        } catch (e) {
          console.error(`[pulse] whatsapp failed for ${r._id}:`, e.message);
        }
      }
    } catch (e) {
      console.error('[pulse] whatsapp cron error:', e.message);
    }
  }, { timezone: 'Asia/Kolkata' });

  console.log('[cron] Daily pulse cron started (6 AM + 7 AM IST)');
}
```

- [ ] **Step 2: Add `formatPulseWhatsApp` helper in Node.js**

Add near top of cron.service.js (after imports):

```javascript
function formatPulseWhatsApp(restaurantName, pulse) {
  const { order_count, revenue, revenue_delta_pct, avg_star_rating, complaint_count, top_items = [], actions = [], date: pulseDate } = pulse;
  const lines = [`*🧠 ${restaurantName} — Daily Pulse*`, `_${pulseDate}_`, ''];
  const deltaStr = revenue_delta_pct != null
    ? ` (${revenue_delta_pct >= 0 ? '📈' : '📉'} ${revenue_delta_pct > 0 ? '+' : ''}${revenue_delta_pct}% vs last week)`
    : '';
  lines.push(`💰 Revenue: ₹${Math.round(revenue)}${deltaStr}`);
  lines.push(`🧾 Orders: ${order_count}`);
  if (avg_star_rating) lines.push(`⭐ Avg rating: ${avg_star_rating}/5`);
  if (complaint_count) lines.push(`⚠️ Complaints: ${complaint_count}`);
  if (top_items.length) {
    lines.push('', '*Top dishes:*');
    top_items.slice(0, 3).forEach(d => lines.push(`  • ${d.name} — ${d.quantity} sold`));
  }
  if (actions.length) {
    lines.push('', '*Action for today:*', `  → ${actions[0]}`);
  }
  lines.push('', '_powered by Atikan Brain_');
  return lines.join('\n');
}
```

- [ ] **Step 3: Import `sendWhatsApp` and `brainClient` at top of cron.service.js (check if already imported)**

- [ ] **Step 4: Call `startDailyPulseCron()` in `server.js` (or wherever other crons are started)**

- [ ] **Step 5: Commit**

---

## Task 4: Node.js — Add Pulse API Endpoint

**Files:** `server/src/controllers/brain.controller.js`, `server/src/routes/brain.routes.js`

- [ ] **Step 1: Add `getPulse` controller**

```javascript
export async function getPulse(req, res) {
  try {
    const restaurantId = req.user.restaurantId.toString();
    const pulse = await brainClient.getPulse(restaurantId);
    if (!pulse) return res.json({ pulse: null });
    return res.json({ pulse });
  } catch (err) {
    console.error('[brain] getPulse error:', err.message);
    return res.status(503).json({ error: 'Brain service unavailable' });
  }
}
```

- [ ] **Step 2: Add route in brain.routes.js**

```javascript
router.get('/pulse', requireOwnerOrManager, getPulse);
```

- [ ] **Step 3: Add `getPulse` to brainClient.js**

```javascript
export async function getPulse(restaurantId, dateStr) {
  try {
    const params = dateStr ? `?date_str=${dateStr}` : '';
    const res = await brainFetch(`/brain/pulse/${restaurantId}${params}`);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: Commit**

---

## Task 5: Dashboard — DailyPulseCard Component

**Files:** `client/src/components/owner/DailyPulseCard.jsx`

- [ ] **Step 1: Create the component**

```jsx
import { useEffect, useState } from 'react';
import api from '../../api/ownerApi';

export default function DailyPulseCard() {
  const [pulse, setPulse] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/brain/pulse')
      .then(r => setPulse(r.data.pulse))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading) return (
    <div className="bg-white rounded-2xl border border-gray-100 p-5 animate-pulse h-40" />
  );
  if (!pulse || !pulse.order_count) return null;

  const deltaPositive = pulse.revenue_delta_pct >= 0;

  return (
    <div className="bg-gradient-to-br from-violet-50 to-indigo-50 border border-violet-100 rounded-2xl p-5">
      <div className="flex items-center justify-between mb-4">
        <div>
          <p className="text-xs font-medium text-violet-500 uppercase tracking-wider">Daily Pulse</p>
          <p className="text-sm text-gray-500">{pulse.date}</p>
        </div>
        <span className="text-2xl">🧠</span>
      </div>

      {/* Key metrics */}
      <div className="grid grid-cols-3 gap-3 mb-4">
        <div className="bg-white rounded-xl p-3 text-center">
          <p className="text-xl font-bold text-gray-800">₹{Math.round(pulse.revenue).toLocaleString('en-IN')}</p>
          <p className="text-xs text-gray-500">Revenue</p>
          {pulse.revenue_delta_pct != null && (
            <p className={`text-xs font-medium mt-0.5 ${deltaPositive ? 'text-green-500' : 'text-red-500'}`}>
              {deltaPositive ? '▲' : '▼'} {Math.abs(pulse.revenue_delta_pct)}%
            </p>
          )}
        </div>
        <div className="bg-white rounded-xl p-3 text-center">
          <p className="text-xl font-bold text-gray-800">{pulse.order_count}</p>
          <p className="text-xs text-gray-500">Orders</p>
        </div>
        <div className="bg-white rounded-xl p-3 text-center">
          <p className="text-xl font-bold text-gray-800">{pulse.avg_star_rating ?? '—'}</p>
          <p className="text-xs text-gray-500">Avg ⭐</p>
        </div>
      </div>

      {/* Top items */}
      {pulse.top_items?.length > 0 && (
        <div className="mb-3">
          <p className="text-xs font-semibold text-gray-500 mb-1.5">Top dishes</p>
          <div className="flex flex-wrap gap-1.5">
            {pulse.top_items.slice(0, 3).map((d, i) => (
              <span key={i} className="bg-white text-gray-700 text-xs px-2.5 py-1 rounded-full border border-gray-100">
                {d.name} · {d.quantity}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Action */}
      {pulse.actions?.[0] && (
        <div className="bg-violet-100 rounded-xl px-3 py-2">
          <p className="text-xs font-semibold text-violet-700">Action for today</p>
          <p className="text-sm text-violet-800 mt-0.5">{pulse.actions[0]}</p>
        </div>
      )}

      {/* Complaints warning */}
      {pulse.complaint_count > 0 && (
        <div className="mt-2 bg-red-50 rounded-xl px-3 py-2">
          <p className="text-xs text-red-600">⚠️ {pulse.complaint_count} unresolved complaint{pulse.complaint_count > 1 ? 's' : ''} — check today</p>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Mount in Dashboard.jsx**

In `client/src/pages/owner/Dashboard.jsx`, import and add `<DailyPulseCard />` as the first element inside the main content area (above analytics widgets).

- [ ] **Step 3: Verify client builds**

```bash
cd client && npm run build 2>&1 | tail -5
```

- [ ] **Step 4: Commit**

---

## Task 6: Integration Test

- [ ] **Step 1: Manually call pulse generate for a test restaurant**

```bash
curl -X POST http://localhost:8000/brain/pulse/generate \
  -H 'Content-Type: application/json' \
  -d '{"restaurant_id": "<test_id>"}'
```

Verify response has `order_count`, `revenue`, `top_items`, `revenue_delta_pct`, `avg_star_rating`, `dead_hours`.

- [ ] **Step 2: Verify dashboard pulse card renders**

Open dashboard, confirm DailyPulseCard appears with real data.

- [ ] **Step 3: Test WhatsApp format**

Add a temporary test route or unit test to confirm `formatPulseWhatsApp` produces a readable message.

- [ ] **Step 4: Commit any fixes**
