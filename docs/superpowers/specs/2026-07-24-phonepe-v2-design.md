# PhonePe Standard Checkout v2 — Multi-Surface Design Spec

**Date:** 2026-07-24
**Status:** Draft (design approved in conversation)
**Depends on:** the existing payment gateway abstraction (`server/src/services/payment.service.js`), the customer PWA payment flow (`usePaymentGateway`, `createPaymentOrder`, `verifyPayment`), the kiosk `SelfPayQr` screen, and the self-order-wallet online-pay path (`selfOrderQr.paymentMode`).

## Problem

Our PhonePe integration is built on PhonePe's **deprecated salt-key "Hermes" API**
(`/apis/hermes` + `/pg/v1/pay` + `X-VERIFY` SHA256(base64+path+saltKey) checksum). PhonePe
has migrated all merchants to **Standard Checkout v2**, which is a different protocol:

- **OAuth** client-credentials tokens (`client_id`/`client_secret`/`client_version`), not a
  static salt key. Auth header is `O-Bearer <token>`, not `X-VERIFY`.
- **Redirect-based** checkout: Create Payment returns a `redirectUrl` to a hosted page; there
  is no signature to verify client-side. Confirmation is via the Order Status API and/or an
  S2S webhook.

New merchants are issued only `client_id`/`client_secret` — the salt-key flow will not work
for them. This spec migrates PhonePe to v2 and defines how the redirect-based flow is consumed
on each of our surfaces — critically the **kiosk**, where redirecting the shared tablet is not
viable.

## What already exists (reused / replaced)

- **Gateway registry (strategy pattern)** — `registerGateway(name, handler)` in
  `payment.service.js`; each handler implements `createOrder(config, {...})` and
  `verifyPayment(config, {...})`. Razorpay/Cashfree/Paytm handlers stay untouched; the
  **`phonepe` handler is rewritten**.
- **Config** — `Restaurant.paymentConfig.phonepe` (currently `merchantId`, `saltKeyEncrypted`,
  `saltIndex`) — **replaced** with v2 fields. `encryptSecret`/`decryptSecret` from
  `utils/encryption.js` (AES-256-GCM, `PAYMENT_ENCRYPTION_KEY`).
- **Owner UI** — `client/src/pages/owner/settings/sections/PaymentSection.jsx` has a PhonePe
  option with merchantId/saltKey/saltIndex inputs — **fields updated to v2**.
- **Customer PWA** — `usePaymentGateway` + `createPaymentOrder(restaurantId, {...})` +
  `verifyPayment(...)` in `customer-pwa/src/api.js`; the counter/self-order online-pay branch
  in `CustomerSessionLayout` (from the self-order-wallet feature).
- **Kiosk** — `customer-pwa/src/kiosk/screens/SelfPayQr.jsx` renders a **placeholder** QR and
  polls `getOrderStatus`; `KioskApp` drives self-pay. This spec makes the QR real.
- **Order model** — `Order.payment` already carries `method` (enum includes `phonepe`),
  `status` (`pending|created|paid|failed|refunded`), `gatewayOrderId`, `gatewayPaymentId`,
  `paidAt`, `failureReason`, `attempts`.

## Approved decisions (from brainstorming)

1. **Replace** the salt-key implementation with v2 — no legacy fallback (no live merchant is on
   salt-key creds today).
2. **Status-API-first** confirmation on every surface; the **S2S webhook is a separate
   fast-follow** (its own spec/plan), not in this scope.
3. **QR = the hosted-checkout `redirectUrl`, QR-encoded** — not a native UPI-intent QR mode.

## PhonePe v2 API reference (the exact contract we build to)

**Auth token** — cache per restaurant until ~60s before `expires_at`.
- Sandbox: `POST https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token`
- Prod: `POST https://api.phonepe.com/apis/identity-manager/v1/oauth/token`
- Header: `Content-Type: application/x-www-form-urlencoded`
- Body: `client_id`, `client_secret`, `client_version`, `grant_type=client_credentials`
- Response: `{ access_token, encrypted_access_token, token_type: "O-Bearer", issued_at, expires_at }` (epoch seconds)

**Create payment**
- Sandbox: `POST .../pg-sandbox/checkout/v2/pay` · Prod: `POST https://api.phonepe.com/apis/pg/checkout/v2/pay`
- Header: `Authorization: O-Bearer <token>`, `Content-Type: application/json`
- Body: `{ merchantOrderId (≤63 chars, [A-Za-z0-9-_]), amount (paise, ≥100), expireAfter? (300–3600s), paymentFlow: { type: "PG_CHECKOUT", merchantUrls: { redirectUrl } }, metaInfo? }`
- Response: `{ orderId, state: "PENDING", expireAt, redirectUrl }`

**Order status**
- Sandbox: `GET .../pg-sandbox/checkout/v2/order/{merchantOrderId}/status` · Prod: `GET https://api.phonepe.com/apis/pg/checkout/v2/order/{merchantOrderId}/status`
- Header: `Authorization: O-Bearer <token>`
- Response: `{ orderId, state: "COMPLETED"|"FAILED"|"PENDING", amount, paymentDetails: [{ transactionId, paymentMode, state, amount, timestamp }] }`

## Architecture: shared core → per-surface presentation

```
                         ┌──────────────────────────────────────────┐
                         │  payment.service.js  (server, shared)     │
                         │  • phonePeToken(restaurantId) [cached]    │
                         │  • phonepe.createOrder → redirectUrl      │
                         │  • phonepe.verifyPayment → state (status) │
                         └──────────────────────────────────────────┘
                                   ▲                    ▲
             createPaymentOrder ───┘                    └─── verifyPaymentSignature / status
                                   │                    │
        ┌──────────────────────────┴───┐   ┌────────────┴───────────────────────────┐
        │  Kiosk / Counter (shared)     │   │  PWA · self-order QR (customer's phone) │
        │  show redirectUrl as QR       │   │  redirect browser → redirectUrl         │
        │  poll order-status every ~3s  │   │  → /payment/callback → status reconcile │
        │  COMPLETED → token; timeout → │   │  → wallet flips to PAID                 │
        │  pay-at-counter               │   │                                         │
        └───────────────────────────────┘   └─────────────────────────────────────────┘
```

The **server core is identical** for every surface. Only the **client presentation** of the
`redirectUrl` differs: QR + poll on the shared tablet, browser redirect on the personal phone.

## Components

### 1. OAuth token module (`server/src/services/phonepeToken.js`, new)
- `getPhonePeToken(restaurantId, config)` → returns a valid `access_token`.
- In-memory cache `Map<restaurantId, { token, expiresAt }>`; refresh when `now >= expiresAt - 60s`.
- On refresh: POST the OAuth endpoint (env-selected sandbox/prod), store `{ token: access_token, expiresAt: expires_at }`.
- Pure-ish: the HTTP call is injectable for tests (accept a `fetchImpl` param defaulting to global `fetch`).

### 2. Rewritten `phonepe` gateway handler (`payment.service.js`)
- `createOrder(config, { amount, currency, receipt })`:
  - token = `getPhonePeToken`; POST `/checkout/v2/pay` with `merchantOrderId: receipt`,
    `amount`, `paymentFlow: { type: 'PG_CHECKOUT', merchantUrls: { redirectUrl: <PWA>/payment/callback?order=<receipt> } }`.
  - returns `{ gatewayOrderId: receipt, amount, currency, gatewayPublicKey: config.clientId, redirectUrl: data.redirectUrl }`.
- `verifyPayment(config, { gatewayOrderId })` — **async** now: token → GET `/checkout/v2/order/{gatewayOrderId}/status` → returns `{ ok: state === 'COMPLETED', state, raw }`.
  - (The registry's `verifyPaymentSignature` already `await`s the handler — Razorpay's is sync-returning-boolean; PhonePe returns an object. Normalize: callers treat truthy `.ok`/boolean uniformly — see §Integration.)
- URL base selected by `NODE_ENV` (prod vs pre-prod).

### 3. Config schema + owner UI
- `Restaurant.paymentConfig.phonepe` → `{ clientId: String, clientSecretEncrypted: String, clientVersion: String }` (drop `merchantId/saltKeyEncrypted/saltIndex`).
- `restaurant.controller.js` save path: encrypt `clientSecret` via `encryptSecret`; expose `clientSecretSet: boolean` + `clientId` + `clientVersion` in the read path (never the secret).
- `getPublicPaymentConfig`: `phonepe` public key = `pc.phonepe?.clientId` (used only as a non-secret identifier; PhonePe v2 needs no client-side key).
- `PaymentSection.jsx`: PhonePe fields → Client ID, Client Secret (write-only, shows "set"), Client Version.

### 4. Kiosk / counter presentation (`SelfPayQr.jsx` + `KioskApp`)
- `SelfPayQr({ order, redirectUrl, onPaid, onFallback })`: render `redirectUrl` as a real QR
  (use `qrcode` — the PWA already depends on a QR lib; confirm and reuse). Poll `getOrderStatus`
  (or a dedicated payment-status endpoint) every ~3s; on `paid`/`COMPLETED` call `onPaid`; on
  timeout (existing `SELF_PAY_TIMEOUT_SECONDS`) call `onFallback` (→ pay at counter).
- `KioskApp` self-pay path: on place-order, call create-payment, pass `redirectUrl` to `SelfPayQr`.

### 5. PWA redirect + callback (`customer-pwa`)
- The existing counter/self-order online branch (`CustomerSessionLayout`) already calls
  `createPaymentOrder` → gets `redirectUrl`; for PhonePe, **redirect** `window.location = redirectUrl`
  instead of opening a JS popup (Razorpay path unchanged).
- New route `/payment/callback` (customer-pwa) — reads `order` from query, calls a server
  status-reconcile endpoint, then routes to the order/token view and flips the wallet entry to
  PAID (via `selfOrderWallet.updateOrderStatus`). On `FAILED`/timeout, shows retry / pay-at-counter.

### 6. Server status-reconcile endpoint
- The existing `verifyPayment` controller path stamps `order.payment.status = 'paid'` when the
  gateway confirms. For PhonePe, verification = the status API (§2). Add/extend a public endpoint
  the callback + kiosk poll hit: `POST /public/restaurants/:rid/orders/:orderId/payment/status`
  → runs `verifyPaymentSignature` (status API) → if COMPLETED, stamps `payment.status='paid'`,
  `paymentMethod='online'`, `paidAt`, emits the usual order events → returns `{ status }`.
  Idempotent (re-confirming a paid order is a no-op).

## Data flow (kiosk, the hard case)

```
Kiosk: customer taps Pay now
  → POST create-payment (server) → phonepe.createOrder → { redirectUrl }
  → SelfPayQr renders redirectUrl as QR
Customer scans QR with their phone → PhonePe hosted page → pays in their UPI app
Meanwhile kiosk polls: POST .../orders/:id/payment/status
  → verifyPaymentSignature → GET /checkout/v2/order/{receipt}/status
  → COMPLETED → order.payment.status='paid' → returns { status:'paid' }
Kiosk sees paid → advances to TokenScreen
  (timeout with no COMPLETED → onFallback → pay-at-counter, order stays unpaid)
```

## Error handling

- **Token fetch failure** → `createOrder`/`verifyPayment` throw; controller returns 502
  `{ error: 'Payment gateway unavailable' }`; kiosk/PWA fall back to pay-at-counter.
- **Create-payment error** (`BAD_REQUEST` etc.) → surface a generic "couldn't start payment";
  order is not placed as paid.
- **Status still PENDING** at poll → keep polling until timeout; never mark paid on non-COMPLETED.
- **Status FAILED** → mark `order.payment.status='failed'`, `failureReason`; offer retry / counter.
- **Missing/duplicate confirm** → the reconcile endpoint is idempotent; a second COMPLETED is a no-op.
- **Config missing v2 creds** → treated as "online payments not configured"; only pay-at-counter offered.

## Testing

- **Server (vitest):**
  - `phonepeToken`: caches a token; refreshes when within 60s of `expires_at`; re-fetches after
    expiry (inject a fake `fetchImpl` + a passed-in `now`).
  - `phonepe.createOrder`: builds the v2 body (merchantOrderId=receipt, amount paise,
    PG_CHECKOUT, redirectUrl), sends `O-Bearer`, returns `redirectUrl` (mock fetch).
  - `phonepe.verifyPayment`: maps status `COMPLETED→ok:true`, `FAILED/PENDING→ok:false` (mock fetch).
  - Config save: `clientSecret` stored encrypted, read path returns `clientSecretSet:true`, never the secret.
  - Reconcile endpoint: COMPLETED → stamps `payment.status='paid'` + idempotent on re-call
    (mongodb-memory-server; gateway mocked).
- **Customer-pwa (vitest, node 22):**
  - `SelfPayQr` renders a QR for a given `redirectUrl` and calls `onPaid` when the poll returns paid
    (mock the status fetch + fake timers).
  - PWA callback helper: given a COMPLETED reconcile, flips the wallet entry to PAID.
- **Client (vitest):** `PaymentSection` renders v2 PhonePe fields (Client ID / Secret / Version)
  and submits `clientId/clientSecret/clientVersion`.
- **Live:** real sandbox round-trip (token → pay → scan → status) is a manual verification —
  a real gateway cannot be unit-tested.

## Out of scope (separate specs / future)

- **S2S webhook** (`checkout.order.completed/failed`, `Authorization: SHA256(username:password)`,
  raw-body route, dedup) — fast-follow after this ships.
- **Refunds** (`/payment/v2/refund` + refund status/webhook events).
- **Native UPI-intent QR mode** (vs QR-encoding the hosted `redirectUrl`).
- **Migrating other gateways** (Razorpay/Cashfree/Paytm) — untouched.
- **Data migration of existing salt-key phonepe configs** — none exist live; owners re-enter v2 creds.
