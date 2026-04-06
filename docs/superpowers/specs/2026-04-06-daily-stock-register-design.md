# Daily Stock Register — Design Spec

**Date:** 2026-04-06
**Author:** Sahil Shah + Claude
**Status:** Approved

---

## Goal

Add a daily stock register to the inventory module. Restaurant owners/managers open the app, see today's opening stock (auto-carried from yesterday), enter closing counts at end of day, and the system flags variances between physical count and system-expected values. Category-wise grouping with custom categories support.

## Architecture

Two new Mongoose models (`DailyStock`, `IngredientCategory`), a new `categoryId` field on the existing `Ingredient` model, new API endpoints under the existing inventory route group, a new "Daily Stock" tab in the owner dashboard's InventoryPage, and a WhatsApp reminder cron job.

All daily stock data syncs back to the existing `StockLog` on submit, keeping StockLog as the single audit trail. The DailyStock model is the "register view" — a first-class daily document that's fast to query and supports draft/submit workflow.

## Tech Stack

- Server: Node.js + Express + Mongoose (existing patterns)
- Client: React + Tailwind (existing InventoryPage tab pattern)
- Cron: existing `cron.service.js` pattern
- WhatsApp: existing WhatsApp integration

---

## Data Models

### DailyStock (new)

```javascript
{
  restaurantId: ObjectId (ref Restaurant, required),
  date: Date (date only, no time — stored as midnight UTC),
  status: String (enum: 'draft', 'submitted', default: 'draft'),
  submittedBy: ObjectId (ref User, default: null),
  submittedAt: Date (default: null),
  entries: [{
    ingredientId: ObjectId (ref Ingredient, required),
    openingStock: Number (auto-calculated on creation),
    closingStock: Number (null until entered by owner),
    systemExpected: Number (recalculated on each GET),
    variance: Number (closingStock - systemExpected, calculated on submit),
    varianceReason: String (enum: 'wastage', 'theft', 'spillage', 'measurement_error', 'unrecorded_usage', 'received_unlogged', 'other', default: null),
    varianceNote: String (max 200 chars, optional),
  }],
  timestamps: true,
}
```

**Indexes:**
- `{ restaurantId: 1, date: 1 }` — unique compound index (one register per restaurant per day)

### IngredientCategory (new)

```javascript
{
  restaurantId: ObjectId (ref Restaurant, required),
  name: String (required),
  sortOrder: Number (default: 0),
  isDefault: Boolean (default: false),
  timestamps: true,
}
```

**Indexes:**
- `{ restaurantId: 1, name: 1 }` — unique compound index
- `{ restaurantId: 1, sortOrder: 1 }` — for sorted listing

**Default categories (seeded per restaurant on first access):**
Dairy, Produce, Dry Goods, Beverages, Meat, Spices, Oils, Bakery, Other — all with `isDefault: true`.

### Ingredient Model Change

Add new field:
```javascript
categoryId: { type: Schema.Types.ObjectId, ref: 'IngredientCategory', default: null },
```

The existing `category` string field stays for backward compatibility. New code uses `categoryId`. Old code continues reading the string field.

---

## Lazy Category Migration

When `GET /inventory/categories` is called and no `IngredientCategory` docs exist for that restaurant:

1. Create the 9 default `IngredientCategory` docs with `isDefault: true`
2. Query all ingredients for the restaurant that have a string `category` but no `categoryId`
3. Map each ingredient's string category to the matching `IngredientCategory` by name
4. Bulk update ingredients with the new `categoryId`
5. Return the categories

This runs once per restaurant, transparently. No manual migration needed.

---

## API Endpoints

All under `GET /api/v1/restaurants/:restaurantId/inventory/`, gated by `requireOwnerOrManager` and `requirePlanFeature('inventory')`.

### Daily Stock

#### `GET /daily-stock/:date`

Get or auto-create the daily stock register for a specific date.

**Auto-create logic (when no doc exists for the date):**

1. Fetch all active ingredients for the restaurant
2. For each ingredient, calculate opening stock:
   - If yesterday's DailyStock exists and is submitted → use yesterday's `closingStock`
   - If yesterday's DailyStock exists but is draft → use yesterday's `closingStock` if entered, else fall back to system calculation
   - If no yesterday's doc → aggregate StockLog entries before start-of-date to get running total
3. Calculate `systemExpected` for each ingredient: `openingStock` + sum of today's StockLog entries (purchases add, consumption/waste/production subtract)
4. Create the DailyStock doc with `status: 'draft'`
5. Return the doc

**On subsequent GETs (doc already exists):**
- Recalculate `systemExpected` from latest StockLog data (purchases mid-day update it)
- Update the doc's systemExpected values
- Return the doc

**Response:** Full DailyStock document with entries populated with ingredient name, unit, and categoryId.

#### `PATCH /daily-stock/:date`

Save partial entries. Auto-save from the UI on input blur.

**Request body:**
```json
{
  "entries": [
    { "ingredientId": "...", "closingStock": 4.5 },
    { "ingredientId": "...", "closingStock": 12 }
  ]
}
```

**Behavior:**
- Only updates entries for the provided ingredientIds (partial update)
- Doc must be in `draft` status (400 if submitted)
- Does NOT create StockLog entries (draft only)
- Returns updated doc

#### `POST /daily-stock/:date/submit`

Submit the day's register.

**Validation:**
- All entries must have `closingStock` filled (non-null)
- Any entry where `closingStock !== systemExpected` (beyond a 0.01 tolerance) must have a `varianceReason`

**On submit:**
1. Calculate `variance` for each entry: `closingStock - systemExpected`
2. For each entry with non-zero variance:
   - Create a StockLog entry: `type: 'adjustment'`, `referenceType: 'daily_stock'`, `referenceId: dailyStock._id`, `quantity: variance`, `note: varianceReason + varianceNote`
   - Update `ingredient.currentStock = closingStock`
3. Set `status: 'submitted'`, `submittedBy: req.user.id`, `submittedAt: now`
4. Return updated doc

#### `POST /daily-stock/:date/reopen`

Reopen a submitted day. **Owner only** (not manager).

**On reopen:**
1. Delete all StockLog entries with `referenceType: 'daily_stock'` and `referenceId: dailyStock._id`
2. Recalculate `ingredient.currentStock` for affected ingredients (re-aggregate from StockLog)
3. Set `status: 'draft'`, clear `submittedBy` and `submittedAt`
4. Return updated doc

### Ingredient Categories

#### `GET /inventory/categories`

List all categories for restaurant. Triggers lazy migration if needed. Returns sorted by `sortOrder` then `name`.

#### `POST /inventory/categories`

Create custom category. `{ name, sortOrder? }`. `isDefault` is always `false` for user-created.

#### `PATCH /inventory/categories/:id`

Update name or sortOrder. Cannot edit `isDefault` categories' names (400 error).

#### `DELETE /inventory/categories/:id`

Delete custom category. Cannot delete default categories (400 error). Moves all ingredients in that category to "Other" category.

---

## UI: Daily Stock Tab

New tab in `client/src/pages/owner/InventoryPage.jsx` — positioned as the **first tab** (most used daily).

### Top Bar
- **Date picker:** defaults to today, can browse previous days
- **Status badge:** "Draft" (yellow) or "Submitted" (green)
- **Submit Day button:** primary action, disabled until all closing values filled and variance reasons provided for flagged items
- **Reopen button:** secondary, only visible on submitted days, only for owners

### Desktop — Spreadsheet View

Grouped by category (collapsible sections). Each section has a header: category name + count of ingredients.

| Ingredient | Unit | Opening | Closing | Expected | Variance | Reason |
|------------|------|---------|---------|----------|----------|--------|
| Tomatoes   | kg   | 10      | [input] | 5        | -1 (red) | [dropdown] |
| Onions     | kg   | 20      | [input] | 18       | 0 (green)| — |

- **Opening:** read-only, grey bg
- **Closing:** editable number input, tab-navigable between rows
- **Expected:** read-only, shown after closing is entered
- **Variance:** auto-calculated live, color-coded:
  - Zero: green or no highlight
  - Non-zero: yellow background, red text if negative
- **Reason dropdown:** only appears when variance != 0. Options: Wastage, Theft, Spillage, Measurement Error, Unrecorded Usage, Received Unlogged, Other
- **Note icon:** small icon next to reason that expands a text input for freetext note (optional)
- **Auto-save:** PATCH on input blur — no save button needed

### Mobile — Card View

- Category sections as accordion headers (tap to expand/collapse)
- Each ingredient is a card:
  - Top: ingredient name + unit
  - Row 1: "Opening: 10 kg" (read-only)
  - Row 2: large number input for closing stock
  - Row 3 (if variance): variance amount + reason dropdown
- Same auto-save on blur

### States

- **Empty state:** "No ingredients yet. Add ingredients in the Ingredients tab to start tracking daily stock."
- **Draft state:** all closing fields editable
- **Submitted state:** all fields read-only. Summary banner at top: "X ingredients logged, Y variances flagged"
- **Past date (no doc):** shows "No stock register for this date" with option to create one retroactively

---

## WhatsApp Reminder Cron

Add to existing `cron.service.js`:

- **Schedule:** 10:30 PM IST daily
- **Logic:** For each restaurant with active inventory plan, check if today's DailyStock exists and is `submitted`. If not (missing or draft), send WhatsApp message to the restaurant owner.
- **Message:** "Your daily stock register for today is pending. Log your closing stock to keep inventory accurate."
- **Deep link:** Link to the dashboard daily stock tab

---

## Scope

### In scope:
- DailyStock model + CRUD + submit/reopen
- IngredientCategory model + CRUD + lazy migration
- New `categoryId` field on Ingredient
- Daily Stock tab (spreadsheet desktop, cards mobile)
- Auto-create with opening stock calculation
- SystemExpected recalculation on each page load
- Variance detection with required reasons
- StockLog sync on submit + reversal on reopen
- WhatsApp reminder cron

### Out of scope:
- Inventory Alerts AI (separate spec)
- Smart Purchase Suggestions (separate spec)
- Auto-deduction of stock from orders
- Updating existing Ingredients tab to use categoryId
- Historical daily stock analytics/trends
- Push notifications (WhatsApp only for now)

---

## Access Control

- **Owner + Manager:** can view, edit, and submit daily stock
- **Owner only:** can reopen a submitted day
- **Kitchen/other staff:** no access to daily stock
- **Plan gating:** same as existing inventory — Growth plan and above
