# Cafe Mode — Full Implementation Plan

## Overview

Transform RestroBomb to fully support cafes with counter-order mode, takeaway toggle, AI-powered upselling, and segment-aware UX. Three phases, each independently shippable.

---

## Phase 1: Core Cafe Infrastructure

### 1.1 — Let Owners Set Their Own Segment (Onboarding + Settings)

**Problem:** `restaurant.segment` exists in the DB but only superadmin can set it. Owners have no way to declare "I'm a cafe."

**Changes:**

**`client/src/pages/owner/OnboardingWizard.jsx`** — Step 0 (Restaurant details)
- Add a "What type of place are you?" selector at the TOP of the form (before restaurant name)
- Options: Cafe, Restaurant, Bar + Restaurant, Restaurant + Hotel, Bar + Restaurant + Hotel, Other
- Save as `segment` in the PATCH `/restaurants/me` payload
- Pre-select from `restaurant.segment` if already set

**`server/src/controllers/restaurant.controller.js`** — `updateRestaurant`
- Allow `segment` in the allowed fields list for owner PATCH `/restaurants/me`
- Validate against the existing enum

**`client/src/pages/owner/SettingsPage.jsx`** (or wherever general settings live)
- Add segment selector so owners can change it after onboarding too

---

### 1.2 — Counter-Order Mode (Single QR, No Table Numbers)

**Problem:** Cafes don't have numbered tables. Current flow requires `Table.tableNumber` and per-table QR codes.

**Concept:** When `segment === 'cafe'`, allow a special **"Counter" table type**. One QR code at the counter/entrance. Customer scans → orders → gets a token number (the `orderNumber`) → picks up when ready. No table assignment, no session ownership complexity.

**Changes:**

**`server/src/models/Table.js`**
- Add `tableType: 'counter'` to the enum: `['dine_in', 'room', 'counter']`
- Make `tableNumber` not required when `tableType === 'counter'` (use a pre-save hook: if counter, auto-assign tableNumber = 0 or next available)
- Add `label` default: `'Counter Pickup'` for counter tables

**`server/src/controllers/public.controller.js`** — `resolveTable`
- When resolved table has `tableType === 'counter'`, include `isCounter: true` in the response
- Skip `requireTableOccupancy` check for counter tables

**`server/src/controllers/public.controller.js`** — `startTableSession`
- For counter tables: do NOT create a persistent `TableSession`. Instead, return a **transient session marker** `{ started: true, sessionId: null, isCounter: true }`
- Counter orders don't need session ownership (no ownerToken, no recovery flow)

**`server/src/controllers/order.controller.js`** — `createOrder`
- Allow `sessionId: null` when the resolved table is `tableType === 'counter'`
- For counter orders: set `orderType: 'counter'` (new enum value) OR reuse `'dine_in'` with a `isCounter: true` flag on the order
- **Decision: Add `'counter'` to Order.orderType enum** — cleaner for analytics and KDS filtering

**`server/src/models/Order.js`**
- Add `'counter'` to `orderType` enum: `['dine_in', 'delivery', 'counter']`

**`customer-pwa/src/layouts/CustomerSessionLayout.jsx`**
- After `resolveTable`, if `isCounter === true`:
  - Skip table-occupied logic entirely
  - Skip session ownership (no ownerToken storage)
  - Set `orderType = 'counter'`
  - Show simplified onboarding: just name (optional) + phone → straight to menu
  - After order placed: show **token number** (= `orderNumber`) prominently with "Pick up at counter when ready"
  - Skip bill-request flow, skip session close listener

**`customer-pwa/src/components/menu/OrderConfirmation.jsx`**
- For counter orders: show a BIG token number card instead of the table-service timeline
- Timeline becomes: `received` → `preparing` → `ready` (no `served` step)
- "Ready" triggers push notification: "Your order is ready! Pick up at counter."

**`client/src/pages/owner/OnboardingWizard.jsx`** — Step 1 (Tables)
- If `segment === 'cafe'`, change the step title to "Ordering Points"
- Show two options:
  - "Counter QR" — creates one counter-type table with a single QR
  - "Spot QRs" — creates numbered spots (like tables but labeled "Spot 1, Spot 2...")
  - Can have both (counter + spots)
- Terminology: "Table" → "Spot" throughout when segment is cafe

**`client/src/pages/kitchen/KitchenDisplay.jsx`**
- Counter orders show as: `#ORD-0042 · Counter · 1x Cappuccino, 1x Muffin`
- Add a filter tab: All | Dine-in | Counter | Delivery

---

### 1.3 — Takeaway Toggle

**Problem:** Many cafe orders are takeaway/parcel. Currently no way to mark this at order time.

**Changes:**

**`server/src/models/Order.js`**
- Add `'takeaway'` to `orderType` enum: `['dine_in', 'delivery', 'counter', 'takeaway']`
- OR: Add `isTakeaway: { type: Boolean, default: false }` flag (simpler, works with both dine_in and counter)
- **Decision: Use `isTakeaway` boolean flag** — a counter order can also be takeaway, and a dine-in customer might want some items packed

**`server/src/models/Restaurant.js`**
- Add `settings.takeawayEnabled: { type: Boolean, default: false }`

**`customer-pwa/src/layouts/CustomerSessionLayout.jsx`**
- After resolving table, if `restaurant.settings.takeawayEnabled`:
  - For counter tables: show toggle "Dine here / Take away" on the menu header
  - For regular tables: show "Pack some items?" option at checkout
- `isTakeaway` sent in order payload

**`server/src/controllers/order.controller.js`**
- Accept `isTakeaway` in createOrder, save to order doc

**`client/src/pages/kitchen/KitchenDisplay.jsx`**
- Show "TAKEAWAY" badge on orders with `isTakeaway: true`
- Different color/icon so kitchen knows to pack it

**`client/src/pages/owner/SettingsPage.jsx`**
- Add "Enable takeaway" toggle under Settings

---

### 1.4 — Segment-Aware UI Labels

**Changes:**

**Create `customer-pwa/src/utils/labels.js`**
```js
const LABELS = {
  cafe: { table: 'Spot', tables: 'Spots', tableNumber: 'Spot', served: 'Picked up' },
  default: { table: 'Table', tables: 'Tables', tableNumber: 'Table', served: 'Served' },
};
export const getLabels = (segment) => LABELS[segment] || LABELS.default;
```

**`customer-pwa/src/layouts/CustomerSessionLayout.jsx`**
- Pass `labels` down through context (add to CustomerSessionContext)
- All child components use `labels.table` instead of hardcoded "Table"

**`client/src/` dashboard pages**
- Similar label utility for dashboard — OnboardingWizard, TableMapPage, OrdersPage use segment-aware labels

---

## Phase 2: AI-Powered Upselling

### 2.1 — Co-occurrence Engine ("Frequently Bought Together")

**Problem:** No data on what items are commonly ordered together.

**Changes:**

**Create `server/src/services/cooccurrence.service.js`**
- `buildCooccurrenceMap(restaurantId)` — MongoDB aggregation:
  1. Find all orders for this restaurant from last 30 days
  2. For each order, compute item-pair co-occurrences (items in same order)
  3. Return map: `{ itemId: [{ pairedItemId, count, confidence }] }` sorted by count desc
  4. Cache in Redis/memory for 24h (key: `cooccur:${restaurantId}`)
- `getTopPairings(restaurantId, itemId, limit=3)` — returns top paired items for a given item

**`server/src/services/cron.service.js`**
- Add daily cron (2 AM) to pre-build co-occurrence maps for all active restaurants with >50 orders

**Create `server/src/routes/upsell.routes.js`** — new public endpoint
- `GET /api/v1/public/restaurants/:restaurantId/upsell/pairings?itemId=X` → returns top 3 paired items with name, price, imageUrl
- `GET /api/v1/public/restaurants/:restaurantId/upsell/checkout?cartItemIds=X,Y,Z` → returns combined suggestions for the whole cart (union of pairings, deduplicated, excluding items already in cart)

**No AI needed for this** — pure data-driven. Free for all plans.

---

### 2.2 — Cart-Triggered Upsell ("People also add...")

**Problem:** When customer adds an item, there's no suggestion to pair it with something.

**Changes:**

**`customer-pwa/src/layouts/CustomerSessionLayout.jsx`**
- After `addToCart(item)`, if this is the first time this item is being added:
  1. Check co-occurrence cache (fetch from `/upsell/pairings?itemId=X` — cache client-side per session)
  2. If results exist: set `upsellSuggestion = { trigger: item.name, items: [...] }`
  3. Suggestion auto-dismisses after 8 seconds or on "No thanks"

**Create `customer-pwa/src/components/menu/UpsellCard.jsx`**
- Slides up from bottom (like a toast but richer)
- Shows: "Great with your [Cappuccino]!" + 1-2 item cards with image, name, price, [+ Add] button
- Tapping [+ Add] calls `addToCart(suggestedItem)` with `source: 'upsell'` metadata
- "No thanks" dismisses
- Max 2 upsell toasts per session (don't annoy)
- Animation: slide-up + fade, matches existing cinematic style

---

### 2.3 — Size Upgrade Nudge

**Problem:** Customer picks "Small" but "Large" is only ₹30 more.

**Changes:**

**`customer-pwa/src/components/menu/MenuItemCard.jsx`** or **`ItemDetailSheet.jsx`**
- When customer selects a variant that is NOT the largest:
  - Calculate price diff to next size up
  - If diff is ≤ 30% of current price: show inline nudge below the variant selector
  - Text: "Upgrade to Large for just ₹30 more"
  - One-tap to switch variant

**No server changes needed** — all client-side logic using existing `priceVariants` data.

---

### 2.4 — Checkout Upsell Section

**Problem:** Before placing order, no last-chance suggestions.

**Changes:**

**`customer-pwa/src/pages/customer/CartPage.jsx`**
- Before the "Place Order" button, add a "You might also like" section
- Fetch from `GET /upsell/checkout?cartItemIds=...` on cart page mount
- Show 2-3 horizontal scroll cards (small, image + name + price + [+Add])
- If `restaurant.plan.tier >= 'growth'` AND AI enabled: enhance with Claude
  - Call existing `menuChat()` silently: "Customer has [items] in cart. Suggest 2-3 complementary add-ons. Keep it short."
  - Replace/merge heuristic suggestions with AI suggestions
- Items added here get `source: 'checkout_upsell'` metadata

**`server/src/controllers/order.controller.js`**
- Accept optional `source` field per order item: `'manual' | 'upsell' | 'checkout_upsell' | 'reorder' | 'mood' | 'waiter'`
- Store in `OrderItemSchema`

**`server/src/models/Order.js`** — `OrderItemSchema`
- Add `source: { type: String, enum: ['manual', 'upsell', 'checkout_upsell', 'reorder', 'mood', 'waiter'], default: 'manual' }`

---

### 2.5 — Returning Customer "Your Usual" + Quick Reorder

**Problem:** Regulars want to reorder their usual without browsing the menu.

**Changes:**

**`customer-pwa/src/components/menu/CinematicWhoDiningView.jsx`**
- For returning customers (`isReturning === true`):
  - After "Welcome back!" text, fetch `GET /customers/suggestions?phone=X` (already exists)
  - If customer has a clear "usual" (top item ordered ≥3 times): show a prominent card:
    > "Your usual? Cappuccino + Brownie"
    > **[Order Again ₹310]** → adds items to cart, navigates to cart page
  - Below that: "Or browse the menu →"

**`customer-pwa/src/layouts/CustomerSessionLayout.jsx`**
- New action: `handleQuickReorder(items)` — adds all items to cart at once, navigates to cart

**`server/src/controllers/public.controller.js`** — `getCustomerSuggestions`
- Already returns top reordered items. Enhance: add `orderCount` per item and a `isUsual: true` flag for items ordered ≥3 times
- Add `lastOrderItems[]` — the exact items from their most recent order (for "Reorder last" button)

---

### 2.6 — Segment-Aware AI Prompts

**Changes:**

**`server/src/utils/menuForAI.js`** — `filterMenuForAI`
- Accept `segment` parameter
- Include segment context in the system prompt: "This is a **cafe**. Suggest coffee-appropriate pairings, quick bites, size upgrades. Keep suggestions light and fast."

**`server/src/controllers/public.controller.js`** — `menuChat` and `getMoodSuggestions`
- Pass `restaurant.segment` to Claude system prompt
- Cafe prompt additions:
  - Prioritize beverages and quick bites over heavy meals
  - Suggest size upgrades for drinks
  - Use casual cafe language ("grab a", "pair with", "goes perfectly with")

---

## Phase 3: Analytics & Owner Controls

### 3.1 — Upsell Analytics Dashboard

**Changes:**

**Create `server/src/controllers/upsellAnalytics.controller.js`**
- `getUpsellStats(restaurantId, dateRange)`:
  - Total upsell suggestions shown (track via new counter in Redis or lightweight `UpsellEvent` model)
  - Total accepted (items with `source !== 'manual'`)
  - Acceptance rate
  - Revenue from upsell items (sum of `price * quantity` where `source` is upsell/checkout_upsell)
  - Top performing pairings (which suggestion → which acceptance)
  - Average order value: with upsell vs without (orders that have ≥1 upsell item vs orders that don't)

**Create `server/src/models/UpsellEvent.js`** (lightweight tracking)
```
{ restaurantId, type: 'shown'|'accepted'|'dismissed',
  triggerItemId, suggestedItemId, source, createdAt }
```
- PWA calls `POST /api/v1/public/restaurants/:restaurantId/upsell/track` on show/accept/dismiss
- Minimal payload, fire-and-forget (no await needed on client)

**`server/src/routes/analytics.routes.js`**
- Add `GET /restaurants/:restaurantId/analytics/upsell` → owner-only

**`client/src/pages/owner/AnalyticsPage.jsx`**
- New "Upsell" tab/section:
  - Cards: Acceptance Rate %, Upsell Revenue ₹, Avg Order Value lift
  - Chart: Daily upsell revenue over time
  - Table: Top 10 upsell pairings with acceptance count

---

### 3.2 — Owner Upsell Controls

**Changes:**

**`server/src/models/Restaurant.js`** — expand `settings.upsell`
```js
upsell: {
  enabled: { type: Boolean, default: true },
  priorityItemIds: { type: [Schema.Types.ObjectId], default: undefined },
  maxSuggestionsPerOrder: { type: Number, default: 2, min: 1, max: 5 },
  aggressiveness: { type: String, enum: ['subtle', 'moderate', 'active'], default: 'moderate' },
  excludedItemIds: { type: [Schema.Types.ObjectId], default: undefined },
  customPairings: [{
    triggerItemId: { type: Schema.Types.ObjectId },
    suggestItemId: { type: Schema.Types.ObjectId },
  }],
}
```

**`client/src/pages/owner/UpsellSettingsPage.jsx`** (new page, linked from Settings)
- Toggle: Enable/Disable upselling
- Slider or radio: Aggressiveness (Subtle / Moderate / Active)
  - Subtle: only checkout suggestions, max 1
  - Moderate: cart-trigger + checkout, max 2
  - Active: cart-trigger + size nudge + checkout + waiter nudge, max 3
- Priority items: multi-select from menu items (items to push in suggestions)
- Excluded items: multi-select (items to never suggest)
- Custom pairings: "When customer adds X, suggest Y" — simple pair builder
- All saved via PATCH `/restaurants/me`

**Customer PWA respects these:**
- `upsell.enabled === false` → no upsell UI at all
- `upsell.aggressiveness` controls which upsell surfaces are active
- `upsell.excludedItemIds` filtered out from all suggestions
- `upsell.customPairings` override/supplement co-occurrence data
- `upsell.maxSuggestionsPerOrder` caps total upsell triggers per session

---

### 3.3 — Counter Order Analytics

**`client/src/pages/owner/AnalyticsPage.jsx`**
- Filter by order type: All | Dine-in | Counter | Takeaway | Delivery
- New metrics for cafes:
  - Avg turnaround time (received → ready) for counter orders
  - Peak hours breakdown
  - Takeaway vs dine-in ratio
  - Items per order (cafe benchmark: 1.2 → target 1.8 with upsell)

---

## Plan Gating by Tier

| Feature | Starter (Free) | Growth | Pro |
|---------|----------------|--------|-----|
| Counter-order mode | Yes | Yes | Yes |
| Takeaway toggle | Yes | Yes | Yes |
| Segment-aware labels | Yes | Yes | Yes |
| Co-occurrence upsell (data-driven) | Yes | Yes | Yes |
| Size upgrade nudge | Yes | Yes | Yes |
| Cart-trigger upsell card | — | Yes | Yes |
| AI-enhanced checkout upsell | — | Yes | Yes |
| "Your usual" quick reorder | — | Yes | Yes |
| Segment-aware AI prompts | — | Yes | Yes |
| Upsell analytics dashboard | — | — | Yes |
| Owner upsell controls (aggressiveness, custom pairings) | — | — | Yes |

---

## Implementation Order (Suggested)

### Sprint 1 — Cafe Foundation
1. Owner segment selector in onboarding + settings
2. Counter table type + counter order flow (server)
3. Counter mode PWA (simplified session, token number)
4. KDS counter order display

### Sprint 2 — Takeaway + Labels
5. Takeaway flag on orders
6. Takeaway toggle in PWA
7. KDS takeaway badge
8. Segment-aware labels utility
9. Apply labels in PWA + dashboard

### Sprint 3 — Data-Driven Upselling
10. Co-occurrence service + cron
11. Upsell public API endpoints
12. Cart-trigger UpsellCard component
13. Size upgrade nudge in variant selector
14. Checkout upsell section in CartPage
15. `source` field on OrderItemSchema

### Sprint 4 — AI + Returning Customers
16. "Your usual" on returning customer landing
17. Quick reorder flow
18. Segment-aware AI prompts (mood + menuChat)
19. AI-enhanced checkout suggestions (Growth+)

### Sprint 5 — Analytics & Controls
20. UpsellEvent model + tracking endpoint
21. Upsell analytics dashboard
22. Owner upsell settings page
23. Counter order analytics
24. Tie aggressiveness/controls to PWA behavior

---

## Files Changed Summary

### New Files
- `server/src/services/cooccurrence.service.js`
- `server/src/routes/upsell.routes.js`
- `server/src/controllers/upsellAnalytics.controller.js`
- `server/src/models/UpsellEvent.js`
- `customer-pwa/src/components/menu/UpsellCard.jsx`
- `customer-pwa/src/utils/labels.js`
- `client/src/pages/owner/UpsellSettingsPage.jsx`

### Modified Files
- `server/src/models/Restaurant.js` — upsell settings expansion, takeawayEnabled
- `server/src/models/Table.js` — counter table type
- `server/src/models/Order.js` — counter orderType/isTakeaway, item source field
- `server/src/controllers/public.controller.js` — counter flow, upsell endpoints, enhanced suggestions
- `server/src/controllers/order.controller.js` — counter orders, isTakeaway, item source
- `server/src/controllers/restaurant.controller.js` — allow segment update by owner
- `server/src/services/cron.service.js` — co-occurrence cron
- `server/src/utils/menuForAI.js` — segment context
- `server/src/routes/public.routes.js` — upsell routes
- `server/src/routes/analytics.routes.js` — upsell analytics route
- `customer-pwa/src/layouts/CustomerSessionLayout.jsx` — counter mode, upsell triggers, quick reorder
- `customer-pwa/src/pages/customer/CartPage.jsx` — checkout upsell section
- `customer-pwa/src/pages/customer/MenuTab.jsx` — segment labels
- `customer-pwa/src/components/menu/MenuItemCard.jsx` — size upgrade nudge
- `customer-pwa/src/components/menu/OrderConfirmation.jsx` — counter token display
- `customer-pwa/src/components/menu/CinematicWhoDiningView.jsx` — "your usual" card
- `client/src/pages/owner/OnboardingWizard.jsx` — segment selector, counter/spot setup
- `client/src/pages/owner/AnalyticsPage.jsx` — upsell analytics, order type filters
- `client/src/pages/kitchen/KitchenDisplay.jsx` — counter + takeaway display
