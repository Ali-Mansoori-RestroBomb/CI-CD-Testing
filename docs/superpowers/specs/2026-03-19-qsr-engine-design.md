# QSR Engine — Design Spec

## Overview

Build a full Quick Service Restaurant engine for RestroBomb. QSR customers get a fast, guided counter ordering experience via QR scan (phone) or tablet kiosk. Owners get a purpose-built fast POS, configurable decision tree for menu navigation, combo meal system, token/queue management, and AI-powered business insights.

**Scope:** Counter + kiosk ordering, fast POS, decision tree, fixed + build-your-combo, token/queue system (phone + TV), QSR KDS, AI owner features, QSR plan templates.

**Customer journey model:** Hybrid — customers self-order via QR/kiosk OR staff punches on fast POS. Both flows produce tokens. Customer tracks on phone + TV board.

---

## 1. Data Model Changes

### 1.1 Restaurant Model — New/Modified Fields

```js
// No separate qsrMode flag — use computed check: restaurant.segment === 'qsr'
// This avoids sync burden (same pattern used for cloud kitchen checks in the codebase)

// Decision tree configuration — stored under settings.orderingFlow
// to follow existing convention where all configurable settings live under settings
settings.orderingFlow: {
  mode: {
    type: String,
    enum: ['direct', 'guided'],     // direct = full menu immediately, guided = decision tree
    default: 'direct'
  },
  decisionTree: [{
    id: String,                      // unique node ID (nanoid)
    question: String,                // "Eat or Drink?"
    options: [{
      label: String,                 // "Eat"
      nextNodeId: String,            // points to next question node, OR null if leaf
      categories: [String]            // leaf node: which menu category names to show (empty if not leaf)
                                       // matches MenuItem.category which is a plain String, not ObjectId
    }]
  }]
},

// NOTE: comboTemplates are a SEPARATE model (see Section 1.4), not embedded here.
// This avoids bloating the Restaurant document which is fetched frequently for
// settings, plan checks, CORS, etc.
```

**No changes to MenuItem model for categories.** The decision tree links to existing menu categories. Owner creates more specific categories if they need deeper filtering.

### 1.2 MenuItem Model — Combo Fields (Type A: Fixed Combo)

```js
// New fields on MenuItem schema
isCombo: { type: Boolean, default: false },
comboItems: [{
  menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
  variantId: String,                 // specific variant if applicable
  quantity: { type: Number, default: 1 }
}],
comboSavings: Number                 // ₹ saved vs buying individually (auto-calculated on save)
```

A fixed combo is a regular menu item with `isCombo: true`. Appears in menu like any item but with a "Combo" badge and savings tag.

### 1.3 ComboTemplate Model (New — Separate Collection)

```js
// server/src/models/ComboTemplate.js
{
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  name: String,                      // "Meal Deal"
  price: Number,                     // fixed combo price (₹)
  savings: Number,                   // display: "Save ₹X" (auto-calculated from cheapest items in each step)
  steps: [{
    label: String,                   // "Pick your main"
    category: String,                // menu category name (matches MenuItem.category, plain String)
    maxPicks: { type: Number, default: 1 }
  }],
  isActive: { type: Boolean, default: true }
}
// Index: { restaurantId: 1, isActive: 1 }
```

Separate model (like MenuItem) to avoid bloating the Restaurant document.

### 1.4 Order Model — New Fields

```js
// New fields
tokenNumber: { type: Number },       // daily counter: #1, #2, #3... (resets daily)
                                      // separate from orderNumber (ORD-XXXX)
                                      // only for counter + kiosk orders

isTakeaway: { type: Boolean, default: false },  // already exists — confirming usage

// Combo order storage (within items array)
// Each combo is a single line item:
items: [{
  // Existing fields...
  menuItemId: ObjectId,
  name: String,
  price: Number,
  quantity: Number,

  // New combo fields
  isCombo: { type: Boolean, default: false },
  comboTemplateId: ObjectId,          // for Type B build-your-combo
  comboSelections: [{                 // what customer picked in Type B
    step: String,                     // "Main"
    menuItemId: ObjectId,
    name: String,
    variantId: String
  }]
}]
```

### 1.5 Token Number Generation

- Simple daily counter per restaurant
- Increments on each counter/kiosk order: `#1, #2, #3...`
- Resets daily. The `date` key in DailyCounter uses the restaurant's timezone (from `settings.timezone` or default IST) to determine "today". A restaurant opening at 6 AM gets tokens reset at midnight in their timezone, not UTC.
- Implementation: atomic `findOneAndUpdate` with `$inc` on a daily counter doc
- `tokenNumber` is customer-facing (shown on phone, TV, KDS). `orderNumber` (ORD-XXXX) stays for backend, invoicing, analytics
- Staff POS orders and customer self-orders share the same token sequence

---

## 2. Customer PWA — Counter & Kiosk Flow

### 2.1 New Routes

```
/r/:restaurantId/counter/:tableToken   → phone (QR scan at counter)
/r/:restaurantId/kiosk                  → tablet kiosk (always-on, no QR needed)
```

Both share the same ordering flow component.

**Kiosk session resolution:** The kiosk route has no `tableToken`. On load, it calls `GET /api/v1/public/restaurant/:id/resolve-counter` which auto-finds (or creates) the counter table and returns its `tableToken`. The kiosk stores this token in memory (not localStorage — kiosk resets between customers). All subsequent order calls use this token, matching the existing `createOrder` flow which expects a `tableToken`.

**Kiosk-specific differences:**
- Larger touch targets (tablet-optimized)
- Auto-reset to start screen 10 seconds after token is shown
- No "Install app" prompt
- No delivery/address fields
- No onboarding (no mood, no "who's dining")

### 2.2 Ordering Flow (Category-First + Guided Upsell)

**Step 1 — Decision tree (if `orderingFlow.mode === 'guided'`):**
- Full-screen category cards: "What are you in the mood for?"
- Customer taps an option → next question or filtered menu items
- Tree depth: max 5 levels technically, but warn owner at level 4+: "Tip: Fewer steps = faster orders"
- At any point: "Confused? Ask me" floating bar → opens AI menu chat (Growth+)
- If `orderingFlow.mode === 'direct'`: skip tree, land on full menu with category tabs

**Step 2 — Menu items:**
- Grid view of items in the selected category (or full menu if direct mode)
- Combos section shown prominently if combos exist for this category
- Single tap [+] to add simple items. Tap item for variants/customization.
- +/- quantity inline on the grid

**Step 3 — Guided upsell (after adding a main item):**
- Slide-up prompt: "Add a side?" → 2-3 relevant sides (from `settings.upsell.customPairings` if configured, otherwise from `foodGraph.js` QSR pairings: burger→fries, pizza→cold beverage, etc.)
- If declined or accepted: "Add a drink?" → 2-3 drinks
- "Make it a combo and save ₹X?" → if a matching combo template exists
- Each prompt is dismissible: "No thanks" button
- Max 2-3 prompts per order session (don't annoy the customer)
- Prompts only trigger after adding a main item, not for sides/drinks

**Step 4 — Checkout:**
- Cart summary with item list + total
- "Eat here / Takeaway" toggle (defaults to "Eat here")
- Payment: pre-pay default (UPI/card via existing payment gateway)
- "Pay at counter" option if restaurant allows post-pay (`dineInPaymentMode` includes `'post_pay'`)

**Step 5 — Token screen:**
- Large token number: `#7`
- Live status via socket: "Preparing..." → "Ready! Pick up at counter"
- Queue position: "3 orders ahead of you" (real-time via socket)
- ETA: "Est. ~8 min" (from existing `calculateETA`)
- Push notification prompt: "Get notified when ready?" (Growth+)
- Kiosk: auto-resets to start screen after 10 seconds
- Phone: stays on token screen until `served`

### 2.3 AI Chat Fallback

- "Don't know what to pick? Ask me" — persistent bar at bottom during decision tree and menu browsing
- Opens existing `menuChat` — AI knows the full menu + decision tree context
- Can suggest items, explain combos, handle "what's good here?"
- Plan-gated: QSR Growth+

### 2.4 Multi-Tablet Kiosk Support

- Each tablet is an independent browser session hitting `/r/:restaurantId/kiosk`
- No shared state between tablets — each runs its own flow
- All orders feed into the same KDS and token sequence
- Restaurant can have 1, 2, or 5 kiosk tablets — no config needed

---

## 3. Decision Tree — Owner Builder

### 3.1 Dashboard UI: List-Based Builder

Located in QSR Settings or Menu Settings page.

**Flow builder interface:**

```
Ordering Flow Mode: [Direct Menu ○] [Guided Flow ●]

Your Questions:
┌─────────────────────────────────────────────┐
│ 1. "What are you in the mood for?"          │
│    → Eat     → goes to Q2                   │
│    → Drink   → shows category: "Cold Drinks", "Hot Drinks"  │
│    [Edit] [Delete]                          │
├─────────────────────────────────────────────┤
│ 2. "Kulfi or Sandwich?"                     │
│    → Kulfi     → shows category: "Kulfi"    │
│    → Sandwich  → goes to Q3                 │
│    [Edit] [Delete]                          │
├─────────────────────────────────────────────┤
│ 3. "Which type?"                            │
│    → Dry Fruit    → shows category: "Dry Fruit Sandwich" │
│    → Sugar Free   → shows category: "Sugar Free Sandwich"│
│    [Edit] [Delete]                          │
└─────────────────────────────────────────────┘

[+ Add Question]
```

**Adding a question:**
1. Type the question text: "Eat or Drink?"
2. Add options (2-4 per question):
   - Option label: "Eat"
   - What happens when tapped: "Go to another question" / "Show menu items"
     - If another question: select from existing questions or create new
     - If show items: select one or more menu categories
3. Save

**Validation rules (enforced server-side in `PUT /api/v1/restaurants/me/ordering-flow`):**
- Every option must lead somewhere (next question or category)
- No orphan questions (every question must be reachable from Q1) — server traverses tree from root to verify
- No circular references — server detects cycles during traversal
- Max 5 levels deep — server rejects trees deeper than 5. Client shows soft warning at level 4: "Tip: Fewer steps = faster orders"
- First question (index 0 in array) is always the entry point
- All category names in leaf nodes must match existing menu categories for the restaurant

### 3.2 Data Structure

```js
// Example: Ice cream parlour
settings.orderingFlow: {
  mode: 'guided',
  decisionTree: [
    {
      id: 'q1',
      question: 'What are you in the mood for?',
      options: [
        { label: 'Eat', nextNodeId: 'q2', categories: [] },
        { label: 'Drink', nextNodeId: null, categories: ['Cold Drinks', 'Hot Drinks'] }
      ]
    },
    {
      id: 'q2',
      question: 'Kulfi or Sandwich?',
      options: [
        { label: 'Kulfi', nextNodeId: null, categories: ['Kulfi'] },
        { label: 'Sandwich', nextNodeId: 'q3', categories: [] }
      ]
    },
    {
      id: 'q3',
      question: 'Which type?',
      options: [
        { label: 'Dry Fruit', nextNodeId: null, categories: ['Dry Fruit Sandwich'] },
        { label: 'Sugar Free', nextNodeId: null, categories: ['Sugar Free Sandwich'] }
      ]
    }
  ]
}
```

### 3.3 Tree ↔ Menu Relationship

- Tree is a navigation layer. Menu items + categories are the source of truth.
- Adding a new item to a category auto-appears in the tree (no tree edit needed).
- Deleting a category that a tree node points to: show warning, require tree update.
- Owner can have `mode: 'direct'` and no tree — menu shows normally with category tabs.

---

## 4. Fast POS (Staff-Facing)

### 4.1 New Dashboard Page: `/qsr-pos`

Purpose-built for speed. Completely separate from existing `TakeOrderPage.jsx`.

### 4.2 Layout (Single Screen, No Scrolling)

```
┌───────────────────────────────────────────────────────────┐
│ [All] [Burgers] [Wraps] [Sides] [Drinks] [Combos]       │  ← category tabs
├────────────────────────────────────┬──────────────────────┤
│                                    │                      │
│  ┌────────┐ ┌────────┐ ┌────────┐ │  Cart               │
│  │ Burger │ │ Cheese │ │ Veggie │ │  ──────────          │
│  │  ₹149  │ │  ₹179  │ │  ₹129  │ │  1x Cheese Burger   │
│  │  [+]   │ │  [+]   │ │  [+]   │ │  2x Fries           │
│  └────────┘ └────────┘ └────────┘ │  1x Coke            │
│  ┌────────┐ ┌────────┐ ┌────────┐ │                      │
│  │ Fries  │ │ Nugget │ │ Coke   │ │  Total: ₹478        │
│  │  ₹79   │ │  ₹99   │ │  ₹49   │ │                      │
│  │  [+]   │ │  [+]   │ │  [+]   │ │  [Eat here][Takeaway]│
│  └────────┘ └────────┘ └────────┘ │                      │
│                                    │  [★ Frequent Items]  │
│  [★ Frequent]  ← quick panel      │  [Place Order →]     │
├────────────────────────────────────┴──────────────────────┤
│  Customer: (optional name)   Phone: (optional)            │
└───────────────────────────────────────────────────────────┘
```

### 4.3 Key Features

**Tile grid:**
- Large tap targets — item name + price + single-tap [+] to add
- No detail page for simple items
- Tap the item tile itself for variants/customization (opens a quick modal)
- Items with variants show a small indicator dot

**Category tabs:**
- Top bar, one tap to switch
- "All" tab shows everything
- Auto-generated from restaurant's menu categories
- "Combos" tab auto-added if combos exist

**Cart sidebar (always visible):**
- Right side panel
- +/- inline quantity controls
- Swipe left to remove item
- Running total updated live
- Combo items shown as grouped block

**Frequent items panel:**
- Auto-populated from last 7 days of orders
- Top 6 most-ordered items as a quick-add row
- Cached: aggregation runs once daily via cron (existing `cron.service.js`), result stored in a lightweight `frequentItems` field on Restaurant settings. POS reads from cache, not live aggregation.
- Shown as a collapsible row below category tabs or in cart sidebar

**Eat here / Takeaway:**
- Two toggle buttons in cart sidebar
- Defaults to "Eat here"
- Single tap to switch

**Place order:**
- One tap → order created → token number shown briefly (3 seconds) → POS auto-resets for next customer
- No payment flow on POS (staff collects cash at counter separately, or customer already paid via kiosk/QR)
- Order immediately appears on KDS

**Customer name/phone:**
- Optional fields at bottom bar
- QSR prioritizes speed over data collection
- If phone provided, enables repeat customer tracking

**Keyboard shortcuts (for staff with physical keyboard):**
- `1-9` → add item by position from current category view
- `Tab` → next category
- `Shift+Tab` → previous category
- `Enter` → place order
- `Esc` → clear cart
- `F1` → toggle eat here/takeaway

### 4.4 Plan Gating

Fast POS is QSR Growth+. Starter uses the existing TakeOrderPage with counter mode (functional but not speed-optimized).

---

## 5. Token & Queue System

### 5.1 Token Generation

- Daily counter per restaurant: `#1, #2, #3...`
- Resets at midnight or restaurant's configured opening time
- Implementation: atomic counter — `findOneAndUpdate` on a lightweight `DailyCounter` collection:
  ```js
  // DailyCounter schema (new, minimal)
  { restaurantId: ObjectId, date: String, counter: Number }
  // On each counter/kiosk order:
  const doc = await DailyCounter.findOneAndUpdate(
    { restaurantId, date: today },
    { $inc: { counter: 1 } },
    { upsert: true, new: true }
  );
  order.tokenNumber = doc.counter;
  ```
- Both POS orders and customer self-orders share the same sequence
- Only counter + kiosk orders get tokens. Dine-in table orders do not.

### 5.2 Customer Phone — Token Screen

After placing order, customer sees:

```
┌─────────────────────────┐
│                         │
│       Token #7          │  ← large, bold, centered
│                         │
│    🟡 Preparing...      │  ← live status via socket
│                         │
│    3 orders ahead       │  ← queue position (real-time)
│                         │
│    Est. ~8 min          │  ← from calculateETA
│                         │
│  ───────────────────    │
│  Your order:            │
│  1x Cheese Burger       │
│  1x Fries               │
│  1x Coke                │
│                         │
│  Eat here               │
│                         │
│  [🔔 Notify me when     │  ← push permission prompt
│      ready]             │
│                         │
└─────────────────────────┘
```

**Status transitions (via socket `order:updated`):**

| Status | Display | Color | Action |
|--------|---------|-------|--------|
| `received` | "Order received" | Grey | — |
| `preparing` | "Preparing..." | Yellow (animated pulse) | — |
| `ready` | "Ready! Pick up at counter" | Green | Push notification sent |
| `served` | "Picked up. Thank you!" | — | Auto-dismiss after 5 sec |

**Queue position calculation:**
- Count of orders for same restaurant where `status` is `received` or `preparing` AND `tokenNumber < thisOrder.tokenNumber`
- Updated in real time via socket events as orders progress
- Displayed as: "3 orders ahead of you"

### 5.3 TV Display Board — Enhanced TokenDisplay.jsx

Existing `TokenDisplay.jsx` already shows "Making" and "Ready" sections with pickup chime. Enhancements:

```
┌──────────────────────────────────────────────────┐
│              🍔 [Restaurant Name]                │
├────────────────────┬─────────────────────────────┤
│                    │                             │
│    PREPARING       │    READY FOR PICKUP         │
│    ──────────      │    ────────────────         │
│    #5  #6  #7      │    #3  #4                   │
│    #8  #9          │                             │
│                    │                             │
│                    │                             │
├────────────────────┴─────────────────────────────┤
│   Now serving token #3 and #4                    │
└──────────────────────────────────────────────────┘
```

**Changes to existing TokenDisplay.jsx:**
- Show `tokenNumber` (`#7`) as primary, fallback to `orderNumber` for pre-migration orders: `order.tokenNumber || order.orderNumber`
- Add "Now serving" banner at bottom
- Full-screen mode (hide all navigation, maximize for TV)
- Pickup chime already exists — no changes needed
- Auto-refresh via existing socket events (`order:updated`)
- Takeaway orders show a small 📦 icon next to token number

### 5.4 Push Notifications

- After order placed, prompt: "Get notified when ready?"
- Uses existing `push.service.js` (VAPID web push)
- Fires when `order.status` changes to `ready`
- Message: "Token #7 is ready! Pick up at counter"
- Plan-gated: QSR Growth+ (starter gets phone status only, no push)

---

## 6. Combo Meals

### 6.1 Type A — Fixed Combo (QSR Starter)

**Owner creates in dashboard (Menu page):**
- "Add Item" → toggle "This is a combo"
- Select included items from existing menu (e.g., 1x Burger + 1x Fries + 1x Coke)
- Set combo price (₹199)
- System auto-calculates savings vs individual item prices
- Assign to a category (or auto-create a "Combos" category)

**Customer sees in PWA/kiosk:**
```
┌───────────────────────────┐
│ 🏷️ COMBO                  │
│ Burger Meal               │
│ Burger + Fries + Coke     │
│                           │
│ ₹199  ₹̶2̶4̶9̶  Save ₹50    │
│                   [Add +] │
└───────────────────────────┘
```

No customization — fixed bundle, one tap to add. Customer orders individually if they want substitutions.

**Validation:**
- All `comboItems[].menuItemId` must reference active menu items in the same restaurant
- If a combo item is deactivated, warn owner: "Burger Meal combo includes an inactive item"
- `comboSavings` auto-recalculated if individual item prices change

### 6.2 Type B — Build-Your-Combo (QSR Growth)

**Owner creates in dashboard (QSR Settings → Combo Builder):**
1. Name: "Meal Deal"
2. Price: ₹249
3. Add steps:
   - Step 1: "Pick your main" → category name "Burgers" → pick 1
   - Step 2: "Pick a side" → category name "Sides" → pick 1
   - Step 3: "Pick a drink" → category name "Drinks" → pick 1
4. Save → active

**Customer flow (PWA + kiosk):**
```
┌─────────────────────────┐
│ Meal Deal  ₹249         │
│ Step 1/3: Pick your main│
│                         │
│ ┌──────┐ ┌──────┐      │
│ │Burger│ │Wrap  │      │
│ │  ●   │ │  ○   │      │
│ └──────┘ └──────┘      │
│              [Next →]   │
├─────────────────────────┤
│ Step 2/3: Pick a side   │
│ ┌──────┐ ┌──────┐      │
│ │Fries │ │Nugget│      │
│ │  ●   │ │  ○   │      │
│ └──────┘ └──────┘      │
│              [Next →]   │
├─────────────────────────┤
│ Step 3/3: Pick a drink  │
│ ┌──────┐ ┌──────┐      │
│ │Coke  │ │Juice │      │
│ │  ●   │ │  ○   │      │
│ └──────┘ └──────┘      │
│        [Add to cart →]  │
│                         │
│ All 3 for ₹249 (Save ₹80)│
└─────────────────────────┘
```

**Guided upsell integration:**
When a customer adds a standalone main item (not a combo), the upsell prompt (Step 3 of ordering flow) checks: does a combo template exist that includes this item's category? If yes → "Make it a meal? Add side + drink for just ₹X more" → opens the combo builder pre-filled with their main item selection.

### 6.3 Combo Order Storage

Combos stored as a single line item in `order.items[]`:

```js
// Type A (fixed combo)
{
  menuItemId: comboMenuItemId,
  name: "Burger Meal",
  isCombo: true,
  comboSelections: [],            // empty for Type A (fixed contents)
  price: 199,
  quantity: 1
}

// Type B (build-your-combo)
{
  menuItemId: null,
  comboTemplateId: templateId,
  name: "Meal Deal",
  isCombo: true,
  comboSelections: [
    { step: "Main", menuItemId: burgerId, name: "Classic Burger" },
    { step: "Side", menuItemId: friesId, name: "Fries" },
    { step: "Drink", menuItemId: cokeId, name: "Coke" }
  ],
  price: 249,
  quantity: 1
}
```

KDS shows combo as one grouped ticket with all components listed.

### 6.4 Combo Validation Rules

- All combo template steps must link to active categories with at least 1 active item
- Combo price must be less than sum of cheapest items in each step (otherwise it's not a deal)
- Max 5 steps per combo template (practical limit)
- Owner can deactivate a combo template without deleting it

---

## 7. KDS Changes for QSR

### 7.1 Enable Counter Mode for QSR

Currently `cafeMode` drives the batch-style KDS. Rename and extend:

```js
// KitchenDisplay.jsx — local variable rename only (cafeMode → counterMode)
// The model field (settings.kitchen.cafeMode) and plan feature key ('cafeMode') stay UNCHANGED
// to avoid a cross-cutting rename affecting plans.js, plan gating middleware, and stored documents.
const counterMode = restaurant?.segment === 'cafe' ||
                    restaurant?.segment === 'qsr' ||
                    kitchenSettings?.cafeMode === true    // reads existing model field
```

"Make Next" batch view now available for QSR. No behavior change — just adding QSR segment to the condition.

### 7.2 QSR-Specific KDS Enhancements

**Token number prominent:**
- Show `#7` as primary label instead of `ORD-4782`
- `orderNumber` in small text below for reference

**Combo ticket display:**
```
┌─────────────────────────┐
│ #7  Counter  12:34 PM   │
├─────────────────────────┤
│ 🏷️ Burger Meal Deal      │
│   • Classic Burger       │
│   • Fries                │
│   • Coke                 │
│─────────────────────────│
│ 1x Extra Nuggets         │
├─────────────────────────┤
│ Takeaway 📦              │  ← if isTakeaway
│           [Ready ✓]      │
└─────────────────────────┘
```

**Takeaway badge:**
- If `order.isTakeaway === true`, show a 📦 "Takeaway" badge on KDS card
- Kitchen packs differently for takeaway vs eat-here

**Counter vs Table distinction:**
- Counter orders: show token `#7`
- Dine-in orders: show `Table 4`
- Same KDS handles both — different label based on `orderType`

### 7.3 Status Flow for Counter Orders

```
received → preparing → ready → served
```

- `ready` = staff taps "Ready" on KDS → token moves to TV "Ready for Pickup" section → push notification to customer phone
- `served` = staff taps "Served" (customer picked up) → token clears from TV board

No `out_for_delivery` / `delivered` for counter orders. Delivery uses the separate cloud kitchen delivery engine flow.

---

## 8. QSR Plan Templates

### 8.1 Tier Structure

```js
qsr_starter: {
  tier: 'custom',
  price: 999,                      // ₹/month
  tableLimit: 0,                   // counter only

  // Included
  counterFlow: true,               // counter PWA route
  kioskMode: true,                 // tablet kiosk
  decisionTree: true,              // guided ordering flow builder
  tokenBoard: true,                // TV token display
  fixedCombos: true,               // Type A combos
  qsrKds: true,                    // Make Next / counter KDS mode
  onlinePayments: true,
  invoice: true,

  // Not included
  fastPos: false,
  buildYourCombo: false,
  push: false,                     // phone status yes, push notification no
  analytics: false,
  aiChat: false,
  mood: false,
  comboSuggester: false,
  menuInsights: false,
  peakHourAlerts: false,
  dynamicPricingHints: false,
  decisionTreeOptimizer: false,
  reorderIntelligence: false,
}

qsr_growth: {
  tier: 'custom',
  price: 2499,                     // ₹/month
  tableLimit: 0,

  // Everything in starter, plus:
  fastPos: true,                   // dedicated QSR POS page
  buildYourCombo: true,            // Type B combo builder
  push: true,                      // push notifications for "ready"
  analytics: true,                 // order analytics
  aiChat: true,                    // "Ask me" AI fallback in PWA
  frequentItems: true,             // POS frequent items panel
  csvImport: true,
  whatsappKitchenAlerts: true,

  // AI features (Growth)
  menuInsights: true,              // smart menu insights
  comboSuggester: true,            // AI combo suggestions
  peakHourAlerts: true,            // prep alerts by hour/day
}

qsr_pro: {
  tier: 'custom',
  price: 4499,                     // ₹/month
  tableLimit: 20,                  // some QSRs have limited seating

  // Everything in growth, plus:
  delivery: true,                  // QSR delivery (uses cloud kitchen delivery engine)
  comboAnalytics: true,            // which combos sell, margins
  mood: true,                      // AI mood engine
  kitchenNarrator: true,
  profitabilityAnalytics: true,
  menuMatrix: true,

  // AI features (Pro)
  dynamicPricingHints: true,       // pricing suggestions
  decisionTreeOptimizer: true,     // tree dropout analysis
  reorderIntelligence: true,       // repeat customer tracking
}
```

### 8.2 Plan Feature Key Registration

**IMPORTANT:** The `getPlanFeatures()` function in `plans.js` (line 341-357) only merges override keys that exist in the base `ALL_FALSE` object. All new QSR feature keys must be added to `ALL_FALSE` in `plans.js`:

```js
// Add to ALL_FALSE in plans.js:
counterFlow: false,
kioskMode: false,
decisionTree: false,
tokenBoard: false,
fixedCombos: false,
qsrKds: false,
fastPos: false,
buildYourCombo: false,
comboSuggester: false,
menuInsights: false,
peakHourAlerts: false,
dynamicPricingHints: false,
decisionTreeOptimizer: false,
reorderIntelligence: false,
comboAnalytics: false,
frequentItems: false,
```

Without this, QSR plan template overrides would be silently ignored.

### 8.3 Key Pricing Decisions

- **Starter at ₹999** — lower than restaurant starter (₹1,799). QSR is simpler ops. Includes counter flow, kiosk, decision tree, fixed combos, token board — everything a small QSR needs day one.
- **Kiosk + decision tree in starter** — kiosk is just a URL on a tablet (zero infra cost). Decision tree is the differentiator. Both in starter makes it compelling.
- **Fast POS in growth** — staff speed tools are a paid upgrade. Starter uses existing TakeOrderPage with counter mode (functional, not speed-optimized).
- **Delivery in pro** — QSR delivery reuses the cloud kitchen delivery engine (radius/pin-code validation, ETA, rider management). Cross-feature leverage.
- **Pro gets table seating** — some QSRs (Subway, McDonald's) have limited dine-in. Pro unlocks tables.

---

## 9. AI-Powered Owner Features

### 9.1 Smart Menu Insights (Growth)

- Analyzes order data to surface actionable insights
- Examples:
  - "Your Veggie Burger sells 3x more on weekends. Consider running a weekend combo."
  - "Fries are added to 72% of burger orders but only 20% of wrap orders. Upsell fries with wraps."
- Delivered via the existing weekly AI digest (adapt for QSR metrics)
- Also shown as cards on the dashboard home page

### 9.2 Combo Suggester (Growth)

- AI analyzes items frequently ordered together
- Suggests new combo templates:
  - "Customers often order Cheese Burger + Nuggets + Coke together. Create a combo at ₹269 (saves ₹40) to boost AOV?"
- Owner can one-tap create the suggested combo (pre-fills the combo template form)
- Runs weekly as part of the digest, or on-demand from the Combo Builder page

### 9.3 Peak Hour Prep Alerts (Growth)

- AI learns order patterns by hour and day of week
- Push alert to owner via existing WhatsApp kitchen alerts:
  - "Tuesday 12-1 PM typically sees 45 orders. Prep extra burger patties."
- Uses existing `whatsappKitchenAlerts` infrastructure
- Runs daily, alerts sent 1 hour before predicted peak

### 9.4 Dynamic Pricing Hints (Pro)

- Suggestions, not auto-pricing. Owner decides.
- Examples:
  - "Your 2-4 PM slot has 60% fewer orders. Consider a happy hour combo at ₹149."
  - "Token wait time averages 18 min during lunch rush. Consider raising prep staff or simplifying the lunch menu."
- Shown on dashboard as insight cards

### 9.5 Decision Tree Optimizer (Pro)

- Tracks where customers drop off in the decision tree
- Analysis examples:
  - "40% of customers abandon after 'Eat or Drink?' — they choose Drink but your drink menu has only 3 items. Consider adding more options."
  - "The 'Dry Fruit or Sugar Free?' step has 80% choosing Dry Fruit. Consider removing this step and showing all sandwiches together."
- Requires tracking: tree node visited events (logged client-side, sent to server)
- Shown as insights on the Decision Tree builder page

### 9.6 Reorder Intelligence (Pro)

- Track repeat customers by phone number
- Insights:
  - "23 customers ordered 3+ times this month. Top reorder: Burger Meal Deal."
- Feed into customer PWA: returning customer (matched by phone in localStorage) sees "Order again?" with their usual items
- Shown on dashboard + drives PWA personalization

---

## 10. API Changes Summary

### New Endpoints

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/api/v1/public/restaurant/:id/ordering-flow` | None | Get decision tree + ordering mode for PWA/kiosk |
| GET | `/api/v1/public/restaurant/:id/combo-templates` | None | Get active build-your-combo templates |
| POST | `/api/v1/public/restaurant/:id/resolve-counter` | None | Resolve counter table for kiosk/counter self-service (returns tableToken for counter table) |
| GET | `/api/v1/public/orders/:id/queue-position` | None | Get queue position for a token |
| GET | `/api/v1/restaurants/me/combo-templates` | Owner | CRUD combo templates |
| POST | `/api/v1/restaurants/me/combo-templates` | Owner | Create combo template |
| PATCH | `/api/v1/restaurants/me/combo-templates/:id` | Owner | Update combo template |
| DELETE | `/api/v1/restaurants/me/combo-templates/:id` | Owner | Delete combo template |
| GET | `/api/v1/restaurants/me/ordering-flow` | Owner | Get decision tree config |
| PUT | `/api/v1/restaurants/me/ordering-flow` | Owner | Save decision tree config |
| GET | `/api/v1/restaurants/me/frequent-items` | Owner+ | Top 6 items from last 7 days (for POS) |
| GET | `/api/v1/restaurants/me/ai/combo-suggestions` | Owner | AI combo suggestions |
| GET | `/api/v1/restaurants/me/ai/menu-insights` | Owner | AI menu insights |
| GET | `/api/v1/restaurants/me/ai/tree-analytics` | Owner | Decision tree dropout analytics |

### Modified Endpoints

| Method | Path | Controller | Changes |
|--------|------|------------|---------|
| POST | `/api/v1/orders` | `createOrder` in `order.controller.js` (mounted in app.js line 157, uses `requireOrderQuota` middleware) | Generate `tokenNumber` for counter/kiosk orders. Handle combo items (validate combo integrity). For kiosk self-service: auto-resolve counter table using `tableToken: 'counter'` (similar to how `createManualOrder` auto-finds counter table at lines 569-573). |
| POST | `/api/v1/restaurants/:restaurantId/orders/manual` | `createManualOrder` in `order.controller.js` | Same token generation for staff-created counter orders via fast POS. |
| PATCH | `/api/v1/restaurants/me` | `patchMe` in `restaurant.controller.js` | Accept `settings.orderingFlow` (decision tree config). Settings are shallow-merged. |
| POST | `/api/v1/restaurants/:restaurantId/menu/items` | `createItem` in `menu.controller.js` | Support `isCombo`, `comboItems`, `comboSavings` fields. Auto-calculate savings. Add post-save hook: if any item's price changes, recalculate `comboSavings` for combos referencing it. |
| PATCH | `/api/v1/restaurants/:restaurantId/menu/items/:itemId` | `updateItem` in `menu.controller.js` | Same combo field support. Trigger savings recalculation for related combos on price change. |

### New Models/Collections

| Collection | Purpose |
|------------|---------|
| `DailyCounter` | `{ restaurantId, date, counter }` — atomic token number generation |
| `ComboTemplate` | `{ restaurantId, name, price, savings, steps[], isActive }` — build-your-combo templates (separate from Restaurant to avoid document bloat) |

### New/Modified Services

| File | Purpose |
|------|---------|
| `server/src/services/token.service.js` | Token number generation (atomic daily counter) |
| `server/src/services/combo.service.js` | Combo validation, savings calculation, suggestion logic |
| `server/src/services/treeAnalytics.service.js` | Decision tree dropout tracking and analysis (Pro) |

---

## 11. Customer PWA Changes Summary

| Component/File | Changes |
|----------------|---------|
| `App.jsx` | Add `/r/:restaurantId/counter/:tableToken` and `/r/:restaurantId/kiosk` routes |
| New: `CounterSessionLayout.jsx` | Stripped layout for counter/kiosk (no onboarding, no mood, no delivery) |
| New: `DecisionTreeView.jsx` | Renders the guided question flow from `orderingFlow.decisionTree` |
| New: `UpsellPrompt.jsx` | Slide-up guided upsell ("Add a side?", "Make it a combo?") |
| New: `TokenScreen.jsx` | Large token display + live status + queue position + push prompt |
| New: `ComboBuilder.jsx` | Build-your-combo step-by-step picker for Type B combos |
| `OrderConfirmation.jsx` | Enhanced: use `TokenScreen` for counter orders |
| `MenuPage.jsx` / menu components | Show combo badge, savings tag, combo items list |
| `orderStorage.js` | No changes — counter orders don't need local session storage |

---

## 12. Dashboard Changes Summary

| Component/File | Changes |
|----------------|---------|
| New: `QsrPosPage.jsx` | Fast POS — tile grid, category tabs, cart sidebar, frequent items, keyboard shortcuts |
| New: `DecisionTreeBuilder.jsx` | List-based tree builder UI for owner to create guided flow |
| New: `ComboTemplateManager.jsx` | CRUD for build-your-combo templates |
| `KitchenDisplay.jsx` | Rename `cafeMode` → `counterMode`, add QSR to condition, show token numbers, takeaway badge, combo grouping |
| `TokenDisplay.jsx` | Show `tokenNumber` instead of `orderNumber`, add "Now serving" banner, full-screen TV mode |
| `MenuItemForm.jsx` (or equivalent) | Add "This is a combo" toggle, combo item selector, savings display |
| `OnboardingWizard.jsx` | QSR-specific onboarding: set ordering flow mode, create first decision tree, set up kiosk URL |
| Settings pages | QSR settings section: ordering flow mode, decision tree builder link, combo builder link, POS settings |

---

## 13. Socket Events

### New/Modified Events

| Event | Direction | When | Payload addition |
|-------|-----------|------|-----------------|
| `order:new` | Server → Dashboard | Counter/kiosk order placed | `tokenNumber` field |
| `order:updated` | Server → Customer PWA | Status change | `tokenNumber`, `queuePosition` |
| `order:ready` | Server → TokenDisplay | Kitchen marks ready | `tokenNumber` for TV display |

Queue position is calculated on-demand when emitting `order:updated` — count of active orders with lower token numbers.

---

## 14. What's Explicitly Out of Scope

- Swiggy/Zomato integration for QSR
- Auto rider assignment for QSR delivery (uses manual assignment from cloud kitchen engine)
- Visual drag-and-drop tree builder (list-based builder is Phase 1; visual upgrade is future)
- Multi-language decision tree (single language per restaurant for now)
- Combo customization (e.g., "upgrade to large fries for ₹20 more") — future enhancement
- Loyalty/rewards points system
- Customer accounts/login (customers stay anonymous, identified by phone in localStorage)
- Table reservation for QSR (even Pro with table seating uses walk-in only)
