# WhatsApp Tech Provider Integration — Design Spec

**Date:** 2026-04-11
**Status:** Design approved, ready for implementation plan
**Owner:** RestroBomb engineering
**Meta Business:** StoresA2Z (ID `970232526169267`) — verified as Tech Provider

## 1. Context

RestroBomb has been verified by Meta as a WhatsApp **Tech Provider**. The app is
currently in Testing mode with 6 permissions pending App Review:

- `whatsapp_business_messaging` (6 test calls done)
- `whatsapp_business_management` (8 test calls done)
- `public_profile` (7 test calls done)
- `whatsapp_business_manage_events` (0 test calls — **blocking**)
- `manage_app_solution` (0 of 1 required — **blocking**)
- `business_management` (0 of 1 required — **blocking**)

The existing codebase already has direct Meta Cloud API integration in
`server/src/services/whatsapp.service.js`, hitting Graph API v22.0 from a single
platform-owned WABA (`META_WA_TOKEN` / `META_WA_PHONE_ID`). Nine call sites across
`order.controller.js`, `cron.service.js`, `inventoryAlert.controller.js`,
`peakPrepAlert.service.js`, and `waitlist.controller.js` send free-form text
messages — six of them are business-initiated and constitute a policy violation
that will fail App Review.

**Goal of this project:** build the full Tech Provider experience. Restaurants
connect their own WhatsApp Business numbers via Embedded Signup; RestroBomb sends
on their behalf using per-restaurant credentials. A shared RestroBomb-owned WABA
remains as a hybrid fallback for not-yet-connected restaurants. All
business-initiated messages switch to pre-approved templates. Webhook events
(delivery receipts, inbound messages, template status, account alerts) are
processed end-to-end. The entire flow is App Review-ready, with the platform
ready to submit within one deployment cycle.

## 2. Architectural Decisions

The following decisions are locked in via Q&A and shape everything below:

| # | Decision | Rationale |
|---|---|---|
| 1 | **Hybrid connection model** | Restaurants without their own WABA fall back to the platform WABA. Keeps existing sends working during rollout; avoids breaking production on Day 1. |
| 2 | **Auto-provision templates on connect** | When a restaurant completes Embedded Signup, the server calls Meta Graph API to register all 9 templates programmatically. Zero owner friction. |
| 3 | **All 4 webhook event types processed in v1** | Message status, inbound messages, template status updates, account alerts. Each has a dedicated handler. |
| 4 | **Per-order customer opt-in, default-checked** | Checkbox at checkout in the customer PWA. Stored on `Order.whatsappOptIn`. Marketing messages re-check the most recent order's flag. |
| 5 | **Mark broken + banner + email on token failure** | Detected via 401/190 errors; state machine lives in `services/whatsapp/health.js`. Falls back to platform WABA automatically so customers don't lose order updates. |
| 6 | **One master owner consent toggle** | Reuse existing `Restaurant.settings.whatsappOrderAlerts`. On = all owner alerts. Off = none. |
| 7 | **Log-only inbox UI** | Inbound customer messages persist to `WhatsappEvent`, show as a read-only list in the dashboard with an unread badge. No reply UI in v1. |
| 8 | **Most-recent-order opt-in for marketing** | Marketing messages query the customer phone's most recent Order at the same restaurant; send only if `whatsappOptIn === true`. |
| 9 | **Phase 0 test-call script ships first** | Unblocks Meta App Review submission in parallel with the rest of the build (Meta review takes 5–10 business days async). |
| 10 | **Option B module layout** | New `server/src/services/whatsapp/` directory with 11 focused files. Each file has one job. |

## 3. System Architecture

### 3.1 One-line summary

RestroBomb becomes a Meta Tech Provider. Restaurants connect their own WhatsApp
Business numbers via Embedded Signup; RestroBomb sends on their behalf using
per-restaurant credentials, with a shared RestroBomb-owned WABA as fallback for
not-yet-connected restaurants.

### 3.2 Send path

```
caller (cron/controller)
  │
  ▼
whatsapp.sender.sendTemplate(restaurant, phone, templateName, params)
  │
  ├─▶ credentials.getCredsForRestaurant(restaurant)
  │     ├─ restaurant.whatsapp.status === 'connected' → use per-restaurant creds
  │     ├─ status === 'broken' → log + fall back to platform WABA
  │     └─ status === null / 'disconnected' → use platform WABA
  │
  ├─▶ optIn.checkCustomerOptIn(phone, restaurantId)  [only for customer-facing templates]
  │     └─ returns false → abort silently, return { skipped: 'no_opt_in' }
  │
  ├─▶ templates.resolveTemplate(wabaId, canonicalName)
  │     └─ returns the template name on THIS WABA (or null → platform fallback)
  │
  ├─▶ POST https://graph.facebook.com/v22.0/{phoneId}/messages
  │     on 401/190 → health.markBroken + retry on platform once
  │     on other 4xx → log WhatsappEvent as failed, return { ok: false }
  │     on 2xx → persist WhatsappEvent as sent, return { ok: true, messageId }
  │
  ▼
caller continues
```

### 3.3 Webhook ingest path

```
Meta POST /api/v1/webhooks/whatsapp
  │
  ├─▶ webhook.verifySignature(rawBody, x-hub-signature-256)
  │     fail → 403
  │
  ├─▶ respond 200 immediately (Meta requires <5s)
  │
  ├─▶ webhook.enqueue(payload)  [in-memory async queue via setImmediate]
  │
  ▼
webhook worker
  │
  └─▶ for each entry[i].changes[j]:
        ├─ entry.id = WABA ID → lookup Restaurant by Restaurant.whatsapp.wabaId
        ├─ route by field:
        │    'messages' with statuses[]              → events/messageStatus.js
        │    'messages' with messages[]              → events/inboundMessage.js
        │    'message_template_status_update'        → events/templateStatus.js
        │    'account_alerts' / 'phone_number_*'     → events/accountAlert.js
        └─ each handler writes to WhatsappEvent + updates its owning model
```

### 3.4 Module layout (Option B)

```
server/src/services/whatsapp/
├── index.js              # public API re-exports
├── credentials.js        # getCredsForRestaurant(restaurant) → { token, phoneId, source }
├── sender.js             # sendTemplate, sendText, sendOrderStatus
├── embeddedSignup.js     # code → token exchange, WABA discovery, initial setup
├── templates.js          # CANONICAL_TEMPLATES + provisionAll + syncFromMeta + resolveTemplate
├── webhook.js            # signature verify + fan-out
├── events/
│   ├── messageStatus.js  # sent/delivered/read/failed → WhatsappEvent + Order update
│   ├── inboundMessage.js # customer replies → WhatsappEvent + increment unread count
│   ├── templateStatus.js # approved/rejected → Restaurant.whatsapp.templates[i].status
│   └── accountAlert.js   # WABA bans / phone quality issues → markBroken()
├── health.js             # markBroken(restaurant, error), clearBroken(), email owner
└── optIn.js              # checkCustomerOptIn(phone, restaurantId, orderId?)
```

**Dependency direction (no cycles):**

```
controllers ─▶ services/whatsapp/*          (services never import controllers)
services/whatsapp/events/* ─▶ models        (events handlers write to DB)
services/whatsapp/sender ─▶ credentials, optIn, templates   (pure composition)
services/whatsapp/webhook ─▶ events/*       (fan-out only, no business logic)
cron.service.js ─▶ sender.sendTemplate      (existing crons swap call sites)
```

### 3.5 Additional files outside the module

- `server/src/models/WhatsappEvent.js` — new Mongoose model
- `server/src/controllers/whatsapp.controller.js` — thin HTTP layer for dashboard endpoints
- `server/src/routes/whatsapp.routes.js` — mounted at `/api/v1/restaurants/:rid/whatsapp/*`
- `server/src/app.js` — webhook POST handler body replaced with `whatsapp.webhook.handle(req, res)`
- `server/src/scripts/metaTestCalls.js` — **Phase 0** standalone script
- `client/src/pages/owner/WhatsAppSettings.jsx` — Connect button, templates status, inbox
- `client/src/lib/fbSdk.js` — lazy loader for the Facebook JS SDK
- `client/src/api/whatsapp.js` — axios wrapper
- `customer-pwa/src/components/CheckoutWhatsappOptIn.jsx` — checkout checkbox

## 4. Data Model

### 4.1 `Restaurant.whatsapp` — new subdocument

Added to `server/src/models/Restaurant.js`:

```js
whatsapp: {
  // ─── Connection state ─────────────────────────────────────
  status: {
    type: String,
    enum: ['not_connected', 'connecting', 'connected', 'broken', 'disconnected'],
    default: 'not_connected',
  },
  // not_connected  → never connected. Use platform fallback.
  // connecting     → Embedded Signup in progress (code received, exchange pending).
  // connected      → active. Use restaurant creds.
  // broken         → token invalid or WABA banned. Fall back to platform + banner owner.
  // disconnected   → owner explicitly clicked "Disconnect". Use platform fallback.

  // ─── WABA identity (from Embedded Signup) ─────────────────
  wabaId: { type: String, index: true, sparse: true },       // webhook fan-out lookup
  businessId: { type: String },                               // Meta Business Manager ID
  phoneNumberId: { type: String },                            // the one number we send from
  displayPhoneNumber: { type: String },                       // E.164 for UI display
  verifiedName: { type: String },                             // "Amit's Cafe"

  // ─── Auth ─────────────────────────────────────────────────
  accessTokenEncrypted: { type: String, select: false },      // encryptSecret() of system user token

  // ─── Template inventory ───────────────────────────────────
  templates: [
    {
      canonicalName: { type: String, required: true },
      metaName: { type: String, required: true },
      metaTemplateId: { type: String },
      category: { type: String, enum: ['UTILITY', 'MARKETING', 'AUTHENTICATION'] },
      language: { type: String, default: 'en' },
      status: {
        type: String,
        enum: ['pending', 'approved', 'rejected', 'paused', 'disabled'],
        default: 'pending',
      },
      rejectedReason: { type: String },
      lastStatusAt: { type: Date },
    },
  ],

  // ─── Health / observability ──────────────────────────────
  connectedAt: { type: Date },
  lastHealthyAt: { type: Date },
  lastErrorAt: { type: Date },
  lastErrorMessage: { type: String },
  lastErrorCode: { type: String },
  brokenNotifiedAt: { type: Date },

  // ─── Inbox counters ──────────────────────────────────────
  unreadInboundCount: { type: Number, default: 0 },
}
```

**Indexes:**
- `{ 'whatsapp.wabaId': 1 }` sparse — webhook fan-out
- `{ 'whatsapp.status': 1 }` sparse — cron queries for broken/connecting

### 4.2 `Order` additions

```js
whatsappOptIn: { type: Boolean, default: false },      // from checkout checkbox
whatsappStatus: {                                       // latest delivery state
  type: String,
  enum: [null, 'queued', 'sent', 'delivered', 'read', 'failed'],
  default: null,
},
whatsappLastEventAt: { type: Date },
whatsappLastMessageId: { type: String },                // wamid.XXX from Meta
```

### 4.3 `WhatsappEvent` — new model

`server/src/models/WhatsappEvent.js`:

```js
const WhatsappEventSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    wabaId: { type: String, index: true },
    direction: { type: String, enum: ['outbound', 'inbound'], required: true },
    kind: {
      type: String,
      enum: [
        'outbound_sent', 'outbound_failed',
        'status_sent', 'status_delivered', 'status_read', 'status_failed',
        'inbound_message',
        'template_approved', 'template_rejected', 'template_paused',
        'account_alert',
      ],
      required: true,
    },
    phoneFrom: { type: String },
    phoneTo: { type: String },
    messageId: { type: String, index: true, sparse: true },
    templateName: { type: String },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', sparse: true, index: true },
    body: { type: String },
    errorCode: { type: String },
    errorMessage: { type: String },
    rawPayload: { type: Schema.Types.Mixed, select: false },
    readAt: { type: Date },
  },
  { timestamps: true }
);

WhatsappEventSchema.index({ restaurantId: 1, createdAt: -1 });
WhatsappEventSchema.index({ restaurantId: 1, direction: 1, readAt: 1 });
WhatsappEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 180 });
```

**Rationale for one collection with a `kind` discriminator:** dashboard inbox,
failed-delivery reports, and activity timeline all query across these. One
indexed collection + a `kind` field is simpler than 3 separate collections.

### 4.4 What we are NOT adding

- No `WhatsappOptIn` collection (per-order flag only)
- No `WhatsappTemplate` global collection (canonical definitions live in code)
- No per-phone consent table

## 5. Embedded Signup Flow

### 5.1 Meta-side prerequisites (one-time, human)

1. **Facebook Login for Business → Settings** configured:
   - Client OAuth Login: ON
   - Web OAuth Login: ON
   - Login with the JavaScript SDK: ON
   - Use Strict Mode for Redirect URIs: ON
   - Valid OAuth Redirect URIs:
     - `https://app.restrobomb.com/owner/settings/whatsapp/callback`
     - `https://staging.restrobomb.com/owner/settings/whatsapp/callback`
     - `http://localhost:5173/owner/settings/whatsapp/callback`
   - Allowed Domains for the JS SDK: `app.restrobomb.com`, `staging.restrobomb.com`, `localhost`

2. **Facebook Login for Business → Configurations** → create a WhatsApp Embedded
   Signup configuration. Save the `config_id` as `META_ES_CONFIG_ID`.

3. **App Dashboard → Webhooks → WhatsApp Business Account** → subscribe the
   callback URL and select: `messages`, `message_template_status_update`,
   `account_alerts`, `phone_number_quality_update`, `account_update`.

These steps documented in `docs/whatsapp-meta-setup.md`.

### 5.2 Client-side flow

**Entry point:** `client/src/pages/owner/WhatsAppSettings.jsx` at
`/owner/settings/whatsapp`.

The page is one component that branches on `restaurant.whatsapp.status`:

- `not_connected` → Big "Connect WhatsApp" button + marketing copy
- `connecting` → Spinner + "Finishing connection…"
- `connected` → Connected card (phone, name, templates, disconnect button, inbox preview)
- `broken` → Red banner "Reconnect required" + error message + Reconnect button
- `disconnected` → Same as `not_connected` with a "previously connected" note

**Connect handler (pseudocode):**

```jsx
async function handleConnect() {
  setStatus('connecting');
  await loadFbSdk({ appId: import.meta.env.VITE_META_APP_ID, version: 'v22.0' });

  FB.login(
    async (response) => {
      if (response.status !== 'connected' || !response.authResponse?.code) {
        setStatus('not_connected');
        toast.error('Connection cancelled');
        return;
      }

      const res = await api.post(`/restaurants/${restaurantId}/whatsapp/connect`, {
        code: response.authResponse.code,
      });

      if (res.data.ok) {
        setRestaurant(res.data.restaurant);
        toast.success('WhatsApp connected. Templates pending approval (~1-24h).');
      }
    },
    {
      config_id: import.meta.env.VITE_META_ES_CONFIG_ID,
      response_type: 'code',
      override_default_response_type: true,
      extras: {
        setup: {
          business: {
            name: restaurant.legalName || restaurant.name,
            email: restaurant.owner.email,
            phone: { code: 91, number: restaurant.owner.phone?.replace(/\D/g, '').slice(-10) },
            website: `https://${restaurant.slug}.restrobomb.com`,
            address: {
              streetAddress1: restaurant.address,
              city: restaurant.city,
              state: restaurant.state,
              zipPostal: restaurant.pincode,
              country: 'IN',
            },
          },
          phone: { displayName: restaurant.name },
        },
        featureType: 'whatsapp_embedded_signup',
        sessionInfoVersion: 3,
      },
    }
  );
}
```

Key detail: `response_type: 'code'` — the browser never sees the long-lived
token. The server exchanges the short-lived code.

**FB SDK loader** (`client/src/lib/fbSdk.js`): idempotent, lazy-loaded only on
this page to avoid dashboard bundle bloat. No cookies (`cookie: false`).

### 5.3 Server-side code exchange

**Endpoint:** `POST /api/v1/restaurants/:restaurantId/whatsapp/connect`
**Middleware:** `requireOwner` (managers cannot connect)

**Steps (in `services/whatsapp/embeddedSignup.js`):**

1. Exchange short-lived code for a long-lived access token via
   `GET /v22.0/oauth/access_token`.
2. Call `GET /v22.0/debug_token` to verify the token has the required scopes:
   `whatsapp_business_management`, `whatsapp_business_messaging`,
   `business_management`. Reject if missing.
3. Fetch WABAs the token grants access to:
   `GET /v22.0/{META_WA_BUSINESS_ID}/client_whatsapp_business_accounts`. Take
   the first (v1 = single WABA per restaurant).
4. Fetch phone numbers on the WABA: `GET /v22.0/{waba-id}/phone_numbers`. Take
   the first verified number.
5. Register the WABA under our solution:
   `POST /v22.0/{waba-id}/assigned_users?user={SYSTEM_USER_ID}&tasks=["MANAGE"]`.
6. Subscribe our app to webhook events:
   `POST /v22.0/{waba-id}/subscribed_apps`.
7. Persist credentials to `Restaurant.whatsapp`:
   - Encrypt token via `encryptSecret()` (reuses `PAYMENT_ENCRYPTION_KEY`)
   - Mark `status: 'connecting'`, then flip to `connected` after step 9
8. Kick off template provisioning in the background via `setImmediate`.
9. Flip `status` to `connected` and save.

### 5.4 Template auto-provisioning

`services/whatsapp/templates.js` → `provisionAllTemplates(restaurantId)`:

For each canonical template, POST `/v22.0/{waba-id}/message_templates` with the
body text and category. Push a new entry to `Restaurant.whatsapp.templates[]`
with `status: 'pending'`. Approval arrives asynchronously via the
`message_template_status_update` webhook.

Until a template is approved on the restaurant's WABA, sends for that template
fall through to the platform WABA (which already has pre-approved copies).

**Edge case handling:**
- Template already exists (error subcode 2388023) → `GET` the existing ID and
  record it as `pending`.
- Provisioning error → record as `rejected` with the error message in
  `rejectedReason`. Owner sees it in the Templates card.
- Rate limit (unlikely with 9 templates) → retry with 5s backoff.

### 5.5 Disconnect flow

**Endpoint:** `POST /api/v1/restaurants/:restaurantId/whatsapp/disconnect`

1. Unsubscribe webhook: `DELETE /{waba-id}/subscribed_apps`.
2. Clear `restaurant.whatsapp` to `{ status: 'disconnected' }` but preserve
   history in `activityTimeline`.
3. Do NOT delete `WhatsappEvent` rows (audit trail).
4. Do NOT revoke token — Meta invalidates it when the owner removes the app
   from their Business Manager.

### 5.6 Reconnect flow (after `broken`)

Same `FB.login` popup as Connect. On success, token is replaced and
`status: broken → connected`. Template list is NOT re-provisioned; instead we
call `syncFromMeta()` to fetch current statuses.

### 5.7 Security

- Token at rest: `encryptSecret()` (`PAYMENT_ENCRYPTION_KEY`), `select: false`
- Token in transit: server ↔ Meta only, never client
- Webhook signature: `X-Hub-Signature-256` HMAC-verified against `META_APP_SECRET`
- Rate limit: `/whatsapp/connect` wrapped in `express-rate-limit` (5 req / 10 min / restaurant)

### 5.8 Out of scope for v1

- Multi-WABA per restaurant (chains) → v2
- Multi-phone per WABA → v2
- Phone number migration → v2
- Non-English templates → v2

## 6. Send Pipeline

### 6.1 Public API of `services/whatsapp/sender.js`

```js
/**
 * Send a pre-approved template. Handles credential resolution, opt-in checking,
 * template fallback, logging.
 */
export async function sendTemplate(restaurant, phone, canonicalName, params) { ... }

/**
 * Send free-form text. Only legal inside the 24h customer service window.
 * Barely used in v1; retained for future ad-hoc replies.
 */
export async function sendText(restaurant, phone, body, params) { ... }

/**
 * Convenience wrapper mapping order status → canonical template name.
 * Drop-in replacement for the existing sendOrderWhatsApp().
 */
export async function sendOrderStatus(restaurant, order, status) { ... }
```

### 6.2 `sendTemplate` step-by-step

1. **Opt-in gate.** `audience === 'customer'` → check `optIn.checkCustomerOptIn`.
   `audience === 'owner'` → check `restaurant.settings.whatsappOrderAlerts`.
   Skip silently if not allowed, returning `{ ok: false, skipped: '...' }`.

2. **Resolve credentials + template.** Call `credentials.getCredsForRestaurant`.
   Call `templates.resolveTemplate`. If the restaurant is connected but this
   specific template is not yet approved, fall through to platform credentials
   + platform template.

3. **Build payload.** Construct the `messaging_product: 'whatsapp'` body with
   template name, language, and components from `buildComponents`.

4. **POST and handle outcome.** `fetch` to
   `https://graph.facebook.com/v22.0/{phoneId}/messages`.

5. **Error classification:**
   - `code === '190'` or `res.status === 401` AND source was `restaurant` →
     `health.markBroken()` + retry on platform **once** (guarded by
     `_retryingOnPlatform` flag).
   - Other 4xx → log `WhatsappEvent` as `outbound_failed`, return
     `{ ok: false, error }`.

6. **Success:** log `WhatsappEvent` as `outbound_sent`, set
   `Order.whatsappStatus = 'queued'` and `whatsappLastMessageId = wamid` if
   `orderId` was provided. Update `restaurant.whatsapp.lastHealthyAt`.

**Invariants:**
- Every send writes exactly one `WhatsappEvent` row (success or failure)
- Retry-on-platform happens at most once per call
- `Order.whatsappStatus = 'queued'` on POST 2xx; flips to
  `sent`/`delivered`/`read`/`failed` when the webhook fires

### 6.3 `credentials.getCredsForRestaurant`

```js
export async function getCredsForRestaurant(restaurant) {
  const wa = restaurant.whatsapp;
  if (wa?.status === 'connected' && wa.accessTokenEncrypted) {
    return {
      source: 'restaurant',
      token: decryptSecret(wa.accessTokenEncrypted),
      phoneNumberId: wa.phoneNumberId,
      wabaId: wa.wabaId,
    };
  }
  return getPlatformCreds();
}

export function getPlatformCreds() {
  return {
    source: 'platform',
    token: process.env.META_WA_TOKEN,
    phoneNumberId: process.env.META_WA_PHONE_ID,
    wabaId: process.env.META_WA_PLATFORM_WABA_ID,  // new env var
  };
}
```

**Footgun handled:** because `accessTokenEncrypted` is `select: false`, existing
call sites won't load it automatically. `sendTemplate` internally re-fetches
with `+whatsapp.accessTokenEncrypted` when it sees
`status === 'connected'` but no token. One extra query on the connected path;
bulletproof against caller mistakes.

### 6.4 `optIn.checkCustomerOptIn`

```js
export async function checkCustomerOptIn(phone, restaurantId, orderId = null) {
  if (orderId) {
    const o = await Order.findById(orderId).select('whatsappOptIn').lean();
    return Boolean(o?.whatsappOptIn);
  }
  // Marketing: check most-recent order from this phone at this restaurant
  const recent = await Order.findOne({ restaurantId, customerPhone: phone })
    .sort({ createdAt: -1 })
    .select('whatsappOptIn')
    .lean();
  return Boolean(recent?.whatsappOptIn);
}
```

No new collection, one indexed query. Revisit if this becomes hot.

### 6.5 Call site migration map

| Current call | New call | Template | Audience |
|---|---|---|---|
| `order.controller.js:1604` `sendOrderWhatsApp('preparing')` | `sender.sendOrderStatus(restaurant, order, 'preparing')` | `order_preparing` | customer |
| `order.controller.js:1618` `sendOrderWhatsApp('ready')` | `sender.sendOrderStatus(restaurant, order, 'ready')` | `order_ready` | customer |
| `cron.service.js:82` review nudge | `sender.sendTemplate(restaurant, phone, 'review_nudge', { audience: 'customer', orderId, variables: [...] })` | `review_nudge` | customer |
| `cron.service.js:578` daily pulse | `sender.sendTemplate(..., 'daily_pulse_owner', ...)` | `daily_pulse_owner` | owner |
| `cron.service.js:728` prep prediction | `sender.sendTemplate(..., 'prep_prediction_owner', ...)` | `prep_prediction_owner` | owner |
| `cron.service.js:835` daily stock reminder | `sender.sendTemplate(..., 'daily_stock_reminder', ...)` | `daily_stock_reminder` | owner |
| `peakPrepAlert.service.js:93` peak prep | `sender.sendTemplate(..., 'peak_prep_alert', ...)` | `peak_prep_alert` | owner |
| `inventoryAlert.controller.js:208,310` expiring stock | `sender.sendTemplate(..., 'expiring_stock_offer', ...)` | `expiring_stock_offer` | customer (marketing) |
| `waitlist.controller.js:105` waitlist notification | `sender.sendTemplate(..., 'waitlist_update', ...)` | `waitlist_update` | customer |

**9 call sites, 9 templates** (one per canonical use case).

### 6.6 Backward compatibility

`server/src/services/whatsapp.service.js` becomes a thin deprecation shim
re-exporting the new sender functions with old names. Emits a warn log when
called. Deleted in Phase 9.

### 6.7 Out of scope for v1

- No message queue — `sendTemplate` is sync-in-controller or fire-and-forget
- No retry on transient 5xx (only the broken → platform fallback)
- No content redaction in logs
- No rate limiting to Meta (our volume is way below their limits)

## 7. Webhook Ingest Pipeline

### 7.1 Entry point in `server/src/app.js`

```js
// Existing GET verify handler stays
app.get('/api/v1/webhooks/whatsapp', verifyTokenHandler);

// POST handler — MUST be mounted BEFORE express.json() catch-all
app.post(
  '/api/v1/webhooks/whatsapp',
  express.raw({ type: 'application/json', limit: '500kb' }),
  (req, res) => whatsappWebhook.handle(req, res)
);
```

### 7.2 `webhook.handle`

1. Verify `x-hub-signature-256` via HMAC-SHA256 of the raw body against
   `META_APP_SECRET`. `timingSafeEqual` for the comparison. Mismatch → 403.
2. Parse JSON. On error → 400.
3. Respond `200` **immediately** (Meta requires ack within 5s).
4. `setImmediate(() => processPayload(payload))` for async processing.

### 7.3 `processPayload` router

For each `entry[]` item:
1. `entry.id` = WABA ID. Look up `Restaurant` by `whatsapp.wabaId` (with
   `+accessTokenEncrypted`).
2. If no restaurant found and `wabaId !== META_WA_PLATFORM_WABA_ID`, log
   and drop.
3. For each `change` in `entry.changes`, route by `change.field`:
   - `messages` → handle `statuses[]` (delivery) AND/OR `messages[]` (inbound)
   - `message_template_status_update` → template status handler
   - `account_alerts`, `account_update`, `phone_number_quality_update`,
     `phone_number_name_update` → account alert handler

### 7.4 `events/messageStatus.js`

Processes `sent`, `delivered`, `read`, `failed`:

- `findOne` the original `outbound` `WhatsappEvent` by `messageId` to locate the
  order (if any)
- Create a new `WhatsappEvent` row with `kind: status_*`
- If the outbound event had `orderId`, update `Order.whatsappStatus` with the
  new state and `whatsappLastEventAt`
- If `status === 'failed'` and error code is `190` or `131030` (token-level),
  call `health.markBroken(restaurant, ...)`

**Idempotency:** out-of-order delivery is acceptable; last-write-wins on
`Order.whatsappStatus`. Duplicate `messageId` events create duplicate `WhatsappEvent`
rows (not a problem) but the Order update is conditional on
`whatsappLastMessageId` match so it stays stable.

### 7.5 `events/inboundMessage.js`

Processes customer replies:

- Skip if `restaurant` is null (platform WABA inbounds are dropped — no owner
  to show them to)
- For each `messages[]` item, dedupe by `messageId` (find existing, skip if
  present)
- Persist `kind: inbound_message` with body (handling `text`, `image`, `audio`,
  `document`, etc. → placeholder strings like `[image]`)
- Atomic `$inc` on `Restaurant.whatsapp.unreadInboundCount`

**v1 scope reminder:** no auto-reply, no email forward, no reply UI.

### 7.6 `events/templateStatus.js`

Processes Meta's `message_template_status_update`:

- Map `value.event` → local status (`APPROVED → approved`, etc.)
- Update the matching `Restaurant.whatsapp.templates[i]` entry (positional
  match by `metaName`)
- Write a `WhatsappEvent` audit row
- On `rejected`, email the owner with the rejection reason

### 7.7 `events/accountAlert.js`

Severity classifier:

- `account_alerts`, `ACCOUNT_RESTRICTION` → **critical** → `markBroken`
- `phone_number_quality_update` with `current_limit === 'RED'` → **warning** →
  surface in dashboard, don't break
- Everything else → **info** → log only

### 7.8 `health.js` state machine

```js
export async function markBroken(restaurant, { code, message }) {
  const wasAlreadyBroken = restaurant.whatsapp?.status === 'broken';

  await Restaurant.updateOne(
    { _id: restaurant._id },
    {
      $set: {
        'whatsapp.status': 'broken',
        'whatsapp.lastErrorAt': new Date(),
        'whatsapp.lastErrorCode': String(code || ''),
        'whatsapp.lastErrorMessage': String(message || '').slice(0, 500),
      },
    }
  );

  // Email owner, max once per 24h
  const shouldNotify = !wasAlreadyBroken ||
    !restaurant.whatsapp?.brokenNotifiedAt ||
    (Date.now() - new Date(restaurant.whatsapp.brokenNotifiedAt).getTime() > 24 * 3600 * 1000);

  if (shouldNotify) {
    await sendEmail(restaurant.owner.email, 'Your RestroBomb WhatsApp needs reconnection', {
      template: emailTemplates.whatsappBroken(restaurant.name, message),
    });
    await Restaurant.updateOne(
      { _id: restaurant._id },
      { $set: { 'whatsapp.brokenNotifiedAt': new Date() } }
    );
  }
}

export async function clearBroken(restaurant) {
  await Restaurant.updateOne(
    { _id: restaurant._id },
    {
      $set: { 'whatsapp.status': 'connected' },
      $unset: {
        'whatsapp.lastErrorAt': 1,
        'whatsapp.lastErrorCode': 1,
        'whatsapp.lastErrorMessage': 1,
        'whatsapp.brokenNotifiedAt': 1,
      },
    }
  );
}
```

### 7.9 Idempotency + ordering guarantees

- `WhatsappEvent.messageId` is sparse indexed, not unique — handlers dedupe
  with `findOne` before insert
- `Order.whatsappStatus` is last-write-wins (acceptable because terminal states
  like `delivered`/`read`/`failed` are what matter)
- `unreadInboundCount` is `$inc` (atomic); duplicate inbounds are caught by
  `findOne` before the increment

### 7.10 Async model

`setImmediate` for v1. Not a real queue. Rationale:

- Single-instance deployment (cron service also assumes this)
- Small payloads, handlers are ~100-300ms of DB writes
- Meta redelivers on 5s timeout if we crash mid-batch → idempotent handlers
  absorb duplicates

**Upgrade path:** swap `setImmediate` for BullMQ/Redis when multi-instance.
Handler interface doesn't change.

### 7.11 Observability

- Structured logs per handler: `log.info('whatsapp_event_processed', { rid, wabaId, field, kind, messageId, durationMs })`
- New `GET /api/v1/superadmin/whatsapp/recent-events` — last 100 events across
  all restaurants, superadmin-only, for debugging

## 8. UI Surfaces

### 8.1 Customer PWA — checkout opt-in

**File:** `customer-pwa/src/components/CheckoutWhatsappOptIn.jsx`

Checkbox mounted in the checkout sheet after phone input, before "Place Order".
Default: **checked**. Copy:

> ✅ Get order updates on WhatsApp
> {restaurantName} will message this number when your order is being prepared
> and when it's ready. You can opt out anytime by replying STOP.

On submit, the parent posts `whatsappOptIn: boolean` in the public order
creation payload. Server coerces and persists to `Order.whatsappOptIn`.

Same component mounts in the delivery checkout and the waitlist join form.

**STOP handling:** v1 does NOT parse STOP replies — the copy is in place
because reviewers expect it. v1.1 adds a simple STOP parser to
`events/inboundMessage.js` that flips all orders for that phone at that
restaurant to `whatsappOptIn: false`.

### 8.2 Owner Dashboard — WhatsApp Settings Page

**Route:** `/owner/settings/whatsapp` (added to `client/src/App.jsx` under `OwnerLayout`)
**File:** `client/src/pages/owner/WhatsAppSettings.jsx`

Sidebar nav entry under "Settings" group with an optional red badge when
`restaurant.whatsapp.unreadInboundCount > 0`.

**Page sections:**

1. **Page header** — title + one-line description
2. **Connection card** — state-dependent (Section 5.2 states)
3. **Templates card** — only if connected or broken; lists 9 canonical
   templates + approval status + rejection reasons; "Refresh from WhatsApp"
   button triggers `syncFromMeta`
4. **Inbox card** — only if connected; last 25 inbound `WhatsappEvent` rows
   grouped by phone, read-only, "Mark all read" button
5. **Owner alerts toggle** — always visible; bound to
   `restaurant.settings.whatsappOrderAlerts`

**Inbox UX copy:** "To reply, open WhatsApp Business on your phone —
customers messaged your connected number directly."

### 8.3 Controller endpoints

All mounted under `/api/v1/restaurants/:restaurantId/whatsapp/*`:

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/status` | requireOwnerOrManager | Sanitized `restaurant.whatsapp` (no token) |
| POST | `/connect` | requireOwner | Section 5.3 code exchange |
| POST | `/disconnect` | requireOwner | Section 5.5 |
| POST | `/templates/sync` | requireOwner | `syncFromMeta` |
| GET | `/inbox` | requireOwnerOrManager | Inbound event feed |
| POST | `/inbox/mark-read` | requireOwnerOrManager | Reset unread counter |

**Plan gating:** all routes use `requireActivePlan` +
`requirePlanFeature('digest')`.

### 8.4 Client API wrapper

`client/src/api/whatsapp.js` — thin axios wrapper. No Zustand store; the
WhatsApp page is the only consumer.

### 8.5 FB SDK loader

`client/src/lib/fbSdk.js` — idempotent, returns a cached promise, `cookie: false`.
Only loaded when the WhatsApp settings page mounts.

### 8.6 New env vars

**Client** (`client/.env.example`):
```
VITE_META_APP_ID=
VITE_META_ES_CONFIG_ID=
```

**Server** (`server/.env.example`):
```
META_APP_ID=
META_APP_SECRET=
META_WA_TOKEN=            # platform WABA system user token (fallback sender)
META_WA_PHONE_ID=         # platform WABA phone number ID
META_WA_VERIFY_TOKEN=     # webhook GET verification token
META_WA_PLATFORM_WABA_ID= # platform WABA ID (new, needed for webhook fan-out)
META_WA_BUSINESS_ID=970232526169267  # StoresA2Z
META_ES_CONFIG_ID=        # Embedded Signup config_id
META_SYSTEM_USER_ID=      # for assigned_users calls
META_SYSTEM_USER_TOKEN=   # for assigned_users calls
```

Removed: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`
(stale, never used).

### 8.7 Out of scope for v1

- No template editor UI
- No reply UI in the inbox
- No WhatsApp analytics dashboard
- No bulk messaging UI
- No customer unsubscribe UI in the PWA (checkbox + STOP copy is the v1 opt-out)
- No onboarding wizard integration (Settings page only)

## 9. Templates

### 9.1 Canonical catalog (9 templates)

All body-only (no headers/buttons/media), English, lowercase-with-underscores names.

**1. `order_preparing`** (UTILITY, customer)
> Hi {{1}}! Your order #{{2}} at {{3}} is being prepared.
> Estimated time: ~{{4}} min.
>
> Track live: {{5}}

Variables: `[customerName, orderNumber, restaurantName, etaMinutes, trackingLink]`

**2. `order_ready`** (UTILITY, customer)
> 🍽️ {{1}}, your order #{{2}} at {{3}} is ready!
> {{4}}

Variables: `[customerName, orderNumber, restaurantName, pickupOrDeliveryLine]`

**3. `review_nudge`** (UTILITY, customer)
> Thanks for dining with us at {{1}}! 🙏
> How was your experience? Share it in 30 seconds: {{2}}

Variables: `[restaurantName, reviewLink]`

**4. `daily_pulse_owner`** (UTILITY, owner)
> 📊 {{1}} — yesterday's pulse
>
> Revenue: ₹{{2}}
> Orders: {{3}} ({{4}})
> Top item: {{5}}
> Biggest issue: {{6}}
>
> See full report: {{7}}

Variables: `[restaurantName, revenue, orderCount, revenueDeltaVsPrevWeek, topItemName, biggestIssue, dashboardLink]`

**5. `prep_prediction_owner`** (UTILITY, owner)
> 🍳 {{1}} — prep forecast for today
>
> Morning rush (11–2): {{2}}
> Evening rush (6–10): {{3}}
>
> Full prep list: {{4}}

Variables: `[restaurantName, morningItems, eveningItems, dashboardLink]`

**6. `daily_stock_reminder`** (UTILITY, owner)
> Hi {{1}}, your daily stock register for {{2}} is pending.
>
> Log your closing stock to keep inventory accurate: {{3}}

Variables: `[ownerName, dateLabel, stockRegisterLink]`

**7. `peak_prep_alert`** (UTILITY, owner)
> ⏰ {{1}} — peak rush starts in about 1 hour
>
> Expected orders: {{2}}
> Items to pre-prep: {{3}}
>
> Details: {{4}}

Variables: `[restaurantName, expectedOrders, prepItems, dashboardLink]`

**8. `expiring_stock_offer`** (MARKETING, customer)
> {{1}} has a limited-time offer for you:
>
> {{2}} at {{3}}% off — today only.
>
> Order now: {{4}}
>
> Reply STOP to unsubscribe.

Variables: `[restaurantName, itemName, discountPercent, orderLink]`

**9. `waitlist_update`** (UTILITY, customer)
> 👋 {{1}}, you're next in line at {{2}}!
> Your table will be ready in about {{3}} minutes. Please come to the entrance.

Variables: `[customerName, restaurantName, etaMinutes]`

### 9.2 Template code format

`services/whatsapp/templates.js`:

```js
export const CANONICAL_TEMPLATES = [
  {
    canonicalName: 'order_preparing',
    category: 'UTILITY',
    language: 'en',
    audience: 'customer',
    variableCount: 5,
    variableNames: ['customerName', 'orderNumber', 'restaurantName', 'etaMinutes', 'trackingLink'],
    body: 'Hi {{1}}! Your order #{{2}} at {{3}} is being prepared.\nEstimated time: ~{{4}} min.\n\nTrack live: {{5}}',
  },
  // ... 8 more
];

export function buildComponents(template, variables) {
  if (variables.length !== template.variableCount) {
    throw new Error(`Template ${template.canonicalName} expects ${template.variableCount} variables, got ${variables.length}`);
  }
  return [
    {
      type: 'body',
      parameters: variables.map((v) => ({ type: 'text', text: String(v ?? '').slice(0, 1024) })),
    },
  ];
}

export function resolveTemplate(restaurant, canonicalName, source) {
  const canonical = CANONICAL_TEMPLATES.find((t) => t.canonicalName === canonicalName);
  if (!canonical) throw new Error(`Unknown canonical template: ${canonicalName}`);

  if (source === 'platform') {
    return { ...canonical, metaName: canonicalName };
  }

  const instance = restaurant?.whatsapp?.templates?.find(
    (t) => t.canonicalName === canonicalName && t.status === 'approved'
  );
  if (!instance) return null;  // caller falls back to platform

  return { ...canonical, metaName: instance.metaName, language: instance.language || canonical.language };
}
```

### 9.3 Platform WABA seeding (one-time, manual)

Log into `business.facebook.com/wa/manage`, select the RestroBomb WABA,
create all 9 templates via the UI by copy-pasting each body from Section 9.1.
Submit for approval. Wait 1–24h per template. Once all are approved, set
`META_WA_PLATFORM_WABA_ID` and ship.

Manual is faster than a script for a one-time 9-template setup and gives
inline rejection feedback.

### 9.4 Per-restaurant provisioning (automated)

Already outlined in Section 5.4. Key edge cases:

- **Already exists:** Meta returns 400 with `error_subcode = 2388023`. Catch,
  `GET` the existing template ID, record as `pending`.
- **Partial failure:** persist whatever succeeded, owner sees mixed status,
  "Refresh" button retries via `syncFromMeta`.
- **Rate limit:** unlikely with 9 templates, but retry with 5s backoff if hit.

### 9.5 Status sync

`syncFromMeta(restaurantId)`:

1. `GET /v22.0/{waba-id}/message_templates?fields=id,name,status,category,language,rejected_reason&limit=100`
2. Reconcile response with `CANONICAL_TEMPLATES` — for each canonical template,
   find the matching Meta row by name and update status
3. `$set` the full `whatsapp.templates` array

Called by: the `templates/sync` endpoint, the reconnect flow (`broken → connected`),
and optionally a v1.1 cron that polls `pending` templates older than 24h.

### 9.6 Template evolution rules

- **Don't edit canonical bodies in place** — Meta treats edits as new templates
  requiring re-approval
- To change a template: bump the canonical name (`order_ready_v2`), keep the old
  one in `CANONICAL_TEMPLATES` until all restaurants have the new one approved,
  update `resolveTemplate` to prefer the new name with fallback to the old

### 9.7 Out of scope for v1

- No template editor UI (code-defined only)
- No media/header/button components
- No multi-language
- No parametric variants per restaurant
- No automatic resubmission on rejection

## 10. App Review Submission Plan

### 10.1 Pre-submission checklist

| # | Item | Blocker? |
|---|---|---|
| 1 | Business verification (StoresA2Z) | ✅ Done |
| 2 | Tech Provider access verification | ✅ Done |
| 3 | `manage_app_solution` test call | ❌ Phase 0 |
| 4 | `business_management` test call | ❌ Phase 0 |
| 5 | `whatsapp_business_manage_events` test call | ❌ Phase 0 |
| 6 | Privacy Policy URL | ❌ Human |
| 7 | Terms of Service URL | ❌ Human |
| 8 | Data Deletion URL | ❌ Human |
| 9 | App icon ≥ 1024×1024 | ❌ Human |
| 10 | App category set | ❌ Human |
| 11 | Data Use Checkup completed | ❌ Human |
| 12 | App flipped to Live mode (currently Unpublished) | ❌ Human |
| 13 | Production URLs reachable | ❌ DevOps |
| 14 | Webhook endpoint publicly HTTPS-reachable | ✅ Done (tested on production server) |
| 15 | Embedded Signup config_id created | ❌ Human |
| 16 | Platform WABA has 9 templates approved | ⚠️ Blocks screencasts |
| 17 | Test restaurant with real WABA connected end-to-end | ⚠️ Blocks screencasts |
| 18 | 5 screencasts recorded | ❌ Phase 7b |
| 19 | Reviewer test credentials created | ❌ Phase 7a |

### 10.2 Phase 0 test-call script

**File:** `server/src/scripts/metaTestCalls.js`
**Input (from env, script-local — not added to `server/.env.example`):**
`META_APP_ID`, `META_APP_SECRET`, `META_WA_BUSINESS_ID`,
`META_WA_PLATFORM_WABA_ID` (reused), `META_WA_PHONE_ID` (reused),
`META_WA_TEST_ACCESS_TOKEN` (a temporary token with the 6 permissions, used
only to generate test counters for App Review, then discarded)
**Three calls:**

```
# business_management
GET /v22.0/{BUSINESS_ID}?fields=name,verification_status,owned_whatsapp_business_accounts

# whatsapp_business_manage_events
POST /v22.0/{WABA_ID}/subscribed_apps

# manage_app_solution (tries documented endpoint, falls back to assigned_users)
POST /v22.0/{BUSINESS_ID}/client_whatsapp_business_accounts
body: { waba_id, solution_id }
# Fallback:
POST /v22.0/{WABA_ID}/assigned_users
body: { user: {system_user_id}, tasks: ["MANAGE"] }
```

Pretty console output, one line per call with ✓/✗.

### 10.3 Screencast strategy

5 screencasts, each 30–90 seconds, MP4, <50MB, narrated or with on-screen
captions. Recorded on production (not staging/localhost) with a real test
restaurant + real test phone.

1. **`whatsapp_business_messaging` (60s)** — customer orders in PWA (with
   opt-in checkbox checked) → KDS marks preparing → WhatsApp arrives → mark
   ready → WhatsApp arrives → DevTools network tab showing the API call.
2. **`whatsapp_business_management` (75s)** — owner dashboard → Settings →
   WhatsApp → Connect button → FB.login popup → select business & phone →
   authorize → dashboard shows Connected → templates transition pending →
   approved.
3. **`whatsapp_business_manage_events` (45s)** — connected restaurant →
   customer replies from phone → inbox badge increments → open inbox → mark
   read → badge clears. Show server logs receiving webhook.
4. **`manage_app_solution` (45s)** — Connect flow → show server log executing
   `POST /{waba-id}/assigned_users` → Business Manager UI shows "Managed by
   RestroBomb".
5. **`business_management` (30s)** — Connect flow → show server log reading
   business profile → dashboard pre-fills legal name and address.

`public_profile` needs only the agreement (no screencast).

### 10.4 Description template

Each permission's description field uses this format:

```
RestroBomb is a restaurant operations SaaS for Indian cafes and restaurants.
As a Meta Tech Provider, we use {permission_name} to {specific_api_calls_and_purpose}.

Exact API endpoints called:
- {endpoint 1}
- {endpoint 2}

End-user flow:
1. {specific user-visible step}
2. {specific user-visible step}

Data usage: {what data, where stored, how long, who sees}
Compliance: {opt-in story}
```

Full descriptions are drafted inline per permission as part of Phase 8.

### 10.5 Reviewer test credentials

1. **Test restaurant account** — `meta-reviewer@restrobomb.com`, seeded with:
   - Plan: `growth`, `isActive: true`
   - 5 fake orders in the KDS
   - Pre-connected test WABA
   - All 9 templates pre-approved on that WABA

2. **Test customer phone** — shared team phone or VoIP number with WhatsApp

3. **Reviewer instructions doc** — login credentials + 5-step walkthrough

### 10.6 Rejection mitigation

Most likely rejection reasons + pre-emptive fixes:

1. **Opt-in not visible in screencast** → make checkbox prominent, narrate it
2. **`expiring_stock_offer` too promotional** → tone down to "Hi {{1}}, {{2}}
   at {{3}}% off today at {{4}}." without "limited-time" language
3. **Description mentions features not in screencast** → descriptions reference
   only what the screencast visually shows
4. **Login credentials broken** → pre-test 24h before submission
5. **Webhook unreachable** → monitor during review window

### 10.7 Post-approval

- App goes to Live mode
- Advanced Access granted on all 6 permissions
- "Unpublished" label removed
- Feature flag flipped on
- Real restaurants can complete Embedded Signup
- Shim (`server/src/services/whatsapp.service.js`) removed in Phase 9

## 11. Phasing + Rollout

### 11.1 Phase map

```
Phase 0 — Unblock App Review testing counters       0.5d  [critical path]
  ships: metaTestCalls.js + pre-submit checklist items

Phase 1 — Data model + encryption groundwork         0.5d  [critical path]
  ships: schema + model + env vars (no behavior change)

Phase 2 — Module skeleton + PWA opt-in + platform templates
  2a: services/whatsapp skeleton                     1d    [critical path]
  2b: PWA checkout opt-in checkbox                   0.5d  [parallel]
  2c: Platform WABA template seeding (manual)        1-2d async [parallel, human]

Phase 3 — Sender refactor + call-site migration      1d    [critical path]
  depends: Phase 2c templates approved

Phase 4 — Embedded Signup flow                       2d    [critical path]
  ships: FB SDK, connect/disconnect, provisioning, WhatsAppSettings.jsx

Phase 5 — Webhook ingest pipeline                    1.5d  [critical path]
  ships: handle + 4 event handlers + health.js

Phase 6 — Dashboard UX polish                        1d    [critical path]
  ships: Templates card, Inbox card, broken banner, master toggle wiring

Phase 7 — Reviewer seed + screencasts
  7a: Seed script for reviewer test restaurant      0.5d  [critical path]
  7b: Record 5 screencasts                          1d    [parallel, human]

Phase 8 — App Review submission                      0.5d  [critical path]
  then: wait 5-10 business days for Meta review

Phase 9 — Post-approval cleanup                      0.5d
  ships: remove shim, flip to Live, announce
```

**Critical path:** Phase 0 → 1 → 2a → 3 → 4 → 5 → 6 → 7a → 8 → [Meta review] → 9
**Total engineering:** ~9 days
**Total wall-clock:** ~19 days (includes Meta review)

### 11.2 Parallelization opportunities

- Phase 0 code + human business-profile work run simultaneously
- Phase 2a (sender module) parallelizes with Phase 2b (PWA checkbox) —
  different codebases
- Phase 2c (platform template seeding) is async human work — kick off Day 1
- Phase 4 code + Facebook Login for Business Settings config happen in
  parallel
- Phase 7b screencasts can be recorded while Phase 7a seed runs

Effective wall-clock with parallelization: ~15 days.

### 11.3 PR boundaries (one per phase)

| Phase | PR title |
|---|---|
| 0 | `feat(whatsapp): add Meta test-call script for App Review` |
| 1 | `feat(whatsapp): add schema + WhatsappEvent model` |
| 2a | `feat(whatsapp): add services/whatsapp skeleton + credentials + templates catalog` |
| 2b | `feat(pwa): add WhatsApp opt-in checkbox to checkout` |
| 3 | `refactor(whatsapp): migrate all call sites to sender.sendTemplate` |
| 4 | `feat(whatsapp): add Embedded Signup flow + settings page` |
| 5 | `feat(whatsapp): add webhook ingest pipeline + event handlers` |
| 6 | `feat(whatsapp): add Templates card, Inbox card, broken banner` |
| 7a | `feat(whatsapp): seed script for reviewer test restaurant` |
| 7b | (no code — screencast recording) |
| 8 | (no code — App Review submission) |
| 9 | `chore(whatsapp): remove backward-compat shim post-review` |

### 11.4 Risk register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Platform templates rejected in Phase 2c | Medium | High | Submit Day 1 of Phase 0. Re-word + resubmit within buffer. |
| Meta review >10 business days | Low | Medium | Submit early. Build v2 during wait. |
| Embedded Signup `config_id` not created | Medium | High | Create during Phase 0, not Phase 4. |
| Facebook Login for Business settings misconfigured | High | High | Phase 0 checklist item with screenshots. |
| Test WABA phone can't receive messages | Low | High | Use real VoIP/spare phone. Verify in Phase 0. |
| `manage_app_solution` test call 400s | Medium | Medium | Script has two fallback endpoints. |
| `expiring_stock_offer` rejected as promotional | Medium | Low | Pre-tone-down body. |
| Token expires in production post-Phase 9 | Guaranteed | Low | `health.js` handles via fallback + email + reconnect. |
| Owner confuses Disconnect with Delete | Low | Medium | Confirmation modal with explicit copy. |

### 11.5 Definition of done per phase

1. Code merged to main, CI green
2. Deployed to staging
3. Manual smoke test against sandbox restaurant
4. `docs/whatsapp-meta-setup.md` updated with any new manual steps
5. No console warnings, no unhandled throws, no unlinked TODOs

**Phase 3 additionally:** grep for old function names returns only the shim file

**Phase 5 additionally:**
- Raw webhook payload captured from a real Meta event via production server logs
- Idempotency verified: same wamid delivered twice → exactly one
  `Order.whatsappStatus` transition

### 11.6 Customer-visible rollout

- **End of Phase 3:** existing behavior unchanged, migration is invisible
- **End of Phase 4:** "WhatsApp" entry appears in Settings for Growth+ plans,
  but route is behind a `whatsappTechProviderEnabled` superadmin flag (off)
- **End of Phase 5:** same hidden state, webhook endpoint live and receiving
- **End of Phase 6:** UI complete, still feature-flagged off
- **End of Phase 8 + Meta approval:** flag flipped on, UI visible, restaurants
  can connect
- **Phase 9:** shim removal, announcement to existing customers

### 11.7 Out of scope for v1

- No incremental rollout per restaurant — all Growth+ see it at once
- No A/B test on the opt-in checkbox — default-checked for everyone
- No rollback plan beyond feature-flag-off

## 12. Appendix

### 12.1 Files to be created

- `server/src/services/whatsapp/index.js`
- `server/src/services/whatsapp/credentials.js`
- `server/src/services/whatsapp/sender.js`
- `server/src/services/whatsapp/embeddedSignup.js`
- `server/src/services/whatsapp/templates.js`
- `server/src/services/whatsapp/webhook.js`
- `server/src/services/whatsapp/optIn.js`
- `server/src/services/whatsapp/health.js`
- `server/src/services/whatsapp/events/messageStatus.js`
- `server/src/services/whatsapp/events/inboundMessage.js`
- `server/src/services/whatsapp/events/templateStatus.js`
- `server/src/services/whatsapp/events/accountAlert.js`
- `server/src/models/WhatsappEvent.js`
- `server/src/controllers/whatsapp.controller.js`
- `server/src/routes/whatsapp.routes.js`
- `server/src/scripts/metaTestCalls.js`
- `server/src/scripts/seedMetaReviewer.js`
- `client/src/pages/owner/WhatsAppSettings.jsx`
- `client/src/lib/fbSdk.js`
- `client/src/api/whatsapp.js`
- `customer-pwa/src/components/CheckoutWhatsappOptIn.jsx`
- `docs/whatsapp-meta-setup.md`

### 12.2 Files to be modified

- `server/src/models/Restaurant.js` — add `whatsapp` subdoc
- `server/src/models/Order.js` — add opt-in + status fields
- `server/src/services/whatsapp.service.js` — convert to deprecation shim
- `server/src/app.js` — replace webhook POST handler
- `server/src/controllers/order.controller.js` — 2 call sites
- `server/src/services/cron.service.js` — 4 call sites
- `server/src/controllers/inventoryAlert.controller.js` — 2 call sites
- `server/src/services/peakPrepAlert.service.js` — 1 call site
- `server/src/controllers/waitlist.controller.js` — 1 call site
- `server/.env.example` — add Meta env vars, remove Twilio
- `client/src/App.jsx` — add WhatsApp settings route
- `client/.env.example` — add `VITE_META_APP_ID`, `VITE_META_ES_CONFIG_ID`
- `customer-pwa/src/...` — mount opt-in checkbox in checkout + delivery + waitlist forms

### 12.3 Files to be deleted (Phase 9)

- `server/src/services/whatsapp.service.js` — shim removal

### 12.4 External dependencies

- Meta Graph API v22.0 (existing)
- Facebook JavaScript SDK (loaded lazily in dashboard)
- Existing `encryptSecret` / `decryptSecret` from `server/src/services/payment.service.js`
- Existing `sendEmail` from `server/src/services/email.service.js`

### 12.5 New env vars summary

| Var | Where | Required? | Purpose |
|---|---|---|---|
| `META_APP_ID` | server | yes | App ID for code exchange |
| `META_APP_SECRET` | server | yes | App secret for code exchange + webhook signature |
| `META_WA_TOKEN` | server | yes | Platform WABA token (fallback sender) |
| `META_WA_PHONE_ID` | server | yes | Platform WABA phone number ID |
| `META_WA_VERIFY_TOKEN` | server | yes | Webhook GET verification |
| `META_WA_PLATFORM_WABA_ID` | server | yes | Platform WABA ID for webhook fan-out |
| `META_WA_BUSINESS_ID` | server | yes | `970232526169267` (StoresA2Z) |
| `META_ES_CONFIG_ID` | server | yes | Embedded Signup config_id |
| `META_SYSTEM_USER_ID` | server | yes | For `assigned_users` calls |
| `META_SYSTEM_USER_TOKEN` | server | yes | For `assigned_users` calls |
| `VITE_META_APP_ID` | client | yes | FB.init in SDK loader |
| `VITE_META_ES_CONFIG_ID` | client | yes | `FB.login` parameter |

### 12.6 Removed env vars

| Var | Reason |
|---|---|
| `TWILIO_ACCOUNT_SID` | Stale, never used — we're on Meta Cloud API |
| `TWILIO_AUTH_TOKEN` | Same |
| `TWILIO_WHATSAPP_FROM` | Same |
