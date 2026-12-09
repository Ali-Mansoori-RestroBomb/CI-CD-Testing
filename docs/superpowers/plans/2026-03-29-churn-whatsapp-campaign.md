# Churn → WhatsApp Campaign — "Amit, We Miss You 🙏"

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the brain detects at-risk customers (see `2026-03-29-churn-prediction.md`), it generates a personalized WhatsApp message for each one and lets the owner trigger the campaign with one click. End-to-end loop: brain detects churn → crafts message using customer name + favourite dish → owner approves + sends → track who came back. This feature alone justifies the Brain tier price.

**Dependency:** Requires `2026-03-29-churn-prediction.md` to be implemented first (customer_scores Supabase table must exist with at-risk customers).

**Architecture:** Owner opens Churn panel → clicks "Send Campaign" → Brain generates personalized messages for each at-risk customer using their name + fav item → Node.js sends WhatsApp via Twilio → Campaign tracked in Supabase `whatsapp_campaigns` table → Dashboard shows sent/returned stats.

**Tech Stack:** Python / FastAPI / Anthropic Haiku / Supabase | Node.js / Express / whatsapp.service.js | React 18 / Tailwind

---

## File Structure

### Python — Brain (`sling-agentic-module/src/`)

| File | Responsibility |
|------|---------------|
| `orchestrator/campaign.py` | Fetch at-risk customers, generate personalized messages, batch dispatch |
| `routes/campaign.py` | `POST /brain/campaign/churn`, `GET /brain/campaign/{restaurant_id}/status` |

### Node.js (`server/src/`)

| File | Change |
|------|--------|
| `controllers/brain.controller.js` | Add `launchChurnCampaign()`, `getCampaignStatus()` |
| `routes/brain.routes.js` | Add campaign routes |
| `services/brainClient.js` | Add `launchChurnCampaign`, `getCampaignStatus` |
| `controllers/brain.internal.controller.js` | Add `sendCampaignWhatsApp()` write-back for Brain→Node WhatsApp delivery |
| `routes/brain.internal.routes.js` | Add `POST /brain-internal/campaign/send` |

### React — Dashboard (`client/src/`)

| File | Change |
|------|--------|
| `components/owner/ChurnPanel.jsx` | Add "Send Campaign" button + status display |
| `components/owner/CampaignLaunchModal.jsx` | New: preview messages before sending |

---

## Task 1: Supabase Table

- [ ] **Step 1: Create `whatsapp_campaigns` table**

```sql
CREATE TABLE IF NOT EXISTS whatsapp_campaigns (
    id              BIGSERIAL PRIMARY KEY,
    restaurant_id   TEXT NOT NULL,
    campaign_type   TEXT NOT NULL DEFAULT 'churn_recovery',
    launched_at     TIMESTAMPTZ DEFAULT now(),
    total_sent      INT DEFAULT 0,
    total_returned  INT DEFAULT 0,
    status          TEXT DEFAULT 'sending',  -- sending, completed, failed
    messages        JSONB DEFAULT '[]'       -- [{phone, name, message, sent_at, returned}]
);
CREATE INDEX IF NOT EXISTS campaigns_restaurant ON whatsapp_campaigns(restaurant_id, launched_at DESC);
```

- [ ] **Step 2: Commit**

---

## Task 2: Create Campaign Orchestrator

**Files:** `sling-agentic-module/src/orchestrator/campaign.py`

- [ ] **Step 1: Create the module**

```python
"""WhatsApp Campaign Orchestrator — personalized churn recovery messages."""

from __future__ import annotations

import json
from datetime import datetime

import httpx
import structlog
from anthropic import AsyncAnthropic

from src.config.settings import settings
from src.services.supabase_client import _get_pool

log = structlog.get_logger()

MAX_CAMPAIGN_SIZE = 50  # safety limit per campaign run


async def _get_at_risk_customers(restaurant_id: str, limit: int = MAX_CAMPAIGN_SIZE) -> list[dict]:
    """Fetch at-risk customers from customer_scores."""
    pool = await _get_pool()
    if not pool:
        return []
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    SELECT phone, name, fav_item_name, days_since_last, order_count, avg_gap_days
                    FROM customer_scores
                    WHERE restaurant_id = %s AND segment = 'at_risk'
                    ORDER BY days_since_last DESC
                    LIMIT %s
                    """,
                    (restaurant_id, limit),
                )
                rows = await cur.fetchall()
                return [dict(r) for r in rows]
    except Exception as e:
        log.warning("get_at_risk_failed", error=str(e))
        return []


async def _generate_message(customer: dict, restaurant_name: str) -> str:
    """Generate personalized WhatsApp message using Haiku."""
    name = customer.get("name") or "there"
    fav = customer.get("fav_item_name")
    days = customer.get("days_since_last", 0)
    order_count = customer.get("order_count", 0)

    if not settings.anthropic_api_key:
        fav_part = f" Your favourite {fav} is waiting!" if fav else ""
        return f"Hi {name}! 🙏 We miss you at {restaurant_name}.{fav_part} Come visit us soon — we'd love to see you again."

    context = f"Customer: {name}, visits: {order_count}, days since last visit: {days}"
    if fav:
        context += f", favourite dish: {fav}"

    prompt = f"""Write a warm, personal WhatsApp message from "{restaurant_name}" to win back a regular customer.
{context}
Rules: 2-3 sentences max, warm but not pushy, mention their name, optionally mention their favourite dish if given.
No emojis in excess (max 2). No discount mention unless fav dish is given. Max 120 chars.
Output only the message text."""

    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        resp = await client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=100,
            messages=[{"role": "user", "content": prompt}],
        )
        return "".join(b.text for b in resp.content if hasattr(b, "text")).strip()
    except Exception as e:
        log.warning("campaign_llm_error", error=str(e))
        fav_part = f" Your {fav} is waiting!" if fav else ""
        return f"Hi {name}! 🙏 We miss you at {restaurant_name}.{fav_part}"


async def _call_node_send_whatsapp(phone: str, message: str, campaign_id: int) -> bool:
    """POST to Node.js internal API to send WhatsApp."""
    internal_secret = settings.brain_internal_secret
    node_url = settings.node_internal_url
    if not internal_secret or not node_url:
        return False
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(
                f"{node_url}/brain-internal/campaign/send",
                json={"phone": phone, "message": message, "campaign_id": campaign_id},
                headers={"x-brain-secret": internal_secret},
            )
            return resp.status_code == 200
    except Exception as e:
        log.warning("campaign_whatsapp_failed", phone=phone, error=str(e))
        return False


async def _store_campaign(restaurant_id: str, messages: list[dict]) -> int:
    """Create campaign record in Supabase. Returns campaign ID."""
    pool = await _get_pool()
    if not pool:
        return -1
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    INSERT INTO whatsapp_campaigns (restaurant_id, campaign_type, total_sent, status, messages)
                    VALUES (%s, 'churn_recovery', %s, 'sending', %s::jsonb)
                    RETURNING id
                    """,
                    (restaurant_id, len(messages), json.dumps(messages)),
                )
                row = await cur.fetchone()
                return row["id"] if row else -1
    except Exception as e:
        log.warning("store_campaign_failed", error=str(e))
        return -1


async def _update_campaign_status(campaign_id: int, status: str) -> None:
    pool = await _get_pool()
    if not pool or campaign_id < 0:
        return
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    "UPDATE whatsapp_campaigns SET status = %s WHERE id = %s",
                    (status, campaign_id),
                )
    except Exception as e:
        log.warning("update_campaign_status_failed", error=str(e))


async def preview_campaign(restaurant_id: str, restaurant_name: str, limit: int = 5) -> dict:
    """Generate message previews without sending. For owner to review before launch."""
    customers = await _get_at_risk_customers(restaurant_id, limit=limit)
    if not customers:
        return {"customers": [], "total_at_risk": 0}

    previews = []
    for c in customers[:limit]:
        msg = await _generate_message(c, restaurant_name)
        previews.append({
            "name": c.get("name") or "Customer",
            "phone_last4": str(c.get("phone") or "")[-4:],
            "days_since_last": c.get("days_since_last"),
            "fav_item": c.get("fav_item_name"),
            "message": msg,
        })

    return {"previews": previews, "total_at_risk": len(await _get_at_risk_customers(restaurant_id))}


async def launch_campaign(restaurant_id: str, restaurant_name: str) -> dict:
    """
    Full campaign launch: fetch at-risk, generate messages, send via Node.js, track.
    Returns campaign summary.
    """
    customers = await _get_at_risk_customers(restaurant_id)
    if not customers:
        return {"sent": 0, "reason": "no_at_risk_customers"}

    messages = []
    for c in customers:
        msg = await _generate_message(c, restaurant_name)
        messages.append({
            "phone": c["phone"],
            "name": c.get("name") or "",
            "message": msg,
            "sent_at": datetime.utcnow().isoformat(),
            "returned": False,
        })

    campaign_id = await _store_campaign(restaurant_id, messages)

    sent_count = 0
    for m in messages:
        ok = await _call_node_send_whatsapp(m["phone"], m["message"], campaign_id)
        if ok:
            sent_count += 1

    await _update_campaign_status(campaign_id, "completed")

    return {
        "campaign_id": campaign_id,
        "sent": sent_count,
        "total_at_risk": len(customers),
        "failed": len(customers) - sent_count,
    }


async def get_campaign_status(restaurant_id: str) -> list[dict]:
    """Return last 5 campaigns for this restaurant."""
    pool = await _get_pool()
    if not pool:
        return []
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    SELECT id, campaign_type, launched_at, total_sent, total_returned, status
                    FROM whatsapp_campaigns
                    WHERE restaurant_id = %s
                    ORDER BY launched_at DESC LIMIT 5
                    """,
                    (restaurant_id,),
                )
                rows = await cur.fetchall()
                return [dict(r) for r in rows]
    except Exception as e:
        log.warning("get_campaign_status_failed", error=str(e))
        return []
```

- [ ] **Step 2: Verify importable**

```bash
cd sling-agentic-module && python -c "from src.orchestrator.campaign import launch_campaign; print('ok')"
```

- [ ] **Step 3: Commit**

---

## Task 3: FastAPI Routes

**Files:** `sling-agentic-module/src/routes/campaign.py`

- [ ] **Step 1: Create route file**

```python
"""Campaign routes."""
from fastapi import APIRouter
from pydantic import BaseModel
from src.orchestrator.campaign import launch_campaign, preview_campaign, get_campaign_status

router = APIRouter()


class CampaignRequest(BaseModel):
    restaurant_id: str
    restaurant_name: str = ""


@router.post("/brain/campaign/churn/preview")
async def preview(req: CampaignRequest):
    return await preview_campaign(req.restaurant_id, req.restaurant_name)


@router.post("/brain/campaign/churn/launch")
async def launch(req: CampaignRequest):
    return await launch_campaign(req.restaurant_id, req.restaurant_name)


@router.get("/brain/campaign/{restaurant_id}/status")
async def status(restaurant_id: str):
    return {"campaigns": await get_campaign_status(restaurant_id)}
```

- [ ] **Step 2: Register in `app.py`**

```python
from src.routes.campaign import router as campaign_router
app.include_router(campaign_router)
```

- [ ] **Step 3: Commit**

---

## Task 4: Node.js Internal — WhatsApp Sender

**Files:** `server/src/controllers/brain.internal.controller.js`, `server/src/routes/brain.internal.routes.js`

- [ ] **Step 1: Add `sendCampaignWhatsApp` to internal controller**

```javascript
export async function sendCampaignWhatsApp(req, res) {
  const secret = req.headers['x-brain-secret'];
  if (secret !== process.env.BRAIN_INTERNAL_SECRET) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const { phone, message } = req.body;
  if (!phone || !message) return res.status(400).json({ error: 'Missing fields' });

  const ok = await sendWhatsApp(phone, message);
  return res.json({ ok });
}
```

- [ ] **Step 2: Add route**

```javascript
router.post('/campaign/send', sendCampaignWhatsApp);
```

- [ ] **Step 3: Commit**

---

## Task 5: Node.js Gateway + Dashboard

**Files:** `server/src/services/brainClient.js`, `server/src/controllers/brain.controller.js`, `server/src/routes/brain.routes.js`

- [ ] **Step 1: Add to brainClient.js**

```javascript
export async function previewChurnCampaign(restaurantId, restaurantName) {
  try {
    const res = await brainFetch('/brain/campaign/churn/preview', {
      method: 'POST',
      body: JSON.stringify({ restaurant_id: restaurantId, restaurant_name: restaurantName }),
    });
    return res.ok ? res.json() : null;
  } catch { return null; }
}

export async function launchChurnCampaign(restaurantId, restaurantName) {
  try {
    const res = await brainFetch('/brain/campaign/churn/launch', {
      method: 'POST',
      body: JSON.stringify({ restaurant_id: restaurantId, restaurant_name: restaurantName }),
    });
    return res.ok ? res.json() : null;
  } catch { return null; }
}
```

- [ ] **Step 2: Add controllers**

```javascript
export async function previewChurnCampaign(req, res) {
  const restaurantId = req.user.restaurantId.toString();
  const restaurant = await Restaurant.findById(restaurantId).select('name').lean();
  const result = await brainClient.previewChurnCampaign(restaurantId, restaurant?.name || '');
  if (!result) return res.status(503).json({ error: 'Brain unavailable' });
  return res.json(result);
}

export async function launchChurnCampaign(req, res) {
  const restaurantId = req.user.restaurantId.toString();
  const restaurant = await Restaurant.findById(restaurantId).select('name').lean();
  const result = await brainClient.launchChurnCampaign(restaurantId, restaurant?.name || '');
  if (!result) return res.status(503).json({ error: 'Brain unavailable' });
  return res.json(result);
}
```

- [ ] **Step 3: Add routes**

```javascript
router.get('/campaign/churn/preview', requireOwner, previewChurnCampaign);
router.post('/campaign/churn/launch', requireOwner, launchChurnCampaign);
```

- [ ] **Step 4: Commit**

---

## Task 6: Dashboard — Campaign Launch UI

**Files:** `client/src/components/owner/ChurnPanel.jsx` (update), `client/src/components/owner/CampaignLaunchModal.jsx`

- [ ] **Step 1: Create CampaignLaunchModal**

```jsx
// client/src/components/owner/CampaignLaunchModal.jsx
import { useEffect, useState } from 'react';
import api from '../../api/ownerApi';

export default function CampaignLaunchModal({ onClose, onLaunched }) {
  const [previews, setPreviews] = useState(null);
  const [loading, setLoading] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    api.get('/brain/campaign/churn/preview')
      .then(r => setPreviews(r.data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const launch = async () => {
    setLaunching(true);
    try {
      const r = await api.post('/brain/campaign/churn/launch');
      setResult(r.data);
      onLaunched?.(r.data);
    } catch { /* show error */ }
    setLaunching(false);
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-md max-h-[80vh] flex flex-col">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
          <h2 className="font-bold text-gray-900">Churn Recovery Campaign</h2>
          <button onClick={onClose} className="text-gray-400 text-xl">×</button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {loading && <p className="text-center text-gray-400 py-8">Generating messages...</p>}

          {result ? (
            <div className="text-center py-8">
              <p className="text-4xl mb-3">✅</p>
              <p className="font-bold text-gray-900 text-lg">{result.sent} messages sent</p>
              <p className="text-sm text-gray-500 mt-1">Campaign is live. Check back tomorrow to see who returned.</p>
            </div>
          ) : previews && (
            <>
              <p className="text-sm text-gray-600 mb-4">
                AI-crafted personal messages for {previews.total_at_risk} at-risk customers. Preview:
              </p>
              <div className="space-y-3">
                {(previews.previews || []).map((p, i) => (
                  <div key={i} className="bg-gray-50 rounded-xl p-3">
                    <p className="text-xs font-semibold text-gray-500 mb-1">
                      {p.name} · ···{p.phone_last4} · {p.days_since_last}d ago
                    </p>
                    <p className="text-sm text-gray-800 italic">"{p.message}"</p>
                  </div>
                ))}
                {previews.total_at_risk > 5 && (
                  <p className="text-xs text-center text-gray-400">+{previews.total_at_risk - 5} more</p>
                )}
              </div>
            </>
          )}
        </div>

        {!result && (
          <div className="px-5 py-4 border-t border-gray-100">
            <button
              onClick={launch}
              disabled={launching || loading || !previews?.total_at_risk}
              className="w-full py-3 bg-violet-600 text-white rounded-xl font-semibold disabled:opacity-50"
            >
              {launching ? 'Sending...' : `Send to ${previews?.total_at_risk || 0} customers`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Add "Send Campaign" button to ChurnPanel**

In `ChurnPanel.jsx`, add a button below the customer list:

```jsx
const [showCampaign, setShowCampaign] = useState(false);

// Inside return, after the customer list:
<button
  onClick={() => setShowCampaign(true)}
  className="w-full mt-3 py-2.5 bg-orange-500 text-white rounded-xl text-sm font-semibold"
>
  Send recovery messages →
</button>

{showCampaign && (
  <CampaignLaunchModal
    onClose={() => setShowCampaign(false)}
    onLaunched={() => setShowCampaign(false)}
  />
)}
```

- [ ] **Step 3: Verify build**

```bash
cd client && npm run build 2>&1 | tail -5
```

- [ ] **Step 4: Commit**
