# Inventory Sales Upgrades — Phase 1 (Foundation) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lay the foundation the bills, upload and ledger phases build on — a GST rate table with exempt defaults (#9), purchase tax math, supplier GSTIN/opening balance, a per-supplier item memory with prefill (#8), GST fields on ingredients — and ship the purchase-order item search (#3).

**Architecture:** Pure services (`gstDefaults`, `purchaseTax`, `prefill`) carry all logic and are table-tested; models gain only fields; a new v2 suppliers router exposes CRUD, memory and GST suggestion behind the existing v2 inventory guards; the client gets GST fields on the ingredient sheet, GSTIN fields on the supplier sheet, and a searchable "Add item"/"New order" on purchase orders.

**Tech Stack:** Node.js ESM, Express, Mongoose 8, `node:test` + `mongodb-memory-server` (server); React 18, Vite, Vitest + Testing Library (client).

**Spec:** `docs/superpowers/specs/2026-10-05-inventory-sales-upgrades-design.md` (§4, §5.1–5.3, §6.1, §8, §9, §12 Phase 1)

## Global Constraints

- **Worktree / branch:** `/Users/swatitiwari/Desktop/restrobomb.worktrees/inventory-sales-upgrades`, branch `feat/inventory-sales-upgrades`. Commit locally after each task. **Never push.**
- **Commit trailer:** every commit message ends with exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` — never another model name.
- **v2 only.** Do not touch legacy inventory screens, the legacy `Ingredient` model, or legacy supplier routes (`/inventory/suppliers`). Legacy clients must keep working with the extended `Supplier` model (fields are additive).
- **Server tests:** `cd server && node --test <file…>` (files import `node:test`). **Client tests:** `cd client && npx vitest run <file…>`. In this shell `grep` is ugrep — use `/usr/bin/grep`.
- **Baseline failures** (pre-existing on `origin/main`, not regressions): server — `expenses.controller summary` (2 tests), `quickPurchase controller` (2), `closeRegister … I3b`, `expenses.integration closeShift`; client — `MasterRegisterPage`, `logWaste`, `packagingRules`, `recipeUnitsEditor` (3). Record per task that no NEW failure appeared.
- **Allowed GST rates (percent):** `[0, 0.25, 3, 5, 12, 18, 28, 40]` — `12` and `28` stay valid because bills dated before 22-Sep-2025 carry them.
- **GSTIN format:** `/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/` (uppercase after trim). State code = first two digits.
- **Prefill order (spec §5.3):** this supplier's SupplierItem → any SupplierItem for the ingredient (most recent `lastBilledAt`, then `updatedAt`) → IngredientV2 `gstRatePercent` → HSN default → none.
- **`gstRateSource` values:** `'hsn_default' | 'owner' | 'invoice' | null`. Nothing automatic may overwrite `'owner'`.
- **Copy (verbatim):** invalid GSTIN → `That GSTIN is not valid`; invalid rate → `GST rate must be one of 0, 0.25, 3, 5, 12, 18, 28 or 40`; invalid HSN → `HSN code must be 4 to 8 digits`; supplier not found → `Supplier not found`.
- **HSN table is data, not law.** `HSN_TABLE_META.ownerReviewed` stays `false` in this phase; the release checklist (Task 7 Step 7) requires the owner to verify rates against the current CBIC schedule before any outlet sees them.

## Review Focus

1. **A GSTIN typed in lowercase or with spaces** (`27aaacz1234a1z5 `) must be accepted and stored uppercase-trimmed — Task 3 model test and Task 4 controller test pin it.
2. **Rounding:** an intra-state line whose GST is an odd number of paise (taxable ₹10.01 at 5% → 0.5005) must split into CGST + SGST that sum to the inter-state IGST within 1 paisa, and totals must carry an explicit round-off to whole rupees — Task 2 tests pin both.
3. **An owner-set GST rate must survive** the backfill script and any re-suggestion — Task 5 test pins it.
4. **Ambiguous HSN** (paneer 0% vs cheese 5% both under 0406) must return `null` from `rateForHsn`, not a guess — Task 1 test pins it.
5. **"Add item" on a purchase order must not add a duplicate ingredient** (the server refuses duplicates with a 400 the owner would see as an error) — Task 7 test pins that already-ordered ingredients are not offered.

---

## File Structure

| File | Status | Responsibility |
|---|---|---|
| `server/src/data/hsnPurchaseRates.js` | create | HSN table rows + `GST_RATES` + meta |
| `server/src/services/v2/gstDefaults.js` | create | `suggestHsn`, `rateForHsn`, `isValidGstRate`, `isValidHsn` |
| `server/src/services/v2/purchaseTax.js` | create | GSTIN/state helpers, `taxModeFor`, `computeLine`, `computeTotals`, `landedCostPerStockUnit` |
| `server/src/models/Supplier.js` | modify | + gstin, stateCode, address, openingBalance, openingBalanceAt |
| `server/src/models/v2/Ingredient.js` | modify | + hsnCode, gstRatePercent, gstRateSource |
| `server/src/models/v2/SupplierItem.js` | create | per-supplier item memory |
| `server/src/models/Restaurant.js` | modify | + `settings.inventory.purchaseGstInCost` |
| `server/src/services/v2/prefill.js` | create | `prefillLine` |
| `server/src/controllers/v2/suppliers.controller.js` | create | v2 supplier CRUD, items, prefill, GST suggest/rates |
| `server/src/routes/v2/stock.routes.js` | modify | mount the above |
| `server/src/controllers/v2/ingredient.controller.js` | modify | GST fields on create/update |
| `server/src/controllers/v2/stock.controller.js` | modify | pass GST fields through `listStock` rows |
| `server/src/scripts/backfill-supplier-items.js` | create | idempotent SupplierItem backfill |
| `server/src/scripts/backfill-ingredient-gst.js` | create | idempotent HSN suggestion backfill |
| `client/src/api/suppliersV2.js` | create | client wrappers |
| `client/src/pages/owner/inventory/v2/GstFields.jsx` | create | HSN + GST rate inputs with suggestion |
| `client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx` | modify | render GstFields, send hsnCode/gstRatePercent |
| `client/src/pages/owner/inventory/v2/purchasing/OrderSuppliesV2.jsx` | modify | SupplierSheet GSTIN/state/address/opening balance via v2 API; "New order" |
| `client/src/pages/owner/inventory/v2/purchasing/AddItemPicker.jsx` | create | searchable picker (#3) |
| `client/src/pages/owner/inventory/v2/purchasing/NewOrderSheet.jsx` | create | supplier + first item → create PO |
| `client/src/pages/owner/inventory/v2/purchasing/PoSheet.jsx` | modify | AddItemPicker on drafts |

---

### Task 1: HSN purchase-rate table and GST defaults (#9)

**Files:**
- Create: `server/src/data/hsnPurchaseRates.js`
- Create: `server/src/services/v2/gstDefaults.js`
- Test: `server/src/services/v2/gstDefaults.test.js`

**Interfaces:**
- Produces: `GST_RATES: number[]`, `HSN_PURCHASE_RATES: {hsn, description, ratePercent, keywords: string[], note}[]`, `HSN_TABLE_META`; `suggestHsn(name: string, category?: string) → {hsnCode, ratePercent, description, note, matchedKeyword} | null`; `rateForHsn(hsn: string) → number | null`; `isValidGstRate(r) → boolean`; `isValidHsn(h) → boolean`.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/gstDefaults.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestHsn, rateForHsn, isValidGstRate, isValidHsn } from './gstDefaults.js';
import { HSN_PURCHASE_RATES, GST_RATES, HSN_TABLE_META } from '../../data/hsnPurchaseRates.js';

test('every table row is well-formed', () => {
  for (const row of HSN_PURCHASE_RATES) {
    assert.match(row.hsn, /^\d{4,8}$/, row.description);
    assert.ok(GST_RATES.includes(row.ratePercent), `${row.description} rate ${row.ratePercent}`);
    assert.ok(Array.isArray(row.keywords) && row.keywords.length > 0, row.description);
    for (const k of row.keywords) assert.equal(k, k.toLowerCase(), `${k} must be lowercase`);
  }
  assert.equal(HSN_TABLE_META.ownerReviewed, false);
});

test('fresh vegetables, fresh milk and eggs default to 0%', () => {
  for (const name of ['Onion', 'Tomato (local)', 'Potato 25kg sack', 'Fresh Milk', 'Eggs tray']) {
    const s = suggestHsn(name);
    assert.ok(s, `${name} should match`);
    assert.equal(s.ratePercent, 0, `${name} → ${s.description}`);
  }
});

test('the longest keyword wins, so "butter milk" is not butter', () => {
  assert.equal(suggestHsn('Amul Butter').ratePercent, 5);
  assert.equal(suggestHsn('Butter Milk 500ml').hsnCode, '0403');
});

test('matches whole words only — "oil" does not match "boiled"', () => {
  assert.equal(suggestHsn('Boiled item'), null);
});

test('longer phrases beat single words: tomato sauce is a sauce, milk powder is not fresh milk', () => {
  assert.equal(suggestHsn('Tomato Sauce 1kg').hsnCode, '2103');
  assert.equal(suggestHsn('Milk Powder').ratePercent, 5);
});

test('category fallback for vegetables when the name says nothing', () => {
  const s = suggestHsn('Lauki', 'Vegetables');
  assert.equal(s.ratePercent, 0);
  assert.equal(suggestHsn('Lauki', 'Other'), null);
});

test('rateForHsn: unique rate → number; ambiguous (paneer 0 vs cheese 5) → null; unknown → null', () => {
  assert.equal(rateForHsn('0703'), 0);
  assert.equal(rateForHsn('0406'), null);
  assert.equal(rateForHsn('9999'), null);
});

test('validators', () => {
  for (const r of [0, 0.25, 3, 5, 12, 18, 28, 40, '5']) assert.equal(isValidGstRate(r), true, String(r));
  for (const r of [1, 7.5, -5, 'abc', null, undefined]) assert.equal(isValidGstRate(r), false, String(r));
  for (const h of ['0401', '04012000', '07031010']) assert.equal(isValidHsn(h), true, h);
  for (const h of ['401', '040120001', '04A1', '']) assert.equal(isValidHsn(h), false, h);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/services/v2/gstDefaults.test.js`
Expected: FAIL with `Cannot find module` for `gstDefaults.js` / `hsnPurchaseRates.js`.

- [ ] **Step 3: Create the table**

Create `server/src/data/hsnPurchaseRates.js`:
```js
/**
 * GST rates for goods a restaurant commonly BUYS (spec 2026-10-05 §4, §5.2).
 *
 * Data, not law. Rates follow the CBIC goods rate schedule as rationalised from
 * 22-Sep-2025. They are DEFAULTS only: the rate printed on a supplier's bill
 * always wins, and the owner can override per ingredient. `ownerReviewed`
 * stays false until the owner has checked every row against the current CBIC
 * schedule (plan Phase 1, Task 7 Step 7) — no outlet sees these until then.
 *
 * Several goods are taxed differently loose vs pre-packaged-and-labelled; the
 * row's default is the common restaurant case and `note` says when it differs.
 * Keywords are lowercase whole words/phrases matched against the item name.
 */
export const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40];

export const HSN_TABLE_META = {
  source: 'CBIC GST rate schedule for goods (as rationalised from 22-Sep-2025)',
  compiledAt: '2026-10-05',
  ownerReviewed: false,
};

export const HSN_PURCHASE_RATES = [
  // Vegetables and fruit (fresh / chilled)
  { hsn: '0701', description: 'Potatoes, fresh', ratePercent: 0, keywords: ['potato', 'potatoes', 'aloo'], note: '' },
  { hsn: '0702', description: 'Tomatoes, fresh', ratePercent: 0, keywords: ['tomato', 'tomatoes', 'tamatar'], note: '' },
  { hsn: '0703', description: 'Onions, garlic, leeks, fresh', ratePercent: 0, keywords: ['onion', 'onions', 'pyaz', 'garlic', 'lahsun', 'spring onion'], note: '' },
  { hsn: '0704', description: 'Cabbage, cauliflower, broccoli, fresh', ratePercent: 0, keywords: ['cabbage', 'cauliflower', 'gobhi', 'broccoli'], note: '' },
  { hsn: '0706', description: 'Carrots, radish, beetroot, fresh', ratePercent: 0, keywords: ['carrot', 'carrots', 'gajar', 'radish', 'mooli', 'beetroot'], note: '' },
  { hsn: '0707', description: 'Cucumbers, fresh', ratePercent: 0, keywords: ['cucumber', 'kheera'], note: '' },
  { hsn: '0709', description: 'Other vegetables, fresh (incl. leafy, chillies, capsicum, mushrooms)', ratePercent: 0, keywords: ['capsicum', 'green chilli', 'chilli', 'coriander', 'dhaniya', 'mint', 'pudina', 'spinach', 'palak', 'lettuce', 'mushroom', 'mushrooms', 'ginger', 'adrak', 'lemon', 'nimbu', 'curry leaves', 'beans', 'peas', 'brinjal', 'okra', 'bhindi'], note: 'Frozen or dried vegetables are taxed differently.' },
  { hsn: '0803', description: 'Bananas, fresh', ratePercent: 0, keywords: ['banana', 'bananas', 'kela'], note: '' },
  { hsn: '0810', description: 'Other fruit, fresh', ratePercent: 0, keywords: ['apple', 'mango', 'papaya', 'pineapple', 'watermelon', 'pomegranate', 'grapes', 'strawberry'], note: 'Dried fruit and nuts are taxed differently.' },
  // Dairy and eggs
  { hsn: '0401', description: 'Milk, fresh or UHT, not concentrated', ratePercent: 0, keywords: ['milk', 'doodh', 'toned milk', 'full cream milk'], note: 'Condensed or powdered milk is taxed differently.' },
  { hsn: '0402', description: 'Milk powder, condensed milk', ratePercent: 5, keywords: ['milk powder', 'skimmed milk powder', 'condensed milk', 'milkmaid'], note: '' },
  { hsn: '0403', description: 'Curd, dahi, lassi, buttermilk', ratePercent: 5, keywords: ['curd', 'dahi', 'lassi', 'butter milk', 'buttermilk', 'chaas', 'yogurt', 'yoghurt'], note: 'Loose (not pre-packaged) is 0%.' },
  { hsn: '0405', description: 'Butter, ghee', ratePercent: 5, keywords: ['butter', 'ghee'], note: '' },
  { hsn: '0406', description: 'Paneer, chena', ratePercent: 0, keywords: ['paneer', 'chena', 'cottage cheese'], note: '' },
  { hsn: '0406', description: 'Cheese', ratePercent: 5, keywords: ['cheese', 'mozzarella', 'cheddar', 'cheese slice'], note: '' },
  { hsn: '0407', description: 'Eggs, in shell', ratePercent: 0, keywords: ['egg', 'eggs', 'anda'], note: '' },
  // Meat and fish (fresh / chilled)
  { hsn: '0207', description: 'Poultry meat, fresh or chilled', ratePercent: 0, keywords: ['chicken', 'murgh'], note: 'Frozen, pre-packaged and labelled is 5%.' },
  { hsn: '0204', description: 'Mutton / goat meat, fresh or chilled', ratePercent: 0, keywords: ['mutton', 'goat meat', 'lamb'], note: 'Frozen, pre-packaged and labelled is 5%.' },
  { hsn: '0302', description: 'Fish, fresh or chilled', ratePercent: 0, keywords: ['fish', 'pomfret', 'surmai', 'rohu'], note: 'Frozen, pre-packaged and labelled is 5%.' },
  // Grains, pulses, flour
  { hsn: '1006', description: 'Rice', ratePercent: 5, keywords: ['rice', 'basmati', 'chawal'], note: 'Loose (not pre-packaged) is 0%.' },
  { hsn: '1101', description: 'Wheat flour (atta), maida', ratePercent: 5, keywords: ['atta', 'wheat flour', 'maida', 'flour'], note: 'Loose (not pre-packaged) is 0%.' },
  { hsn: '0713', description: 'Pulses (dal), dried', ratePercent: 5, keywords: ['dal', 'daal', 'chana', 'rajma', 'moong', 'masoor', 'urad', 'toor', 'arhar'], note: 'Loose (not pre-packaged) is 0%.' },
  { hsn: '1905', description: 'Bread, pav, buns, pizza base', ratePercent: 0, keywords: ['bread', 'pav', 'bun', 'buns', 'pizza base'], note: 'Cakes, biscuits and pastry are taxed differently.' },
  { hsn: '1902', description: 'Pasta, noodles', ratePercent: 5, keywords: ['pasta', 'noodles', 'spaghetti', 'penne', 'macaroni'], note: '' },
  // Oils, sugar, salt, beverages base
  { hsn: '1512', description: 'Edible vegetable oils', ratePercent: 5, keywords: ['oil', 'refined oil', 'sunflower oil', 'mustard oil', 'groundnut oil', 'olive oil', 'palm oil'], note: '' },
  { hsn: '1701', description: 'Sugar', ratePercent: 5, keywords: ['sugar', 'cheeni'], note: '' },
  { hsn: '2501', description: 'Salt', ratePercent: 0, keywords: ['salt', 'namak'], note: '' },
  { hsn: '0902', description: 'Tea', ratePercent: 5, keywords: ['tea', 'chai patti', 'tea leaves'], note: '' },
  { hsn: '0901', description: 'Coffee, beans or ground', ratePercent: 5, keywords: ['coffee', 'coffee beans'], note: '' },
  { hsn: '0910', description: 'Spices (turmeric, dried chilli, cumin, pepper, masalas)', ratePercent: 5, keywords: ['turmeric', 'haldi', 'jeera', 'cumin', 'pepper', 'masala', 'garam masala', 'red chilli powder', 'coriander powder'], note: 'Fresh ginger, garlic and green chilli are vegetables (0%).' },
  { hsn: '2103', description: 'Sauces, ketchup, mayonnaise', ratePercent: 5, keywords: ['sauce', 'tomato sauce', 'chilli sauce', 'soya sauce', 'ketchup', 'mayonnaise', 'mayo'], note: '' },
  { hsn: '2201', description: 'Packaged drinking water', ratePercent: 5, keywords: ['water bottle', 'packaged water', 'mineral water'], note: '' },
  { hsn: '2202', description: 'Aerated / carbonated soft drinks', ratePercent: 40, keywords: ['coke', 'pepsi', 'soft drink', 'aerated', 'soda', 'sprite', 'thums up'], note: '' },
  { hsn: '2105', description: 'Ice cream', ratePercent: 5, keywords: ['ice cream'], note: '' },
  { hsn: '1806', description: 'Chocolate', ratePercent: 5, keywords: ['chocolate', 'cocoa'], note: '' },
  // Packaging and consumables
  { hsn: '4819', description: 'Paper/paperboard boxes and cartons', ratePercent: 5, keywords: ['carton', 'paper box', 'pizza box', 'kraft box'], note: '' },
  { hsn: '3923', description: 'Plastic containers and packaging', ratePercent: 18, keywords: ['plastic container', 'container', 'cling wrap', 'plastic bag'], note: '' },
  { hsn: '3402', description: 'Detergents and cleaning preparations', ratePercent: 18, keywords: ['detergent', 'dishwash', 'cleaner', 'floor cleaner'], note: '' },
  { hsn: '2711', description: 'LPG (commercial cylinder)', ratePercent: 18, keywords: ['lpg', 'gas cylinder', 'commercial cylinder'], note: '' },
];
```

- [ ] **Step 4: Create the service**

Create `server/src/services/v2/gstDefaults.js`:
```js
import { HSN_PURCHASE_RATES, GST_RATES } from '../../data/hsnPurchaseRates.js';

/**
 * GST defaults for purchased goods (spec 2026-10-05 §5.2, item #9).
 * Pure — no database. A suggestion is a starting point the owner can change;
 * nothing here ever decides a rate on a posted bill.
 */

const norm = (s) => ` ${String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;

// Longest keyword first, so "butter milk" is tried before "butter" and "milk".
const KEYWORDS = HSN_PURCHASE_RATES
  .flatMap((row) => row.keywords.map((k) => ({ k: ` ${k} `, row })))
  .sort((a, b) => b.k.length - a.k.length);

// Category names that on their own imply a default (only where unambiguous).
const CATEGORY_DEFAULTS = {
  vegetable: '0709', vegetables: '0709', veggies: '0709', sabzi: '0709',
  fruit: '0810', fruits: '0810',
};

function toSuggestion(row, matchedKeyword) {
  return {
    hsnCode: row.hsn,
    ratePercent: row.ratePercent,
    description: row.description,
    note: row.note || '',
    matchedKeyword,
  };
}

export function suggestHsn(name, category) {
  const n = norm(name);
  for (const { k, row } of KEYWORDS) {
    if (n.includes(k)) return toSuggestion(row, k.trim());
  }
  const c = norm(category).trim();
  const hsn = CATEGORY_DEFAULTS[c];
  if (hsn) {
    const row = HSN_PURCHASE_RATES.find((r) => r.hsn === hsn);
    if (row) return toSuggestion(row, null);
  }
  return null;
}

/** The single rate for an HSN code, or null when unknown or when rows disagree (e.g. 0406). */
export function rateForHsn(hsn) {
  const h = String(hsn || '');
  const rates = new Set(HSN_PURCHASE_RATES.filter((r) => h.startsWith(r.hsn)).map((r) => r.ratePercent));
  return rates.size === 1 ? [...rates][0] : null;
}

export function isValidGstRate(r) {
  if (r === null || r === undefined || r === '') return false;
  const n = Number(r);
  return Number.isFinite(n) && GST_RATES.includes(n);
}

export function isValidHsn(h) {
  return /^\d{4,8}$/.test(String(h ?? ''));
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `cd server && node --test src/services/v2/gstDefaults.test.js`
Expected: PASS (8 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/data/hsnPurchaseRates.js server/src/services/v2/gstDefaults.js server/src/services/v2/gstDefaults.test.js
git commit -m "feat(inventory): HSN purchase-rate table and GST defaults (exempt dairy/veg default 0%)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Purchase tax math (#8)

**Files:**
- Create: `server/src/services/v2/purchaseTax.js`
- Test: `server/src/services/v2/purchaseTax.test.js`

**Interfaces:**
- Produces: `normaliseGstin(s) → string`, `isValidGstin(s) → boolean`, `stateCodeFromGstin(s) → string | null`, `taxModeFor({supplierGstin, supplierStateCode, restaurantGstin, restaurantStateCode}) → 'intra' | 'inter' | 'unregistered'`, `computeLine({qty, unitPrice, discount, gstRatePercent, cess}, taxMode) → {taxableValue, cgst, sgst, igst, cess, lineTotal}`, `computeTotals(lines) → {taxable, cgst, sgst, igst, cess, subtotal, roundOff, grandTotal}`, `landedCostPerStockUnit(line, {gstInCost}) → number`. Phase 2's bill posting consumes all of these.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/purchaseTax.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normaliseGstin, isValidGstin, stateCodeFromGstin, taxModeFor,
  computeLine, computeTotals, landedCostPerStockUnit,
} from './purchaseTax.js';

const MH = '27AAACZ1234A1Z5';
const KA = '29AAACZ1234A1Z1';

test('GSTIN is trimmed and uppercased before validation; state is the first two digits', () => {
  assert.equal(normaliseGstin(' 27aaacz1234a1z5 '), MH);
  assert.equal(isValidGstin(' 27aaacz1234a1z5 '), true);
  assert.equal(isValidGstin('27AAACZ1234A1X5'), false); // 14th char must be Z
  assert.equal(isValidGstin(''), false);
  assert.equal(stateCodeFromGstin(MH), '27');
  assert.equal(stateCodeFromGstin('nonsense'), null);
});

test('tax mode: same state → intra, different → inter, no supplier GSTIN → unregistered', () => {
  assert.equal(taxModeFor({ supplierGstin: MH, restaurantGstin: '27BBBBB1234B1Z9' }), 'intra');
  assert.equal(taxModeFor({ supplierGstin: KA, restaurantGstin: MH }), 'inter');
  assert.equal(taxModeFor({ supplierGstin: KA, restaurantStateCode: '29' }), 'intra');
  assert.equal(taxModeFor({ supplierGstin: '', restaurantGstin: MH }), 'unregistered');
  assert.equal(taxModeFor({ supplierGstin: KA }), 'intra', 'restaurant state unknown → intra');
});

test('intra-state line splits GST into equal CGST and SGST', () => {
  const l = computeLine({ qty: 2, unitPrice: 500, gstRatePercent: 5 }, 'intra');
  assert.deepEqual(l, { taxableValue: 1000, cgst: 25, sgst: 25, igst: 0, cess: 0, lineTotal: 1050 });
});

test('inter-state line charges IGST only', () => {
  const l = computeLine({ qty: 2, unitPrice: 500, gstRatePercent: 5 }, 'inter');
  assert.deepEqual(l, { taxableValue: 1000, cgst: 0, sgst: 0, igst: 50, cess: 0, lineTotal: 1050 });
});

test('odd-paise GST: CGST + SGST stay within 1 paisa of IGST', () => {
  const intra = computeLine({ qty: 1, unitPrice: 10.01, gstRatePercent: 5 }, 'intra');
  const inter = computeLine({ qty: 1, unitPrice: 10.01, gstRatePercent: 5 }, 'inter');
  assert.ok(Math.abs(intra.cgst + intra.sgst - inter.igst) <= 0.01, JSON.stringify({ intra, inter }));
});

test('discount reduces the taxable value; unregistered supplier charges no GST; exempt rate is 0', () => {
  assert.equal(computeLine({ qty: 10, unitPrice: 40, discount: 25, gstRatePercent: 5 }, 'intra').taxableValue, 375);
  const u = computeLine({ qty: 1, unitPrice: 100, gstRatePercent: 18 }, 'unregistered');
  assert.deepEqual([u.cgst, u.sgst, u.igst, u.lineTotal], [0, 0, 0, 100]);
  assert.equal(computeLine({ qty: 5, unitPrice: 30, gstRatePercent: 0 }, 'intra').lineTotal, 150);
});

test('cess is added as given; negatives are refused', () => {
  assert.equal(computeLine({ qty: 1, unitPrice: 100, gstRatePercent: 28, cess: 12 }, 'inter').lineTotal, 140);
  assert.throws(() => computeLine({ qty: -1, unitPrice: 10, gstRatePercent: 5 }, 'intra'), /negative/);
  assert.throws(() => computeLine({ qty: 1, unitPrice: 10, discount: 20, gstRatePercent: 5 }, 'intra'), /discount/i);
});

test('totals sum the lines and round to whole rupees with an explicit round-off', () => {
  const lines = [
    computeLine({ qty: 3, unitPrice: 33.33, gstRatePercent: 5 }, 'intra'),  // 99.99 + 2.50 + 2.50
    computeLine({ qty: 1, unitPrice: 50.2, gstRatePercent: 0 }, 'intra'),
  ];
  const t = computeTotals(lines);
  assert.equal(t.taxable, 150.19);
  assert.equal(t.cgst + t.sgst, 5);
  assert.equal(t.subtotal, 155.19);
  assert.equal(t.grandTotal, 155);
  assert.equal(t.roundOff, -0.19);
});

test('landed cost per stock unit includes GST only when gstInCost', () => {
  const line = { taxableValue: 1000, cgst: 25, sgst: 25, igst: 0, cess: 0, stockQty: 20 };
  assert.equal(landedCostPerStockUnit(line, { gstInCost: true }), 52.5);
  assert.equal(landedCostPerStockUnit(line, { gstInCost: false }), 50);
  assert.throws(() => landedCostPerStockUnit({ ...line, stockQty: 0 }, { gstInCost: true }), /stock quantity/);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/services/v2/purchaseTax.test.js`
Expected: FAIL with `Cannot find module './purchaseTax.js'`.

- [ ] **Step 3: Implement**

Create `server/src/services/v2/purchaseTax.js`:
```js
/**
 * Purchase-side GST math (spec 2026-10-05 §5.4, item #8). Pure.
 *
 * Money is rounded to paise at each line, the way bills are printed; the bill
 * total is rounded to whole rupees with an explicit round-off, the way Indian
 * tax invoices show it. Intra-state GST is split into equal CGST and SGST
 * halves, each rounded independently; inter-state is a single IGST.
 */

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r6 = (n) => Math.round((Number(n) + Number.EPSILON) * 1e6) / 1e6;

export function normaliseGstin(s) {
  return String(s ?? '').trim().toUpperCase();
}

export function isValidGstin(s) {
  return GSTIN_RE.test(normaliseGstin(s));
}

export function stateCodeFromGstin(s) {
  const g = normaliseGstin(s);
  return GSTIN_RE.test(g) ? g.slice(0, 2) : null;
}

export function taxModeFor({ supplierGstin, supplierStateCode, restaurantGstin, restaurantStateCode } = {}) {
  if (!isValidGstin(supplierGstin)) return 'unregistered';
  const supplierState = stateCodeFromGstin(supplierGstin) || supplierStateCode || null;
  const restaurantState = stateCodeFromGstin(restaurantGstin) || restaurantStateCode || null;
  if (!restaurantState || !supplierState) return 'intra';
  return supplierState === restaurantState ? 'intra' : 'inter';
}

export function computeLine({ qty, unitPrice, discount = 0, gstRatePercent = 0, cess = 0 }, taxMode) {
  const q = Number(qty);
  const p = Number(unitPrice);
  const d = Number(discount) || 0;
  const rate = Number(gstRatePercent) || 0;
  const c = Number(cess) || 0;
  if (![q, p, d, rate, c].every((n) => Number.isFinite(n) && n >= 0)) {
    throw new Error('Quantity, price, discount, GST rate and cess cannot be negative');
  }
  const gross = q * p;
  if (d > gross + 1e-9) throw new Error('A discount cannot be larger than the line amount');
  const taxableValue = r2(gross - d);
  let cgst = 0; let sgst = 0; let igst = 0;
  if (taxMode === 'intra') {
    cgst = r2((taxableValue * rate) / 200);
    sgst = cgst;
  } else if (taxMode === 'inter') {
    igst = r2((taxableValue * rate) / 100);
  }
  const cessAmt = taxMode === 'unregistered' ? 0 : r2(c);
  const lineTotal = r2(taxableValue + cgst + sgst + igst + cessAmt);
  return { taxableValue, cgst, sgst, igst, cess: cessAmt, lineTotal };
}

export function computeTotals(lines = []) {
  const sum = (k) => r2(lines.reduce((s, l) => s + (Number(l[k]) || 0), 0));
  const taxable = sum('taxableValue');
  const cgst = sum('cgst');
  const sgst = sum('sgst');
  const igst = sum('igst');
  const cess = sum('cess');
  const subtotal = r2(taxable + cgst + sgst + igst + cess);
  const grandTotal = Math.round(subtotal);
  return { taxable, cgst, sgst, igst, cess, subtotal, roundOff: r2(grandTotal - subtotal), grandTotal };
}

export function landedCostPerStockUnit(line, { gstInCost }) {
  const qty = Number(line.stockQty);
  if (!(qty > 0)) throw new Error('A line needs a stock quantity above 0 to cost it');
  const tax = gstInCost ? (Number(line.cgst) || 0) + (Number(line.sgst) || 0) + (Number(line.igst) || 0) + (Number(line.cess) || 0) : 0;
  return r6(((Number(line.taxableValue) || 0) + tax) / qty);
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd server && node --test src/services/v2/purchaseTax.test.js`
Expected: PASS (9 tests). If `odd-paise` or `totals` fails, fix the rounding in the implementation, never the expected values.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/purchaseTax.js server/src/services/v2/purchaseTax.test.js
git commit -m "feat(inventory): purchase GST math — CGST/SGST vs IGST, round-off, landed cost

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Schema — supplier GST fields, ingredient GST fields, SupplierItem, GST-in-cost setting

**Files:**
- Modify: `server/src/models/Supplier.js`
- Modify: `server/src/models/v2/Ingredient.js` (after `costHistory`)
- Create: `server/src/models/v2/SupplierItem.js`
- Modify: `server/src/models/Restaurant.js` (`settings.inventory`, ~line 279)
- Test: `server/src/models/v2/supplierGst.test.js` (new)

**Interfaces:**
- Consumes: `normaliseGstin`, `isValidGstin`, `stateCodeFromGstin` (Task 2); `GST_RATES` (Task 1); `isValidHsn` (Task 1).
- Produces: `Supplier.{gstin, stateCode, address, openingBalance, openingBalanceAt}`; `IngredientV2.{hsnCode, gstRatePercent, gstRateSource}`; model `SupplierItem` (`supplieritems_v2`) with fields `{restaurantId, supplierId, ingredientId, supplierItemName, aliases, purchaseUnit, packSize, lastPrice, lastPricePerStockUnit, mrp, hsnCode, gstRatePercent, lastBilledAt, lastInvoiceId, isPreferred, isActive}`; `Restaurant.settings.inventory.purchaseGstInCost` (default `true`).

- [ ] **Step 1: Write the failing test**

Create `server/src/models/v2/supplierGst.test.js`:
```js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Supplier, Ingredient, SupplierItem, Restaurant;
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri());
  Supplier = (await import('../Supplier.js')).default;
  Ingredient = (await import('./Ingredient.js')).default;
  SupplierItem = (await import('./SupplierItem.js')).default;
  Restaurant = (await import('../Restaurant.js')).default;
  await SupplierItem.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([Supplier, Ingredient, SupplierItem].map((m) => m.deleteMany({}))); });

const rid = () => new mongoose.Types.ObjectId();

test('supplier GSTIN is stored uppercase-trimmed and fills stateCode', async () => {
  const s = await Supplier.create({ restaurantId: rid(), name: 'Hyperpure', gstin: ' 27aaacz1234a1z5 ' });
  assert.equal(s.gstin, '27AAACZ1234A1Z5');
  assert.equal(s.stateCode, '27');
  assert.equal(s.openingBalance, 0);
});

test('an invalid GSTIN is refused; an empty one is allowed', async () => {
  await assert.rejects(Supplier.create({ restaurantId: rid(), name: 'X', gstin: '12345' }), /GSTIN is not valid/);
  const s = await Supplier.create({ restaurantId: rid(), name: 'Local sabziwala', gstin: '' });
  assert.equal(s.gstin, undefined);
});

test('ingredient GST fields validate rate and HSN', async () => {
  const base = { restaurantId: rid(), name: 'Onion', unit: 'kg' };
  const ok = await Ingredient.create({ ...base, hsnCode: '0703', gstRatePercent: 0, gstRateSource: 'hsn_default' });
  assert.deepEqual([ok.hsnCode, ok.gstRatePercent, ok.gstRateSource], ['0703', 0, 'hsn_default']);
  await assert.rejects(Ingredient.create({ ...base, gstRatePercent: 7 }), /GST rate must be one of/);
  await assert.rejects(Ingredient.create({ ...base, hsnCode: '07' }), /HSN code must be 4 to 8 digits/);
  const none = await Ingredient.create({ ...base, name: 'Lauki' });
  assert.equal(none.gstRatePercent, null);
  assert.equal(none.gstRateSource, null);
});

test('one SupplierItem per (restaurant, supplier, ingredient)', async () => {
  const r = rid(); const sup = new mongoose.Types.ObjectId(); const ing = new mongoose.Types.ObjectId();
  await SupplierItem.create({ restaurantId: r, supplierId: sup, ingredientId: ing, supplierItemName: 'Onion Nashik' });
  await assert.rejects(SupplierItem.create({ restaurantId: r, supplierId: sup, ingredientId: ing }), /duplicate key/);
  await SupplierItem.create({ restaurantId: r, supplierId: new mongoose.Types.ObjectId(), ingredientId: ing });
});

test('SupplierItem aliases are normalised (lowercase, trimmed, unique, max 20)', async () => {
  const aliases = [' Onion  NASHIK ', 'onion nashik', ...Array.from({ length: 30 }, (_, i) => `alias ${i}`)];
  const si = await SupplierItem.create({ restaurantId: rid(), supplierId: rid(), ingredientId: rid(), aliases });
  assert.equal(si.aliases[0], 'onion nashik');
  assert.equal(new Set(si.aliases).size, si.aliases.length);
  assert.equal(si.aliases.length, 20);
});

test('restaurant purchaseGstInCost defaults to true', () => {
  const r = new Restaurant({});
  assert.equal(r.settings.inventory.purchaseGstInCost, true);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/models/v2/supplierGst.test.js`
Expected: FAIL — `SupplierItem.js` not found (and, once created, the field assertions fail).

- [ ] **Step 3: Extend Supplier**

Replace the body of `server/src/models/Supplier.js` with:
```js
import mongoose from 'mongoose';
import { normaliseGstin, isValidGstin, stateCodeFromGstin } from '../services/v2/purchaseTax.js';

const { Schema } = mongoose;

const SupplierSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true },
    contactName: { type: String },
    phone: { type: String },
    email: { type: String },
    items: [{ type: Schema.Types.ObjectId, ref: 'Ingredient' }],
    paymentTerms: { type: String },
    leadTimeDays: { type: Number, default: 1 },
    notes: { type: String },
    isActive: { type: Boolean, default: true },

    // GST and ledger (spec 2026-10-05 §5.1). Additive: legacy screens ignore them.
    gstin: {
      type: String,
      set: (v) => (v === null || v === undefined || String(v).trim() === '' ? undefined : normaliseGstin(v)),
      validate: { validator: (v) => v === undefined || isValidGstin(v), message: 'That GSTIN is not valid' },
    },
    stateCode: { type: String, match: [/^\d{2}$/, 'State code must be 2 digits'] },
    address: { type: String, maxlength: 300 },
    openingBalance: { type: Number, default: 0 },   // ₹ owed before RestroBomb
    openingBalanceAt: { type: Date },
  },
  { timestamps: true }
);

// The state comes from the GSTIN whenever there is one — a typed stateCode that
// disagrees with the GSTIN would put the wrong tax (CGST/SGST vs IGST) on bills.
SupplierSchema.pre('validate', function setStateFromGstin(next) {
  const fromGstin = stateCodeFromGstin(this.gstin);
  if (fromGstin) this.stateCode = fromGstin;
  next();
});

SupplierSchema.index({ restaurantId: 1 });

export default mongoose.model('Supplier', SupplierSchema);
```

- [ ] **Step 4: Extend IngredientV2**

In `server/src/models/v2/Ingredient.js`, add the import after the mongoose import:
```js
import { GST_RATES } from '../../data/hsnPurchaseRates.js';
```
and insert after the `costHistory` line:
```js
    // GST on purchases (spec 2026-10-05 §5.2). A default the owner can change;
    // the rate printed on a supplier's bill always wins on that bill.
    hsnCode: { type: String, trim: true, match: [/^\d{4,8}$/, 'HSN code must be 4 to 8 digits'] },
    gstRatePercent: {
      type: Number,
      default: null,
      validate: {
        validator: (v) => v === null || GST_RATES.includes(v),
        message: 'GST rate must be one of 0, 0.25, 3, 5, 12, 18, 28 or 40',
      },
    },
    gstRateSource: { type: String, enum: ['hsn_default', 'owner', 'invoice', null], default: null },
```

- [ ] **Step 5: Create SupplierItem**

Create `server/src/models/v2/SupplierItem.js`:
```js
import mongoose from 'mongoose';
import { GST_RATES } from '../../data/hsnPurchaseRates.js';

const { Schema } = mongoose;

const MAX_ALIASES = 20;
const normAlias = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * What THIS supplier sells us and how they last billed it (spec 2026-10-05 §5.3).
 * The memory behind "fill MRP and GST in next time" (#8) and, from Phase 3, the
 * alias list bill lines are matched against. One row per (supplier, ingredient).
 * Prices are PRE-TAX; `lastPrice`/`mrp` per purchase unit, `lastPricePerStockUnit`
 * per the ingredient's stock unit.
 */
const SupplierItemSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true },
    ingredientId: { type: Schema.Types.ObjectId, ref: 'IngredientV2', required: true },
    supplierItemName: { type: String, trim: true, maxlength: 200 },
    aliases: {
      type: [String],
      default: [],
      set: (arr) => [...new Set((arr || []).map(normAlias).filter(Boolean))].slice(0, MAX_ALIASES),
    },
    purchaseUnit: { type: String, trim: true },
    packSize: { type: Number, min: 0 },
    lastPrice: { type: Number, min: 0 },
    lastPricePerStockUnit: { type: Number, min: 0 },
    mrp: { type: Number, min: 0 },
    hsnCode: { type: String, trim: true, match: [/^\d{4,8}$/, 'HSN code must be 4 to 8 digits'] },
    gstRatePercent: {
      type: Number,
      default: null,
      validate: {
        validator: (v) => v === null || GST_RATES.includes(v),
        message: 'GST rate must be one of 0, 0.25, 3, 5, 12, 18, 28 or 40',
      },
    },
    lastBilledAt: { type: Date },
    lastInvoiceId: { type: Schema.Types.ObjectId },
    isPreferred: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

SupplierItemSchema.index({ restaurantId: 1, supplierId: 1, ingredientId: 1 }, { unique: true });
SupplierItemSchema.index({ restaurantId: 1, supplierId: 1 });
SupplierItemSchema.index({ restaurantId: 1, ingredientId: 1, lastBilledAt: -1 });
SupplierItemSchema.index({ restaurantId: 1, aliases: 1 });

export const normaliseAlias = normAlias;
export default mongoose.model('SupplierItem', SupplierItemSchema, 'supplieritems_v2');
```

- [ ] **Step 6: Add the restaurant setting**

In `server/src/models/Restaurant.js`, inside `settings.inventory` (after `autoDisableOnZeroStock`), add:
```js
        // Whether GST paid on purchases is part of an ingredient's cost (spec
        // 2026-10-05 §5.4). True by default: most restaurants pay 5% GST on
        // sales without input tax credit, so GST on purchases is a real cost.
        purchaseGstInCost: { type: Boolean, default: true },
```

- [ ] **Step 7: Run the tests**

Run: `cd server && node --test src/models/v2/supplierGst.test.js src/models/v2/Ingredient.test.js`
Expected: PASS. Then the area suite, confirming only baseline failures:
`cd server && node --test $(/usr/bin/grep -rlE "Supplier|IngredientV2|models/v2/Ingredient" src --include='*.test.js') 2>&1 | /usr/bin/grep -E "^✖|^ℹ (pass|fail)"`

- [ ] **Step 8: Commit**

```bash
git add server/src/models
git commit -m "feat(inventory): supplier GSTIN/opening balance, ingredient GST fields, SupplierItem memory

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: v2 suppliers API, item memory and prefill

**Files:**
- Create: `server/src/services/v2/prefill.js`
- Create: `server/src/controllers/v2/suppliers.controller.js`
- Modify: `server/src/routes/v2/stock.routes.js` (after the ingredient routes)
- Test: `server/src/controllers/v2/suppliers.controller.test.js` (new)

**Interfaces:**
- Consumes: `Supplier`, `SupplierItem`, `IngredientV2` (Task 3); `suggestHsn`, `rateForHsn` (Task 1); `HSN_PURCHASE_RATES`, `GST_RATES`, `HSN_TABLE_META` (Task 1); `assertRestaurantMatch` from `controllers/v2/stock.controller.js`.
- Produces:
  - `prefillLine({restaurantId, supplierId, ingredientId}) → Promise<{source: 'supplier_item'|'any_supplier_item'|'ingredient'|'hsn_default'|'none', supplierItemId, purchaseUnit, packSize, lastPrice, lastPricePerStockUnit, mrp, hsnCode, gstRatePercent}>`
  - HTTP (all `...guards`): `GET /suppliers`, `POST /suppliers`, `PATCH /suppliers/:supplierId`, `DELETE /suppliers/:supplierId` (soft: `isActive:false`), `GET /suppliers/:supplierId/items`, `GET /prefill?supplierId=&ingredientId=`, `GET /gst/suggest?name=&category=`, `GET /gst/rates`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/v2/suppliers.controller.test.js`:
```js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Supplier, Ingredient, SupplierItem, ctrl, prefillLine;
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri());
  Supplier = (await import('../../models/Supplier.js')).default;
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  SupplierItem = (await import('../../models/v2/SupplierItem.js')).default;
  ctrl = await import('./suppliers.controller.js');
  ({ prefillLine } = await import('../../services/v2/prefill.js'));
  await SupplierItem.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([Supplier, Ingredient, SupplierItem].map((m) => m.deleteMany({}))); });

const RID = new mongoose.Types.ObjectId();
function mockRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
const run = async (h, { params = {}, body = {}, query = {} } = {}) => {
  const res = mockRes();
  await h({ params: { restaurantId: String(RID), ...params }, body, query, user: { restaurantId: String(RID), id: String(new mongoose.Types.ObjectId()) } }, res, (e) => { throw e; });
  return res;
};

test('create: GSTIN normalised, state derived, unknown fields ignored', async () => {
  const r = await run(ctrl.createSupplier, { body: { name: 'Hyperpure', gstin: '27aaacz1234a1z5', openingBalance: 1200, restaurantId: String(new mongoose.Types.ObjectId()) } });
  assert.equal(r.code, 201);
  assert.equal(r.body.gstin, '27AAACZ1234A1Z5');
  assert.equal(r.body.stateCode, '27');
  assert.equal(r.body.openingBalance, 1200);
  assert.equal(String(r.body.restaurantId), String(RID));
});

test('create/update: invalid GSTIN → 400 with the exact copy; name required', async () => {
  const bad = await run(ctrl.createSupplier, { body: { name: 'X', gstin: 'ABC' } });
  assert.equal(bad.code, 400);
  assert.equal(bad.body.error, 'That GSTIN is not valid');
  assert.equal((await run(ctrl.createSupplier, { body: { name: ' ' } })).code, 400);
  const s = await Supplier.create({ restaurantId: RID, name: 'A' });
  const up = await run(ctrl.updateSupplier, { params: { supplierId: String(s._id) }, body: { gstin: 'nope' } });
  assert.equal(up.code, 400);
  assert.equal(up.body.error, 'That GSTIN is not valid');
});

test('list returns only this restaurant\'s active suppliers; delete is soft', async () => {
  const a = await Supplier.create({ restaurantId: RID, name: 'A' });
  await Supplier.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Other tenant' });
  const del = await run(ctrl.deleteSupplier, { params: { supplierId: String(a._id) } });
  assert.equal(del.code, 200);
  assert.equal((await Supplier.findById(a._id).lean()).isActive, false);
  await Supplier.create({ restaurantId: RID, name: 'B' });
  const list = await run(ctrl.listSuppliers);
  assert.deepEqual(list.body.suppliers.map((s) => s.name), ['B']);
});

test('another tenant\'s supplier is 404 on update, delete and items', async () => {
  const other = await Supplier.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs' });
  for (const h of [ctrl.updateSupplier, ctrl.deleteSupplier, ctrl.listSupplierItems]) {
    const r = await run(h, { params: { supplierId: String(other._id) }, body: { name: 'Hijack' } });
    assert.equal(r.code, 404, h.name);
    assert.equal(r.body.error, 'Supplier not found');
  }
});

test('items lists the supplier\'s memory with ingredient name and unit', async () => {
  const s = await Supplier.create({ restaurantId: RID, name: 'A' });
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
  await SupplierItem.create({ restaurantId: RID, supplierId: s._id, ingredientId: ing._id, lastPrice: 300, purchaseUnit: 'bag', packSize: 10 });
  const r = await run(ctrl.listSupplierItems, { params: { supplierId: String(s._id) } });
  assert.equal(r.body.items.length, 1);
  assert.deepEqual([r.body.items[0].ingredientName, r.body.items[0].ingredientUnit, r.body.items[0].lastPrice], ['Onion', 'kg', 300]);
});

test('prefill order: this supplier → any supplier → ingredient → HSN default → none', async () => {
  const s1 = await Supplier.create({ restaurantId: RID, name: 'S1' });
  const s2 = await Supplier.create({ restaurantId: RID, name: 'S2' });
  const butter = await Ingredient.create({ restaurantId: RID, name: 'Amul Butter', unit: 'g' });
  const ctx = { restaurantId: RID, ingredientId: butter._id };

  let p = await prefillLine({ ...ctx, supplierId: s1._id });
  assert.deepEqual([p.source, p.gstRatePercent, p.hsnCode], ['hsn_default', 5, '0405']);

  await Ingredient.updateOne({ _id: butter._id }, { $set: { gstRatePercent: 12, gstRateSource: 'owner' } });
  p = await prefillLine({ ...ctx, supplierId: s1._id });
  assert.deepEqual([p.source, p.gstRatePercent], ['ingredient', 12]);

  await SupplierItem.create({ restaurantId: RID, supplierId: s2._id, ingredientId: butter._id, mrp: 60, gstRatePercent: 5, lastBilledAt: new Date() });
  p = await prefillLine({ ...ctx, supplierId: s1._id });
  assert.deepEqual([p.source, p.mrp], ['any_supplier_item', 60]);

  await SupplierItem.create({ restaurantId: RID, supplierId: s1._id, ingredientId: butter._id, mrp: 58, gstRatePercent: 5, lastPrice: 52 });
  p = await prefillLine({ ...ctx, supplierId: s1._id });
  assert.deepEqual([p.source, p.mrp, p.lastPrice], ['supplier_item', 58, 52]);

  const lauki = await Ingredient.create({ restaurantId: RID, name: 'Lauki', unit: 'kg', category: 'Other' });
  p = await prefillLine({ restaurantId: RID, supplierId: s1._id, ingredientId: lauki._id });
  assert.equal(p.source, 'none');
});

test('prefill and suggest endpoints', async () => {
  const s = await Supplier.create({ restaurantId: RID, name: 'S' });
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Tomato', unit: 'kg' });
  const p = await run(ctrl.getPrefill, { query: { supplierId: String(s._id), ingredientId: String(ing._id) } });
  assert.equal(p.body.gstRatePercent, 0);
  assert.equal((await run(ctrl.getPrefill, { query: { ingredientId: 'bad' } })).code, 400);
  const sug = await run(ctrl.gstSuggest, { query: { name: 'Fresh milk 1L' } });
  assert.equal(sug.body.suggestion.ratePercent, 0);
  const none = await run(ctrl.gstSuggest, { query: { name: 'xyz' } });
  assert.equal(none.body.suggestion, null);
  const rates = await run(ctrl.gstRates);
  assert.ok(rates.body.rates.includes(18));
  assert.ok(rates.body.rows.length > 10);
  assert.equal(rates.body.meta.ownerReviewed, false);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/controllers/v2/suppliers.controller.test.js`
Expected: FAIL with `Cannot find module './suppliers.controller.js'`.

- [ ] **Step 3: Implement prefill**

Create `server/src/services/v2/prefill.js`:
```js
import mongoose from 'mongoose';
import SupplierItem from '../../models/v2/SupplierItem.js';
import Ingredient from '../../models/v2/Ingredient.js';
import { suggestHsn } from './gstDefaults.js';

/**
 * What to pre-fill on a bill or PO line (spec 2026-10-05 §5.3, item #8).
 * Order: this supplier's memory → any supplier's memory (most recently billed)
 * → the ingredient's own GST → the HSN table default → nothing.
 */
const EMPTY = {
  supplierItemId: null, purchaseUnit: null, packSize: null, lastPrice: null,
  lastPricePerStockUnit: null, mrp: null, hsnCode: null, gstRatePercent: null,
};

function fromItem(si, source) {
  return {
    ...EMPTY,
    source,
    supplierItemId: String(si._id),
    purchaseUnit: si.purchaseUnit ?? null,
    packSize: si.packSize ?? null,
    lastPrice: si.lastPrice ?? null,
    lastPricePerStockUnit: si.lastPricePerStockUnit ?? null,
    mrp: si.mrp ?? null,
    hsnCode: si.hsnCode ?? null,
    gstRatePercent: si.gstRatePercent ?? null,
  };
}

export async function prefillLine({ restaurantId, supplierId, ingredientId }) {
  const valid = (id) => id && mongoose.isValidObjectId(id);
  if (!valid(ingredientId)) throw Object.assign(new Error('An ingredient is required'), { status: 400 });

  if (valid(supplierId)) {
    const own = await SupplierItem.findOne({ restaurantId, supplierId, ingredientId, isActive: true }).lean();
    if (own) return fromItem(own, 'supplier_item');
  }
  const any = await SupplierItem.findOne({ restaurantId, ingredientId, isActive: true })
    .sort({ lastBilledAt: -1, updatedAt: -1 }).lean();
  if (any) return fromItem(any, 'any_supplier_item');

  const ing = await Ingredient.findOne({ _id: ingredientId, restaurantId })
    .select('name category hsnCode gstRatePercent purchaseUnit packSize').lean();
  if (!ing) throw Object.assign(new Error('Ingredient not found'), { status: 404 });
  if (ing.gstRatePercent !== null && ing.gstRatePercent !== undefined) {
    return { ...EMPTY, source: 'ingredient', purchaseUnit: ing.purchaseUnit ?? null, packSize: ing.packSize ?? null, hsnCode: ing.hsnCode ?? null, gstRatePercent: ing.gstRatePercent };
  }
  const s = suggestHsn(ing.name, ing.category);
  if (s) {
    return { ...EMPTY, source: 'hsn_default', purchaseUnit: ing.purchaseUnit ?? null, packSize: ing.packSize ?? null, hsnCode: s.hsnCode, gstRatePercent: s.ratePercent };
  }
  return { ...EMPTY, source: 'none', purchaseUnit: ing.purchaseUnit ?? null, packSize: ing.packSize ?? null };
}
```

- [ ] **Step 4: Implement the controller**

Create `server/src/controllers/v2/suppliers.controller.js`:
```js
import mongoose from 'mongoose';
import Supplier from '../../models/Supplier.js';
import SupplierItem from '../../models/v2/SupplierItem.js';
import { assertRestaurantMatch } from './stock.controller.js';
import { prefillLine } from '../../services/v2/prefill.js';
import { suggestHsn } from '../../services/v2/gstDefaults.js';
import { GST_RATES, HSN_PURCHASE_RATES, HSN_TABLE_META } from '../../data/hsnPurchaseRates.js';

/**
 * v2 suppliers (spec 2026-10-05 §6.1). Same `Supplier` collection the legacy
 * routes use — fields are additive — but every handler here is tenant-scoped
 * and whitelisted, and lives behind the v2 inventory guards.
 */

const EDITABLE = ['name', 'contactName', 'phone', 'email', 'paymentTerms', 'notes', 'gstin', 'stateCode', 'address'];
const NUMERIC = ['leadTimeDays', 'openingBalance'];

function pick(body = {}) {
  const out = {};
  for (const k of EDITABLE) if (body[k] !== undefined) out[k] = typeof body[k] === 'string' ? body[k].trim() : body[k];
  for (const k of NUMERIC) if (body[k] !== undefined && body[k] !== '') out[k] = Number(body[k]);
  if (body.openingBalanceAt !== undefined) out.openingBalanceAt = body.openingBalanceAt ? new Date(body.openingBalanceAt) : null;
  return out;
}

function validationMessage(err) {
  if (err?.name !== 'ValidationError') return null;
  const first = Object.values(err.errors)[0];
  return first?.message || 'Invalid supplier details';
}

const notFound = (res) => res.status(404).json({ error: 'Supplier not found' });
const isId = (id) => mongoose.isValidObjectId(id);

export async function listSuppliers(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const suppliers = await Supplier.find({ restaurantId, isActive: { $ne: false } }).sort({ name: 1 }).lean();
    res.json({ suppliers });
  } catch (err) { next(err); }
}

export async function createSupplier(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const fields = pick(req.body);
    if (!fields.name) return res.status(400).json({ error: 'Supplier name is required' });
    try {
      const s = await Supplier.create({ ...fields, restaurantId });
      res.status(201).json(s.toObject());
    } catch (err) {
      const msg = validationMessage(err);
      if (msg) return res.status(400).json({ error: msg });
      throw err;
    }
  } catch (err) { next(err); }
}

export async function updateSupplier(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!isId(req.params.supplierId)) return notFound(res);
    const s = await Supplier.findOne({ _id: req.params.supplierId, restaurantId });
    if (!s) return notFound(res);
    const fields = pick(req.body);
    if (fields.name !== undefined && !fields.name) return res.status(400).json({ error: 'Supplier name is required' });
    s.set(fields);
    try {
      await s.save();
    } catch (err) {
      const msg = validationMessage(err);
      if (msg) return res.status(400).json({ error: msg });
      throw err;
    }
    res.json(s.toObject());
  } catch (err) { next(err); }
}

export async function deleteSupplier(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!isId(req.params.supplierId)) return notFound(res);
    const r = await Supplier.updateOne({ _id: req.params.supplierId, restaurantId }, { $set: { isActive: false } });
    if (!r.matchedCount) return notFound(res);
    res.json({ ok: true });
  } catch (err) { next(err); }
}

export async function listSupplierItems(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!isId(req.params.supplierId)) return notFound(res);
    const exists = await Supplier.exists({ _id: req.params.supplierId, restaurantId });
    if (!exists) return notFound(res);
    const rows = await SupplierItem.find({ restaurantId, supplierId: req.params.supplierId, isActive: true })
      .populate({ path: 'ingredientId', select: 'name unit isActive' })
      .sort({ lastBilledAt: -1, updatedAt: -1 })
      .lean();
    const items = rows
      .filter((r) => r.ingredientId && r.ingredientId.isActive !== false)
      .map((r) => ({
        ...r,
        ingredientId: String(r.ingredientId._id),
        ingredientName: r.ingredientId.name,
        ingredientUnit: r.ingredientId.unit,
      }));
    res.json({ items });
  } catch (err) { next(err); }
}

export async function getPrefill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!isId(req.query.ingredientId)) return res.status(400).json({ error: 'An ingredient is required' });
    try {
      res.json(await prefillLine({ restaurantId, supplierId: req.query.supplierId, ingredientId: req.query.ingredientId }));
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  } catch (err) { next(err); }
}

export async function gstSuggest(req, res, next) {
  try {
    assertRestaurantMatch(req);
    res.json({ suggestion: suggestHsn(req.query.name, req.query.category) });
  } catch (err) { next(err); }
}

export async function gstRates(req, res, next) {
  try {
    assertRestaurantMatch(req);
    res.json({ rates: GST_RATES, rows: HSN_PURCHASE_RATES, meta: HSN_TABLE_META });
  } catch (err) { next(err); }
}
```

- [ ] **Step 5: Mount the routes**

In `server/src/routes/v2/stock.routes.js`, add the import beside the others:
```js
import * as suppliers from '../../controllers/v2/suppliers.controller.js';
```
and after the `router.delete('/ingredients/:ingredientId', …)` line:
```js
// Suppliers, their item memory and GST defaults (spec 2026-10-05 §6.1).
router.get('/suppliers', ...guards, suppliers.listSuppliers);
router.post('/suppliers', ...guards, suppliers.createSupplier);
router.patch('/suppliers/:supplierId', ...guards, suppliers.updateSupplier);
router.delete('/suppliers/:supplierId', ...guards, suppliers.deleteSupplier);
router.get('/suppliers/:supplierId/items', ...guards, suppliers.listSupplierItems);
router.get('/prefill', ...guards, suppliers.getPrefill);
router.get('/gst/suggest', ...guards, suppliers.gstSuggest);
router.get('/gst/rates', ...guards, suppliers.gstRates);
```

- [ ] **Step 6: Run the tests**

Run: `cd server && node --test src/controllers/v2/suppliers.controller.test.js`
Expected: PASS (7 tests). Then `cd server && node -e "import('./src/routes/v2/stock.routes.js').then(()=>console.log('routes ok'))"` → `routes ok`.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/v2/prefill.js server/src/controllers/v2/suppliers.controller.js server/src/controllers/v2/suppliers.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory): v2 suppliers API with GSTIN, item memory and line prefill

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Ingredient GST on create/update, stock rows, and backfill scripts

**Files:**
- Modify: `server/src/controllers/v2/ingredient.controller.js` (`createIngredientHandler`, `updateIngredient`)
- Modify: `server/src/controllers/v2/stock.controller.js` (the `listStock` row mapper, beside `purchaseUnit`)
- Create: `server/src/scripts/backfill-supplier-items.js`
- Create: `server/src/scripts/backfill-ingredient-gst.js`
- Test: `server/src/controllers/v2/ingredientGst.test.js` (new), `server/src/scripts/backfillPhase1.test.js` (new)

**Interfaces:**
- Consumes: `suggestHsn`, `isValidGstRate`, `isValidHsn` (Task 1); `SupplierItem`, ingredient GST fields (Task 3).
- Produces: `POST /ingredients` and `PATCH /ingredients/:id` accept `hsnCode`, `gstRatePercent` (`null` clears); `listStock` rows carry `hsnCode`, `gstRatePercent`, `gstRateSource`; scripts export `backfillSupplierItems(restaurantId?) → {created, skipped}` and `backfillIngredientGst(restaurantId?) → {suggested, skipped}`, CLI `--apply` (default dry run).

- [ ] **Step 1: Write the failing tests**

Create `server/src/controllers/v2/ingredientGst.test.js`:
```js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, ctrl, stock;
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri());
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  ctrl = await import('./ingredient.controller.js');
  stock = await import('./stock.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Ingredient.deleteMany({}); });

const RID = new mongoose.Types.ObjectId();
function mockRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
const run = async (h, { params = {}, body = {}, query = {} } = {}) => {
  const res = mockRes();
  await h({ params: { restaurantId: String(RID), ...params }, body, query, user: { restaurantId: String(RID), id: String(new mongoose.Types.ObjectId()) } }, res, (e) => { throw e; });
  return res;
};

test('create suggests HSN + GST from the name (source hsn_default)', async () => {
  const r = await run(ctrl.createIngredientHandler, { body: { name: 'Tomato', unit: 'kg' } });
  assert.equal(r.code, 201);
  const doc = await Ingredient.findById(r.body._id).lean();
  assert.deepEqual([doc.hsnCode, doc.gstRatePercent, doc.gstRateSource], ['0702', 0, 'hsn_default']);
});

test('create with an explicit rate stores it as the owner\'s', async () => {
  const r = await run(ctrl.createIngredientHandler, { body: { name: 'Tomato', unit: 'kg', gstRatePercent: 5, hsnCode: '0702' } });
  const doc = await Ingredient.findById(r.body._id).lean();
  assert.deepEqual([doc.gstRatePercent, doc.gstRateSource], [5, 'owner']);
});

test('create/update refuse a bad rate or HSN with the exact copy', async () => {
  const a = await run(ctrl.createIngredientHandler, { body: { name: 'X', unit: 'kg', gstRatePercent: 7 } });
  assert.deepEqual([a.code, a.body.error], [400, 'GST rate must be one of 0, 0.25, 3, 5, 12, 18, 28 or 40']);
  const b = await run(ctrl.createIngredientHandler, { body: { name: 'X', unit: 'kg', hsnCode: '12' } });
  assert.deepEqual([b.code, b.body.error], [400, 'HSN code must be 4 to 8 digits']);
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Y', unit: 'kg' });
  const c = await run(ctrl.updateIngredient, { params: { ingredientId: String(ing._id) }, body: { gstRatePercent: 'abc' } });
  assert.equal(c.code, 400);
});

test('update sets owner source; null clears the rate and the source', async () => {
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', gstRatePercent: 0, gstRateSource: 'hsn_default' });
  await run(ctrl.updateIngredient, { params: { ingredientId: String(ing._id) }, body: { gstRatePercent: 5 } });
  let doc = await Ingredient.findById(ing._id).lean();
  assert.deepEqual([doc.gstRatePercent, doc.gstRateSource], [5, 'owner']);
  await run(ctrl.updateIngredient, { params: { ingredientId: String(ing._id) }, body: { gstRatePercent: null } });
  doc = await Ingredient.findById(ing._id).lean();
  assert.deepEqual([doc.gstRatePercent, doc.gstRateSource], [null, null]);
});

test('an unrelated edit does not touch GST', async () => {
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', gstRatePercent: 5, gstRateSource: 'owner' });
  await run(ctrl.updateIngredient, { params: { ingredientId: String(ing._id) }, body: { par: 4 } });
  const doc = await Ingredient.findById(ing._id).lean();
  assert.deepEqual([doc.gstRatePercent, doc.gstRateSource], [5, 'owner']);
});

test('listStock rows carry the GST fields', async () => {
  await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', hsnCode: '0703', gstRatePercent: 0, gstRateSource: 'hsn_default' });
  const r = await run(stock.listStock);
  const row = r.body.rows.find((x) => x.name === 'Onion');
  assert.deepEqual([row.hsnCode, row.gstRatePercent, row.gstRateSource], ['0703', 0, 'hsn_default']);
});
```

Create `server/src/scripts/backfillPhase1.test.js`:
```js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, SupplierItem, backfillSupplierItems, backfillIngredientGst;
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri());
  Ingredient = (await import('../models/v2/Ingredient.js')).default;
  SupplierItem = (await import('../models/v2/SupplierItem.js')).default;
  await SupplierItem.init();
  ({ backfillSupplierItems } = await import('./backfill-supplier-items.js'));
  ({ backfillIngredientGst } = await import('./backfill-ingredient-gst.js'));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([Ingredient.deleteMany({}), SupplierItem.deleteMany({})]); });

const RID = new mongoose.Types.ObjectId();

test('supplier items: one per ingredient with a supplier; idempotent; skips made items', async () => {
  const sup = new mongoose.Types.ObjectId();
  await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', supplierId: sup, cost: 30, packSize: 10, purchaseUnit: 'bag' });
  await Ingredient.create({ restaurantId: RID, name: 'Gravy', unit: 'kg', kind: 'made', supplierId: sup });
  await Ingredient.create({ restaurantId: RID, name: 'Salt', unit: 'kg' });
  const first = await backfillSupplierItems({ apply: true });
  assert.equal(first.created, 1);
  const si = await SupplierItem.findOne({}).lean();
  assert.deepEqual([si.lastPrice, si.lastPricePerStockUnit, si.purchaseUnit, si.packSize, si.isPreferred, si.supplierItemName], [300, 30, 'bag', 10, true, 'Onion']);
  const second = await backfillSupplierItems({ apply: true });
  assert.equal(second.created, 0);
  assert.equal(await SupplierItem.countDocuments(), 1);
});

test('dry run writes nothing', async () => {
  await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', supplierId: new mongoose.Types.ObjectId() });
  const r = await backfillSupplierItems({ apply: false });
  assert.equal(r.created, 1);
  assert.equal(await SupplierItem.countDocuments(), 0);
  const g = await backfillIngredientGst({ apply: false });
  assert.equal(g.suggested, 1);
  assert.equal((await Ingredient.findOne({}).lean()).gstRatePercent, null);
});

test('ingredient GST: suggests where empty, never overwrites an owner rate', async () => {
  await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
  await Ingredient.create({ restaurantId: RID, name: 'Butter', unit: 'g', gstRatePercent: 12, gstRateSource: 'owner' });
  await Ingredient.create({ restaurantId: RID, name: 'Mystery', unit: 'kg' });
  const r = await backfillIngredientGst({ apply: true });
  assert.deepEqual([r.suggested, r.skipped], [1, 2]);
  const onion = await Ingredient.findOne({ name: 'Onion' }).lean();
  const butter = await Ingredient.findOne({ name: 'Butter' }).lean();
  assert.deepEqual([onion.gstRatePercent, onion.gstRateSource], [0, 'hsn_default']);
  assert.deepEqual([butter.gstRatePercent, butter.gstRateSource], [12, 'owner']);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && node --test src/controllers/v2/ingredientGst.test.js src/scripts/backfillPhase1.test.js`
Expected: FAIL — GST fields not set on create, rows lack GST fields, scripts not found.

- [ ] **Step 3: Ingredient controller**

In `server/src/controllers/v2/ingredient.controller.js`:
- Add imports:
```js
import { suggestHsn, isValidGstRate, isValidHsn } from '../../services/v2/gstDefaults.js';
```
- Add this helper above `createIngredientHandler`:
```js
const GST_RATE_MSG = 'GST rate must be one of 0, 0.25, 3, 5, 12, 18, 28 or 40';
const HSN_MSG = 'HSN code must be 4 to 8 digits';

/**
 * GST fields from a request body (spec 2026-10-05 §5.2). Returns { error } or
 * { fields } where fields contains only what the body actually sent. A sent
 * rate is the owner's choice; `null` clears both rate and source.
 */
function gstFieldsFrom(b) {
  const fields = {};
  if (b.hsnCode !== undefined) {
    const h = b.hsnCode === null ? '' : String(b.hsnCode).trim();
    if (h && !isValidHsn(h)) return { error: HSN_MSG };
    fields.hsnCode = h || undefined;
  }
  if (b.gstRatePercent !== undefined) {
    if (b.gstRatePercent === null || b.gstRatePercent === '') {
      fields.gstRatePercent = null;
      fields.gstRateSource = null;
    } else {
      if (!isValidGstRate(b.gstRatePercent)) return { error: GST_RATE_MSG };
      fields.gstRatePercent = Number(b.gstRatePercent);
      fields.gstRateSource = 'owner';
    }
  }
  return { fields };
}
```
- In `createIngredientHandler`, after the cost check add:
```js
    const gst = gstFieldsFrom(req.body || {});
    if (gst.error) return bad(res, gst.error);
    // No rate sent → the HSN table's default for this name/category, marked as such.
    if (gst.fields.gstRatePercent === undefined) {
      const s = suggestHsn(name, req.body?.category);
      if (s) {
        gst.fields.gstRatePercent = s.ratePercent;
        gst.fields.gstRateSource = 'hsn_default';
        if (gst.fields.hsnCode === undefined) gst.fields.hsnCode = s.hsnCode;
      }
    }
```
  and spread `...gst.fields,` into the object passed to `createIngredient(restaurantId, { … })` (after `supplierId`). If `hsnCode` is `undefined`, delete it from the object before the call so Mongoose does not see an explicit undefined: `if (gst.fields.hsnCode === undefined) delete gst.fields.hsnCode;`.
- In `updateIngredient`, after the cost check add:
```js
    const gst = gstFieldsFrom(b);
    if (gst.error) return bad(res, gst.error);
```
  and after `if (b.isPackaging !== undefined) set.isPackaging = !!b.isPackaging;` add:
```js
    const unset = {};
    for (const [k, v] of Object.entries(gst.fields)) {
      if (v === undefined) unset[k] = '';
      else set[k] = v;
    }
```
  and change `const update = { $set: set };` to:
```js
    const update = { $set: set };
    if (Object.keys(unset).length) update.$unset = unset;
```
  Also add `runValidators: true` is NOT used today; validation for GST is done by `gstFieldsFrom` before the write, which is why the helper validates rather than relying on the schema.

- [ ] **Step 4: Stock rows**

In `server/src/controllers/v2/stock.controller.js`, in the `listStock` row mapper, after the `supplierId:` line add:
```js
        // GST (spec 2026-10-05 §5.2) — carried through for the same reason as
        // the buying details above: the details sheet sends its whole form.
        hsnCode: d.hsnCode || '',
        gstRatePercent: d.gstRatePercent ?? null,
        gstRateSource: d.gstRateSource ?? null,
```
If `listStock` uses a `.select(...)` projection, add `hsnCode gstRatePercent gstRateSource` to it.

- [ ] **Step 5: Backfill scripts**

Create `server/src/scripts/backfill-supplier-items.js`:
```js
import 'dotenv/config';
import mongoose from 'mongoose';
import Ingredient from '../models/v2/Ingredient.js';
import SupplierItem from '../models/v2/SupplierItem.js';

/**
 * One SupplierItem per v2 bought ingredient that names a supplier (spec
 * 2026-10-05 §5.3). Idempotent: an existing (restaurant, supplier, ingredient)
 * row is left alone. Dry run unless --apply.
 *   cd server && node src/scripts/backfill-supplier-items.js [--apply] [--restaurant <id>]
 */
export async function backfillSupplierItems({ apply = false, restaurantId = null } = {}) {
  const q = { kind: { $ne: 'made' }, isActive: { $ne: false }, supplierId: { $ne: null } };
  if (restaurantId) q.restaurantId = restaurantId;
  let created = 0; let skipped = 0;
  for await (const ing of Ingredient.find(q).lean().cursor()) {
    const key = { restaurantId: ing.restaurantId, supplierId: ing.supplierId, ingredientId: ing._id };
    if (await SupplierItem.exists(key)) { skipped += 1; continue; }
    created += 1;
    if (!apply) continue;
    const pack = Number(ing.packSize) > 0 ? Number(ing.packSize) : 1;
    const cost = Number(ing.cost) || 0;
    await SupplierItem.updateOne(key, {
      $setOnInsert: {
        ...key,
        supplierItemName: ing.name,
        purchaseUnit: ing.purchaseUnit || undefined,
        packSize: Number(ing.packSize) > 0 ? Number(ing.packSize) : undefined,
        lastPrice: cost > 0 ? Math.round(cost * pack * 100) / 100 : undefined,
        lastPricePerStockUnit: cost > 0 ? cost : undefined,
        hsnCode: ing.hsnCode || undefined,
        gstRatePercent: ing.gstRatePercent ?? null,
        isPreferred: true,
      },
    }, { upsert: true });
  }
  return { created, skipped };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const apply = process.argv.includes('--apply');
  const i = process.argv.indexOf('--restaurant');
  const restaurantId = i > -1 ? process.argv[i + 1] : null;
  if (!process.env.MONGODB_URI) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(process.env.MONGODB_URI);
  const r = await backfillSupplierItems({ apply, restaurantId });
  console.log(`${apply ? 'Created' : 'Would create'} ${r.created} supplier item(s); ${r.skipped} already existed.`);
  await mongoose.disconnect();
}
```

Create `server/src/scripts/backfill-ingredient-gst.js`:
```js
import 'dotenv/config';
import mongoose from 'mongoose';
import Ingredient from '../models/v2/Ingredient.js';
import { suggestHsn } from '../services/v2/gstDefaults.js';

/**
 * Suggest HSN + GST for v2 ingredients that have no rate yet (spec 2026-10-05
 * §9). Writes source 'hsn_default'. Never touches a row that already has a rate
 * — in particular never an owner's. Dry run unless --apply.
 *   cd server && node src/scripts/backfill-ingredient-gst.js [--apply] [--restaurant <id>]
 */
export async function backfillIngredientGst({ apply = false, restaurantId = null } = {}) {
  const q = { isActive: { $ne: false } };
  if (restaurantId) q.restaurantId = restaurantId;
  let suggested = 0; let skipped = 0;
  for await (const ing of Ingredient.find(q).select('name category hsnCode gstRatePercent').lean().cursor()) {
    if (ing.gstRatePercent !== null && ing.gstRatePercent !== undefined) { skipped += 1; continue; }
    const s = suggestHsn(ing.name, ing.category);
    if (!s) { skipped += 1; continue; }
    suggested += 1;
    if (!apply) continue;
    await Ingredient.updateOne(
      { _id: ing._id, $or: [{ gstRatePercent: null }, { gstRatePercent: { $exists: false } }] },
      { $set: { gstRatePercent: s.ratePercent, gstRateSource: 'hsn_default', ...(ing.hsnCode ? {} : { hsnCode: s.hsnCode }) } },
    );
  }
  return { suggested, skipped };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const apply = process.argv.includes('--apply');
  const i = process.argv.indexOf('--restaurant');
  const restaurantId = i > -1 ? process.argv[i + 1] : null;
  if (!process.env.MONGODB_URI) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(process.env.MONGODB_URI);
  const r = await backfillIngredientGst({ apply, restaurantId });
  console.log(`${apply ? 'Set' : 'Would set'} a GST default on ${r.suggested} ingredient(s); ${r.skipped} skipped.`);
  await mongoose.disconnect();
}
```

- [ ] **Step 6: Run the tests**

Run: `cd server && node --test src/controllers/v2/ingredientGst.test.js src/scripts/backfillPhase1.test.js src/controllers/v2/ingredient.controller.test.js src/controllers/v2/stock.controller.test.js`
Expected: PASS (if one of the last two files does not exist, drop it from the command). Then confirm no new failures in the v2 area: `cd server && node --test $(/usr/bin/grep -rl "node:test" src/controllers/v2 src/services/v2 src/models/v2 --include='*.test.js') 2>&1 | /usr/bin/grep -E "^✖|^ℹ (pass|fail)"` — the only allowed failure is the baseline `closeRegister … I3b`.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/v2/ingredient.controller.js server/src/controllers/v2/stock.controller.js server/src/controllers/v2/ingredientGst.test.js server/src/scripts/backfill-supplier-items.js server/src/scripts/backfill-ingredient-gst.js server/src/scripts/backfillPhase1.test.js
git commit -m "feat(inventory): GST on ingredient create/edit with HSN defaults; backfill scripts

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Client — GST fields on ingredients, GSTIN on suppliers (#8, #9)

**Files:**
- Create: `client/src/api/suppliersV2.js`
- Create: `client/src/pages/owner/inventory/v2/GstFields.jsx`
- Modify: `client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx`
- Modify: `client/src/pages/owner/inventory/v2/purchasing/OrderSuppliesV2.jsx` (`SupplierSheet`, `SuppliersTab`)
- Test: `client/src/pages/owner/inventory/v2/__tests__/gstFields.test.jsx` (new), `client/src/pages/owner/inventory/v2/purchasing/__tests__/supplierSheetGst.test.jsx` (new)

**Interfaces:**
- Consumes: HTTP from Task 4 (`/suppliers*`, `/gst/suggest`, `/gst/rates`, `/prefill`); `listStock` row fields from Task 5.
- Produces: `api/suppliersV2.js` exports `listSuppliersV2(rid)`, `createSupplierV2(rid, body)`, `updateSupplierV2(rid, id, body)`, `deleteSupplierV2(rid, id)`, `listSupplierItems(rid, id)`, `prefillLine(rid, {supplierId, ingredientId})`, `gstSuggest(rid, {name, category})`, `gstRates(rid)` — each returns the axios promise. `<GstFields value={{hsnCode, gstRatePercent}} onChange={(next) => …} suggestion={…|null} />`.

- [ ] **Step 1: Write the failing tests**

Create `client/src/pages/owner/inventory/v2/__tests__/gstFields.test.jsx`:
```jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, test, expect, vi } from 'vitest';
import GstFields from '../GstFields.jsx';

describe('GstFields', () => {
  test('shows the rate options and reports changes', () => {
    const onChange = vi.fn();
    render(<GstFields value={{ hsnCode: '', gstRatePercent: null }} onChange={onChange} suggestion={null} />);
    fireEvent.change(screen.getByLabelText('GST rate'), { target: { value: '5' } });
    expect(onChange).toHaveBeenCalledWith({ hsnCode: '', gstRatePercent: 5 });
    fireEvent.change(screen.getByLabelText('HSN code'), { target: { value: '0405' } });
    expect(onChange).toHaveBeenLastCalledWith({ hsnCode: '0405', gstRatePercent: null });
  });

  test('"Not set" clears the rate to null', () => {
    const onChange = vi.fn();
    render(<GstFields value={{ hsnCode: '', gstRatePercent: 5 }} onChange={onChange} suggestion={null} />);
    fireEvent.change(screen.getByLabelText('GST rate'), { target: { value: '' } });
    expect(onChange).toHaveBeenCalledWith({ hsnCode: '', gstRatePercent: null });
  });

  test('offers the suggestion and applies it in one tap', () => {
    const onChange = vi.fn();
    render(<GstFields value={{ hsnCode: '', gstRatePercent: null }} onChange={onChange}
      suggestion={{ hsnCode: '0703', ratePercent: 0, description: 'Onions, garlic, leeks, fresh', note: '' }} />);
    expect(screen.getByText(/Suggested: 0% · HSN 0703/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use suggestion' }));
    expect(onChange).toHaveBeenCalledWith({ hsnCode: '0703', gstRatePercent: 0 });
  });

  test('hides the suggestion when it already matches', () => {
    render(<GstFields value={{ hsnCode: '0703', gstRatePercent: 0 }} onChange={() => {}}
      suggestion={{ hsnCode: '0703', ratePercent: 0, description: 'Onions', note: '' }} />);
    expect(screen.queryByRole('button', { name: 'Use suggestion' })).toBeNull();
  });
});
```

Create `client/src/pages/owner/inventory/v2/purchasing/__tests__/supplierSheetGst.test.jsx`:
```jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPatch = vi.fn();
vi.mock('../../../../../../api/axiosInstance.js', () => ({
  default: { get: (...a) => mockGet(...a), post: (...a) => mockPost(...a), patch: (...a) => mockPatch(...a), delete: vi.fn() },
}));

import { SupplierSheet } from '../OrderSuppliesV2.jsx';

describe('SupplierSheet GST fields', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  test('creates a supplier through the v2 API with GSTIN, address and opening balance', async () => {
    mockPost.mockResolvedValue({ data: { _id: 's1' } });
    const onSaved = vi.fn();
    render(<SupplierSheet rid="r1" supplier={null} onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Hyperpure' } });
    fireEvent.change(screen.getByLabelText('GSTIN'), { target: { value: '27aaacz1234a1z5' } });
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'Pune' } });
    fireEvent.change(screen.getByLabelText('Opening balance (₹ owed)'), { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/r1/inventory/v2/suppliers');
    expect(body).toMatchObject({ name: 'Hyperpure', gstin: '27AAACZ1234A1Z5', address: 'Pune', openingBalance: 1200 });
    expect(onSaved).toHaveBeenCalled();
  });

  test('shows the state derived from the GSTIN and refuses an invalid one before saving', async () => {
    render(<SupplierSheet rid="r1" supplier={null} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'X' } });
    fireEvent.change(screen.getByLabelText('GSTIN'), { target: { value: '27AAACZ1234A1Z5' } });
    expect(screen.getByText(/State code 27/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('GSTIN'), { target: { value: 'ABC' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(await screen.findByText('That GSTIN is not valid')).toBeTruthy();
    expect(mockPost).not.toHaveBeenCalled();
  });

  test('edits through PATCH on the v2 path', async () => {
    mockPatch.mockResolvedValue({ data: {} });
    render(<SupplierSheet rid="r1" supplier={{ _id: 's9', name: 'Old', gstin: '27AAACZ1234A1Z5' }} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    expect(mockPatch.mock.calls[0][0]).toBe('/restaurants/r1/inventory/v2/suppliers/s9');
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/gstFields.test.jsx src/pages/owner/inventory/v2/purchasing/__tests__/supplierSheetGst.test.jsx`
Expected: FAIL — `GstFields.jsx` missing; `SupplierSheet` not exported / no GSTIN field.

- [ ] **Step 3: API wrapper**

Create `client/src/api/suppliersV2.js`:
```js
import axios from './axiosInstance.js';

/** v2 suppliers, item memory and GST defaults (spec 2026-10-05 §6.1). */
const base = (rid) => `/restaurants/${rid}/inventory/v2`;

export const listSuppliersV2 = (rid) => axios.get(`${base(rid)}/suppliers`);
export const createSupplierV2 = (rid, body) => axios.post(`${base(rid)}/suppliers`, body);
export const updateSupplierV2 = (rid, id, body) => axios.patch(`${base(rid)}/suppliers/${id}`, body);
export const deleteSupplierV2 = (rid, id) => axios.delete(`${base(rid)}/suppliers/${id}`);
export const listSupplierItems = (rid, id) => axios.get(`${base(rid)}/suppliers/${id}/items`);
export const prefillLine = (rid, { supplierId, ingredientId }) =>
  axios.get(`${base(rid)}/prefill`, { params: { supplierId, ingredientId } });
export const gstSuggest = (rid, { name, category }) =>
  axios.get(`${base(rid)}/gst/suggest`, { params: { name, category } });
export const gstRates = (rid) => axios.get(`${base(rid)}/gst/rates`);
```

- [ ] **Step 4: GstFields component**

Create `client/src/pages/owner/inventory/v2/GstFields.jsx`:
```jsx
const RATES = [0, 0.25, 3, 5, 12, 18, 28, 40];

/**
 * HSN code + GST rate for an ingredient (spec 2026-10-05 §8, items #8/#9).
 * Controlled: `value` is { hsnCode, gstRatePercent }, `onChange` gets the next
 * value. `suggestion` comes from GET /gst/suggest and is offered, never forced.
 */
export default function GstFields({ value, onChange, suggestion }) {
  const v = { hsnCode: value?.hsnCode ?? '', gstRatePercent: value?.gstRatePercent ?? null };
  const differs = suggestion && (suggestion.ratePercent !== v.gstRatePercent || suggestion.hsnCode !== v.hsnCode);
  return (
    <div className="mt-3 rounded-lg border border-slate-200 p-3">
      <p className="text-xs font-medium text-slate-600">GST on purchases</p>
      <div className="mt-2 flex gap-2">
        <label className="flex-1 text-xs text-slate-600">
          HSN code
          <input aria-label="HSN code" inputMode="numeric" maxLength={8} value={v.hsnCode}
            onChange={(e) => onChange({ ...v, hsnCode: e.target.value.replace(/\D/g, '') })}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm" />
        </label>
        <label className="flex-1 text-xs text-slate-600">
          GST rate
          <select aria-label="GST rate" value={v.gstRatePercent === null ? '' : String(v.gstRatePercent)}
            onChange={(e) => onChange({ ...v, gstRatePercent: e.target.value === '' ? null : Number(e.target.value) })}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm">
            <option value="">Not set</option>
            {RATES.map((r) => <option key={r} value={String(r)}>{r}%</option>)}
          </select>
        </label>
      </div>
      {differs && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2 py-1.5">
          <p className="text-xs text-slate-600">
            Suggested: {suggestion.ratePercent}% · HSN {suggestion.hsnCode} — {suggestion.description}
            {suggestion.note ? ` (${suggestion.note})` : ''}
          </p>
          <button type="button" onClick={() => onChange({ hsnCode: suggestion.hsnCode, gstRatePercent: suggestion.ratePercent })}
            className="shrink-0 text-xs font-medium text-orange-600">Use suggestion</button>
        </div>
      )}
      <p className="mt-1 text-[11px] text-slate-400">A rate printed on a supplier&apos;s bill always wins on that bill.</p>
    </div>
  );
}
```

- [ ] **Step 5: Wire into IngredientDetailsSheet**

In `client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx`:
- Import: `import GstFields from './GstFields.jsx';` and `import { gstSuggest } from '../../../../api/suppliersV2.js';`
- Add state seeded from the row: `const [gst, setGst] = useState({ hsnCode: row?.hsnCode || '', gstRatePercent: row?.gstRatePercent ?? null });` and `const [gstSuggestion, setGstSuggestion] = useState(null);`
- Add an effect that fetches a suggestion whenever the name or category in the form changes (debounced 400 ms; ignore errors):
```jsx
  useEffect(() => {
    const name = form.name?.trim();          // use the sheet's actual name state variable
    if (!name) { setGstSuggestion(null); return undefined; }
    const t = setTimeout(() => {
      gstSuggest(restaurantId, { name, category: form.category })
        .then(({ data }) => setGstSuggestion(data?.suggestion || null))
        .catch(() => setGstSuggestion(null));
    }, 400);
    return () => clearTimeout(t);
  }, [restaurantId, form.name, form.category]);
```
  (Adapt `form.name` / `form.category` to the sheet's existing state names — read the file first.)
- Render `<GstFields value={gst} onChange={setGst} suggestion={gstSuggestion} />` directly below the Supplier select (the block at the `htmlFor="ing-supplier"` label).
- In the save body (both create and edit paths, before `updateIngredient`/`createIngredient`), add `hsnCode: gst.hsnCode || null, gstRatePercent: gst.gstRatePercent`. On edit, send `gstRatePercent` only if it changed from `row.gstRatePercent` (so an untouched hsn_default is not silently promoted to `owner`): `if (gst.gstRatePercent !== (row.gstRatePercent ?? null)) body.gstRatePercent = gst.gstRatePercent;` and the same for `hsnCode`. On create, omit `gstRatePercent` when it is `null` (the server then applies its own default).

- [ ] **Step 6: SupplierSheet on the v2 API with GST fields**

In `client/src/pages/owner/inventory/v2/purchasing/OrderSuppliesV2.jsx`:
- Import: `import { listSuppliersV2, createSupplierV2, updateSupplierV2 } from '../../../../../api/suppliersV2.js';`
- `export` the `SupplierSheet` function (`export function SupplierSheet(...)`) so it can be tested.
- In `SupplierSheet`: add form state for `gstin`, `address`, `openingBalance` seeded from `supplier`; add three labelled inputs (`aria-label` / visible label text exactly `GSTIN`, `Address`, `Opening balance (₹ owed)`), placed after the existing phone/email fields. Under the GSTIN input show `State code {first two digits}` when the trimmed uppercased GSTIN matches `/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/`.
- On save: if GSTIN is non-empty and does not match the regex, set the sheet's error to `That GSTIN is not valid` and return without calling the API. Otherwise add `gstin: gstin.trim().toUpperCase()` (or `''` to clear), `address`, `openingBalance: openingBalance === '' ? 0 : Number(openingBalance)` to the body, and replace the two `axiosInstance.patch/post` calls with `updateSupplierV2(rid, supplier._id, body)` / `createSupplierV2(rid, body)`. Keep the existing error display for server errors.
- In `SuppliersTab.load`, replace `axiosInstance.get(\`/restaurants/${rid}/inventory/suppliers\`)` with `listSuppliersV2(rid)` and read `data.suppliers`.

- [ ] **Step 7: Run the tests**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2`
Expected: the two new files PASS and no existing v2 test newly fails (compare with the baseline list in Global Constraints).

- [ ] **Step 8: Commit**

```bash
git add client/src/api/suppliersV2.js client/src/pages/owner/inventory/v2
git commit -m "feat(inventory): GST fields with HSN suggestion on ingredients; GSTIN/opening balance on suppliers

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Client — searchable "Add item" and "New order" on purchase orders (#3)

**Files:**
- Create: `client/src/pages/owner/inventory/v2/purchasing/AddItemPicker.jsx`
- Create: `client/src/pages/owner/inventory/v2/purchasing/NewOrderSheet.jsx`
- Modify: `client/src/pages/owner/inventory/v2/purchasing/PoSheet.jsx`
- Modify: `client/src/pages/owner/inventory/v2/purchasing/OrderSuppliesV2.jsx` (`OrdersTab`)
- Test: `client/src/pages/owner/inventory/v2/purchasing/__tests__/addItemPicker.test.jsx` (new)

**Interfaces:**
- Consumes: `listSupplierItems` (Task 6 API); `listStock` (`api/stockV2.js`); `createOrder`, `updateOrder` (`api/purchasingV2.js`); `components/ui/SearchableSelect.jsx` (`searchable` prop forces the search box).
- Produces: `<AddItemPicker rid supplierId excludeIds={string[]} onPick={(item) => …} />` where `item = { ingredientId, name, unit, packSize, purchaseUnit, unitCost }`; `<NewOrderSheet rid onClose onCreated={(po) => …} />`.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/inventory/v2/purchasing/__tests__/addItemPicker.test.jsx`:
```jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
vi.mock('../../../../../../api/axiosInstance.js', () => ({
  default: { get: (...a) => mockGet(...a), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import AddItemPicker from '../AddItemPicker.jsx';

const STOCK = { rows: [
  { _id: 'i1', name: 'Onion', unit: 'kg', kind: 'bought', cost: 30, packSize: 10, purchaseUnit: 'bag' },
  { _id: 'i2', name: 'Tomato', unit: 'kg', kind: 'bought', cost: 40 },
  { _id: 'i3', name: 'Gravy', unit: 'kg', kind: 'made', cost: 90 },
  { _id: 'i4', name: 'Paneer', unit: 'kg', kind: 'bought', cost: 300 },
] };
const ITEMS = { items: [
  { ingredientId: 'i4', ingredientName: 'Paneer', ingredientUnit: 'kg', lastPricePerStockUnit: 280, packSize: 1, purchaseUnit: 'kg' },
] };

function routeGet(url) {
  if (url.endsWith('/stock')) return Promise.resolve({ data: STOCK });
  if (url.includes('/suppliers/s1/items')) return Promise.resolve({ data: ITEMS });
  return Promise.reject(new Error(`unexpected ${url}`));
}

describe('AddItemPicker', () => {
  beforeEach(() => { mockGet.mockReset(); mockGet.mockImplementation(routeGet); });

  test('always shows a search box, lists the supplier\'s items first, hides mixes and items already on the order', async () => {
    render(<AddItemPicker rid="r1" supplierId="s1" excludeIds={['i2']} onPick={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /add item/i }));
    expect(screen.getByPlaceholderText(/search/i)).toBeTruthy();
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options[0]).toMatch(/Paneer/);
    expect(options.join('|')).toMatch(/Onion/);
    expect(options.join('|')).not.toMatch(/Tomato/);
    expect(options.join('|')).not.toMatch(/Gravy/);
  });

  test('typing filters the list', async () => {
    render(<AddItemPicker rid="r1" supplierId="s1" excludeIds={[]} onPick={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /add item/i }));
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'oni' } });
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toHaveLength(1);
    expect(options[0]).toMatch(/Onion/);
  });

  test('picking reports the item with the supplier\'s last price, else the ingredient cost', async () => {
    const onPick = vi.fn();
    render(<AddItemPicker rid="r1" supplierId="s1" excludeIds={[]} onPick={onPick} />);
    fireEvent.click(await screen.findByRole('button', { name: /add item/i }));
    fireEvent.click(screen.getByRole('option', { name: /Paneer/ }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ ingredientId: 'i4', unitCost: 280 })));
    fireEvent.click(await screen.findByRole('button', { name: /add item/i }));
    fireEvent.click(screen.getByRole('option', { name: /Onion/ }));
    await waitFor(() => expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ ingredientId: 'i1', unitCost: 30, packSize: 10, purchaseUnit: 'bag' })));
  });

  test('works with no supplier (all bought items)', async () => {
    render(<AddItemPicker rid="r1" supplierId={null} excludeIds={[]} onPick={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /add item/i }));
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/purchasing/__tests__/addItemPicker.test.jsx`
Expected: FAIL — `AddItemPicker.jsx` not found.

- [ ] **Step 3: AddItemPicker**

Read `client/src/components/ui/SearchableSelect.jsx` first. If it renders options with `role="option"` and a search input with a "Search" placeholder when `searchable` is true, use it; otherwise build the list inline as below (self-contained, accessible, and what the test expects). Create `client/src/pages/owner/inventory/v2/purchasing/AddItemPicker.jsx`:
```jsx
import { useEffect, useMemo, useState } from 'react';
import { listStock } from '../../../../../api/stockV2.js';
import { listSupplierItems } from '../../../../../api/suppliersV2.js';

/**
 * "Add item" for a purchase order (spec 2026-10-05 §8, item #3). The search box
 * is always shown — a supplier list is short but a restaurant's ingredient list
 * is not. This supplier's items come first, with their last price; then every
 * other bought ingredient. Mixes (made in-house) and items already on the order
 * are not offered: the server refuses both.
 */
export default function AddItemPicker({ rid, supplierId, excludeIds = [], onPick }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [stock, setStock] = useState([]);
  const [supplierItems, setSupplierItems] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    listStock(rid)
      .then(({ data }) => { if (alive) setStock(data?.rows || []); })
      .catch(() => { if (alive) setError('Could not load items'); });
    if (supplierId) {
      listSupplierItems(rid, supplierId)
        .then(({ data }) => { if (alive) setSupplierItems(data?.items || []); })
        .catch(() => { if (alive) setSupplierItems([]); });
    } else {
      setSupplierItems([]);
    }
    return () => { alive = false; };
  }, [rid, supplierId]);

  const options = useMemo(() => {
    const excluded = new Set(excludeIds.map(String));
    const byId = new Map(stock.filter((r) => r.kind !== 'made').map((r) => [String(r._id), r]));
    const out = [];
    const seen = new Set();
    for (const si of supplierItems) {
      const id = String(si.ingredientId);
      const row = byId.get(id);
      if (!row || excluded.has(id) || seen.has(id)) continue;
      seen.add(id);
      out.push({
        ingredientId: id, name: row.name, unit: row.unit,
        packSize: si.packSize ?? row.packSize ?? null, purchaseUnit: si.purchaseUnit || row.purchaseUnit || null,
        unitCost: si.lastPricePerStockUnit ?? row.cost ?? 0, fromSupplier: true,
      });
    }
    for (const row of byId.values()) {
      const id = String(row._id);
      if (excluded.has(id) || seen.has(id)) continue;
      out.push({
        ingredientId: id, name: row.name, unit: row.unit,
        packSize: row.packSize || null, purchaseUnit: row.purchaseUnit || null,
        unitCost: row.cost ?? 0, fromSupplier: false,
      });
    }
    const q = query.trim().toLowerCase();
    return q ? out.filter((o) => o.name.toLowerCase().includes(q)) : out;
  }, [stock, supplierItems, excludeIds, query]);

  function pick(o) {
    setOpen(false);
    setQuery('');
    onPick({ ingredientId: o.ingredientId, name: o.name, unit: o.unit, packSize: o.packSize, purchaseUnit: o.purchaseUnit, unitCost: o.unitCost });
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className="mt-3 min-h-[44px] w-full rounded-lg border border-dashed border-slate-300 px-3 text-sm font-medium text-slate-700">
        + Add item
      </button>
    );
  }
  return (
    <div className="mt-3 rounded-lg border border-slate-200 p-2">
      <input autoFocus type="search" placeholder="Search items" value={query} onChange={(e) => setQuery(e.target.value)}
        className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm" />
      {error && <p role="alert" className="mt-2 text-xs text-red-600">{error}</p>}
      <ul role="listbox" aria-label="Items" className="mt-2 max-h-64 overflow-y-auto">
        {options.map((o) => (
          <li key={o.ingredientId} role="option" aria-selected="false" tabIndex={0}
            onClick={() => pick(o)} onKeyDown={(e) => { if (e.key === 'Enter') pick(o); }}
            className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-md px-2 text-sm hover:bg-slate-50">
            <span>{o.name}</span>
            <span className="text-xs text-slate-500">{o.fromSupplier ? 'This supplier · ' : ''}₹{Number(o.unitCost || 0).toFixed(2)}/{o.unit}</span>
          </li>
        ))}
        {options.length === 0 && <li className="px-2 py-3 text-sm text-slate-500">No items match.</li>}
      </ul>
      <button type="button" onClick={() => { setOpen(false); setQuery(''); }} className="mt-1 text-xs text-slate-500">Cancel</button>
    </div>
  );
}
```

- [ ] **Step 4: Use it in PoSheet (drafts only)**

In `client/src/pages/owner/inventory/v2/purchasing/PoSheet.jsx`:
- Import: `import AddItemPicker from './AddItemPicker.jsx';`
- Add a function next to `onQtyChange`:
```jsx
  // #3: a new line goes through the same debounced save path as a quantity
  // edit, so it cannot race a save already in flight (see doRunSave).
  function addLine(item) {
    const line = {
      ingredientId: item.ingredientId, name: item.name, unit: item.unit,
      packSize: item.packSize || null, purchaseUnit: item.purchaseUnit || null,
      orderedQty: item.packSize || 1, unitCost: item.unitCost, suggestedQty: null,
    };
    linesRef.current = [...linesRef.current, line];
    setLocalPo((p) => ({ ...p, lines: [...(p.lines || []), line] }));
    editGenRef.current += 1;
    const key = lineKey(line);
    const value = String(lineDisplayMode(line) === 'packs' ? 1 : line.orderedQty);
    lineQtyRef.current = { ...lineQtyRef.current, [key]: value };
    setLineQty((prev) => ({ ...prev, [key]: value }));
    scheduleSave();
  }
```
  (Read `scheduleSave`, `lineQtyRef` and `editGenRef` first; if `lineQtyRef` is kept in sync from `lineQty` by an effect rather than written directly, set only the state and let that sync run before `scheduleSave` fires — `scheduleSave` is debounced, so the state will have landed.)
- Directly after the `</ul>` that closes the line list, render for drafts:
```jsx
      {isDraft && (
        <AddItemPicker rid={rid} supplierId={localPo.supplierId || null}
          excludeIds={(localPo.lines || []).map((l) => String(l.ingredientId))} onPick={addLine} />
      )}
```

- [ ] **Step 5: New order**

Create `client/src/pages/owner/inventory/v2/purchasing/NewOrderSheet.jsx`:
```jsx
import { useEffect, useState } from 'react';
import SheetShell from '../SheetShell.jsx';
import { listSuppliersV2 } from '../../../../../api/suppliersV2.js';
import { createOrder } from '../../../../../api/purchasingV2.js';
import AddItemPicker from './AddItemPicker.jsx';

/**
 * Start a purchase order by hand (spec 2026-10-05 §8, #3): pick a supplier,
 * then the first item — the server needs at least one line to create a draft.
 * Everything else is added in the PO sheet that opens next.
 */
export default function NewOrderSheet({ rid, onClose, onCreated }) {
  const [suppliers, setSuppliers] = useState([]);
  const [supplierId, setSupplierId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listSuppliersV2(rid).then(({ data }) => setSuppliers(data?.suppliers || [])).catch(() => setSuppliers([]));
  }, [rid]);

  async function onPick(item) {
    setBusy(true); setError('');
    try {
      const { data } = await createOrder(rid, {
        supplierId: supplierId || null,
        source: 'manual',
        lines: [{ ingredientId: item.ingredientId, orderedQty: item.packSize || 1, unitCost: item.unitCost }],
      });
      onCreated(data);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not start the order');
    } finally { setBusy(false); }
  }

  return (
    <SheetShell title="New order" onClose={onClose}>
      <label className="block text-xs font-medium text-slate-600" htmlFor="new-order-supplier">Supplier</label>
      <select id="new-order-supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm">
        <option value="">No supplier yet</option>
        {suppliers.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
      </select>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {!busy && <AddItemPicker rid={rid} supplierId={supplierId || null} excludeIds={[]} onPick={onPick} />}
      {busy && <p className="mt-3 text-sm text-slate-500">Starting order…</p>}
    </SheetShell>
  );
}
```
In `OrderSuppliesV2.jsx`'s `OrdersTab`, add a "New order" button at the top (same styling as "Add supplier") that opens `<NewOrderSheet rid={rid} onClose={…} onCreated={(po) => { close; reload the list; onOpen(po); }} />`. Read `OrdersTab` first and reuse its list-reload function and its `onOpen(po)` prop.

- [ ] **Step 6: Run the tests**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2`
Expected: `addItemPicker.test.jsx` PASS (4 tests); existing PoSheet / OrderSuppliesV2 tests still pass. Then `cd client && npm run build` → succeeds.

- [ ] **Step 7: Commit, and record the release checklist**

Append this section to the end of the spec (`docs/superpowers/specs/2026-10-05-inventory-sales-upgrades-design.md`):
```markdown

## 13. Phase 1 release checklist (before any outlet sees GST defaults)
1. Owner verifies every row of `server/src/data/hsnPurchaseRates.js` against the current CBIC goods rate schedule and sets `HSN_TABLE_META.ownerReviewed = true` in a reviewed commit.
2. Run `node src/scripts/backfill-ingredient-gst.js` (dry run), review the count per outlet, then `--apply`.
3. Run `node src/scripts/backfill-supplier-items.js` (dry run), then `--apply`.
```
Then:
```bash
git add client/src/pages/owner/inventory/v2/purchasing docs/superpowers/specs/2026-10-05-inventory-sales-upgrades-design.md
git commit -m "feat(inventory): searchable Add item and New order on purchase orders (#3)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
