# Dyno Aggregator Integration — Rewrite Spec (Phase 1)

**Date:** 2026-05-02
**Status:** Draft for review
**Supersedes:** `docs/superpowers/specs/2026-04-17-dyno-aggregator-integration-design.md` (the data model, ring service, and UI components from that spec are reused; the webhook layer, auth scheme, and outbound model are rewritten to match the canonical DAMS contract).

---

## 1. Why this spec

We cloned the canonical DAMS reference (`github.com/dynoapis/dams`, Java/Spring Boot) on 2026-05-02 and extracted the real protocol contract Dyno's Windows/Android client expects from its partners. Our existing implementation on `main` was built against a different (incorrect) assumption: it has 2 endpoints with HMAC-signed bodies and an outbound HTTP client targeting a non-existent `api.dyno-apis.com`. The actual contract is **8 endpoints** with no body signing and no outbound HTTP from us — Dyno's local app is the client, our cloud is the server, and operator-initiated actions flow through a polling-based status state machine.

This spec defines the rewrite. It is intentionally a hard cut: the wrong files are deleted, the new ones replace them. Neither branch (`main` nor the orphaned `feat/dyno-aggregator`) has live merchant traffic, so no migration ramp is needed.

## 2. Goal

Receive aggregator orders from Swiggy + Zomato into our KDS / Dashboard via Dyno's Windows or Android client. Operators accept / mark-ready in our dashboard; status flows back to Swiggy/Zomato through Dyno's app. Item availability syncs both directions. Plan-gated per-restaurant via `aggregatorSync` feature override (existing).

## 3. Non-goals

- Calling Dyno's cloud APIs outbound. There is no such API. We are pure server, never client.
- HMAC body verification. The DAMS contract doesn't sign payloads; we use opaque encrypted token-in-path for auth instead.
- DAMS self-host customers (where the merchant self-deploys DAMS and we'd call into their DAMS instance). Phase 1 covers Dyno-Windows / Dyno-Android clients only. DAMS-self-host is the same wire contract but inverted direction; it can be a small follow-up.
- Reject status codes. DAMS doesn't define them; Phase 1 ships a placeholder behaviour (see §10).

## 4. Scope (Phase 1 = full 8-endpoint contract)

We implement all 8 endpoints DAMS exposes plus the optional `/errors` endpoint:

- 4 order endpoints (push, polling, report-back, history dump)
- 4 stock endpoints (items polling, full catalog push, item stock report, category stock report)
- 1 errors endpoint
- 1 healthcheck (`GET /status` — trivial)

Plus the supporting middleware, token issuance flow, and dashboard UX.

## 5. Architecture

```
                                ┌────────────────────────────────────┐
                                │ Restaurant counter PC              │
                                │  - Dyno Windows / Android client   │
                                │  - Firefox: Swiggy + Zomato seller │
                                └─────────┬─────────────────────┬────┘
                                          │ POST events         │ GET polling
                                          ▼                     ▼
              ┌─────────────────────────────────────────────────────────┐
              │ api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<T>/ │
              │   ├── POST /orders               (push new orders)       │
              │   ├── GET  /:rid/orders/status   (Dyno polls our actions)│
              │   ├── POST /orders/:oid/status   (Dyno reports back)     │
              │   ├── POST /:rid/orders/history  (40-order history dump) │
              │   ├── GET  /:rid/items           (Dyno polls stock)      │
              │   ├── POST /:rid/items           (catalog snapshot)      │
              │   ├── POST /:rid/items/status    (item stock report)     │
              │   ├── POST /:rid/categories/status                       │
              │   └── POST /errors               (Dyno self-error log)   │
              │ <T> = encrypted opaque token in path                     │
              └────┬─────────────────────────────────────────┬───────────┘
                   │                                         │
                   ▼                                         ▼
       verifyDynoToken middleware                   webhook controller
       - decrypt <T> with PAYMENT_ENCRYPTION_KEY    - parse body
       - verify tokenSecret on Restaurant doc       - call sync service
       - 401 on mismatch / tamper                   - 200 always; per-row errors → AggregatorAlert
       - 403 if integration disabled or feature off
                   │                                         │
                   └──────────────┬──────────────────────────┘
                                  ▼
                  aggregatorSync.service.js (REUSED — light rewire)
                  - vendor adapter parses Dyno data blob
                  - dedupe by Order.externalOrderId
                  - upsert Order
                  - aggregatorRing start (existing)
                  - emit `order:new_aggregator` socket (existing)

Dashboard side (no outbound HTTP from server to Dyno):
Operator clicks Accept → order.controller marks Order.dynoStatusCode = 1
                       → Dyno's app polls /orders/status, sees 1, drives Swiggy
                       → Dyno POSTs /orders/:oid/status with { statusCode: 2 }
                       → we set Order.status = 'received', dynoStatusCode = 2
```

**No outbound HTTP from our server toward Dyno.** All communication is either inbound (Dyno pushes) or Dyno-pulls. Our cloud is purely a webhook host plus a polling responder.

## 6. Data model

### 6.1 `Restaurant.integrations.dyno` — extend existing subdoc

```js
integrations: {
  dyno: {
    enabled: { type: Boolean, default: false },          // existing
    accessTokenEncrypted: { type: String },              // existing — kept for backward-compat / rotation history (unused at runtime now)
    swiggyResId: { type: String },                       // existing
    zomatoResId: { type: String },                       // existing
    swiggy: {                                            // existing
      connectedAt: { type: Date },
      pausedUntil: { type: Date },
      lastWebhookAt: { type: Date },
    },
    zomato: { /* same shape */ },                        // existing

    // NEW — token-in-path auth:
    tokenSecret: { type: String },                       // 32 hex chars (16 bytes), random per restaurant — used for revocation match
    tokenIssuedAt: { type: Date },                       // when superadmin generated the URL
    tokenLastUsedAt: { type: Date },                     // updated on every verified webhook hit
  },
},
```

### 6.2 `Order` — extend the aggregator block

```js
{
  // existing aggregator fields (kept):
  source: 'swiggy' | 'zomato' | 'dinein' | 'delivery' | 'counter',
  externalOrderId: { type: String },
  externalVendor: { type: String, enum: ['swiggy', 'zomato'] },
  externalRawPayload: { type: Schema.Types.Mixed },

  // NEW — polling-based action state machine:
  dynoStatusCode: { type: Number, default: 0 },          // 0=new, 1=please-accept, 2=accepted, 3=please-ready, 4=ready, 5=please-reject (TBD), 6=rejected (TBD)
  dynoStatusResponse: { type: Schema.Types.Mixed },      // last `statusResponse` blob from Dyno's POST back
  dynoStatusUpdatedAt: { type: Date },                   // last transition timestamp — used to age out stale polling entries
}
```

Index: `{ restaurantId: 1, dynoStatusCode: 1, dynoStatusUpdatedAt: -1 }` (sparse) — drives the polling-response query.

### 6.3 `AggregatorAlert` — additive enum value

Add `'reject_unconfirmed'` and `'dyno_error'` to the existing `type` enum. No other change. Existing alert types (`unmapped_item`, `auto_cancelled`, `mapping_needed`, `outlet_paused`, `sync_failed`, `parse_failed`, `orphan_webhook`) stay.

### 6.4 New tiny collections

**`DynoStockChange`** — pending availability changes the operator made on our side, awaiting Dyno's app to push to Swiggy/Zomato:

```js
{
  restaurantId: { type: ObjectId, ref: 'Restaurant', required: true, index: true },
  vendor: { type: String, enum: ['swiggy', 'zomato'], required: true },
  entityType: { type: String, enum: ['item', 'category'], required: true },
  entityId: { type: String, required: true },                 // Swiggy or Zomato item/category id
  stockStatus: { type: Boolean, required: true },             // true = inStock, false = outOfStock
  isProcessed: { type: Boolean, default: false, index: true },
  processedAt: { type: Date },
  statusResponse: { type: Schema.Types.Mixed },               // Dyno's POST-back result
  // timestamps
}
```

Index: `{ restaurantId: 1, isProcessed: 1, createdAt: 1 }`.

**`DynoOrderHistory`** — last-pushed history snapshot per restaurant (used for nightly reconciliation):

```js
{
  restaurantId: { type: ObjectId, ref: 'Restaurant', required: true, unique: true },
  payload: { type: Schema.Types.Mixed },                      // the `statusResponse` Dyno pushed
  fetchedAt: { type: Date, default: Date.now },
}
```

**`DynoCatalog`** — last full catalog snapshot per restaurant + vendor (used by the mapping wizard):

```js
{
  restaurantId: { type: ObjectId, ref: 'Restaurant', required: true },
  vendor: { type: String, enum: ['swiggy', 'zomato'], required: true },
  payload: { type: Schema.Types.Mixed },
  fetchedAt: { type: Date, default: Date.now },
}
```

Index: `{ restaurantId: 1, vendor: 1 }` unique.

### 6.5 What's deliberately not changed

- `MenuItem.externalIds.{swiggyItemId, zomatoItemId}` — already correct.
- `Restaurant.settings.aggregator.{autoAccept, ringSeconds, reescalateSeconds}` — already correct.
- `Restaurant.plan.featureOverrides.aggregatorSync` — already correct.

## 7. The 8 endpoints (request / response shapes)

All mounted under `/api/v1/webhooks/aggregator/dyno/:token/`. The `verifyDynoToken` middleware extracts `:token`, sets `req.restaurant`, fails with 401 / 403 before any handler runs. Bodies match DAMS verbatim so any client built against DAMS is drop-in.

### 7.1 `POST /orders`

```
body:    { orders: [{ vendor: 'Swiggy'|'Zomato', orderId, resId, status, data }] }
action:  for each entry:
           - look up MenuItem mapping via vendor adapter
           - dedupe via Order.externalOrderId (upsert)
           - on insert (manual-accept restaurant — autoAccept !== true):
               status='pending_approval', dynoStatusCode=0
               aggregatorRing.start, emit order:new_aggregator
           - on insert (auto-accept restaurant — settings.aggregator.autoAccept === true):
               status='received', dynoStatusCode=1
               (no ring; Dyno's app will pick up code 1 on next poll and confirm)
           - in both cases: externalRawPayload=data, source=vendor.lower()
           - on update (already exists): refresh externalRawPayload + status string only;
             do not regress dynoStatusCode
resp:    [{ status: 200|400, orderId, message }]   // one entry per input order
```

Always returns 200 even if individual rows fail — failures become `AggregatorAlert` rows, never block the batch.

### 7.2 `GET /:restaurantId/orders/status`

```
action:  load Orders for restaurantId where:
           dynoStatusCode IN (1, 3, 5)
           AND dynoStatusUpdatedAt > now() - 24h    // ignore stale entries
         load DynoOrderHistoryRequest flag (set when owner clicks "request 40-order history")
resp:    {
           orderHistory: <bool>,                    // true → Dyno will push to /orders/history next
           orders: [{ orderId, resId, status: <dynoStatusCode> }]
         }
```

`{restaurantId}` in the URL = our internal Mongo `_id` string. `resId` in the response body = Swiggy/Zomato vendor restaurant id (read from `Order.externalRawPayload`).

### 7.3 `POST /orders/:orderId/status`

```
body:    { statusCode: 2|4|6, statusResponse: object }
action:  - validate transition: 1→2, 3→4, 5→6 only (else log AggregatorAlert(type='sync_failed'))
         - update Order { dynoStatusCode, dynoStatusResponse, dynoStatusUpdatedAt }
         - side-effects:
             code 2 → Order.status = 'received', cancel ring, emit order:updated
             code 4 → Order.status = 'ready', emit order:ready
             code 6 → Order.status = 'cancelled', emit order:updated   (Phase 1 placeholder)
resp:    { status: <statusCode>, message: 'Updated the status to N for order Id X' }
```

`:orderId` = the aggregator's order id (Swiggy/Zomato), not our Mongo `_id`. We resolve via `Order.findOne({ externalOrderId, restaurantId: req.restaurant._id })`.

### 7.4 `POST /:restaurantId/orders/history`

```
body:    { status?: bool, statusResponse?: object }
action:  if `statusResponse` present, upsert DynoOrderHistory(restaurantId, payload=statusResponse, fetchedAt=now)
         if `status` is bool, store as the orderHistory request flag (the GET /orders/status reflects this)
resp:    { status: 200, message: 'Order History Status Updated Successfully' }
```

### 7.5 `GET /:restaurantId/items`

```
action:  load DynoStockChange for restaurantId where !isProcessed
         load DynoItemsRequest flag (true → Dyno will push full catalog next)
resp:    {
           restaurantId,
           getAllItems: <bool>,
           categories: [{ id: entityId, aggregator: vendor, stockStatus }],
           items:      [{ id: entityId, aggregator: vendor, stockStatus }]
         }
```

### 7.6 `POST /:restaurantId/items`

```
body:    { /* vendor-specific catalog payload */ }
action:  upsert DynoCatalog(restaurantId, vendor=request body's `aggregator` field, payload=body, fetchedAt=now)
         clear the DynoItemsRequest flag for this restaurant
         (mapping wizard reads from DynoCatalog when the owner opens it)
resp:    { status: 200, message: 'Request is Successful' }
```

The vendor field comes from inspecting the body payload (Swiggy vs Zomato structures differ; the adapters identify which is which).

### 7.7 `POST /:restaurantId/items/status`

```
body:    { aggregator, entityId, isProcessed, statusResponse, stockStatus }
action:  find DynoStockChange { restaurantId, vendor: aggregator, entityId, entityType: 'item' }
         set isProcessed=true, processedAt=now, statusResponse=body.statusResponse
         if Dyno's response indicates failure → AggregatorAlert(type='sync_failed', payload={entity, response})
resp:    { status: 200, message: 'Stock for ID X Updated Successfully' }
```

### 7.8 `POST /:restaurantId/categories/status`

Same shape and behaviour as 7.7, but `entityType: 'category'`.

### 7.9 `POST /errors`

```
body:    { accessToken, errorMessage, resId }
action:  AggregatorAlert(type='dyno_error', restaurantId=req.restaurant._id, payload={errorMessage, resId})
         (the body's `accessToken` is informational only — auth already happened via the URL token)
resp:    { status: true, message: 'Inserted Successfully!' }
```

### 7.10 `GET /status` (healthcheck)

Returns `{ status: 200, message: 'Server is up and running' }`. Public, no auth — the Dyno app uses this to confirm the URL is reachable before saving its config.

## 8. Auth — encrypted token-in-path

### 8.1 Token format

```
URL token = base64url( IV(12) || ciphertext || GCM_TAG(16) )

Plaintext claims (JSON, then UTF-8 encoded before encryption):
{
  rid: <restaurantId as string>,
  sec: <16 random bytes hex-encoded>
}

Cipher: AES-256-GCM
Key:    process.env.PAYMENT_ENCRYPTION_KEY (existing — 64-char hex, 32 bytes)
```

The token is fully opaque to outside observers: without the encryption key, no information about which restaurant a URL belongs to can be derived.

### 8.2 Issuance flow

```
POST /api/v1/superadmin/restaurants/:rid/aggregator/dyno/token/rotate
auth: superadmin

steps:
  1. generateDynoToken({ restaurantId: rid })  → { token, sec }
  2. Restaurant.update($set: {
       'integrations.dyno.tokenSecret': sec,
       'integrations.dyno.tokenIssuedAt': new Date(),
       'integrations.dyno.tokenLastUsedAt': null,
     })
  3. respond {
       tokenUrl: `https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/${token}/orders`,
       issuedAt: <date>,
     }

  - The plaintext token is shown to the superadmin once for copy-out.
  - It is NOT stored in plaintext — only `sec` is stored. The token itself can always be regenerated by encrypting `{rid, sec}` again, but we don't bother.
  - Rotation: same endpoint, generates a fresh `sec`. Old token's `sec` no longer matches → 401.
```

### 8.3 Verification middleware

```
verifyDynoToken(req, res, next):
  1. Extract token from req.params.token
  2. Try decryptDynoToken(token):
       failure (tampering, wrong key, malformed JSON) → 401 'invalid token'
  3. Load Restaurant by claims.rid (.lean(), select integrations.dyno + plan + name)
       not found → 401 'invalid token'
  4. timingSafeEqual(restaurant.integrations.dyno.tokenSecret, claims.sec)
       mismatch → 401 'invalid token' (revoked or rotated)
  5. integrations.dyno.enabled === true → else 403 'dyno integration disabled'
  6. hasPlanFeature(restaurant.plan, 'aggregatorSync') → else 403
  7. fire-and-forget update integrations.dyno.tokenLastUsedAt = now() (don't await)
  8. req.restaurant = restaurant; req.aggregatorContext = { restaurantId, ridString }
  9. next()
```

### 8.4 Log redaction

Add a logger filter that masks the URL token in access logs:

```
/dyno/[A-Za-z0-9_-]{40,}/   →   /dyno/<redacted>/
```

Apply in the existing morgan/pino config. Single regex, no per-request cost worth measuring.

## 9. Operator UX (dashboard side)

### 9.1 Token issuance & display — Superadmin

`client/src/components/superadmin/DynoIntegrationPanel.jsx` is extended with a Webhook URL card. The superadmin sees:

```
Status:   ● Token issued — used 2 min ago
Webhook URL:  [https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<long-blob>/orders]
              [Copy URL]   [Rotate token]
☑ aggregatorSync feature enabled
Swiggy resId:  [_______________]   [Save]
Zomato resId:  [_______________]   [Save]
```

The URL is the operator's only piece of integration data. They paste it into the Dyno Windows/Android app's "webhook URL" setting plus paste the resIds into the Dyno app's resId fields. Done.

Rotate behaviour: confirms in a modal ("rotating invalidates the existing URL — paste the new URL into Dyno's app immediately"), then displays the new URL with copy button. We don't store the previous token; the new one is the only one shown.

### 9.2 Daily operator workflow — Owner / Manager / KDS

When an aggregator order arrives:

1. `POST /orders` lands → `aggregatorSync.ingestOne` → Order created with `status='pending_approval'`, `dynoStatusCode=0`.
2. `aggregatorRing` starts; `AggregatorRingModal` opens on Dashboard / KDS / TableMap / Orders pages with sound (existing behaviour, unchanged).
3. Operator clicks Accept / Reject in the modal:

| Click | Server effect | Dyno-side effect |
|---|---|---|
| **Accept** | `dynoStatusCode = 1`, `dynoStatusUpdatedAt = now`. Cancel ring. Order remains `pending_approval` until Dyno confirms. | Dyno's app polls `GET /orders/status`, sees code 1, drives Swiggy/Zomato to accept, POSTs back `{ statusCode: 2 }`. We flip `Order.status = 'received'`, `dynoStatusCode = 2`. |
| **Mark Ready** (later, from KDS) | `dynoStatusCode = 3`, `dynoStatusUpdatedAt = now`. | Dyno's app polls, sees 3, marks ready on aggregator side, POSTs back `{ statusCode: 4 }`. We flip `Order.status = 'ready'`. |
| **Reject** | `dynoStatusCode = 5`, `dynoStatusUpdatedAt = now`. Append `AggregatorAlert(type='reject_unconfirmed')` so the operator gets a banner reminding them to also reject in Dyno's app until we confirm Dyno handles code 5. | TBD — pending Dyno confirmation. If their app handles 5/6, code 6 lands and Order.status = 'cancelled'. If not, the alert nudges manual dual-rejection. |

While `dynoStatusCode ∈ {1, 3, 5}`, the order card in our UI shows a small spinner with text `Syncing with Dyno…` instead of the normal status pill. Auto-clears when `dynoStatusCode` advances.

### 9.3 Stale-pending detection

A small cron job (every 5 min) flags any Order with `dynoStatusCode ∈ {1, 3, 5}` AND `dynoStatusUpdatedAt > 5 min ago` as `AggregatorAlert(type='sync_failed', payload={orderId, codeStuckAt})`. Catches the case where Dyno's app is offline.

### 9.4 Item-availability sync (operator side)

When the owner toggles a MenuItem's availability in our dashboard:
- For each vendor mapping the MenuItem has, append one `DynoStockChange` row:
  - `externalIds.swiggyItemId` set → `{ vendor: 'swiggy', entityType: 'item', entityId: swiggyItemId, stockStatus, isProcessed: false }`.
  - `externalIds.zomatoItemId` set → equivalent row with `vendor: 'zomato'`.
  - Both set → two rows, one per vendor. They process independently.
- Dyno's app polls `GET /:rid/items` within seconds, drives the aggregator to flip stock, POSTs back `/items/status` with `isProcessed: true`. Row clears.

No extra UI needed — leverages the existing menu-availability toggle the unified inventory page already has.

### 9.5 "Request order history" / "Request full catalog"

Two superadmin buttons (or owner buttons, optional):

- **Request 40-order history** → set a flag on the Restaurant → next `GET /orders/status` returns `orderHistory: true` → Dyno pushes 40 orders to `POST /:rid/orders/history` → flag cleared.
- **Request full catalog** → set a flag on the Restaurant → next `GET /:rid/items` returns `getAllItems: true` → Dyno pushes the full catalog to `POST /:rid/items` → flag cleared. Mapping wizard surfaces unmapped items.

Both flags are tiny boolean fields on `Restaurant.integrations.dyno`. Implementation detail noted in §11.

## 10. Reject — Phase 1 placeholder

DAMS' state machine documents codes 1–4 only. Code 5 (please-reject) and 6 (rejected) are our convention; we do not yet know if Dyno's Windows/Android app honours them.

Phase 1 ships:
- `dynoStatusCode = 5` is set when operator clicks Reject in our dashboard.
- `Order.status` is **NOT** flipped to `cancelled` until either:
  - Dyno POSTs back `/orders/:oid/status { statusCode: 6 }`, OR
  - Dyno pushes a status update through `POST /orders` with `status: 'CANCELLED'`.
- `AggregatorAlert(type='reject_unconfirmed')` is appended at the moment of click. Dashboard banner: "Reject sent to Dyno — also confirm in Dyno's app if the order doesn't clear within 1 minute."

After Dyno confirms behaviour:
- If 5/6 work: drop the alert, treat code 5 as legitimate.
- If they don't: rewrite the dashboard Reject button to (a) NOT set code 5, (b) link the operator to their Dyno app with a "Confirm rejection in Dyno app" tooltip.

This decision is captured in §15 as an open follow-up.

## 11. Service-level helpers

### 11.1 `dynoStatusTransition.service.js` (new)

Encapsulates the operator-side transitions so controllers stay thin:

```js
export async function setDynoTargetStatus(orderId, targetCode) {
  // Validates targetCode ∈ {1, 3, 5}, sets dynoStatusCode + dynoStatusUpdatedAt
  // Emits any side-effects (cancel ring on code 1, etc.)
  // Returns { ok, currentCode }
}

export async function applyDynoConfirmation(orderId, confirmedCode, statusResponse) {
  // Validates 1→2, 3→4, 5→6 transition path
  // Updates dynoStatusCode + dynoStatusResponse + dynoStatusUpdatedAt
  // Translates to Order.status: 2 → received, 4 → ready, 6 → cancelled
  // Emits sockets accordingly
}
```

### 11.2 `aggregatorSync.service.js` — light rewire

Existing `ingestOne(payload, deps)` keeps its core logic. Caller changes from the old monolithic webhook to the new `POST /orders` controller, which loops the array and calls `ingestOne` per row.

### 11.3 Reconciliation cron (already exists, light tweak)

The existing `aggregatorReconcile` cron (every 5 min in `cron.service.js`) currently polled the fictional Dyno API. Replace its body with the stale-pending detector from §9.3.

## 12. Decommission (delete from `main` in this PR)

```
DELETE  server/src/routes/aggregator.webhook.routes.js
DELETE  server/src/controllers/aggregator.webhook.controller.js
DELETE  server/src/middleware/dynoHmac.middleware.js
DELETE  server/src/middleware/dynoHmac.middleware.test.js
DELETE  server/src/services/dynoClient.js
DELETE  server/src/services/dynoSyncQueue.js
DELETE  server/src/services/dynoSyncQueue.test.js
REMOVE  DYNO_BASE_URL          from server/.env.example
REMOVE  DYNO_WEBHOOK_SECRET    from server/.env.example
```

Plus call-site cleanup:
- `server/src/app.js` — old webhook router mount swaps to new router.
- `server/src/controllers/order.controller.js` — `updateOrderStatus` after-hook that called `enqueueDynoStatusSync` is replaced with `setDynoTargetStatus(orderId, ...)` from the transition service.
- Any other imports of the deleted modules (grep `dynoClient`, `dynoHmac`, `dynoSyncQueue` and clear).

## 13. New files

```
server/src/utils/dynoToken.js                                NEW
server/src/utils/dynoToken.test.js                           NEW
server/src/middleware/dynoToken.middleware.js                NEW
server/src/middleware/dynoToken.middleware.test.js           NEW
server/src/routes/aggregator.webhook.routes.js               NEW (rewrite — same path)
server/src/controllers/aggregator.webhook.controller.js      NEW (rewrite — same path)
server/src/controllers/aggregator.webhook.controller.test.js NEW
server/src/models/DynoStockChange.js                         NEW
server/src/models/DynoOrderHistory.js                        NEW
server/src/models/DynoCatalog.js                             NEW
server/src/services/dynoStatusTransition.service.js          NEW
server/src/services/dynoStatusTransition.service.test.js     NEW
server/src/routes/superadmin.aggregator.routes.js            MODIFY — add token rotate endpoint
server/src/controllers/superadmin.controller.js              MODIFY — add token rotate handler
client/src/components/superadmin/DynoIntegrationPanel.jsx    MODIFY — Webhook URL display + Rotate button
client/src/components/owner/AggregatorOrderControls.jsx      MODIFY (or add) — pending-state spinner + Reject placeholder banner
```

## 14. Tests

`node:test` integration tests, next to source per project convention:

1. **`dynoToken.test.js`** — encrypt/decrypt round-trip; tampered ciphertext → throws; wrong key → throws; malformed JSON in plaintext → throws.

2. **`dynoToken.middleware.test.js`** — valid token + active integration → `req.restaurant` set, 200 next; revoked secret → 401; integration disabled → 403; plan feature off → 403; `tokenLastUsedAt` updated.

3. **`aggregator.webhook.controller.test.js`** — for each of the 8 endpoints:
   - `POST /orders`: valid Swiggy + Zomato batch creates Orders, dedup on second push returns "updated", malformed `data` → AggregatorAlert(type='parse_failed'), batch never fails wholesale.
   - `GET /:rid/orders/status`: returns only `dynoStatusCode ∈ {1, 3, 5}` and within 24h. `orderHistory` reflects flag.
   - `POST /orders/:oid/status`: 1→2 flips Order.status='received' + cancels ring; 3→4 flips to 'ready'; 5→6 flips to 'cancelled'; 1→4 (illegal) → AggregatorAlert(type='sync_failed').
   - `POST /:rid/orders/history`: persists DynoOrderHistory; clears flag.
   - `GET /:rid/items`: returns unprocessed DynoStockChange rows; `getAllItems` reflects flag.
   - `POST /:rid/items`: persists DynoCatalog; clears flag.
   - `POST /:rid/items/status`: marks DynoStockChange processed; failure response → AggregatorAlert(type='sync_failed').
   - `POST /:rid/categories/status`: same, type='category'.
   - `POST /errors`: appends AggregatorAlert(type='dyno_error').

4. **`dynoStatusTransition.service.test.js`** — `setDynoTargetStatus` validates input code; `applyDynoConfirmation` validates transition paths.

5. **`aggregatorSync.service.test.js`** — existing tests pass after the controller rewire.

6. **E2E (Playwright)** — extend an existing aggregator spec: mock `POST /orders` push of one Swiggy order → verify `AggregatorRingModal` fires → click Accept → verify `dynoStatusCode = 1` → mock `POST /orders/:oid/status { statusCode: 2 }` → verify `Order.status = 'received'`.

## 15. Open questions for Dyno (block before pilot)

1. **Reject codes:** does the Dyno Windows/Android app act on `dynoStatusCode = 5` returned from `GET /orders/status`? If so, what code does it POST back when rejection succeeds (we assume 6)?
2. **URL flexibility:** does the Dyno app accept arbitrary URL paths for the webhook (we assume yes — it just stores whatever the operator pastes), and does it append the `/orders`, `/{rid}/orders/status`, etc. suffixes itself, or does the operator paste each endpoint separately?
3. **Polling cadence:** what's the default polling interval for `GET /orders/status` and `GET /items`? (We assume 3-5s based on industry norm; affects our DB read patterns.)

These don't block the spec or the rewrite — implementation can proceed under the documented assumptions and adjust on Dyno's reply.

## 16. Rollout

**Pre-deploy:**
- Confirm `PAYMENT_ENCRYPTION_KEY` is set in production (already required for KOT + payment secrets — should already be there).
- Remove `DYNO_BASE_URL` and `DYNO_WEBHOOK_SECRET` from production env (they were never live-used since no merchant was integrated).
- `node --test` passes in `server/`.

**Dark launch (deploy):**
- Merge to main. `aggregatorSync` feature stays off by default for all restaurants. Feature invisible to operators.

**Pilot (week 1):**
- Pick one Dyno-using merchant.
- Superadmin: enable `aggregatorSync`, fill `swiggyResId` / `zomatoResId`, click "Generate Dyno token", share the URL.
- Merchant pastes the URL + resIds into the Dyno Windows/Android app.
- Watch `[dyno-webhook]` logs for first inbound POST + first poll. Confirm with Dyno team on the open questions in §15.
- Have the merchant push a real test order. Verify ring + accept flow + status flowback.

**Expand:**
- 5 more merchants after 7 days clean.
- Investigate any `unmapped_item`, `parse_failed`, or `reject_unconfirmed` alerts that appear.

## 17. Phase 2 (out of scope, listed for context)

- DAMS self-host customers — same wire contract, but our cloud calls into the merchant's DAMS instance. Adds an outbound HTTP layer + per-merchant DAMS URL config. Rare edge case; defer until a customer asks.
- Reject codes 5/6 final wiring (post-Dyno-confirmation in §15).
- Multi-process polling response cache (Redis-backed) if we scale to thousands of polling merchants.
- Outlet pause / reopen flow (existing `Restaurant.integrations.dyno.{swiggy,zomato}.pausedUntil` field is unused at runtime — wire it through Dyno's app once the protocol is documented).
- Move historic auto-cancellations into a recoverable queue rather than firing `AggregatorAlert` on each.
