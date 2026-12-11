# Kiosk Post-Order Engagement — Design Spec

**Date:** 2026-07-25
**Status:** Draft (approved in conversation)
**Depends on:** kiosk token screen (`TokenScreen`, `KioskApp`), loyalty (`settings.loyalty`), WhatsApp order alerts (`settings.whatsappOrderAlerts`), the Marketing Kit opt-in (`recordScan` → `WhatsappOptIn`).

## Problem

After ordering, the kiosk shows only a token number. The platform already has the pieces for a
retention loop — loyalty points, transactional WhatsApp "order ready" alerts, and the Marketing
Kit's WhatsApp opt-in + win-back broadcasts — but none surface at the kiosk. Sub-project ④:
a **post-order engagement card** on the kiosk token screen that closes this loop.

## What already exists (reused — no new backend logic)

- **Loyalty:** `settings.loyalty.enabled` + `settings.loyalty.earnPointsPer100`, gated by
  `hasPlanFeature('loyaltyProgram')`. Points are credited on settle (`loyalty.service.creditLoyaltyPoints`,
  `floor(amount/100 * earnPointsPer100)`) — so the kiosk shows a **preview**, not a credited total.
- **WhatsApp "order ready":** fires automatically on the `ready` transition when
  `settings.whatsappOrderAlerts === true` AND `order.customerPhone` is set
  (`order.controller.js` → `sendOrderWhatsApp(..., 'ready', ...)`). The kiosk only needs to
  *tell the customer* it's coming.
- **Marketing Kit opt-in:** `POST /public/restaurants/:id/marketing/scan`
  (`recordScan({ phone, name, whatsappOptIn, surface })` → `upsertMarketingCustomer` →
  `WhatsappOptIn { status: 'in', source: 'marketing_kit' }`), gated by `hasPlanFeature('marketingKit')`.
  Opted-in phones receive owner broadcasts + automatic win-back (`marketingCampaign.service`).
- Kiosk: `KioskApp` holds `customer.phone` (captured in `DetailsScreen`), `placedOrder.total`,
  and reads `useKioskConfig`; `TokenScreen` renders the post-order screen.

## Components

### 1. Kiosk config exposes three flags (server)
`getKioskConfig` (`public.controller.js`) adds to **both** return branches:
```js
loyaltyEnabled: hasPlanFeature(r, 'loyaltyProgram') && r.settings?.loyalty?.enabled === true,
loyaltyEarnPer100: r.settings?.loyalty?.earnPointsPer100 ?? 0,
whatsappAlertsEnabled: r.settings?.whatsappOrderAlerts === true,
marketingOptInEnabled: hasPlanFeature(r, 'marketingKit'),
```
(The `.select(...)` must include `settings.loyalty`, `settings.whatsappOrderAlerts`. `plan` is already selected.)

### 2. Client helpers
- `recordMarketingScan(restaurantId, { phone, name, whatsappOptIn, surface })`
  (`customer-pwa/src/api.js`, new) → POST `/public/restaurants/:id/marketing/scan`, fire-and-forget-ish
  (returns the promise; caller ignores failures).
- `loyaltyPreview(total, per100)` (`customer-pwa/src/kiosk/kioskMode.js`, pure) →
  `Math.floor((Number(total) || 0) / 100 * (Number(per100) || 0))`.

### 3. Engagement card on `TokenScreen`
`TokenScreen` accepts new optional props: `pointsPreview` (number|0), `whatsappPhone` (string|''),
`optInAvailable` (bool), `optInDone` (bool), `onOptIn`. Below the token + pay state, render an
**engagement card** (only if at least one part applies):
- **Loyalty:** when `pointsPreview > 0` → "You'll earn ~{pointsPreview} points on this order ⭐".
- **WhatsApp ready:** when `whatsappPhone` → "We'll WhatsApp you at {masked phone} when it's ready."
  (mask to last 4, e.g. `••• ••• 1234`.)
- **Offers opt-in:** when `optInAvailable && !optInDone` → a **"Join WhatsApp for offers"** button →
  `onOptIn()`; when `optInDone` → "You're in — we'll send you offers ✓". Inline SVG, no emoji in code
  (the ⭐/✓ above are illustrative — use inline SVG icons).

### 4. `KioskApp` wiring
Compute and pass to `TokenScreen`:
- `pointsPreview = config?.loyaltyEnabled ? loyaltyPreview(placedOrder?.total, config?.loyaltyEarnPer100) : 0`.
- `whatsappPhone = (config?.whatsappAlertsEnabled && customer?.phone) ? customer.phone : ''`.
- `optInAvailable = Boolean(config?.marketingOptInEnabled && customer?.phone)`.
- `onOptIn` → `recordMarketingScan(restaurantId, { phone: customer.phone, name: customer.name, whatsappOptIn: true, surface: 'kiosk' })` then set `optInDone` (a KioskApp state flag; reset on `resetToAttract`).

## Data flow

```
Order placed → token stage
  config flags + customer.phone + placedOrder.total drive the engagement card:
    loyaltyEnabled       → "earn ~N points" (preview = floor(total/100 * rate))
    whatsappAlertsEnabled → "we'll WhatsApp you at •••1234" (the ready ping already fires)
    marketingOptInEnabled → [Join WhatsApp for offers] → recordScan(whatsappOptIn:true, surface:'kiosk')
                                                        → WhatsappOptIn 'in' → win-back/offer broadcasts
```

## Error handling

- No captured phone → WhatsApp-ready line + opt-in are hidden (nothing to send to). Loyalty preview
  still shows (it's amount-based).
- Any flag off → that part hidden; card hidden entirely when all parts are off.
- `recordMarketingScan` failure → keep the button in a soft error state ("Couldn't opt in, try
  again") but never block the token screen; opt-in is best-effort.
- Double-tap opt-in → `optInDone` guards a second call; the server upsert is idempotent anyway.

## Testing

- **Server (vitest+supertest):** `getKioskConfig` exposes `loyaltyEnabled`, `loyaltyEarnPer100`,
  `whatsappAlertsEnabled`, `marketingOptInEnabled` reflecting plan + settings.
- **Customer-pwa (vitest, node 22):**
  - `loyaltyPreview(250, 5) === 12` (floor(250/100*5)); `loyaltyPreview(0, 5) === 0`.
  - `TokenScreen` renders each engagement part per prop and none when all off; the opt-in button
    fires `onOptIn` and shows the done state when `optInDone`.
  - `recordMarketingScan` posts to the marketing/scan path with `whatsappOptIn:true, surface:'kiosk'`
    (mock api).
  - `KioskApp` wiring verified by parse-check + the kiosk suite (extend the api mock with
    `recordMarketingScan`).

## Out of scope (future)

- Crediting/displaying *actual* loyalty points at order time (they credit on settle; we preview).
- A full loyalty balance / rewards view in the kiosk.
- Web-push marketing opt-in (this uses WhatsApp opt-in only).
- Editing the opt-in later / unsubscribe UI (owner-side + WhatsApp "stop" handle that).
