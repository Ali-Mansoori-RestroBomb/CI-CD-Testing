# Inventory Alerts AI — Design Spec

**Date:** 2026-04-06
**Author:** Sahil Shah + Claude
**Status:** Approved

---

## Goal

Detect inventory issues (expiring ingredients, low stock, overstock, waste patterns) and generate actionable offer suggestions for offer-worthy ingredients. Offers use rule-based item/discount selection with Claude-generated copy. Owner reviews suggestions on dashboard and can approve to create combo deals, send WhatsApp blasts, or both. All computation lives in the Brain microservice; Node.js handles data sync, action execution, and caching.

## Architecture

Brain-first. The Brain microservice (FastAPI/Python) computes alerts, generates offers, stores everything in Supabase, and learns from owner actions. Node.js is the integration layer: it triggers Brain scans, caches alerts in MongoDB for fast dashboard loading, executes owner actions (create deal, send WhatsApp), and feeds action patterns back to Brain.

```
DailyStock submit / 8AM cron
        │
        ▼
Node.js triggers POST /brain/inventory/scan { restaurant_id }
        │
        ▼
Brain pulls Ingredient + DailyStock + StockLog from MongoDB
Brain computes 4 alert types
Brain generates offers (rules + Claude copy) for eligible alerts
Brain stores in Supabase inventory_alerts
        │
        ▼
Node.js calls GET /brain/inventory/alerts/{restaurant_id}
Node.js caches in MongoDB InventoryAlert collection
        │
        ▼
Client displays alert cards in DailyStockTab
        │
        ▼
Owner takes action (approve deal / send WhatsApp / dismiss / mark acted)
        │
        ▼
Node.js executes action + calls POST /brain/inventory/action
Brain stores action pattern for future learning
```

## Tech Stack

- Brain: FastAPI, Supabase (inventory_alerts table), Claude API for offer copy
- Server: Node.js + Express + Mongoose (existing patterns)
- Client: React + Tailwind (existing DailyStockTab)

---

## Alert Types

### 1. Expiring

**Trigger:** `ingredient.expiryDate` approaching.

| Condition | Severity |
|-----------|----------|
| 2-3 days until expiry | warning |
| ≤1 day until expiry | critical |

**Offer:** Yes, if `ingredient.offerEligible === true`. Brain finds menu items via recipe links, picks top 2-3 by popularity, applies discount tier (10% if 3+ days, 15% if 2 days, 20% if 1 day), Claude writes title + description.

### 2. Low Stock

**Trigger:** `ingredient.currentStock <= ingredient.minimumStock`.

| Condition | Severity |
|-----------|----------|
| currentStock ≤ minimumStock (but > 50%) | warning |
| currentStock ≤ 50% of minimumStock | critical |

**Offer:** No. Low stock means you can't make more dishes — no point offering discounts. Alert-only with suggested action: "Reorder [ingredient] — current stock is below minimum."

### 3. Overstock

**Trigger:** `currentStock > 3x minimumStock` AND no consumption StockLog entries for the ingredient in 5+ days.

| Condition | Severity |
|-----------|----------|
| Always | info |

**Offer:** Yes, if `ingredient.offerEligible === true`. 15% flat discount. Brain picks menu items via recipe links.

### 4. Waste Pattern

**Trigger:** 3+ DailyStock entries with `varianceReason: 'wastage'` for the same ingredient in the last 7 days.

| Condition | Severity |
|-----------|----------|
| 3+ wastage entries in 7 days | warning |

**Offer:** No. Operational issue — suggested action: "Recurring waste detected for [ingredient]. Review storage conditions or reduce order quantity."

---

## Offer-Eligible Classification

Ingredients are classified as offer-eligible based on their category:

| Category | Offer-Eligible | Rationale |
|----------|---------------|-----------|
| Dairy | Yes | Star ingredients (paneer, cheese, cream) |
| Produce | Yes | Vegetables, fruits drive dishes |
| Meat | Yes | Chicken, mutton, prawns are dish stars |
| Beverages | Yes | Can discount specific drinks |
| Dry Goods | No | Rice, flour — supporting ingredients |
| Spices | No | Used in small quantities across many dishes |
| Oils | No | Supporting ingredient |
| Bakery | No | Bread, buns — usually supporting |
| Other | No | Default conservative |

**Implementation:** New `offerEligible` boolean field on Ingredient model. Defaults set based on category mapping during lazy migration (when categories are first accessed). Owner can override per-ingredient.

---

## Offer Generation (Brain-side)

When an alert fires for an offer-eligible ingredient:

1. **Rule-based selection:**
   - Query recipes that use this ingredient
   - Find linked menu items
   - Rank by order popularity (last 30 days from Order collection)
   - Pick top 2-3 items

2. **Discount tier:**
   - Expiring: 10% (3+ days), 15% (2 days), 20% (1 day)
   - Overstock: 15% flat

3. **Claude-generated copy:**
   - Input: ingredient name, menu item names, discount %, urgency (days to expiry or overstock context)
   - Output: catchy offer title (max 60 chars) + description (max 140 chars)
   - Example: "Paneer Paradise Tonight!" / "Fresh paneer dishes at 20% off — today only!"

4. **Offer structure:**
   ```json
   {
     "menuItems": [{ "menuItemId": "...", "name": "Paneer Tikka", "originalPrice": 299 }],
     "discountPercent": 20,
     "title": "Paneer Paradise Tonight!",
     "description": "Fresh paneer dishes at 20% off — today only!",
     "validFrom": "2026-04-06T18:00:00Z",
     "validUntil": "2026-04-07T00:00:00Z"
   }
   ```

---

## Data Models

### InventoryAlert (new MongoDB model — cache of Brain's Supabase data)

```javascript
{
  restaurantId: ObjectId (ref Restaurant, required),
  ingredientId: ObjectId (ref Ingredient, required),
  ingredientName: String,
  alertType: String (enum: 'expiring', 'low_stock', 'overstock', 'waste_pattern'),
  severity: String (enum: 'info', 'warning', 'critical'),
  details: Schema.Types.Mixed,
  // e.g. { daysUntilExpiry: 2, expiryDate, currentStock, minimumStock, wasteCount, wasteDays }
  suggestedAction: String,
  status: String (enum: 'pending', 'seen', 'acted', 'dismissed', default: 'pending'),
  offer: {
    menuItems: [{ menuItemId: ObjectId, name: String, originalPrice: Number }],
    discountPercent: Number,
    title: String,
    description: String,
    validFrom: Date,
    validUntil: Date,
  },
  offerStatus: String (enum: 'suggested', 'approved', 'rejected', default: null),
  brainAlertId: String, // Supabase UUID for sync
  createdAt: Date,
  actedAt: Date,
}
```

**Indexes:**
- `{ restaurantId: 1, status: 1, createdAt: -1 }` — dashboard listing
- `{ restaurantId: 1, ingredientId: 1, alertType: 1, status: 1 }` — deduplication check

### Ingredient Model Change

Add new field:
```javascript
offerEligible: { type: Boolean, default: null },
```

When `null`, Brain uses the category-based default mapping (Dairy/Produce/Meat/Beverages = eligible). When explicitly set by owner via dashboard, that value takes precedence. Brain reads this field when computing alerts.

---

## API Endpoints

### Brain Trigger (Node.js → Brain)

#### On daily stock submit
After `submitDailyStock` succeeds, Node.js calls:
```
POST /brain/inventory/scan
Body: { restaurant_id }
```
Brain pulls latest data from MongoDB and recomputes alerts.

#### Morning cron (8 AM IST)
For each restaurant with active inventory plan, Node.js calls the same `POST /brain/inventory/scan`.

### Alert Retrieval

#### `GET /restaurants/:restaurantId/brain/inventory-alerts`
Existing route. Node.js calls `brain.inventoryAlerts(restaurantId)`, syncs response into MongoDB `InventoryAlert` collection (upsert by `brainAlertId`), returns alerts to client.

### Owner Actions

All under `POST /api/v1/restaurants/:restaurantId/inventory/alerts/:alertId/...`, gated by `requireOwnerOrManager` and `requirePlanFeature('inventory')`.

#### `POST .../create-deal`
1. Read the alert's `offer` subdoc
2. Create a time-limited combo deal via existing combo deal system
3. Set `offerStatus: 'approved'`, `status: 'acted'`, `actedAt: now`
4. Call `POST /brain/inventory/action` with `{ restaurant_id, alert_id: brainAlertId, action_type: 'create_deal', alert_type, ingredient_id, offer_approved: true }`

#### `POST .../send-whatsapp`
1. Read the alert's `offer` subdoc
2. Query orders from last 30 days for this restaurant, collect unique customer phones
3. Send WhatsApp to each with the offer title + description + restaurant name
4. Set `offerStatus: 'approved'`, `status: 'acted'`, `actedAt: now`
5. Call `POST /brain/inventory/action` with `{ action_type: 'send_whatsapp', ... }`

#### `POST .../create-deal-and-whatsapp`
Combines both actions above.

#### `PATCH .../dismiss`
1. Set `status: 'dismissed'`
2. If offer exists, set `offerStatus: 'rejected'`
3. Call `POST /brain/inventory/action` with `{ action_type: 'dismiss', ... }`

#### `PATCH .../mark-acted`
1. Set `status: 'acted'`, `actedAt: now`
2. Call `POST /brain/inventory/action` with `{ action_type: 'manual_action', ... }`

---

## UI: Alert Cards in DailyStockTab

### Placement
Alert section at the top of DailyStockTab, above the date picker. Only shown when there are active (pending/seen) alerts.

### Layout
- Grouped by severity: critical (red) first, warning (amber), info (blue)
- Each card shows:
  - Left: severity color bar
  - Ingredient name + alert type badge (e.g., "Expiring", "Low Stock")
  - Details text (e.g., "Paneer expires in 2 days — 5kg remaining")
  - Suggested action text
- If offer exists: expandable section with offer preview
  - Claude-generated title + description
  - Menu items with original prices + discounted prices
  - 3 buttons: "Create Deal", "Send WhatsApp", "Both"
- All cards: "Dismiss" and "Mark Acted" as secondary actions
- If >5 alerts: show top 5, "Show all (N)" expandable link

### States
- **No alerts:** Section hidden entirely
- **Loading:** Skeleton placeholders
- **Error:** "Couldn't load alerts" with retry button (non-blocking — rest of DailyStockTab still works)

### InventoryAlertBanner Update
The existing `InventoryAlertBanner` component (used on main inventory page) should be updated to call the same cached MongoDB alerts endpoint instead of hitting the Brain service directly. Shows critical count + top alert message.

---

## Scan Triggers

### 1. On Daily Stock Submit
In `dailyStock.controller.js`, after successful submit:
```javascript
// Fire-and-forget — don't block the submit response
brain.scanInventory(restaurantId).catch(() => {});
```

### 2. Morning Cron (8 AM IST)
Add to `cron.service.js`:
```javascript
export function startInventoryAlertScanCron() {
  cron.schedule('30 2 * * *', async () => { // 2:30 UTC = 8:00 AM IST
    // For each restaurant with active inventory plan
    // Call brain.scanInventory(restaurantId)
  });
}
```

---

## Brain Action Feedback

Every owner action on an alert sends a feedback event to Brain:

```
POST /brain/inventory/action
Body: {
  restaurant_id: String,
  alert_id: String (Supabase UUID),
  action_type: 'create_deal' | 'send_whatsapp' | 'create_deal_and_whatsapp' | 'dismiss' | 'manual_action',
  alert_type: 'expiring' | 'low_stock' | 'overstock' | 'waste_pattern',
  ingredient_id: String (MongoDB ObjectId as string),
  ingredient_name: String,
  offer_approved: Boolean,
}
```

Brain stores this in Supabase and uses it to:
- Adjust alert severity for ingredients/types the owner consistently dismisses
- Prioritize offer suggestions for ingredients/dishes with high approval rates
- Build per-restaurant alert preference profiles over time

---

## Scope

### In scope (Node.js implementation):
- InventoryAlert MongoDB model (cache)
- `offerEligible` field on Ingredient with category-based defaults
- Brain trigger on daily stock submit (fire-and-forget)
- Brain trigger cron (8 AM IST)
- Alert retrieval endpoint (calls Brain, caches in MongoDB)
- Owner action endpoints (create deal, send WhatsApp, both, dismiss, mark acted)
- Brain action feedback calls (fire-and-forget)
- Alert cards UI in DailyStockTab
- Update InventoryAlertBanner to use cached alerts
- `brainClient.js` additions: `scanInventory`, `inventoryAction`

### In scope (Brain implementation — separate Python work):
- `POST /brain/inventory/scan` — pull data from MongoDB, compute 4 alert types, generate offers
- `GET /brain/inventory/alerts/{restaurant_id}` — return computed alerts (already spec'd)
- `POST /brain/inventory/action` — store owner action feedback
- Alert computation logic for 4 types
- Offer generation: rule-based selection + Claude copy
- Supabase `inventory_alerts` table usage
- Pattern learning from owner actions

### Out of scope:
- Cost spike alerts (needs PO price history accumulation)
- Push notifications (WhatsApp only)
- Auto-approval of offers
- Customer targeting beyond "ordered in last 30 days"
- Smart Purchase Suggestions (next feature, separate spec)

---

## Access Control

- **Owner + Manager:** view alerts, approve offers, dismiss/act
- **Owner only:** send WhatsApp blasts (involves messaging customers)
- **Plan gating:** same as inventory — Growth plan and above
