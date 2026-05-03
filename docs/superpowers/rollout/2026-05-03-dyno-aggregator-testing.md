# Dyno Aggregator — End-to-End Testing Runbook

**Date:** 2026-05-03
**Branch:** merged to `main` as commit `635540a` (Phase 1 rewrite per `docs/superpowers/specs/2026-05-02-dyno-aggregator-rewrite-design.md`).
**Audience:** Superadmin + first-pilot merchant.

This runbook walks through configuring a single merchant on Dyno end-to-end, then validating each part of the flow with curl. Use it as the smoke-test for the first live install.

---

## Prerequisites (one-time, server-side)

### 1. `PAYMENT_ENCRYPTION_KEY` env var must exist on the server

64-char hex string (32 bytes). The KOT branch already used it, so it's likely set in production. Verify:

```bash
node -e "console.log(process.env.PAYMENT_ENCRYPTION_KEY?.length || 'NOT SET')"
# expected: 64
```

If absent, generate + add to your env config:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 2. Deploy the merged `main` to staging/production

Deploy via your normal CI/CD path. Verify with the public healthcheck:

```bash
curl https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/status
# expected: {"status":200,"message":"Server is up and running"}
```

A 200 response from the public internet confirms the route layer is wired correctly.

---

## Per-merchant onboarding

You (as superadmin) do this once per merchant. No technical skills needed on the merchant's side beyond pasting a URL.

### Step 1 — Enable the feature for the restaurant

In our dashboard:

1. Sign in as superadmin → Restaurants → pick the merchant.
2. Open the Restaurant Detail page → **Overview** tab.
3. Find the **Dyno Integration** panel.
4. Toggle the **aggregatorSync feature** ON. (This sets `plan.featureOverrides.aggregatorSync = true`.)
5. Toggle the **Dyno enabled** switch ON. (This sets `integrations.dyno.enabled = true`.)

### Step 2 — Generate the webhook URL

In the same panel:

1. Click **"Generate token"** (or "Rotate token" if one already exists).
2. Confirm the warning ("rotating invalidates the existing URL").
3. The URL appears in the readonly field — looks like:
   ```
   https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<long-encrypted-blob>/orders
   ```
4. Click **Copy URL**.

> **Important:** the URL is shown ONCE per rotation. We don't store the plaintext. If it's lost, click Rotate again and update the merchant's Dyno app with the new URL.

### Step 3 — Get Swiggy + Zomato resIds from the merchant

Ask them for:

- Their **Swiggy restaurant ID** (numeric, visible in their Swiggy seller dashboard URL).
- Their **Zomato restaurant ID** (numeric, in their Zomato seller dashboard URL).

Save both in the same Dyno Integration panel under "Swiggy resId" and "Zomato resId".

### Step 4 — Hand off to the merchant

Give the merchant:

1. The **webhook URL** (from Step 2).
2. Their **Swiggy resId** + **Zomato resId** (so they have them handy).
3. A link to download Dyno's Windows or Android app.

### Step 5 — Merchant installs Dyno's app on their counter PC/tablet

The merchant:

1. Installs Dyno's Windows or Android app.
2. Opens it, goes to its settings/configuration screen.
3. Pastes:
   - The **webhook URL** into Dyno's "Webhook URL" / "POS endpoint" field.
   - **Swiggy resId** into Dyno's Swiggy field.
   - **Zomato resId** into Dyno's Zomato field.
4. Logs into the **Swiggy seller portal** in Firefox (Dyno's app needs a logged-in tab).
5. Logs into the **Zomato seller portal** in Firefox.

That's the whole onboarding. From this point on, orders should flow.

---

## Test plan

You can run these tests one of two ways:

- **Path A (recommended for first pilot):** use Dyno's Windows/Android app for real — push a tiny test order from Swiggy/Zomato seller dashboard, verify it lands in our system. Fully realistic.
- **Path B (curl-based, faster for development):** simulate Dyno's app with curl. Useful when developing locally or when Dyno's app isn't installed yet.

The tests below show both. Replace the placeholders before running:

- `<TOKEN>` — the encrypted blob from Step 2 (the part of the URL between `/dyno/` and `/orders`).
- `<RESTAURANT_MONGO_ID>` — the merchant's restaurant `_id` (24-char hex, visible in superadmin URL).
- `<SWIGGY_RES_ID>` — the merchant's Swiggy restaurant ID (from Step 3).
- `<SWIGGY_ITEM_ID>` — a Swiggy item ID for a MenuItem in our system that has been mapped via `MenuItem.externalIds.swiggyItemId`.

### Test A — Healthcheck (1 min, validates network reachability)

```bash
curl -i https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/status
```

**Expected:** HTTP 200 with body `{"status":200,"message":"Server is up and running"}`.

| Failure mode | Likely cause |
|---|---|
| 404 | Route not deployed |
| 502 / connection refused | Server down |

### Test B — Auth gate (1 min, validates token security)

```bash
curl -i -X POST https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/garbage-token/orders \
  -H "Content-Type: application/json" \
  -d '{"orders":[]}'
```

**Expected:** HTTP 401, body `{"error":"invalid token"}`.

### Test C — Push a test Swiggy order (5 min, simulates Dyno's app)

```bash
curl -i -X POST "https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<TOKEN>/orders" \
  -H "Content-Type: application/json" \
  -d '{
    "orders": [{
      "vendor": "Swiggy",
      "orderId": "TEST-SW-001",
      "resId": "<SWIGGY_RES_ID>",
      "status": "NEW",
      "data": {
        "order_id": "TEST-SW-001",
        "customer": { "name": "Test Customer", "phone": "9999900000", "address": "Test address" },
        "items": [
          { "item_id": "i1", "name": "Test Burger", "quantity": 1, "unit_price": 200, "modifiers": [] }
        ],
        "subtotal": 200, "delivery_charge": 30, "total": 230,
        "placed_at": "2026-05-03T12:00:00Z"
      }
    }]
  }'
```

**Expected:** HTTP 200, body:
```json
[{"status":200,"orderId":"TEST-SW-001","message":"Order No. TEST-SW-001 Inserted Successfully"}]
```

**In the dashboard:**

1. Open the Orders page or KDS as the operator.
2. The **aggregator ring modal should fire** with sound, showing "TEST-SW-001 from Swiggy".

### Test D — Operator Accept flow (3 min, validates the polling round-trip)

In the dashboard, click **Accept** on the ring modal.

Now simulate Dyno's app polling:

```bash
curl -i "https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<TOKEN>/<RESTAURANT_MONGO_ID>/orders/status"
```

**Expected:** HTTP 200, body should include the order with `status: 1`:
```json
{
  "orderHistory": false,
  "orders": [{ "orderId": "TEST-SW-001", "resId": "<SWIGGY_RES_ID>", "status": 1 }]
}
```

Now simulate Dyno reporting back after acting on Swiggy:

```bash
curl -i -X POST "https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<TOKEN>/orders/TEST-SW-001/status" \
  -H "Content-Type: application/json" \
  -d '{ "statusCode": 2, "statusResponse": { "swiggy_ack": true } }'
```

**Expected:** HTTP 200, `{"status":2,"message":"Updated the status to 2 for order Id TEST-SW-001"}`.

Refresh the Orders page in the dashboard — the order should now show as **received** (status flipped from `pending_approval`).

### Test E — Idempotent retry (1 min, validates Dyno's at-least-once delivery)

Re-run the same status report:

```bash
curl -i -X POST "https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<TOKEN>/orders/TEST-SW-001/status" \
  -H "Content-Type: application/json" \
  -d '{ "statusCode": 2, "statusResponse": {} }'
```

**Expected:** HTTP 200, `{"status":2,"message":"Already at status 2; no-op"}`.

Verify in the dashboard's `AggregatorAlertBanner` that **no `sync_failed` alert** was created — the retry was correctly recognized as idempotent.

### Test F — Mark Ready flow (3 min)

In the dashboard, click **Mark Ready** on the order.

Then simulate Dyno's app:

```bash
# Dyno polls and sees status=3
curl "https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<TOKEN>/<RESTAURANT_MONGO_ID>/orders/status"

# Dyno marks it ready on Swiggy and reports back
curl -i -X POST "https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<TOKEN>/orders/TEST-SW-001/status" \
  -H "Content-Type: application/json" \
  -d '{ "statusCode": 4, "statusResponse": {} }'
```

**Expected:** order shows as `ready` in dashboard with a `readyAt` timestamp set.

### Test G — Reject placeholder (2 min, validates Phase 1 placeholder)

Punch a fresh test order (re-run Test C with a new `orderId`). Click **Reject** in the dashboard.

**Expected:**

- An `AggregatorAlert(type='reject_unconfirmed')` row appears in the alerts banner.
- A success message: "Reject sent to Dyno — confirm in Dyno's app if the order doesn't clear within 1 minute."
- This is the **placeholder behaviour for Phase 1**. Once Dyno confirms whether their app handles status code 5, we'll wire the full reject pathway in Phase 2.

For now, the merchant **also has to reject in Dyno's app** for Swiggy to actually cancel the order on their side.

### Test H — Item availability sync (3 min)

In the dashboard:

1. Open the Menu page.
2. Find a MenuItem mapped to Swiggy/Zomato (has `externalIds.swiggyItemId` or `zomatoItemId` set).
3. Toggle its availability OFF.

Simulate Dyno polling for stock changes:

```bash
curl "https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<TOKEN>/<RESTAURANT_MONGO_ID>/items"
```

**Expected:** response includes the item in the `items` array with `stockStatus: false`.

Simulate Dyno reporting back after pushing the change to Swiggy:

```bash
curl -i -X POST "https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<TOKEN>/<RESTAURANT_MONGO_ID>/items/status" \
  -H "Content-Type: application/json" \
  -d '{
    "aggregator": "swiggy",
    "entityId": "<SWIGGY_ITEM_ID>",
    "isProcessed": true,
    "statusResponse": { "ok": true },
    "stockStatus": false
  }'
```

Re-poll `/items` — the row should be gone (cleared from the queue).

### Test I — Token rotation security (1 min)

Click **Rotate token** in the superadmin Dyno Integration panel.

```bash
# Old token should now fail
curl -i -X POST "https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<OLD_TOKEN>/orders" \
  -H "Content-Type: application/json" -d '{"orders":[]}'
```

**Expected:** HTTP 401.

The new URL (visible in the panel after rotation) should work. **Don't forget to update Dyno's app config with the new URL** — the merchant will lose the integration until they paste the new URL.

### Test J — History dump (2 min, optional)

```bash
curl -i -X POST "https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<TOKEN>/<RESTAURANT_MONGO_ID>/orders/history" \
  -H "Content-Type: application/json" \
  -d '{ "status": false, "statusResponse": { "orders": [{"id":"H1"},{"id":"H2"}] } }'
```

**Expected:** HTTP 200, `{"status":200,"message":"Order History Status Updated Successfully"}`. Persisted into `DynoOrderHistory` collection (one doc per restaurant, overwritten each push).

### Test K — Errors endpoint (1 min, optional)

```bash
curl -i -X POST "https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<TOKEN>/errors" \
  -H "Content-Type: application/json" \
  -d '{ "accessToken": "ignored", "errorMessage": "Firefox tab crashed", "resId": "<SWIGGY_RES_ID>" }'
```

**Expected:** HTTP 200, `{"status":true,"message":"Inserted Successfully!"}`. An `AggregatorAlert(type='dyno_error')` row appears in the alerts queue with the message.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Healthcheck returns 404 | Route layer not deployed | Verify deploy, check `app.js` mount |
| Healthcheck 200 but token requests return 401 | `PAYMENT_ENCRYPTION_KEY` missing or different between issuance + decryption | Confirm env var is set + restart server after change |
| Token requests return 403 `aggregatorSync feature not enabled` | Plan feature off | Toggle ON in superadmin Dyno panel |
| Token requests return 403 `dyno integration disabled` | `integrations.dyno.enabled = false` | Toggle ON in superadmin Dyno panel |
| Order pushes return 200 but no ring modal in dashboard | Socket.IO connection issue, or operator's screen not registered | Check browser dev console for socket errors; reload the page; ensure user is on Dashboard / KDS / TableMap / Orders page (these register the screen) |
| Operator clicks Accept but order stays `pending_approval` indefinitely | Dyno's app isn't polling (offline or misconfigured URL) | Check `tokenLastUsedAt` in superadmin panel — if stale, Dyno's app isn't connecting; restart the Dyno app on counter PC |
| `AggregatorAlert(type='sync_failed')` keeps appearing for the same order | Order stuck in pending state >5 min — Dyno's app likely offline | Restart Dyno's app on counter PC; check its internet connection |
| Logs show `[dyno-webhook]` errors | Server-side parse failure | Check `AggregatorAlert` collection for `parse_failed` rows with the raw payload |
| `Order.status` flips back to `pending_approval` after Accept | Should not happen — investigate the report-back webhook payload from Dyno | Check `Order.dynoStatusResponse` for the body Dyno actually sent |

---

## Monitoring during the first 48h after onboarding

```javascript
// MongoDB queries — paste in Mongo shell or Compass

// Last 10 aggregator orders for this restaurant
db.orders.find({
  restaurantId: ObjectId("<RESTAURANT_MONGO_ID>"),
  source: { $in: ['swiggy', 'zomato'] }
}).sort({ createdAt: -1 }).limit(10)

// Open alerts in last 24h
db.aggregatoralerts.find({
  restaurantId: ObjectId("<RESTAURANT_MONGO_ID>"),
  createdAt: { $gte: new Date(Date.now() - 24*60*60*1000) }
}).sort({ createdAt: -1 })

// Tokens — when did Dyno's app last hit our endpoints?
db.restaurants.findOne(
  { _id: ObjectId("<RESTAURANT_MONGO_ID>") },
  { 'integrations.dyno.tokenIssuedAt': 1, 'integrations.dyno.tokenLastUsedAt': 1 }
)
```

Server-side log filtering:

```bash
grep "\[dyno-" server.log | tail -50
grep "\[kot\]" server.log | tail -20  # KOT prints (separate feature)
```

The `tokenLastUsedAt` field is the **single best canary** — if it's stale beyond 5 minutes during business hours, the merchant's Dyno app is offline.

---

## Open questions for Dyno team (block before broader rollout)

These were noted in the spec §15 and are still pending Dyno's reply:

1. **Reject codes:** does the Dyno Windows/Android app act on `dynoStatusCode = 5` from the polling endpoint? If yes, what code does it POST back when rejection succeeds? (We assume 6, but it's a placeholder until confirmed.)
2. **URL flexibility:** does the Dyno app accept arbitrary URL paths for the webhook (we assume yes — they treat it as opaque), and does it append the `/orders`, `/{rid}/orders/status`, etc. suffixes itself, or does the operator paste each endpoint separately?
3. **Polling cadence:** what's the default polling interval for `GET /orders/status` and `GET /items`? (We assume 3-5s based on industry norm — affects our DB read load.)

Send these to Dyno's integration contact before pilot expansion.

---

## Phase 2 follow-ups (not blocking pilot)

Once Phase 1 is proven in production:

- Reject codes 5/6 final wiring (after Dyno confirmation of #1 above).
- Multi-process polling response cache (Redis) — only if scale requires.
- DAMS self-host customer support — when a merchant self-deploys DAMS instead of using Dyno's app.
- Outlet pause / reopen flow — wire the existing `pausedUntil` field through Dyno's protocol once documented.
- Log redaction (token masking) — add when introducing morgan/pino HTTP access logger.
