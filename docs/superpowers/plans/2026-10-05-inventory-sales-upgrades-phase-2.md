# Inventory Sales Upgrades — Phase 2 (Bills, Stock Inward, Bill Upload) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A restaurant on inventory v2 can add a supplier bill by hand or by photo (#5, #6), post it so stock goes up with the bill linked on each item's history (#7), and see every receipt and bill on a purchase order's timeline (#12) — plus the three Phase 1 leftovers.

**Architecture:** One new document, `SupplierInvoice`, is the only way a bill moves stock; a single writer (`invoicePost.js`) posts and voids it through `applyStockChange` with `referenceType: 'supplier_invoice' | 'supplier_invoice_void'`. Pure units (`billCompute`, `packParse`, `invoiceMatch`, `normaliseExtraction`, `poTimeline`) carry the logic and are table-tested. Upload is: create a draft bill → add files one request at a time → start extraction → in-process runner calls Claude vision with a JSON-schema output → draft lands in `review` → a person fixes and posts. Everything new sits behind `Restaurant.flags.supplierBillsV2`; the AI path additionally behind `INVOICE_EXTRACTION_ENABLED=true`.

**Tech Stack:** Node.js ESM, Express, Mongoose 8, multer 1.4, `@anthropic-ai/sdk` 0.74, `node:test` + `mongodb-memory-server` (server); React 18, Vite, Vitest + Testing Library (client).

**Spec:** `docs/superpowers/specs/2026-10-05-inventory-sales-upgrades-design.md` (§4, §5.2, §5.4, §5.5, §5.7, §6.2–6.4, §7, §8, §9, §10, §11, §12 rows 2 and 3). Phase 1 plan: `docs/superpowers/plans/2026-10-05-inventory-sales-upgrades-phase-1.md`.

## Deviations from the spec (decided while planning — each is called out in its task)

| Spec says | This plan does | Why |
|---|---|---|
| `POST /bills/upload` multipart with 1–5 files | `POST /bills` (draft, `source:'upload'`) → `POST /bills/:billId/files` one file per request → `POST /bills/:billId/extract` | Prod nginx refuses bodies over ~1 MB (`client/src/utils/compressImage.js` header). One compressed photo fits; five do not. |
| `sharp` downscales images on the server | Client downscales with the existing `compressImage` (2000 px, JPEG 0.85); server refuses images over 5 MB | `sharp` is not installed (only an empty optional-peer stub in `node_modules`); a native dependency for something the client already does is not worth the deploy risk. |
| `tool_choice` forces a `record_bill` tool | `output_config.format` JSON schema (structured outputs) | Forced `tool_choice` returns 400 on current Claude models (Opus 5.5 / Sonnet 5.5). SDK 0.74 types `output_config.format` natively. |
| `AI_MODELS.smart` | New `AI_MODELS.vision` = `CLAUDE_MODEL_VISION` env, default `claude-opus-5-5` | Bill transcription errors become wrong stock; use the strongest default model, overridable by env. ~₹5–8 per bill. |
| Vendor preset detected first, then hints added to the prompt | All preset hints live in one static system prompt; the model reports `vendor` | One model call per bill (spec §11 "one call per bill"), and a static prompt is cacheable. |
| `/bills/:id/retry-extraction` | `POST /bills/:billId/extract` serves first run and retries (max 3 attempts) | One endpoint, one gate. |
| Token-set ratio ≥0.85 suggested / ≥0.95 matched | Deterministic containment score (ingredient tokens found in the bill text); unique full containment = matched, ≥0.5 = suggested | Token-set ratio scores "Milk" = 100 against "Milk Powder"; containment + "unique best" is explainable and tested. |
| Bill number required | Optional (handwritten local bills often have none); duplicate check and unique index only apply when a number is present | Real-world input. |
| §6.4 receive `bill: { …, fileIds? }` | Receive takes `bill: { invoiceNumber, invoiceDate }`; photos are added afterwards on the bill (`POST /bills/:billId/files`) | Files are uploaded one request at a time (nginx); the receive request stays small. |

## Global Constraints

- **Worktree / branch:** `/Users/swatitiwari/Desktop/restrobomb.worktrees/inventory-sales-upgrades`, branch `feat/inventory-sales-upgrades`. Commit locally after each task. **Never push.**
- **Commit trailer:** every commit message ends with exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **v2 only.** Do not touch legacy inventory screens, the legacy `Ingredient` / `StockLog` / `PurchaseOrder` models, or legacy routes.
- **Server tests:** `cd server && MONGOMS_SYSTEM_BINARY=$(which mongod) node --test <file…>` (files import `node:test`; set the env only if `which mongod` finds one). **Client tests:** `cd client && npx vitest run <file…>`. In this shell `grep` is ugrep — use `/usr/bin/grep`.
- **Baseline failures** (pre-existing on `origin/main`, not regressions): server — `expenses.controller summary` (2), `quickPurchase controller` (2), `closeRegister … I3b` (flaky), `expenses.integration closeShift`; client — `MasterRegisterPage`, `logWaste`, `packagingRules`, `recipeUnitsEditor` (3). Record per task that no NEW failure appeared.
- **Stock moves only through `applyStockChange`** (`server/src/services/v2/stockLedger.service.js`). Never `$inc`/`$set` `IngredientV2.stock` directly. Every test that moves stock ends with `verifyLedgerInvariant(RID)` → `ok: true`.
- **Money:** all tax math goes through `server/src/services/v2/purchaseTax.js` (`computeLine`, `computeTotals`, `landedCostPerStockUnit`). Never re-implement it on the server. The client's preview copy (`client/src/pages/owner/inventory/v2/bills/billMath.js`) must agree with the server on the shared vectors in Task 3 and Task 10.
- **`packSize` on a bill line** = stock units in ONE billed unit. `stockQty = round3(billedQty × (packSize > 0 ? packSize : 1))`.
- **Bill statuses:** `draft | extracting | review | failed | posted | voided`. Editable: `draft | review | failed`. Postable: `draft | review`. Voidable: `posted`.
- **Flags:** `Restaurant.flags.supplierBillsV2` (default `false`) gates every `/bills*` route, PO "attach bill", and the client Bills screen. `INVOICE_EXTRACTION_ENABLED=true` additionally gates `/bills/:billId/extract` (404 `{ error: 'Not found' }` otherwise, like `MENU_EXTRACTION_ENABLED`).
- **Upload limits:** types `image/jpeg`, `image/png`, `image/webp`, `application/pdf`; server multer cap 10 MB; images over 5 MB refused (Claude's per-image limit); at most 5 files per bill; client refuses any file still over 1 MB after compression (nginx) — see Task 18 for raising the nginx cap.
- **Copy (verbatim):**
  - flag off → `Supplier bills are not switched on for this outlet` (403)
  - not found → `Bill not found` (404)
  - not editable → `This bill can no longer be edited` (409)
  - duplicate → `Bill <number> from this supplier is already posted` (409, body also has `existingId`)
  - no supplier at post → `Pick the supplier for this bill`
  - unmatched line at post → `Line <n>: pick an ingredient or ignore the line`
  - zero qty at post → `Line <n>: quantity must be above 0`
  - void role → `Only an owner or manager can void a bill` (403); void reason → `Give a reason to void this bill` (400)
  - precision → `Quantity can have at most 3 decimals` / `Price, discount and cess can have at most 2 decimals`
  - no files → `Add a photo or PDF of the bill first`; too many → `A bill can have at most 5 files`; bad type → `Upload a JPEG, PNG, WebP or PDF file`; too large image → `This photo is too large — retake it or upload a smaller one`
  - AI budget → `Daily AI limit reached. Try again tomorrow.` (429, `code: 'BRAIN_BUDGET'`)
  - too many attempts → `Tried 3 times — enter this bill by hand` (409)
- **Allowed GST rates:** `[0, 0.25, 3, 5, 12, 18, 28, 40]` (`GST_RATES` in `server/src/data/hsnPurchaseRates.js`).
- **Roles:** routes use `requireInventoryAccess` (owner, manager, cashier). Void is owner/manager only, checked in the controller (`req.user.role`).

## Review Focus

1. **Posting the same bill twice** (double tap, two tabs) must move stock once — the claim is a conditional `status: draft|review → posted`; Task 4 test posts concurrently and checks the ledger.
2. **A PO-received delivery with an attached bill must not add stock twice** — the bill is `stockPosted: false`; posting it updates cost and memory only. Task 8 test receives with a bill, posts the bill, and asserts stock = arrived.
3. **A bill whose printed totals differ from the computed ones** (vendor rounding, a misread digit) must still be postable, with a visible warning — never silently "corrected". Task 3 and Task 15 tests pin the warning and that printed values are kept.
4. **An extraction left `extracting` by a server restart** must not hang forever — the stale sweep fails it after 10 minutes and the user can retry or enter by hand. Task 16 test pins it.
5. **A `--restaurant=<id>` or misspelt flag on a backfill** must never widen the run to every outlet. Task 1 test pins it.

---

## File Structure

| File | Status | Responsibility |
|---|---|---|
| `server/src/scripts/backfillCli.js` | modify | `parseArgs` accepts `--restaurant=<id>`, refuses unknown args |
| `server/src/services/v2/purchaseTax.js` | modify | precision guard in `computeLine`; `resolveTaxMode` with warnings |
| `server/src/models/v2/SupplierInvoice.js` | create | the bill document |
| `server/src/models/v2/StockLog.js` | modify | + `supplier_invoice`, `supplier_invoice_void` |
| `server/src/models/v2/Ingredient.js` | modify | `costHistory.source` + `'invoice'` |
| `server/src/models/v2/PurchaseOrder.js` | modify | + `receipts[]` |
| `server/src/models/v2/SupplierItem.js` | modify | `lastInvoiceId` ref |
| `server/src/models/Restaurant.js` | modify | + `flags.supplierBillsV2` |
| `server/src/middleware/requireSupplierBillsV2.js` | create | flag gate |
| `server/src/services/v2/billCompute.js` | create | lines → computed lines, totals, checks (pure) |
| `server/src/services/v2/invoicePost.js` | create | `postInvoice`, `voidInvoice` — the only bill writer to stock |
| `server/src/services/v2/costHistory.js` | create | `COST_HISTORY_LIMIT`, `COST_EPSILON` (moved out of the receive controller) |
| `server/src/services/v2/billTax.js` | create | `taxModeFor(restaurantId, supplierId)` |
| `server/src/services/v2/billDeps.js` | create | I/O seam: `putObject`, `fetchBytes`, `extract` |
| `server/src/controllers/v2/bills.controller.js` | create | bills CRUD, files, post, void, config, extract |
| `server/src/controllers/v2/stock.controller.js` | modify | history filters, cursor, source resolution |
| `server/src/services/v2/poTimeline.js` | create | `invoiceStatusOf`, `buildTimeline` (pure) |
| `server/src/services/v2/poBills.js` | create | `createReceiptBill` |
| `server/src/controllers/v2/purchaseReceive.controller.js` | modify | `receipts[]`, optional bill |
| `server/src/controllers/v2/purchasing.controller.js` | modify | `supplierId` filter, `getTimeline` |
| `server/src/routes/v2/stock.routes.js` | modify | mount bills, timeline |
| `server/src/services/v2/packParse.js` | create | pack text → quantity per billed unit (pure) |
| `server/src/services/v2/invoiceMatch.js` | create | bill line → ingredient (pure) |
| `server/src/services/v2/invoiceExtract.js` | create | Claude request/response, schema, prompt |
| `server/src/services/v2/normaliseExtraction.js` | create | raw extraction → draft bill fields (pure) |
| `server/src/services/v2/billExtraction.service.js` | create | runner, stale sweep |
| `server/src/services/claudeClient.js` | modify | + `AI_MODELS.vision` |
| `server/src/services/cron.service.js`, `server/server.js` | modify | sweep cron |
| `server/src/scripts/bill-extraction-check.js` | create | live go/no-go harness + scorer |
| `server/.env.example`, `CLAUDE.md`, the spec | modify | env keys, architecture note, §14 release checklist |
| `client/src/api/billsV2.js` | create | client wrappers |
| `client/src/api/stockV2.js`, `client/src/api/purchasingV2.js` | modify | history params, timeline, supplier filter |
| `client/src/pages/owner/inventory/v2/bills/*` | create | `BillsGate`, `BillsPage`, `BillSheet`, `BillLines`, `BillFiles`, `billMath`, `ExtractionPanel`, `MatchChip`, `NewIngredientInline` |
| `client/src/pages/owner/inventory/v2/IngredientHistory.jsx` | create | per-item history with bill chips |
| `client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx` | modify | render history in edit mode |
| `client/src/pages/owner/inventory/v2/purchasing/PoTimeline.jsx` | create | PO timeline |
| `client/src/pages/owner/inventory/v2/purchasing/PoSheet.jsx`, `ReceiveSheet.jsx` | modify | timeline, attach bill |
| `client/src/App.jsx`, `client/src/pages/owner/inventory/v2/AllStockV2.jsx` | modify | route + nav link |

---

# Part A — Phase 1 leftovers

### Task 1: Backfill CLI equals form, computeLine precision guard, surfaced restaurant GSTIN problems

**Files:**
- Modify: `server/src/scripts/backfillCli.js` (`parseArgs`)
- Modify: `server/src/services/v2/purchaseTax.js`
- Test: `server/src/scripts/backfillPhase1.test.js` (append), `server/src/services/v2/purchaseTax.test.js` (append)

**Interfaces:**
- Produces: `parseArgs(argv: string[]) → { apply: boolean, restaurantId: string|null }` (throws on unknown args); `computeLine` throws on >3-decimal qty or >2-decimal price/discount/cess; `resolveTaxMode({ supplierGstin, supplierStateCode, restaurantGstin, restaurantStateCode }) → { taxMode: 'intra'|'inter'|'unregistered', warnings: string[] }`; exported constants `RESTAURANT_GSTIN_INVALID`, `RESTAURANT_STATE_UNKNOWN`.

- [ ] **Step 1: Write the failing tests**

Append to `server/src/scripts/backfillPhase1.test.js`:
```js
test('parseArgs: --restaurant=<id> is the same as --restaurant <id>', () => {
  const id = String(new mongoose.Types.ObjectId());
  assert.deepEqual(parseArgs(['--restaurant=' + id]), { apply: false, restaurantId: id });
  assert.deepEqual(parseArgs(['--apply', `--restaurant=${id}`]), { apply: true, restaurantId: id });
  assert.deepEqual(parseArgs(['--restaurant', id, '--apply']), { apply: true, restaurantId: id });
});

test('parseArgs: a typo or bad value never widens the run to every outlet', () => {
  const id = String(new mongoose.Types.ObjectId());
  assert.throws(() => parseArgs(['--restaurant=']), /needs a restaurant id/);
  assert.throws(() => parseArgs(['--restaurant=abc']), /not a valid restaurant id/);
  assert.throws(() => parseArgs([`--resturant=${id}`]), /Unknown argument "--resturant=/);
  assert.throws(() => parseArgs(['--resturant', id]), /Unknown argument "--resturant"/);
  assert.throws(() => parseArgs(['--restaurant', '--apply']), /needs a restaurant id/);
  assert.throws(() => parseArgs([`--restaurant=${id}`, `--restaurant=${id}`]), /more than once/);
  assert.deepEqual(parseArgs(['--dry-run']), { apply: false, restaurantId: null });
  assert.deepEqual(parseArgs([]), { apply: false, restaurantId: null });
});
```

Append to `server/src/services/v2/purchaseTax.test.js`:
```js
import { resolveTaxMode, RESTAURANT_GSTIN_INVALID, RESTAURANT_STATE_UNKNOWN } from './purchaseTax.js';

test('computeLine refuses precision it would silently round away', () => {
  assert.throws(() => computeLine({ qty: 1.0005, unitPrice: 10 }, 'intra'), /Quantity can have at most 3 decimals/);
  assert.throws(() => computeLine({ qty: 1, unitPrice: 10.005 }, 'intra'), /at most 2 decimals/);
  assert.throws(() => computeLine({ qty: 1, unitPrice: 10, discount: 0.001 }, 'intra'), /at most 2 decimals/);
  assert.throws(() => computeLine({ qty: 1, unitPrice: 10, cess: 0.125 }, 'intra'), /at most 2 decimals/);
  assert.throws(() => computeLine({ qty: 1e-7, unitPrice: 10 }, 'intra'), /Quantity can have at most 3 decimals/);
  // Exactly at the limit is fine.
  assert.equal(computeLine({ qty: 2.125, unitPrice: 33.33 }, 'unregistered').taxableValue, 70.83);
});

test('resolveTaxMode surfaces an outlet GSTIN or state problem instead of guessing quietly', () => {
  const supplierGstin = '27AAACZ1234A1Z5';
  assert.deepEqual(resolveTaxMode({ supplierGstin, restaurantGstin: '27AAACR5055K1Z7' }), { taxMode: 'intra', warnings: [] });
  assert.deepEqual(resolveTaxMode({ supplierGstin, restaurantGstin: '29AAACR5055K1Z7' }), { taxMode: 'inter', warnings: [] });
  assert.deepEqual(resolveTaxMode({ supplierGstin, restaurantGstin: 'NOT-A-GSTIN', restaurantStateCode: '27' }),
    { taxMode: 'intra', warnings: [RESTAURANT_GSTIN_INVALID] });
  assert.deepEqual(resolveTaxMode({ supplierGstin }), { taxMode: 'intra', warnings: [RESTAURANT_STATE_UNKNOWN] });
  assert.deepEqual(resolveTaxMode({ supplierGstin: '', restaurantGstin: 'junk' }), { taxMode: 'unregistered', warnings: [] });
});
```
(`computeLine` is already imported at the top of that test file; if not, add it to the existing import line.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && node --test src/scripts/backfillPhase1.test.js src/services/v2/purchaseTax.test.js`
Expected: FAIL — `parseArgs(['--restaurant=…'])` returns `restaurantId: null`; `resolveTaxMode` is not exported; precision cases do not throw.

- [ ] **Step 3: Implement**

In `server/src/scripts/backfillCli.js` replace `parseArgs` (keep its doc comment, extended):
```js
/**
 * `[--apply] [--dry-run] [--restaurant <id> | --restaurant=<id>]`. Throws (the
 * CLI prints it and exits 1) on any other argument, on a --restaurant with no
 * value / another flag as its value / a non-ObjectId, and on --restaurant given
 * twice — a typo must never widen a run to every restaurant.
 */
export function parseArgs(argv) {
  let apply = false;
  let restaurantId = null;
  let seen = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--apply') { apply = true; continue; }
    if (a === '--dry-run') continue; // the default; accepted so a cautious operator can say it
    let v;
    if (a === '--restaurant') { v = argv[i + 1]; i += 1; }
    else if (a.startsWith('--restaurant=')) v = a.slice('--restaurant='.length);
    else throw new Error(`Unknown argument "${a}" — expected [--apply] [--restaurant <id>]`);
    if (seen) throw new Error('--restaurant given more than once');
    seen = true;
    if (v === undefined || v === '' || v.startsWith('--')) throw new Error('--restaurant needs a restaurant id');
    if (!/^[0-9a-fA-F]{24}$/.test(v)) throw new Error(`"${v}" is not a valid restaurant id`);
    restaurantId = v;
  }
  return { apply, restaurantId };
}
```

In `server/src/services/v2/purchaseTax.js`, add after `TAX_MODES`:
```js
// Decimal places as the caller wrote the number. Exponent forms (1e-7) are
// treated as "too many" — no bill prints them.
function decimals(n) {
  const s = String(n);
  if (/e/i.test(s)) return Infinity;
  const i = s.indexOf('.');
  return i === -1 ? 0 : s.length - i - 1;
}
```
and in `computeLine`, directly after the `GST_RATES.includes(rate)` check:
```js
  // The paise arithmetic below assumes these limits; refuse rather than round
  // a typed or extracted value away without anyone seeing it.
  if (decimals(q) > 3) throw new Error('Quantity can have at most 3 decimals');
  if ([p, d, c].some((n) => decimals(n) > 2)) throw new Error('Price, discount and cess can have at most 2 decimals');
```
and delete the now-stale sentence "Quantities carry at most 3 decimals and prices at most 2, so these Math.round calls only undo float representation error." — replace it with "The precision guard above means these Math.round calls only undo float representation error."

Append to `purchaseTax.js`:
```js
export const RESTAURANT_GSTIN_INVALID = "Your outlet's GSTIN is not valid — check it in Settings. Tax is split using your outlet's state.";
export const RESTAURANT_STATE_UNKNOWN = 'Your outlet has no GSTIN or state set, so tax is split as CGST + SGST. Set it in Settings if this supplier is in another state.';

/** taxModeFor plus the reasons a person should double-check its answer. */
export function resolveTaxMode(args = {}) {
  const taxMode = taxModeFor(args);
  const warnings = [];
  if (taxMode !== 'unregistered') {
    const { restaurantGstin, restaurantStateCode } = args;
    const gstinState = stateCodeFromGstin(restaurantGstin);
    if (!gstinState && !restaurantStateCode) warnings.push(RESTAURANT_STATE_UNKNOWN);
    else if (normaliseGstin(restaurantGstin) && !gstinState) warnings.push(RESTAURANT_GSTIN_INVALID);
  }
  return { taxMode, warnings };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && node --test src/scripts/backfillPhase1.test.js src/services/v2/purchaseTax.test.js src/services/v2/gstDefaults.test.js`
Expected: PASS (all, including the pre-existing Phase 1 cases).

- [ ] **Step 5: Commit**

```bash
git add server/src/scripts/backfillCli.js server/src/scripts/backfillPhase1.test.js server/src/services/v2/purchaseTax.js server/src/services/v2/purchaseTax.test.js
git commit -m "fix(inventory): backfills accept --restaurant=<id> and refuse unknown args; purchase lines refuse hidden rounding; outlet GSTIN problems surface

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

# Part B — Bills, stock history, PO tracking (#5, #7, #12)

### Task 2: Schema — SupplierInvoice, ledger enums, PO receipts, flag, middleware

**Files:**
- Create: `server/src/models/v2/SupplierInvoice.js`
- Modify: `server/src/models/v2/StockLog.js:26-39` (referenceType enum), `server/src/models/v2/Ingredient.js:11-19` (CostHistorySchema source), `server/src/models/v2/PurchaseOrder.js` (receipts), `server/src/models/v2/SupplierItem.js` (`lastInvoiceId` ref), `server/src/models/Restaurant.js` (flags, after `purchasingV2`)
- Create: `server/src/middleware/requireSupplierBillsV2.js`
- Test: `server/src/models/v2/SupplierInvoice.test.js`, `server/src/middleware/requireSupplierBillsV2.test.js`

**Interfaces:**
- Produces: default export `SupplierInvoice` (model `'SupplierInvoice'`, collection `supplierinvoices_v2`); named exports `BILL_STATUSES`, `EDITABLE_STATUSES = ['draft','review','failed']`, `POSTABLE_STATUSES = ['draft','review']`, `MAX_BILL_FILES = 5`, `normaliseInvoiceNumber(s) → string`. `PurchaseOrderV2.receipts: [{ seq, at, by, lines: [{ lineId, arrived, damaged, unitCost }], invoiceId }]`. `requireSupplierBillsV2(req, res, next)`.

- [ ] **Step 1: Write the failing tests**

Create `server/src/models/v2/SupplierInvoice.test.js`:
```js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Bill, mod, StockLog, Ingredient, PO;
const RID = new mongoose.Types.ObjectId();
const SUP = new mongoose.Types.ObjectId();
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'supplierInvoiceModel' });
  mod = await import('./SupplierInvoice.js');
  Bill = mod.default;
  StockLog = (await import('./StockLog.js')).default;
  Ingredient = (await import('./Ingredient.js')).default;
  PO = (await import('./PurchaseOrder.js')).default;
  await Bill.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Bill.deleteMany({}); });

test('invoice number is normalised for duplicate checks', async () => {
  assert.equal(mod.normaliseInvoiceNumber(' inv-00 12/a '), 'INV0012A');
  assert.equal(mod.normaliseInvoiceNumber(null), '');
  const b = new Bill({ restaurantId: RID, invoiceNumber: 'hp/24-25/991' });
  await b.validate(); // pre('validate') runs on validate/save, not on construction
  assert.equal(b.invoiceNumberNorm, 'HP2425991');
});

test('only one POSTED bill per supplier + number; drafts, voids and blank numbers do not collide', async () => {
  await Bill.create({ restaurantId: RID, supplierId: SUP, invoiceNumber: 'A-1', status: 'posted' });
  await Bill.create({ restaurantId: RID, supplierId: SUP, invoiceNumber: 'A-1', status: 'draft' });
  await Bill.create({ restaurantId: RID, supplierId: SUP, invoiceNumber: 'A-1', status: 'voided' });
  await Bill.create({ restaurantId: RID, supplierId: SUP, invoiceNumber: '', status: 'posted' });
  await Bill.create({ restaurantId: RID, supplierId: SUP, invoiceNumber: '', status: 'posted' });
  await assert.rejects(Bill.create({ restaurantId: RID, supplierId: SUP, invoiceNumber: 'a 1', status: 'posted' }), /E11000/);
});

test('defaults and enums', async () => {
  const b = await Bill.create({ restaurantId: RID });
  assert.equal(b.status, 'draft');
  assert.equal(b.source, 'manual');
  assert.equal(b.stockPosted, true);
  assert.equal(b.editSeq, 0);
  assert.deepEqual(b.lines, []);
  await assert.rejects(Bill.create({ restaurantId: RID, lines: [{ hsnCode: '0401.10' }] }), /HSN code must be 4 to 8 digits/);
  await assert.rejects(Bill.create({ restaurantId: RID, status: 'nope' }), /status/);
  await assert.rejects(Bill.create({ restaurantId: RID, taxMode: 'nope' }), /taxMode/);
  await assert.rejects(Bill.create({ restaurantId: RID, lines: [{ gstRatePercent: 7 }] }), /GST rate/);
});

test('ledger, cost history and PO accept the new values', async () => {
  const ing = new mongoose.Types.ObjectId();
  for (const referenceType of ['supplier_invoice', 'supplier_invoice_void']) {
    assert.equal(new StockLog({ restaurantId: RID, ingredientId: ing, type: 'purchase', quantity: 1, referenceType }).validateSync(), undefined);
  }
  const i = new Ingredient({ restaurantId: RID, name: 'Milk', unit: 'litre', costHistory: [{ cost: 50, at: new Date(), source: 'invoice' }] });
  assert.equal(i.validateSync(), undefined);
  const po = new PO({ restaurantId: RID, poNumber: 'PO-1', receipts: [{ seq: 0, at: new Date(), lines: [{ lineId: ing, arrived: 2, damaged: 0, unitCost: 5 }] }] });
  assert.equal(po.validateSync(), undefined);
  assert.equal(po.receipts[0].invoiceId, null);
});
```

Create `server/src/middleware/requireSupplierBillsV2.test.js`:
```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, requireSupplierBillsV2;
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'requireSupplierBills' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ requireSupplierBillsV2 } = await import('./requireSupplierBillsV2.js'));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

const run = async (rid) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let nexted = false;
  await requireSupplierBillsV2({ params: { restaurantId: String(rid) } }, res, () => { nexted = true; });
  return { res, nexted };
};

test('403 unless flags.supplierBillsV2 is true', async () => {
  const off = await Restaurant.collection.insertOne({ name: 'Off', flags: {} });
  const on = await Restaurant.collection.insertOne({ name: 'On', flags: { supplierBillsV2: true } });
  const a = await run(off.insertedId);
  assert.equal(a.nexted, false);
  assert.equal(a.res.statusCode, 403);
  assert.deepEqual(a.res.body, { error: 'Supplier bills are not switched on for this outlet' });
  assert.equal((await run(on.insertedId)).nexted, true);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/models/v2/SupplierInvoice.test.js src/middleware/requireSupplierBillsV2.test.js`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

Create `server/src/models/v2/SupplierInvoice.js`:
```js
import mongoose from 'mongoose';
import { GST_RATES } from '../../data/hsnPurchaseRates.js';

const { Schema } = mongoose;

/**
 * A supplier bill (spec 2026-10-05 §5.4). The only document that turns a bill
 * into stock, and only through services/v2/invoicePost.js.
 */
export const BILL_STATUSES = ['draft', 'extracting', 'review', 'failed', 'posted', 'voided'];
export const EDITABLE_STATUSES = ['draft', 'review', 'failed'];
export const POSTABLE_STATUSES = ['draft', 'review'];
export const MAX_BILL_FILES = 5;

/** Duplicate key for a printed bill number: upper-case, separators dropped. */
export function normaliseInvoiceNumber(s) {
  return String(s ?? '').toUpperCase().replace(/[\s\-/._#]/g, '');
}

const rate = {
  type: Number,
  default: null,
  validate: { validator: (v) => v === null || GST_RATES.includes(v), message: 'GST rate must be one of 0, 0.25, 3, 5, 12, 18, 28 or 40' },
};

const FileSchema = new Schema({
  url: { type: String, required: true },
  key: { type: String, required: true },
  name: { type: String, maxlength: 255 },
  contentType: { type: String, required: true },
  bytes: { type: Number, min: 0 },
  sha256: { type: String },
  uploadedAt: { type: Date, default: Date.now },
}, { _id: false });

const LineSchema = new Schema({
  ingredientId: { type: Schema.Types.ObjectId, ref: 'IngredientV2', default: null },
  supplierItemId: { type: Schema.Types.ObjectId, ref: 'SupplierItem', default: null },
  description: { type: String, trim: true, maxlength: 300 },
  hsnCode: { type: String, trim: true, default: null, match: [/^\d{4,8}$/, 'HSN code must be 4 to 8 digits'] },
  billedQty: { type: Number, min: 0, default: 0 },
  billedUnit: { type: String, trim: true, default: null },
  packSize: { type: Number, min: 0, default: null },   // stock units in ONE billed unit
  stockQty: { type: Number, min: 0, default: 0 },       // in the ingredient's unit
  mrp: { type: Number, min: 0, default: null },
  unitPrice: { type: Number, min: 0, default: 0 },      // per billed unit, pre-tax
  discount: { type: Number, min: 0, default: 0 },
  taxableValue: { type: Number, default: 0 },
  gstRatePercent: rate,
  cgst: { type: Number, default: 0 },
  sgst: { type: Number, default: 0 },
  igst: { type: Number, default: 0 },
  cess: { type: Number, default: 0 },
  lineTotal: { type: Number, default: 0 },
  billedLineTotal: { type: Number, default: null },     // as printed, for the totals check
  match: {
    status: { type: String, enum: ['matched', 'suggested', 'unmatched', 'ignored'], default: 'matched' },
    confidence: { type: Number, default: null },
    by: { type: String, enum: ['alias', 'name', 'user', null], default: 'user' },
  },
}, { _id: true });

const SupplierInvoiceSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },
  supplierNameRaw: { type: String, trim: true, maxlength: 200, default: null },
  supplierGstinRaw: { type: String, trim: true, maxlength: 20, default: null },
  invoiceNumber: { type: String, trim: true, maxlength: 60, default: '' },
  invoiceNumberNorm: { type: String, default: '' },
  invoiceDate: { type: Date, default: null },
  dueDate: { type: Date, default: null },
  poId: { type: Schema.Types.ObjectId, ref: 'PurchaseOrderV2', default: null },
  receiptSeq: { type: Number, default: null },
  source: { type: String, enum: ['manual', 'upload', 'po_receive'], default: 'manual' },
  status: { type: String, enum: BILL_STATUSES, default: 'draft' },
  files: { type: [FileSchema], default: [] },
  vendorPreset: { type: String, enum: ['hyperpure', 'blinkit', 'zepto', 'generic', null], default: null },
  taxMode: { type: String, enum: ['intra', 'inter', 'unregistered'], default: 'intra' },
  gstInCost: { type: Boolean, default: null },          // snapshot at post time
  lines: { type: [LineSchema], default: [] },
  totals: {
    taxable: { type: Number, default: 0 },
    cgst: { type: Number, default: 0 },
    sgst: { type: Number, default: 0 },
    igst: { type: Number, default: 0 },
    cess: { type: Number, default: 0 },
    subtotal: { type: Number, default: 0 },
    roundOff: { type: Number, default: 0 },
    grandTotal: { type: Number, default: 0 },
    billedGrandTotal: { type: Number, default: null },
  },
  checks: { type: [String], default: [] },               // totals/tax warnings from the last compute
  stockPosted: { type: Boolean, default: true },         // false when a PO receive already moved the stock
  // Bumped by every edit (PATCH, file add/remove, extraction result). Posting claims
  // on the editSeq it validated, so an edit landing mid-post cannot post stale lines.
  editSeq: { type: Number, default: 0 },
  extraction: {
    model: String,
    at: Date,
    startedAt: Date,
    durationMs: Number,
    attempts: { type: Number, default: 0 },
    warnings: { type: [String], default: [] },
    error: { type: String, default: null },
    usage: { inputTokens: Number, outputTokens: Number },
  },
  payment: {
    status: { type: String, enum: ['unpaid', 'partial', 'paid'], default: 'unpaid' },
    paidAmount: { type: Number, default: 0 },
  },
  notes: { type: String, maxlength: 1000 },
  postedAt: { type: Date, default: null },
  postedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  voidedAt: { type: Date, default: null },
  voidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  voidReason: { type: String, maxlength: 500, default: null },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

SupplierInvoiceSchema.pre('validate', function setNorm(next) {
  this.invoiceNumberNorm = normaliseInvoiceNumber(this.invoiceNumber);
  next();
});

// A printed number can be posted once per supplier. Blank numbers (handwritten
// bills) are exempt; drafts and voids never collide.
SupplierInvoiceSchema.index(
  { restaurantId: 1, supplierId: 1, invoiceNumberNorm: 1 },
  { unique: true, partialFilterExpression: { status: 'posted', invoiceNumberNorm: { $gt: '' } } },
);
SupplierInvoiceSchema.index({ restaurantId: 1, supplierId: 1, invoiceDate: -1 });
SupplierInvoiceSchema.index({ restaurantId: 1, poId: 1 });
SupplierInvoiceSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
SupplierInvoiceSchema.index({ restaurantId: 1, 'files.sha256': 1 });

export default mongoose.models.SupplierInvoice
  || mongoose.model('SupplierInvoice', SupplierInvoiceSchema, 'supplierinvoices_v2');
```
Note: `findOneAndUpdate` does not run `pre('validate')`. Every writer that changes `invoiceNumber` through an update MUST also `$set` `invoiceNumberNorm: normaliseInvoiceNumber(...)` (Task 5 does).

Modify `server/src/models/v2/StockLog.js` referenceType enum to:
```js
        enum: [
          'order', 'order_cancel', 'reconcile', 'purchase_order', 'preparation',
          'waste_log', 'stock_take', 'manual', 'daily_stock', 'expense',
          'expense_void', 'opening_balance', 'migration',
          'supplier_invoice', 'supplier_invoice_void',
        ],
```
Modify `server/src/models/v2/Ingredient.js` CostHistorySchema: `source: { type: String, enum: ['add_stock', 'purchase_order', 'edit', 'invoice'], required: true },`.

Modify `server/src/models/v2/PurchaseOrder.js` — add before the PO schema:
```js
// One entry per receive call (spec §5.5), appended inside receiveOrder's claim.
const ReceiptSchema = new Schema({
  seq: { type: Number, required: true },               // the receiveSeq the receive claimed
  at: { type: Date, required: true },
  by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  lines: {
    type: [new Schema({
      lineId: { type: Schema.Types.ObjectId, required: true },
      arrived: { type: Number, default: 0, min: 0 },
      damaged: { type: Number, default: 0, min: 0 },
      unitCost: { type: Number, default: null, min: 0 },
    }, { _id: false })],
    default: [],
  },
  invoiceId: { type: Schema.Types.ObjectId, ref: 'SupplierInvoice', default: null },
}, { _id: false });
```
and in the PO schema fields, after `receiveSeq`: `receipts: { type: [ReceiptSchema], default: [] },`.

Modify `server/src/models/v2/SupplierItem.js`: `lastInvoiceId: { type: Schema.Types.ObjectId, ref: 'SupplierInvoice' },`.

Modify `server/src/models/Restaurant.js` — directly after `purchasingV2: { type: Boolean, default: false },`:
```js
      /**
       * Supplier bills on inventory v2 (spec 2026-10-05 §9): add/upload/post/void
       * bills, attach a bill on PO receive. Ships DARK. Requires inventoryV2;
       * requireSupplierBillsV2 is mounted after requireInventoryV2 for that reason.
       */
      supplierBillsV2: { type: Boolean, default: false },
```

Create `server/src/middleware/requireSupplierBillsV2.js`:
```js
import Restaurant from '../models/Restaurant.js';

/** Gate for supplier bills (spec 2026-10-05 §9). Mount after requireInventoryV2. */
export async function requireSupplierBillsV2(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('flags.supplierBillsV2').lean();
    if (r?.flags?.supplierBillsV2 === true) return next();
    return res.status(403).json({ error: 'Supplier bills are not switched on for this outlet' });
  } catch (err) {
    return next(err);
  }
}

export default requireSupplierBillsV2;
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/models/v2/SupplierInvoice.test.js src/middleware/requireSupplierBillsV2.test.js src/models/v2/*.test.js src/controllers/v2/purchaseReceive.controller.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/models server/src/middleware/requireSupplierBillsV2.js server/src/middleware/requireSupplierBillsV2.test.js
git commit -m "feat(inventory): SupplierInvoice model, bill ledger types, PO receipts and the supplierBillsV2 flag

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Bill computation (pure)

**Files:**
- Create: `server/src/services/v2/billCompute.js`
- Test: `server/src/services/v2/billCompute.test.js`

**Interfaces:**
- Consumes: `computeLine`, `computeTotals` from `purchaseTax.js` (Task 1 precision guard).
- Produces: `buildBill({ lines: InputLine[], taxMode, billedGrandTotal? }) → { lines: ComputedLine[], totals, checks: string[] }`. Throws `Error` with `status = 400` and message `Line <n>: <reason>` on invalid input (including a non-numeric field: `Line <n>: <field> must be a number`). `InputLine` = `{ ingredientId?, supplierItemId?, description?, hsnCode?, billedQty, billedUnit?, packSize?, mrp?, unitPrice, discount?, gstRatePercent?, cess?, billedLineTotal?, match? }`. `ComputedLine` = InputLine + `{ stockQty, taxableValue, cgst, sgst, igst, cess, lineTotal }`. Exported `SHARED_VECTORS` (array of `{ input, taxMode, expect }`) — the client copies these literally in Task 9.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/billCompute.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBill, SHARED_VECTORS } from './billCompute.js';

test('shared vectors (the client billMath must agree with these)', () => {
  for (const v of SHARED_VECTORS) {
    const { lines: [l] } = buildBill({ lines: [v.input], taxMode: v.taxMode });
    for (const [k, want] of Object.entries(v.expect)) assert.equal(l[k], want, `${JSON.stringify(v.input)} ${k}`);
  }
});

test('stockQty = billedQty × packSize (or × 1 with no pack size)', () => {
  const { lines } = buildBill({ taxMode: 'intra', lines: [
    { billedQty: 2, packSize: 12, unitPrice: 600, gstRatePercent: 5 },
    { billedQty: 2.5, unitPrice: 40, gstRatePercent: 0 },
    { billedQty: 3, packSize: 0.2, unitPrice: 90, gstRatePercent: 5 },
  ] });
  assert.deepEqual(lines.map((l) => l.stockQty), [24, 2.5, 0.6]);
});

test('ignored lines are taxed and totalled but carry no stock', () => {
  const { lines, totals } = buildBill({ taxMode: 'intra', lines: [
    { billedQty: 1, unitPrice: 100, gstRatePercent: 5 },
    { description: 'Delivery fee', billedQty: 1, unitPrice: 30, gstRatePercent: 18, match: { status: 'ignored' } },
  ] });
  assert.equal(lines[1].stockQty, 0);
  assert.equal(totals.taxable, 130);
  assert.equal(totals.grandTotal, 140); // 105 + 35.40 = 140.40 → 140
});

test('a printed total off by more than ₹1 is a check, never a correction', () => {
  const { lines, totals, checks } = buildBill({
    taxMode: 'intra', billedGrandTotal: 250,
    lines: [{ description: 'Paneer', billedQty: 2, unitPrice: 100, gstRatePercent: 5, billedLineTotal: 230 }],
  });
  assert.equal(lines[0].lineTotal, 210);
  assert.equal(lines[0].billedLineTotal, 230);
  assert.equal(totals.grandTotal, 210);
  assert.equal(totals.billedGrandTotal, 250);
  assert.deepEqual(checks, [
    'Line 1 (Paneer): the bill says ₹230.00, the items add up to ₹210.00',
    'The bill total says ₹250.00, the lines add up to ₹210.00',
  ]);
  // Within ₹1 is fine.
  assert.deepEqual(buildBill({ taxMode: 'intra', billedGrandTotal: 210.9, lines: [{ billedQty: 2, unitPrice: 100, gstRatePercent: 5 }] }).checks, []);
});

test('bad input names the line', () => {
  assert.throws(() => buildBill({ taxMode: 'intra', lines: [{ billedQty: 1, unitPrice: 1 }, { billedQty: 1.0001, unitPrice: 1 }] }),
    (e) => e.status === 400 && e.message === 'Line 2: Quantity can have at most 3 decimals');
  assert.throws(() => buildBill({ taxMode: 'intra', lines: [{ billedQty: 1, unitPrice: 1, gstRatePercent: 7 }] }), /Line 1: GST rate must be one of/);
  assert.throws(() => buildBill({ taxMode: 'intra', lines: [{ billedQty: 1, unitPrice: 1, packSize: -1 }] }), /Line 1: pack size cannot be negative/);
  assert.throws(() => buildBill({ taxMode: 'bogus', lines: [] }), /Unknown tax mode/);
  assert.throws(() => buildBill({ taxMode: 'intra', lines: [{ billedQty: 1, unitPrice: 1, packSize: 'abc' }] }), /Line 1: pack size must be a number/);
  assert.throws(() => buildBill({ taxMode: 'intra', lines: [{ billedQty: 1, unitPrice: 1, billedLineTotal: 'x' }] }), /Line 1: printed total must be a number/);
  assert.throws(() => buildBill({ taxMode: 'intra', billedGrandTotal: 'x', lines: [] }), (e) => e.status === 400 && e.message === 'The bill total must be a number');
});

test('null GST rate is taxed at 0 but kept null on the line', () => {
  const { lines } = buildBill({ taxMode: 'intra', lines: [{ billedQty: 1, unitPrice: 10, gstRatePercent: null }] });
  assert.equal(lines[0].gstRatePercent, null);
  assert.equal(lines[0].cgst, 0);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/services/v2/billCompute.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `server/src/services/v2/billCompute.js`:
```js
import { computeLine, computeTotals } from './purchaseTax.js';

/**
 * A bill's lines → computed lines, totals and human-readable checks (spec §5.4,
 * §7 step 4). Pure. Printed values are kept beside computed ones; a difference
 * over ₹1 becomes a check, never a correction.
 */

const TOLERANCE = 1;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const money = (n) => `₹${Number(n).toFixed(2)}`;

function lineError(i, message) {
  return Object.assign(new Error(`Line ${i + 1}: ${message}`), { status: 400 });
}

/** Blank → null; anything else must be a finite number. */
function numField(i, v, label) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw lineError(i, `${label} must be a number`);
  return n;
}

export function buildBill({ lines = [], taxMode, billedGrandTotal = null }) {
  if (!['intra', 'inter', 'unregistered'].includes(taxMode)) {
    throw Object.assign(new Error(`Unknown tax mode: ${taxMode}`), { status: 400 });
  }
  let billed = null;
  if (billedGrandTotal !== null && billedGrandTotal !== undefined && billedGrandTotal !== '') {
    billed = Number(billedGrandTotal);
    if (!Number.isFinite(billed)) throw Object.assign(new Error('The bill total must be a number'), { status: 400 });
  }
  const checks = [];
  const out = lines.map((input, i) => {
    const packSize = numField(i, input.packSize, 'pack size');
    if (packSize !== null && packSize < 0) throw lineError(i, 'pack size cannot be negative');
    const billedQty = numField(i, input.billedQty, 'quantity') ?? 0;
    const unitPrice = numField(i, input.unitPrice, 'price') ?? 0;
    const discount = numField(i, input.discount, 'discount') ?? 0;
    const cess = numField(i, input.cess, 'cess') ?? 0;
    const gstRatePercent = numField(i, input.gstRatePercent, 'GST rate');
    const billedLineTotal = numField(i, input.billedLineTotal, 'printed total');
    let tax;
    try {
      tax = computeLine({ qty: billedQty, unitPrice, discount, gstRatePercent: gstRatePercent ?? 0, cess }, taxMode);
    } catch (err) {
      throw lineError(i, err.message);
    }
    const ignored = input.match?.status === 'ignored';
    const stockQty = ignored ? 0 : r3(billedQty * (packSize > 0 ? packSize : 1));
    if (billedLineTotal !== null && Math.abs(billedLineTotal - tax.lineTotal) > TOLERANCE) {
      const name = input.description ? ` (${input.description})` : '';
      checks.push(`Line ${i + 1}${name}: the bill says ${money(billedLineTotal)}, the items add up to ${money(tax.lineTotal)}`);
    }
    return { ...input, billedQty, unitPrice, discount, cess, packSize, gstRatePercent, billedLineTotal, stockQty, ...tax };
  });
  const totals = { ...computeTotals(out), billedGrandTotal: billed };
  if (billed !== null && Math.abs(billed - totals.grandTotal) > TOLERANCE) {
    checks.push(`The bill total says ${money(billed)}, the lines add up to ${money(totals.grandTotal)}`);
  }
  return { lines: out, totals, checks };
}

/** Copied literally into client/src/pages/owner/inventory/v2/bills/__tests__/billMath.test.js (Task 9). */
export const SHARED_VECTORS = [
  { input: { billedQty: 1, unitPrice: 10.01, gstRatePercent: 5 }, taxMode: 'intra', expect: { taxableValue: 10.01, cgst: 0.25, sgst: 0.25, igst: 0, lineTotal: 10.51 } },
  { input: { billedQty: 1, unitPrice: 10.01, gstRatePercent: 5 }, taxMode: 'inter', expect: { taxableValue: 10.01, cgst: 0, sgst: 0, igst: 0.5, lineTotal: 10.51 } },
  { input: { billedQty: 2.5, unitPrice: 33.33, gstRatePercent: 0 }, taxMode: 'intra', expect: { taxableValue: 83.33, lineTotal: 83.33 } },
  { input: { billedQty: 3, unitPrice: 99.99, discount: 10, gstRatePercent: 18 }, taxMode: 'intra', expect: { taxableValue: 289.97, cgst: 26.1, sgst: 26.1, lineTotal: 342.17 } },
  { input: { billedQty: 1, unitPrice: 100, gstRatePercent: 18, cess: 12 }, taxMode: 'unregistered', expect: { taxableValue: 100, cgst: 0, igst: 0, cess: 0, lineTotal: 100 } },
  { input: { billedQty: 4, unitPrice: 12.5, gstRatePercent: 12 }, taxMode: 'inter', expect: { taxableValue: 50, igst: 6, lineTotal: 56 } },
];
```
The vectors were recomputed against `computeLine` during plan review (all match). If one ever disagrees, fix the vector, not the math.

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/services/v2/billCompute.test.js src/services/v2/purchaseTax.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/billCompute.js server/src/services/v2/billCompute.test.js
git commit -m "feat(inventory): bill line and total computation with printed-total checks

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Posting and voiding a bill

**Files:**
- Create: `server/src/services/v2/invoicePost.js`
- Create: `server/src/services/v2/costHistory.js` (moves `COST_HISTORY_LIMIT`, `COST_EPSILON` out of the receive controller so services never import a controller)
- Modify: `server/src/controllers/v2/purchaseReceive.controller.js` (import + re-export the two constants from `costHistory.js`)
- Test: `server/src/services/v2/invoicePost.test.js`

**Interfaces:**
- Consumes: `applyStockChange(restaurantId, changes, meta)`, `verifyLedgerInvariant(restaurantId)` (stockLedger.service.js); `landedCostPerStockUnit` (purchaseTax.js); `SupplierInvoice`, `POSTABLE_STATUSES` (Task 2); `SupplierItem`, `normaliseAlias` (SupplierItem.js); `COST_HISTORY_LIMIT = 50`, `COST_EPSILON = 1e-6` (moved to `services/v2/costHistory.js` in this task).
- Produces: `postInvoice({ restaurantId, invoiceId, userId }) → Promise<{ bill, warnings: string[] }>`; `voidInvoice({ restaurantId, invoiceId, userId, role, reason }) → Promise<{ bill }>`; errors carry `.status` (400/403/404/409) and, for duplicates, `.existingId`; test seams `__setStockApplier(fn)`, `__setPreClaimHook(fn)`.
- Rules decided in review: the post claim also matches the `editSeq` that was validated (an edit mid-post → 409 `This bill changed — reopen it`); a `po_receive` bill (lines in stock units, pack 1) never overwrites the supplier item's `purchaseUnit` / `packSize` / `lastPrice`; one ingredient's memory failure does not stop the others; every line's description is learned as an alias, not just the last per ingredient.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/invoicePost.test.js`:
```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, Bill, SupplierItem, Restaurant, svc, ledger;
const RID = new mongoose.Types.ObjectId();
const SUP = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'invoicePost' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  SupplierItem = (await import('../../models/v2/SupplierItem.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  svc = await import('./invoicePost.js');
  ledger = await import('./stockLedger.service.js');
  await Promise.all([Bill.init(), SupplierItem.init()]);
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  svc.__setStockApplier(null);
  svc.__setPreClaimHook(null);
  await Promise.all([Ingredient.deleteMany({}), StockLog.deleteMany({}), Bill.deleteMany({}), SupplierItem.deleteMany({}), Restaurant.collection.deleteMany({})]);
  await mongoose.connection.collection('suppliers').deleteMany({});
  await Restaurant.collection.insertOne({ _id: RID, name: 'R', settings: { inventory: { purchaseGstInCost: true } } });
  await mongoose.connection.collection('suppliers').insertOne({ _id: SUP, restaurantId: RID, name: 'Anand Dairy' });
});

async function invariant() {
  const r = await ledger.verifyLedgerInvariant(RID);
  assert.equal(r.ok, true, JSON.stringify(r.mismatches));
}

async function setup(overrides = {}) {
  const milk = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 50 });
  const bill = await Bill.create({
    restaurantId: RID, supplierId: SUP, invoiceNumber: 'HP-1', invoiceDate: new Date('2026-10-01'), status: 'review', taxMode: 'intra',
    lines: [
      { ingredientId: milk._id, description: 'Amul Taaza 1L x 12', billedQty: 2, billedUnit: 'crate', packSize: 12, stockQty: 24, unitPrice: 600, mrp: 720,
        taxableValue: 1200, gstRatePercent: 5, cgst: 30, sgst: 30, lineTotal: 1260, match: { status: 'matched', by: 'alias' } },
      { description: 'Delivery fee', billedQty: 1, unitPrice: 30, taxableValue: 30, gstRatePercent: 18, cgst: 2.7, sgst: 2.7, lineTotal: 35.4, match: { status: 'ignored' } },
    ],
    ...overrides,
  });
  return { milk, bill };
}

const post = (bill) => svc.postInvoice({ restaurantId: String(RID), invoiceId: String(bill._id), userId: String(USER) });

describe('postInvoice', () => {
  it('moves stock once at landed cost, updates cost, remembers the item, links the ledger to the bill', async () => {
    const { milk, bill } = await setup();
    const { bill: posted } = await post(bill);
    assert.equal(posted.status, 'posted');
    assert.equal(posted.gstInCost, true);
    const ing = await Ingredient.findById(milk._id).lean();
    assert.equal(ing.stock, 24);
    assert.equal(ing.cost, 52.5);                       // (1200 + 60) / 24
    assert.equal(ing.costHistory.at(-1).source, 'invoice');
    assert.equal(ing.gstRatePercent, 5);                 // was null → takes the bill's rate
    assert.equal(ing.gstRateSource, 'invoice');
    const logs = await StockLog.find({ ingredientId: milk._id }).lean();
    assert.equal(logs.length, 1);
    assert.deepEqual([logs[0].referenceType, String(logs[0].referenceId), logs[0].unitCost], ['supplier_invoice', String(bill._id), 52.5]);
    assert.equal(logs[0].note, 'Bill HP-1 from Anand Dairy');
    const si = await SupplierItem.findOne({ supplierId: SUP, ingredientId: milk._id }).lean();
    assert.deepEqual([si.lastPrice, si.packSize, si.mrp, si.gstRatePercent, si.lastPricePerStockUnit, si.purchaseUnit], [600, 12, 720, 5, 50, 'crate']);
    assert.ok(si.aliases.includes('amul taaza 1l x 12'));
    assert.equal(String(si.lastInvoiceId), String(bill._id));
    await invariant();
  });

  it('GST stays out of cost when the outlet claims input credit', async () => {
    await Restaurant.collection.updateOne({ _id: RID }, { $set: { 'settings.inventory.purchaseGstInCost': false } });
    const { milk, bill } = await setup();
    await post(bill);
    assert.equal((await Ingredient.findById(milk._id).lean()).cost, 50);
  });

  it('never overwrites an owner-set GST rate', async () => {
    const { milk, bill } = await setup();
    await Ingredient.updateOne({ _id: milk._id }, { $set: { gstRatePercent: 0, gstRateSource: 'owner' } });
    await post(bill);
    const ing = await Ingredient.findById(milk._id).lean();
    assert.deepEqual([ing.gstRatePercent, ing.gstRateSource], [0, 'owner']);
  });

  it('two posts at once move stock once', async () => {
    const { milk, bill } = await setup();
    const results = await Promise.allSettled([post(bill), post(bill)]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 24);
    await invariant();
  });

  it('refuses a duplicate printed number from the same supplier', async () => {
    const { bill } = await setup();
    await post(bill);
    const { bill: again } = await setup({ invoiceNumber: 'hp 1' });
    await assert.rejects(post(again), (e) => e.status === 409 && e.message === 'Bill hp 1 from this supplier is already posted' && e.existingId === String(bill._id));
  });

  it('validation: supplier, matched lines, positive quantities', async () => {
    const { bill } = await setup({ supplierId: null });
    await assert.rejects(post(bill), (e) => e.status === 400 && e.message === 'Pick the supplier for this bill');
    const b2 = await Bill.create({ restaurantId: RID, supplierId: SUP, status: 'review', lines: [{ description: 'x', billedQty: 1, stockQty: 1, match: { status: 'unmatched' } }] });
    await assert.rejects(post(b2), (e) => e.status === 400 && e.message === 'Line 1: pick an ingredient or ignore the line');
    const milk = await Ingredient.findOne({ name: 'Milk' });
    const b3 = await Bill.create({ restaurantId: RID, supplierId: SUP, status: 'review', lines: [{ ingredientId: milk._id, billedQty: 0, stockQty: 0 }] });
    await assert.rejects(post(b3), (e) => e.status === 400 && e.message === 'Line 1: quantity must be above 0');
    const b4 = await Bill.create({ restaurantId: RID, supplierId: SUP, status: 'review', lines: [] });
    await assert.rejects(post(b4), (e) => e.status === 400 && /no lines/.test(e.message));
  });

  it('an edit that lands between validation and the claim stops the post', async () => {
    const { milk, bill } = await setup();
    svc.__setPreClaimHook(async () => { await Bill.updateOne({ _id: bill._id }, { $inc: { editSeq: 1 }, $set: { 'lines.0.stockQty': 999 } }); });
    await assert.rejects(post(bill), (e) => e.status === 409 && e.message === 'This bill changed — reopen it');
    assert.equal((await Bill.findById(bill._id).lean()).status, 'review');
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 0);
  });

  it('every line description is learned, and each ingredient gets its own cost', async () => {
    const { milk } = await setup();
    const onion = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', cost: 30 });
    const b = await Bill.create({ restaurantId: RID, supplierId: SUP, status: 'review', taxMode: 'intra', lines: [
      { ingredientId: milk._id, description: 'Milk 1L pouch', billedQty: 1, packSize: 1, stockQty: 1, unitPrice: 50, taxableValue: 50, gstRatePercent: 0, lineTotal: 50 },
      { ingredientId: milk._id, description: 'Milk 500ml pouch', billedQty: 2, packSize: 0.5, stockQty: 1, unitPrice: 26, taxableValue: 52, gstRatePercent: 0, lineTotal: 52 },
      { ingredientId: onion._id, description: 'Onion', billedQty: 5, packSize: 1, stockQty: 5, unitPrice: 32, taxableValue: 160, gstRatePercent: 0, lineTotal: 160 },
    ] });
    await post(b);
    const si = await SupplierItem.findOne({ ingredientId: milk._id }).lean();
    assert.ok(si.aliases.includes('milk 1l pouch') && si.aliases.includes('milk 500ml pouch'));
    assert.equal((await Ingredient.findById(onion._id).lean()).cost, 32);
  });

  it('a stock failure puts the bill back the way it was', async () => {
    const { milk, bill } = await setup();
    svc.__setStockApplier(async () => { throw new Error('ledger down'); });
    await assert.rejects(post(bill), /ledger down/);
    const after = await Bill.findById(bill._id).lean();
    assert.deepEqual([after.status, after.postedAt], ['review', null]);
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 0);
  });

  it('stockPosted:false (PO receive bill) updates cost and memory but moves no stock', async () => {
    const { milk, bill } = await setup({ stockPosted: false, source: 'po_receive' });
    await post(bill);
    const ing = await Ingredient.findById(milk._id).lean();
    assert.deepEqual([ing.stock, ing.cost], [0, 52.5]);
    assert.equal(await StockLog.countDocuments({}), 0);
  });

  it('a cross-tenant id is not found', async () => {
    const { bill } = await setup();
    await assert.rejects(svc.postInvoice({ restaurantId: String(new mongoose.Types.ObjectId()), invoiceId: String(bill._id), userId: String(USER) }), (e) => e.status === 404);
  });
});

describe('voidInvoice', () => {
  const doVoid = (bill, extra = {}) => svc.voidInvoice({ restaurantId: String(RID), invoiceId: String(bill._id), userId: String(USER), role: 'owner', reason: 'Wrong supplier', ...extra });

  it('reverses the stock with void rows and keeps the bill', async () => {
    const { milk, bill } = await setup();
    await post(bill);
    const { bill: voided } = await doVoid(bill);
    assert.deepEqual([voided.status, voided.voidReason], ['voided', 'Wrong supplier']);
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 0);
    const rows = await StockLog.find({ referenceType: 'supplier_invoice_void' }).lean();
    assert.deepEqual(rows.map((r) => [r.type, r.quantity]), [['purchase', -24]]);
    await invariant();
    // A voided number can be posted again.
    const { bill: redo } = await setup();
    await post(redo);
  });

  it('owner/manager only, reason required, posted only', async () => {
    const { bill } = await setup();
    await assert.rejects(doVoid(bill), (e) => e.status === 409);
    await post(bill);
    await assert.rejects(doVoid(bill, { role: 'cashier' }), (e) => e.status === 403 && e.message === 'Only an owner or manager can void a bill');
    await assert.rejects(doVoid(bill, { reason: '  ' }), (e) => e.status === 400 && e.message === 'Give a reason to void this bill');
    await doVoid(bill, { role: 'manager' });
    await assert.rejects(doVoid(bill), (e) => e.status === 409);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/services/v2/invoicePost.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `server/src/services/v2/invoicePost.js`:
```js
import mongoose from 'mongoose';
import SupplierInvoice, { POSTABLE_STATUSES } from '../../models/v2/SupplierInvoice.js';
import Ingredient from '../../models/v2/Ingredient.js';
import SupplierItem, { normaliseAlias } from '../../models/v2/SupplierItem.js';
import Supplier from '../../models/Supplier.js';
import Restaurant from '../../models/Restaurant.js';
import { applyStockChange as defaultApplyStockChange } from './stockLedger.service.js';
import { landedCostPerStockUnit } from './purchaseTax.js';
import { COST_HISTORY_LIMIT, COST_EPSILON } from './costHistory.js';

/**
 * The only writer that turns a SupplierInvoice into stock (spec §5.4). Posting
 * claims the bill with a conditional update on status AND editSeq (same idea as
 * receiveOrder's receiveSeq) so a double tap moves stock once and an edit that
 * lands mid-post cannot post lines nobody validated; a stock failure after the
 * claim puts the bill back. Cost, GST-rate and SupplierItem memory updates run
 * after the stock has moved and never fail the post — they become warnings.
 */

let stockApplier = defaultApplyStockChange;
export function __setStockApplier(fn) { stockApplier = fn || defaultApplyStockChange; }
let preClaimHook = null;
export function __setPreClaimHook(fn) { preClaimHook = fn || null; }

const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const r6 = (n) => Math.round((Number(n) + Number.EPSILON) * 1e6) / 1e6;
const VOID_ROLES = new Set(['owner', 'manager']);

async function loadBill(restaurantId, invoiceId) {
  if (!mongoose.isValidObjectId(invoiceId)) throw fail(404, 'Bill not found');
  const bill = await SupplierInvoice.findOne({ _id: invoiceId, restaurantId }).lean();
  if (!bill) throw fail(404, 'Bill not found');
  return bill;
}

const stockLines = (bill) => bill.lines.filter((l) => l.match?.status !== 'ignored');

async function postedTwin(restaurantId, bill) {
  return SupplierInvoice.findOne({
    restaurantId, supplierId: bill.supplierId, invoiceNumberNorm: bill.invoiceNumberNorm, status: 'posted', _id: { $ne: bill._id },
  }).select('_id').lean();
}

export async function postInvoice({ restaurantId, invoiceId, userId }) {
  const bill = await loadBill(restaurantId, invoiceId);
  if (bill.status === 'posted') throw fail(409, 'This bill is already posted');
  if (!POSTABLE_STATUSES.includes(bill.status)) throw fail(409, `This bill cannot be posted while it is ${bill.status}`);
  if (!bill.supplierId) throw fail(400, 'Pick the supplier for this bill');
  if (!bill.lines.length) throw fail(400, 'This bill has no lines');
  bill.lines.forEach((l, i) => {
    if (l.match?.status === 'ignored') return;
    if (!l.ingredientId || l.match?.status === 'unmatched' || l.match?.status === 'suggested') {
      throw fail(400, `Line ${i + 1}: pick an ingredient or ignore the line`);
    }
    if (!(l.stockQty > 0)) throw fail(400, `Line ${i + 1}: quantity must be above 0`);
  });
  const lines = stockLines(bill);
  const ids = [...new Set(lines.map((l) => String(l.ingredientId)))];
  const ingredients = await Ingredient.find({ _id: { $in: ids }, restaurantId, isActive: { $ne: false } })
    .select('cost gstRatePercent gstRateSource hsnCode').lean();
  if (ingredients.length !== ids.length) throw fail(400, 'An ingredient on this bill no longer exists');

  const duplicateError = (twin) => fail(409, `Bill ${bill.invoiceNumber} from this supplier is already posted`, twin ? { existingId: String(twin._id) } : {});
  if (bill.invoiceNumberNorm) {
    const twin = await postedTwin(restaurantId, bill);
    if (twin) throw duplicateError(twin);
  }

  const [restaurant, supplier] = await Promise.all([
    Restaurant.findById(restaurantId).select('settings.inventory.purchaseGstInCost').lean(),
    Supplier.findById(bill.supplierId).select('name').lean(),
  ]);
  const gstInCost = restaurant?.settings?.inventory?.purchaseGstInCost !== false;
  const now = new Date();
  if (preClaimHook) await preClaimHook();

  let claimed;
  try {
    claimed = await SupplierInvoice.findOneAndUpdate(
      { _id: bill._id, restaurantId, status: { $in: POSTABLE_STATUSES }, editSeq: bill.editSeq ?? 0 },
      { $set: { status: 'posted', postedAt: now, postedBy: userId || null, gstInCost } },
      { new: true },
    ).lean();
  } catch (err) {
    if (err?.code === 11000) throw duplicateError(await postedTwin(restaurantId, bill));
    throw err;
  }
  if (!claimed) {
    const nowBill = await SupplierInvoice.findById(bill._id).select('status').lean();
    if (nowBill?.status === 'posted') throw fail(409, 'This bill is already posted');
    throw fail(409, 'This bill changed — reopen it');
  }

  const landed = new Map(lines.map((l) => [String(l._id), landedCostPerStockUnit(l, { gstInCost })]));

  if (bill.stockPosted) {
    try {
      await stockApplier(restaurantId, lines.map((l) => ({
        ingredientId: l.ingredientId, delta: l.stockQty, unitCost: landed.get(String(l._id)),
      })), {
        type: 'purchase',
        referenceType: 'supplier_invoice',
        referenceId: bill._id,
        performedBy: userId,
        note: `Bill ${bill.invoiceNumber || '(no number)'}${supplier?.name ? ` from ${supplier.name}` : ''}`,
      });
    } catch (err) {
      await SupplierInvoice.updateOne(
        { _id: bill._id, restaurantId, status: 'posted', postedAt: now },
        { $set: { status: bill.status, postedAt: null, postedBy: null, gstInCost: bill.gstInCost ?? null } },
      ).catch((e) => console.error(`[invoicePost] compensation failed for bill ${bill._id}:`, e.message));
      throw err;
    }
  }

  const failed = await learnFromBill({ restaurantId, bill, lines, ingredients, landed, userId, at: bill.invoiceDate || now });
  const warnings = failed.length
    ? [`Stock was added, but prices could not be updated for ${failed.length} item(s). Edit those items to fix their cost.`]
    : [];
  return { bill: claimed, warnings };
}

/** Returns the ingredient ids whose memory/cost update failed. Never throws. */
async function learnFromBill({ restaurantId, bill, lines, ingredients, landed, userId, at }) {
  const byId = new Map(ingredients.map((i) => [String(i._id), i]));
  const fromReceipt = bill.source === 'po_receive'; // stock-unit lines: never teach pack/unit/price
  const groups = new Map();
  for (const l of lines) {
    const k = String(l.ingredientId);
    groups.set(k, [...(groups.get(k) || []), l]);
  }
  const failed = [];
  for (const [ingId, group] of groups) {
    try {
      const ing = byId.get(ingId);
      const l = group.at(-1); // last line wins, like last-price-wins on receive
      const cost = landed.get(String(l._id));
      if (Math.abs((ing.cost || 0) - cost) >= COST_EPSILON) {
        await Ingredient.updateOne({ _id: ingId, restaurantId }, {
          $set: { cost },
          $push: { costHistory: { $each: [{ cost, at: new Date(), source: 'invoice', performedBy: userId }], $slice: -COST_HISTORY_LIMIT } },
        });
      }
      if (l.gstRatePercent !== null && l.gstRatePercent !== undefined) {
        // Only an ingredient with no rate yet takes the bill's (spec §5.2).
        await Ingredient.updateOne(
          { _id: ingId, restaurantId, gstRateSource: null },
          { $set: { gstRatePercent: l.gstRatePercent, gstRateSource: 'invoice', ...(l.hsnCode && !ing.hsnCode ? { hsnCode: l.hsnCode } : {}) } },
          { runValidators: true },
        );
      }
      const existing = await SupplierItem.findOne({ restaurantId, supplierId: bill.supplierId, ingredientId: ingId }).select('aliases').lean();
      const learned = fromReceipt ? [] : group.map((g) => normaliseAlias(g.description)).filter(Boolean);
      const aliases = [...new Set([...learned.reverse(), ...(existing?.aliases || [])])];
      const set = {
        aliases,
        lastPricePerStockUnit: l.stockQty > 0 ? r6(l.taxableValue / l.stockQty) : undefined,
        lastBilledAt: at,
        lastInvoiceId: bill._id,
        isActive: true,
      };
      if (!fromReceipt) {
        set.lastPrice = l.unitPrice;
        if (l.description) set.supplierItemName = l.description;
        if (l.billedUnit) set.purchaseUnit = l.billedUnit;
        if (l.packSize > 0) set.packSize = l.packSize;
      }
      if (l.mrp !== null && l.mrp !== undefined) set.mrp = l.mrp;
      if (l.hsnCode) set.hsnCode = l.hsnCode;
      if (l.gstRatePercent !== null && l.gstRatePercent !== undefined) set.gstRatePercent = l.gstRatePercent;
      for (const k of Object.keys(set)) if (set[k] === undefined) delete set[k];
      await SupplierItem.updateOne(
        { restaurantId, supplierId: bill.supplierId, ingredientId: ingId },
        { $set: set, $setOnInsert: { isPreferred: false } },
        { upsert: true, runValidators: true },
      );
    } catch (err) {
      console.error(`[invoicePost] memory update failed for ingredient ${ingId} on bill ${bill._id}:`, err.message);
      failed.push(ingId);
    }
  }
  return failed;
}

export async function voidInvoice({ restaurantId, invoiceId, userId, role, reason }) {
  if (!VOID_ROLES.has(role)) throw fail(403, 'Only an owner or manager can void a bill');
  const why = String(reason ?? '').trim();
  if (!why) throw fail(400, 'Give a reason to void this bill');
  const bill = await loadBill(restaurantId, invoiceId);
  if (bill.status !== 'posted') throw fail(409, 'Only a posted bill can be voided');
  const now = new Date();
  const claimed = await SupplierInvoice.findOneAndUpdate(
    { _id: bill._id, restaurantId, status: 'posted' },
    { $set: { status: 'voided', voidedAt: now, voidedBy: userId || null, voidReason: why.slice(0, 500) } },
    { new: true },
  ).lean();
  if (!claimed) throw fail(409, 'Only a posted bill can be voided');

  if (bill.stockPosted) {
    const gstInCost = bill.gstInCost !== false;
    try {
      await stockApplier(restaurantId, stockLines(bill).map((l) => ({
        ingredientId: l.ingredientId, delta: -l.stockQty, unitCost: landedCostPerStockUnit(l, { gstInCost }),
      })), {
        type: 'purchase',
        referenceType: 'supplier_invoice_void',
        referenceId: bill._id,
        performedBy: userId,
        note: `Voided bill ${bill.invoiceNumber || '(no number)'}: ${why.slice(0, 200)}`,
      });
    } catch (err) {
      await SupplierInvoice.updateOne(
        { _id: bill._id, restaurantId, status: 'voided', voidedAt: now },
        { $set: { status: 'posted', voidedAt: null, voidedBy: null, voidReason: null } },
      ).catch((e) => console.error(`[invoicePost] void compensation failed for bill ${bill._id}:`, e.message));
      throw err;
    }
  }
  return { bill: claimed };
}
```
Create `server/src/services/v2/costHistory.js`:
```js
/** Shared by every writer of IngredientV2.costHistory (receive, bill post). */
export const COST_HISTORY_LIMIT = 50;
export const COST_EPSILON = 1e-6;
```
In `server/src/controllers/v2/purchaseReceive.controller.js` delete its own `export const COST_HISTORY_LIMIT = 50;` and `export const COST_EPSILON = 1e-6;` and add:
```js
import { COST_HISTORY_LIMIT, COST_EPSILON } from '../../services/v2/costHistory.js';
export { COST_HISTORY_LIMIT, COST_EPSILON };
```
(the re-export keeps any existing importer working). Services never import controllers — Task 8 would otherwise create the cycle receive → poBills → … → invoicePost → receive.

`applyStockChange` silently skips ingredients of another restaurant and inactive checks are ours; that is why `postInvoice` refuses when `ingredients.length !== ids.length`.

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/services/v2/invoicePost.test.js src/services/v2/stockLedger.service.test.js src/controllers/v2/purchaseReceive.controller.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/invoicePost.js server/src/services/v2/invoicePost.test.js server/src/services/v2/costHistory.js server/src/controllers/v2/purchaseReceive.controller.js
git commit -m "feat(inventory): post and void supplier bills through the stock ledger, learning price, pack and GST per supplier item

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 5: Bills API — list, get, create, edit, post, void, config (#5)

**Files:**
- Create: `server/src/controllers/v2/bills.controller.js`
- Create: `server/src/services/v2/billTax.js` (`taxModeFor` — a service, because Task 8's `poBills.js` needs it and services never import controllers)
- Modify: `server/src/routes/v2/stock.routes.js` (imports + bill routes)
- Test: `server/src/controllers/v2/bills.controller.test.js`

**Interfaces:**
- Consumes: `assertRestaurantMatch(req) → string` (stock.controller.js); `buildBill` (Task 3); `postInvoice`, `voidInvoice` (Task 4); `resolveTaxMode` (Task 1); `SupplierInvoice`, `EDITABLE_STATUSES`, `normaliseInvoiceNumber` (Task 2); `requireSupplierBillsV2` (Task 2).
- Produces (HTTP, all under `/api/v1/restaurants/:restaurantId/inventory/v2`, `billGuards = [...guards, requireSupplierBillsV2]`):
  - `GET /bills/config` → `{ extractionEnabled: boolean, maxFiles: 5 }`
  - `GET /bills?supplierId=&status=a,b&poId=&from=YYYY-MM-DD&to=YYYY-MM-DD` → `{ bills: BillSummary[] }`, `BillSummary` = `{ _id, supplierId, supplierName, supplierNameRaw, invoiceNumber, invoiceDate, status, source, poId, totals, lineCount, fileCount, createdAt }`
  - `GET /bills/:billId` → `{ bill, supplierName, ingredients: [{ _id, name, unit }] }` (names and stock units of the ingredients on the lines, so the sheet can say "24 litre of Milk")
  - `POST /bills` body `BillInput` → 201 `{ bill, warnings }`
  - `PATCH /bills/:billId` body `Partial<BillInput>` → `{ bill, warnings }`
  - `POST /bills/:billId/post` → `{ bill, warnings }`
  - `POST /bills/:billId/void` body `{ reason }` → `{ bill }`
  - `BillInput` = `{ supplierId?, invoiceNumber?, invoiceDate?, dueDate?, source?: 'manual'|'upload', taxMode?, billedGrandTotal?, notes?, lines?: InputLine[] }`
  - Exported helpers for Task 6/16: `sendError(res, err, next)`, `pickLine(l) → InputLine`. From `services/v2/billTax.js`: `taxModeFor(restaurantId, supplierId) → Promise<{ taxMode, warnings }>`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/v2/bills.controller.test.js`:
```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, ctrl, Bill, Supplier, Ingredient, Restaurant, StockLog;
const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'billsController' });
  ctrl = await import('./bills.controller.js');
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  await Bill.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Bill, Supplier, Ingredient, StockLog].map((m) => m.deleteMany({})));
  await Restaurant.collection.deleteMany({});
  await Restaurant.collection.insertOne({ _id: RID, name: 'R', gstin: '27AAACR5055K1Z7', flags: { supplierBillsV2: true } });
});

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const run = async (fn, { params = {}, body = {}, query = {}, role = 'owner' } = {}) => {
  const res = mockRes();
  await fn({ params: { restaurantId: String(RID), ...params }, body, query, user: { restaurantId: String(RID), id: String(USER), role } }, res, (e) => { throw e; });
  return res;
};

async function fixtures() {
  const local = await Supplier.create({ restaurantId: RID, name: 'Anand Dairy', gstin: '27AAACZ1234A1Z5' });
  const outOfState = await Supplier.create({ restaurantId: RID, name: 'Hyperpure KA', gstin: '29AAACZ1234A1Z1' });
  const milk = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 50 });
  return { local, outOfState, milk };
}

describe('bills controller', () => {
  it('create: computes lines and totals, picks the tax split from the GSTINs, warns on duplicates', async () => {
    const { local, outOfState, milk } = await fixtures();
    const line = { ingredientId: String(milk._id), description: 'Milk 1L', billedQty: 10, packSize: 1, unitPrice: 50, gstRatePercent: 5, junk: 'x' };
    const a = await run(ctrl.createBill, { body: { supplierId: String(local._id), invoiceNumber: 'A-1', invoiceDate: '2026-10-01', lines: [line] } });
    assert.equal(a.statusCode, 201);
    assert.equal(a.body.bill.taxMode, 'intra');
    assert.deepEqual([a.body.bill.lines[0].cgst, a.body.bill.lines[0].stockQty, a.body.bill.totals.grandTotal], [12.5, 10, 525]);
    assert.equal(a.body.bill.lines[0].junk, undefined);
    assert.equal(a.body.bill.lines[0].match.status, 'matched');
    assert.equal(a.body.bill.status, 'draft');
    const b = await run(ctrl.createBill, { body: { supplierId: String(outOfState._id), lines: [line] } });
    assert.equal(b.body.bill.taxMode, 'inter');
    await run(ctrl.postBill, { params: { billId: String(a.body.bill._id) } });
    const dup = await run(ctrl.createBill, { body: { supplierId: String(local._id), invoiceNumber: 'a1', lines: [] } });
    assert.ok(dup.body.warnings.includes('Bill a1 from this supplier is already posted'));
  });

  it('create: a line with no ingredient is unmatched; an explicit taxMode wins; bad supplier is 400', async () => {
    const { local } = await fixtures();
    const r = await run(ctrl.createBill, { body: { supplierId: String(local._id), taxMode: 'unregistered', lines: [{ description: 'Mystery', billedQty: 1, unitPrice: 5 }] } });
    assert.equal(r.body.bill.lines[0].match.status, 'unmatched');
    assert.equal(r.body.bill.taxMode, 'unregistered');
    const other = await Supplier.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Elsewhere' });
    const bad = await run(ctrl.createBill, { body: { supplierId: String(other._id) } });
    assert.deepEqual([bad.statusCode, bad.body.error], [400, 'Supplier not found']);
    const hsn = await run(ctrl.createBill, { body: { lines: [
      { description: 'a', billedQty: 1, unitPrice: 1, hsnCode: '0401.10' },
      { description: 'b', billedQty: 1, unitPrice: 1, hsnCode: '12' },
    ] } });
    assert.deepEqual(hsn.body.bill.lines.map((l) => l.hsnCode), ['040110', null]);
  });

  it('create: a bad line comes back as a 400 naming the line', async () => {
    const res = await run(ctrl.createBill, { body: { lines: [{ billedQty: 1.23456, unitPrice: 1 }] } });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error, 'Line 1: Quantity can have at most 3 decimals');
  });

  it('patch: recomputes, keeps the number key in sync, moves failed → review, refuses posted', async () => {
    const { local, milk } = await fixtures();
    const { body: { bill } } = await run(ctrl.createBill, { body: { supplierId: String(local._id), lines: [] } });
    await Bill.updateOne({ _id: bill._id }, { $set: { status: 'failed' } });
    const r = await run(ctrl.updateBill, { params: { billId: String(bill._id) }, body: { invoiceNumber: 'x/9', lines: [{ ingredientId: String(milk._id), billedQty: 2, unitPrice: 10, gstRatePercent: 0 }] } });
    assert.deepEqual([r.body.bill.status, r.body.bill.invoiceNumberNorm, r.body.bill.totals.grandTotal, r.body.bill.editSeq], ['review', 'X9', 20, 1]);
    await run(ctrl.postBill, { params: { billId: String(bill._id) } });
    const again = await run(ctrl.updateBill, { params: { billId: String(bill._id) }, body: { notes: 'late' } });
    assert.deepEqual([again.statusCode, again.body.error], [409, 'This bill can no longer be edited']);
  });

  it('post and void map service errors to status codes; void reads the role from the session', async () => {
    const { local, milk } = await fixtures();
    const { body: { bill } } = await run(ctrl.createBill, { body: { supplierId: String(local._id), lines: [{ ingredientId: String(milk._id), billedQty: 3, unitPrice: 10, gstRatePercent: 0 }] } });
    const p = await run(ctrl.postBill, { params: { billId: String(bill._id) } });
    assert.equal(p.body.bill.status, 'posted');
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 3);
    const denied = await run(ctrl.voidBill, { params: { billId: String(bill._id) }, body: { reason: 'oops' }, role: 'cashier' });
    assert.equal(denied.statusCode, 403);
    const ok = await run(ctrl.voidBill, { params: { billId: String(bill._id) }, body: { reason: 'oops' }, role: 'manager' });
    assert.equal(ok.body.bill.status, 'voided');
    const got = await run(ctrl.getBill, { params: { billId: String(bill._id) } });
    assert.deepEqual([got.body.supplierName, got.body.ingredients.map((i) => [i.name, i.unit])], ['Anand Dairy', [['Milk', 'litre']]]);
    const missing = await run(ctrl.getBill, { params: { billId: String(new mongoose.Types.ObjectId()) } });
    assert.equal(missing.statusCode, 404);
  });

  it('list: filters by supplier, status list and bill date; carries supplier names', async () => {
    const { local, outOfState } = await fixtures();
    await run(ctrl.createBill, { body: { supplierId: String(local._id), invoiceDate: '2026-10-01' } });
    await run(ctrl.createBill, { body: { supplierId: String(outOfState._id), invoiceDate: '2026-09-01' } });
    const all = await run(ctrl.listBills);
    assert.equal(all.body.bills.length, 2);
    const one = await run(ctrl.listBills, { query: { supplierId: String(local._id) } });
    assert.deepEqual(one.body.bills.map((b) => b.supplierName), ['Anand Dairy']);
    const dated = await run(ctrl.listBills, { query: { from: '2026-09-15', to: '2026-10-01' } });
    assert.equal(dated.body.bills.length, 1);
    const drafts = await run(ctrl.listBills, { query: { status: 'draft,review' } });
    assert.equal(drafts.body.bills.length, 2);
    assert.equal(drafts.body.bills[0].lineCount, 0);
  });

  it('config reports whether extraction is on', async () => {
    process.env.INVOICE_EXTRACTION_ENABLED = 'true';
    assert.deepEqual((await run(ctrl.billsConfig)).body, { extractionEnabled: true, maxFiles: 5 });
    delete process.env.INVOICE_EXTRACTION_ENABLED;
    assert.equal((await run(ctrl.billsConfig)).body.extractionEnabled, false);
  });

  it('routes are mounted behind the bills flag', async () => {
    const router = (await import('../../routes/v2/stock.routes.js')).default;
    const paths = router.stack.filter((l) => l.route).map((l) => `${Object.keys(l.route.methods)[0]} ${l.route.path}`);
    for (const p of ['get /bills/config', 'get /bills', 'post /bills', 'get /bills/:billId', 'patch /bills/:billId', 'post /bills/:billId/post', 'post /bills/:billId/void']) {
      assert.ok(paths.includes(p), p);
    }
    const post = router.stack.find((l) => l.route?.path === '/bills' && l.route.methods.post);
    assert.ok(post.route.stack.some((s) => s.handle.name === 'requireSupplierBillsV2'));
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/controllers/v2/bills.controller.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `server/src/controllers/v2/bills.controller.js`:
```js
import mongoose from 'mongoose';
import SupplierInvoice, { EDITABLE_STATUSES, MAX_BILL_FILES, normaliseInvoiceNumber } from '../../models/v2/SupplierInvoice.js';
import Supplier from '../../models/Supplier.js';
import Ingredient from '../../models/v2/Ingredient.js';
import { assertRestaurantMatch } from './stock.controller.js';
import { buildBill } from '../../services/v2/billCompute.js';
import { postInvoice, voidInvoice } from '../../services/v2/invoicePost.js';
import { taxModeFor } from '../../services/v2/billTax.js';

/** Supplier bills on inventory v2 (spec 2026-10-05 §6.2). Routes: billGuards in stock.routes.js. */

const TAX_MODES = new Set(['intra', 'inter', 'unregistered']);
const MATCH_STATUSES = new Set(['matched', 'suggested', 'unmatched', 'ignored']);
const isId = (v) => mongoose.isValidObjectId(v);
const fail = (status, message) => Object.assign(new Error(message), { status });

export function sendError(res, err, next) {
  if (err?.status && err.status < 500) {
    return res.status(err.status).json({ error: err.message, ...(err.existingId ? { existingId: err.existingId } : {}) });
  }
  if (err?.name === 'ValidationError') {
    return res.status(400).json({ error: Object.values(err.errors)[0]?.message || 'Invalid bill' });
  }
  return next(err);
}

const numOrNull = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const dateOrNull = (v) => {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw fail(400, 'That date is not valid');
  return d;
};

/** Whitelist one incoming line. Unknown keys are dropped. */
export function pickLine(l = {}) {
  const ingredientId = isId(l.ingredientId) ? String(l.ingredientId) : null;
  const status = MATCH_STATUSES.has(l.match?.status) ? l.match.status : (ingredientId ? 'matched' : 'unmatched');
  return {
    ingredientId,
    supplierItemId: isId(l.supplierItemId) ? String(l.supplierItemId) : null,
    description: l.description ? String(l.description).slice(0, 300) : '',
    // Printed HSNs come as 0401.10 / 0401 10; keep the digits, drop anything that is not 4–8 of them.
    hsnCode: /^\d{4,8}$/.test(String(l.hsnCode ?? '').replace(/\D/g, '')) ? String(l.hsnCode).replace(/\D/g, '') : null,
    billedQty: Number(l.billedQty) || 0,
    billedUnit: l.billedUnit ? String(l.billedUnit).slice(0, 30) : null,
    packSize: numOrNull(l.packSize),
    mrp: numOrNull(l.mrp),
    unitPrice: Number(l.unitPrice) || 0,
    discount: Number(l.discount) || 0,
    gstRatePercent: numOrNull(l.gstRatePercent),
    cess: Number(l.cess) || 0,
    billedLineTotal: numOrNull(l.billedLineTotal),
    match: {
      status,
      confidence: numOrNull(l.match?.confidence),
      by: ['alias', 'name', 'user'].includes(l.match?.by) ? l.match.by : 'user',
    },
  };
}

async function checkSupplier(restaurantId, supplierId) {
  if (supplierId === null || supplierId === undefined || supplierId === '') return null;
  if (!isId(supplierId)) throw fail(400, 'Supplier not found');
  const s = await Supplier.findOne({ _id: supplierId, restaurantId }).select('_id').lean();
  if (!s) throw fail(400, 'Supplier not found');
  return String(s._id);
}

async function duplicateWarning(restaurantId, supplierId, invoiceNumber, excludeId) {
  const norm = normaliseInvoiceNumber(invoiceNumber);
  if (!supplierId || !norm) return null;
  const hit = await SupplierInvoice.findOne({
    restaurantId, supplierId, invoiceNumberNorm: norm, status: 'posted', ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  }).select('_id').lean();
  return hit ? `Bill ${invoiceNumber} from this supplier is already posted` : null;
}

export async function billsConfig(req, res, next) {
  try {
    assertRestaurantMatch(req);
    res.json({ extractionEnabled: process.env.INVOICE_EXTRACTION_ENABLED === 'true', maxFiles: MAX_BILL_FILES });
  } catch (err) { sendError(res, err, next); }
}

export async function listBills(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const q = req.query || {};
    const filter = { restaurantId };
    if (q.supplierId) { if (!isId(q.supplierId)) throw fail(400, 'Supplier not found'); filter.supplierId = q.supplierId; }
    if (q.poId) { if (!isId(q.poId)) throw fail(400, 'Purchase order not found'); filter.poId = q.poId; }
    if (q.status) filter.status = { $in: String(q.status).split(',').map((s) => s.trim()).filter(Boolean) };
    if (q.from || q.to) {
      filter.invoiceDate = {};
      if (q.from) filter.invoiceDate.$gte = dateOrNull(q.from);
      if (q.to) { const to = dateOrNull(q.to); to.setUTCHours(23, 59, 59, 999); filter.invoiceDate.$lte = to; }
    }
    const rows = await SupplierInvoice.find(filter)
      .sort({ invoiceDate: -1, createdAt: -1, _id: -1 }).limit(200)
      .select('supplierId supplierNameRaw invoiceNumber invoiceDate status source poId totals lines._id files.url createdAt')
      .lean();
    const supplierIds = [...new Set(rows.map((r) => r.supplierId && String(r.supplierId)).filter(Boolean))];
    const names = new Map((await Supplier.find({ _id: { $in: supplierIds } }).select('name').lean()).map((s) => [String(s._id), s.name]));
    res.json({
      bills: rows.map(({ lines, files, ...r }) => ({
        ...r, supplierName: r.supplierId ? names.get(String(r.supplierId)) ?? null : null, lineCount: lines.length, fileCount: files.length,
      })),
    });
  } catch (err) { sendError(res, err, next); }
}

async function loadBill(restaurantId, billId) {
  if (!isId(billId)) throw fail(404, 'Bill not found');
  const bill = await SupplierInvoice.findOne({ _id: billId, restaurantId }).lean();
  if (!bill) throw fail(404, 'Bill not found');
  return bill;
}

export async function getBill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const bill = await loadBill(restaurantId, req.params.billId);
    const ingIds = [...new Set(bill.lines.map((l) => l.ingredientId && String(l.ingredientId)).filter(Boolean))];
    const [supplier, ingredients] = await Promise.all([
      bill.supplierId ? Supplier.findById(bill.supplierId).select('name').lean() : null,
      ingIds.length ? Ingredient.find({ _id: { $in: ingIds }, restaurantId }).select('name unit').lean() : [],
    ]);
    res.json({ bill, supplierName: supplier?.name ?? null, ingredients });
  } catch (err) { sendError(res, err, next); }
}

export async function createBill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const b = req.body || {};
    const supplierId = await checkSupplier(restaurantId, b.supplierId);
    const resolved = await taxModeFor(restaurantId, supplierId);
    const taxMode = TAX_MODES.has(b.taxMode) ? b.taxMode : resolved.taxMode;
    const built = buildBill({ lines: (b.lines || []).map(pickLine), taxMode, billedGrandTotal: b.billedGrandTotal });
    const bill = await SupplierInvoice.create({
      restaurantId, supplierId,
      invoiceNumber: b.invoiceNumber ? String(b.invoiceNumber).trim() : '',
      invoiceDate: dateOrNull(b.invoiceDate), dueDate: dateOrNull(b.dueDate),
      source: b.source === 'upload' ? 'upload' : 'manual',
      taxMode, lines: built.lines, totals: built.totals, checks: built.checks,
      notes: b.notes ? String(b.notes).slice(0, 1000) : undefined,
      createdBy: req.user?.id,
    });
    const dup = await duplicateWarning(restaurantId, supplierId, bill.invoiceNumber, bill._id);
    res.status(201).json({ bill: bill.toObject(), warnings: [...resolved.warnings, ...(dup ? [dup] : [])] });
  } catch (err) { sendError(res, err, next); }
}

export async function updateBill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const current = await loadBill(restaurantId, req.params.billId);
    if (!EDITABLE_STATUSES.includes(current.status)) throw fail(409, 'This bill can no longer be edited');
    const b = req.body || {};
    const set = {};
    let supplierId = current.supplierId ? String(current.supplierId) : null;
    if ('supplierId' in b) { supplierId = await checkSupplier(restaurantId, b.supplierId); set.supplierId = supplierId; }
    if ('invoiceNumber' in b) {
      set.invoiceNumber = b.invoiceNumber ? String(b.invoiceNumber).trim() : '';
      set.invoiceNumberNorm = normaliseInvoiceNumber(set.invoiceNumber);
    }
    if ('invoiceDate' in b) set.invoiceDate = dateOrNull(b.invoiceDate);
    if ('dueDate' in b) set.dueDate = dateOrNull(b.dueDate);
    if ('notes' in b) set.notes = b.notes ? String(b.notes).slice(0, 1000) : '';

    const resolved = await taxModeFor(restaurantId, supplierId);
    let taxMode = current.taxMode;
    if (TAX_MODES.has(b.taxMode)) taxMode = b.taxMode;
    else if ('supplierId' in b) taxMode = resolved.taxMode;
    const lines = Array.isArray(b.lines) ? b.lines.map(pickLine) : current.lines.map(pickLine);
    const billedGrandTotal = 'billedGrandTotal' in b ? b.billedGrandTotal : current.totals?.billedGrandTotal ?? null;
    const built = buildBill({ lines, taxMode, billedGrandTotal });
    Object.assign(set, { taxMode, lines: built.lines, totals: built.totals, checks: built.checks });
    if (current.status === 'failed') set.status = 'review';

    const bill = await SupplierInvoice.findOneAndUpdate(
      { _id: current._id, restaurantId, status: { $in: EDITABLE_STATUSES } },
      { $set: set, $inc: { editSeq: 1 } },
      { new: true, runValidators: true },
    ).lean();
    if (!bill) throw fail(409, 'This bill can no longer be edited');
    const dup = await duplicateWarning(restaurantId, supplierId, bill.invoiceNumber, bill._id);
    res.json({ bill, warnings: [...resolved.warnings, ...(dup ? [dup] : [])] });
  } catch (err) { sendError(res, err, next); }
}

export async function postBill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const out = await postInvoice({ restaurantId, invoiceId: req.params.billId, userId: req.user?.id });
    res.json(out);
  } catch (err) { sendError(res, err, next); }
}

export async function voidBill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const out = await voidInvoice({ restaurantId, invoiceId: req.params.billId, userId: req.user?.id, role: req.user?.role, reason: req.body?.reason });
    res.json(out);
  } catch (err) { sendError(res, err, next); }
}
```

Create `server/src/services/v2/billTax.js`:
```js
import Supplier from '../../models/Supplier.js';
import Restaurant from '../../models/Restaurant.js';
import { resolveTaxMode } from './purchaseTax.js';

/** CGST+SGST / IGST / none for a bill from this supplier to this outlet, with reasons to double-check. */
export async function taxModeFor(restaurantId, supplierId) {
  const [restaurant, supplier] = await Promise.all([
    Restaurant.findById(restaurantId).select('gstin stateCode').lean(),
    supplierId ? Supplier.findOne({ _id: supplierId, restaurantId }).select('gstin stateCode').lean() : null,
  ]);
  return resolveTaxMode({
    supplierGstin: supplier?.gstin, supplierStateCode: supplier?.stateCode,
    restaurantGstin: restaurant?.gstin, restaurantStateCode: restaurant?.stateCode,
  });
}
```

In `server/src/routes/v2/stock.routes.js` add imports:
```js
import { requireSupplierBillsV2 } from '../../middleware/requireSupplierBillsV2.js';
import * as bills from '../../controllers/v2/bills.controller.js';
```
and after the purchasing block:
```js
// Supplier bills ship DARK (spec 2026-10-05 §9). `/bills/config` is declared
// before `/bills/:billId` so "config" is never read as a bill id.
const billGuards = [...guards, requireSupplierBillsV2];
router.get('/bills/config', ...billGuards, bills.billsConfig);
router.get('/bills', ...billGuards, bills.listBills);
router.post('/bills', ...billGuards, bills.createBill);
router.get('/bills/:billId', ...billGuards, bills.getBill);
router.patch('/bills/:billId', ...billGuards, bills.updateBill);
router.post('/bills/:billId/post', ...billGuards, bills.postBill);
router.post('/bills/:billId/void', ...billGuards, bills.voidBill);
```
Note: `assertRestaurantMatch` throws an `Error` with `status = 403`; `sendError` turns that into a 403 JSON, the same body shape as before.

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/controllers/v2/bills.controller.test.js src/services/v2/invoicePost.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/v2/bills.controller.js server/src/controllers/v2/bills.controller.test.js server/src/services/v2/billTax.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory): supplier bills API — add, edit, post and void a bill (#5)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Bill files — attach and remove a photo or PDF

**Files:**
- Create: `server/src/services/v2/billDeps.js`
- Modify: `server/src/controllers/v2/bills.controller.js` (add `addBillFile`, `removeBillFile`)
- Modify: `server/src/routes/v2/stock.routes.js` (multer + two routes)
- Test: `server/src/controllers/v2/billFiles.controller.test.js`

**Interfaces:**
- Consumes: `putPublicObject({ key, body, contentType }) → Promise<string>` (`services/storage.service.js`); `MAX_BILL_FILES` (Task 2).
- Produces: `billDeps = { putObject(args), fetchBytes(url) → Promise<Buffer> }` (mutable object — tests replace properties; Task 16 adds `extract`). HTTP: `POST /bills/:billId/files` multipart field `file` → 201 `{ bill, duplicateOf: { id, invoiceNumber, status } | null }`; `DELETE /bills/:billId/files/:index` → `{ bill }`. Exported `resolveBillMime({ mimetype, originalname }) → string|null`, `MAX_IMAGE_BYTES = 5 * 1024 * 1024`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/v2/billFiles.controller.test.js`:
```js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, ctrl, Bill, billDeps;
const RID = new mongoose.Types.ObjectId();
const puts = [];
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'billFiles' });
  ctrl = await import('./bills.controller.js');
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  ({ billDeps } = await import('../../services/v2/billDeps.js'));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  puts.length = 0;
  billDeps.putObject = async ({ key, contentType }) => { puts.push({ key, contentType }); return `https://cdn.test/${key}`; };
  await Bill.deleteMany({});
});

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const run = async (fn, { params = {}, file } = {}) => {
  const res = mockRes();
  await fn({ params: { restaurantId: String(RID), ...params }, body: {}, query: {}, file, user: { restaurantId: String(RID), id: 'u1', role: 'owner' } }, res, (e) => { throw e; });
  return res;
};
const jpeg = (txt = 'a') => ({ buffer: Buffer.from(txt), mimetype: 'image/jpeg', originalname: 'bill.jpg', size: txt.length });

test('stores a file under an unguessable per-restaurant key and records its hash', async () => {
  const bill = await Bill.create({ restaurantId: RID, source: 'upload' });
  const r = await run(ctrl.addBillFile, { params: { billId: String(bill._id) }, file: jpeg() });
  assert.equal(r.statusCode, 201);
  assert.match(puts[0].key, new RegExp(`^supplier-bills/${RID}/[0-9a-f-]{36}\\.jpg$`));
  const f = r.body.bill.files[0];
  assert.deepEqual([f.contentType, f.bytes, f.name, f.sha256.length], ['image/jpeg', 1, 'bill.jpg', 64]);
  assert.equal(r.body.duplicateOf, null);
});

test('the same file on another live bill is flagged, not refused', async () => {
  const first = await Bill.create({ restaurantId: RID, invoiceNumber: 'Z-9', status: 'posted' });
  await run(ctrl.addBillFile, { params: { billId: String(first._id) }, file: jpeg('same') }).catch(() => {});
  // posted bills are not editable, so seed the hash directly:
  await Bill.updateOne({ _id: first._id }, { $push: { files: { url: 'u', key: 'k', contentType: 'image/jpeg', sha256: (await import('node:crypto')).createHash('sha256').update('same').digest('hex') } } });
  const second = await Bill.create({ restaurantId: RID });
  const r = await run(ctrl.addBillFile, { params: { billId: String(second._id) }, file: jpeg('same') });
  assert.deepEqual(r.body.duplicateOf, { id: String(first._id), invoiceNumber: 'Z-9', status: 'posted' });
});

test('limits: type, image size, count, editable status, missing file', async () => {
  const bill = await Bill.create({ restaurantId: RID });
  const id = String(bill._id);
  const bad = await run(ctrl.addBillFile, { params: { billId: id }, file: { ...jpeg(), mimetype: 'image/heic', originalname: 'x.heic' } });
  assert.deepEqual([bad.statusCode, bad.body.error], [400, 'Upload a JPEG, PNG, WebP or PDF file']);
  const big = await run(ctrl.addBillFile, { params: { billId: id }, file: { ...jpeg(), size: 6 * 1024 * 1024 } });
  assert.deepEqual([big.statusCode, big.body.error], [400, 'This photo is too large — retake it or upload a smaller one']);
  const none = await run(ctrl.addBillFile, { params: { billId: id } });
  assert.deepEqual([none.statusCode, none.body.error], [400, 'Add a photo or PDF of the bill first']);
  const pdf = await run(ctrl.addBillFile, { params: { billId: id }, file: { buffer: Buffer.from('%PDF'), mimetype: 'application/octet-stream', originalname: 'bill.PDF', size: 4 } });
  assert.equal(pdf.statusCode, 201);
  assert.equal(pdf.body.bill.files[0].contentType, 'application/pdf');
  for (let i = 0; i < 4; i += 1) await run(ctrl.addBillFile, { params: { billId: id }, file: jpeg(`p${i}`) });
  const sixth = await run(ctrl.addBillFile, { params: { billId: id }, file: jpeg('six') });
  assert.deepEqual([sixth.statusCode, sixth.body.error], [400, 'A bill can have at most 5 files']);
  await Bill.updateOne({ _id: bill._id }, { $set: { status: 'posted' } });
  const posted = await run(ctrl.addBillFile, { params: { billId: id }, file: jpeg('late') });
  assert.equal(posted.statusCode, 409);
});

test('storage not configured is a 503 with a readable message', async () => {
  billDeps.putObject = async () => { throw new Error('No object storage configured'); };
  const bill = await Bill.create({ restaurantId: RID });
  const r = await run(ctrl.addBillFile, { params: { billId: String(bill._id) }, file: jpeg() });
  assert.deepEqual([r.statusCode, r.body.error], [503, 'Bill storage is not configured']);
});

test('remove a file by index', async () => {
  const bill = await Bill.create({ restaurantId: RID });
  await run(ctrl.addBillFile, { params: { billId: String(bill._id) }, file: jpeg('one') });
  await run(ctrl.addBillFile, { params: { billId: String(bill._id) }, file: jpeg('two') });
  const r = await run(ctrl.removeBillFile, { params: { billId: String(bill._id), index: '0' } });
  assert.equal(r.body.bill.files.length, 1);
  assert.equal(r.body.bill.files[0].bytes, 3);
  const bad = await run(ctrl.removeBillFile, { params: { billId: String(bill._id), index: '7' } });
  assert.equal(bad.statusCode, 404);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/controllers/v2/billFiles.controller.test.js`
Expected: FAIL — `billDeps.js` not found.

- [ ] **Step 3: Implement**

Create `server/src/services/v2/billDeps.js`:
```js
// Every I/O edge of supplier bills goes through this object so tests can
// replace it (ESM exports cannot be stubbed; object properties can) — the same
// seam menu extraction uses.
import { putPublicObject } from '../storage.service.js';

export const billDeps = {
  putObject: (args) => putPublicObject(args),
  fetchBytes: async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`fetch ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  },
};
```

Append to `server/src/controllers/v2/bills.controller.js` (and add `import crypto from 'node:crypto';` and `import { billDeps } from '../../services/v2/billDeps.js';` to its imports):
```js
const BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };
const ALLOWED = new Set(Object.values(BY_EXT));
const EXT_FOR = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // Claude's per-image limit

/** Browsers send PDFs and photos as application/octet-stream often enough; fall back to the extension. */
export function resolveBillMime({ mimetype, originalname }) {
  if (ALLOWED.has(mimetype)) return mimetype;
  const ext = String(originalname || '').split('.').pop().toLowerCase();
  return BY_EXT[ext] || null;
}

export async function addBillFile(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const bill = await loadBill(restaurantId, req.params.billId);
    if (!EDITABLE_STATUSES.includes(bill.status)) throw fail(409, 'This bill can no longer be edited');
    const file = req.file;
    if (!file?.buffer?.length) throw fail(400, 'Add a photo or PDF of the bill first');
    const contentType = resolveBillMime(file);
    if (!contentType) throw fail(400, 'Upload a JPEG, PNG, WebP or PDF file');
    if (contentType !== 'application/pdf' && file.size > MAX_IMAGE_BYTES) throw fail(400, 'This photo is too large — retake it or upload a smaller one');
    if (bill.files.length >= MAX_BILL_FILES) throw fail(400, `A bill can have at most ${MAX_BILL_FILES} files`);

    const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const key = `supplier-bills/${restaurantId}/${crypto.randomUUID()}.${EXT_FOR[contentType]}`;
    let url;
    try {
      url = await billDeps.putObject({ key, body: file.buffer, contentType });
    } catch (e) {
      if (/storage/i.test(e.message || '')) return res.status(503).json({ error: 'Bill storage is not configured' });
      throw e;
    }
    const entry = { url, key, name: String(file.originalname || 'bill').slice(0, 255), contentType, bytes: file.size, sha256, uploadedAt: new Date() };
    // `files.<max-1>` must not exist: two uploads racing for the last slot cannot both win.
    const updated = await SupplierInvoice.findOneAndUpdate(
      { _id: bill._id, restaurantId, status: { $in: EDITABLE_STATUSES }, [`files.${MAX_BILL_FILES - 1}`]: { $exists: false } },
      { $push: { files: entry }, $inc: { editSeq: 1 } },
      { new: true },
    ).lean();
    if (!updated) throw fail(400, `A bill can have at most ${MAX_BILL_FILES} files`);
    const dup = await SupplierInvoice.findOne({ restaurantId, _id: { $ne: bill._id }, status: { $ne: 'voided' }, 'files.sha256': sha256 })
      .select('invoiceNumber status').lean();
    res.status(201).json({ bill: updated, duplicateOf: dup ? { id: String(dup._id), invoiceNumber: dup.invoiceNumber, status: dup.status } : null });
  } catch (err) { sendError(res, err, next); }
}

export async function removeBillFile(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const bill = await loadBill(restaurantId, req.params.billId);
    if (!EDITABLE_STATUSES.includes(bill.status)) throw fail(409, 'This bill can no longer be edited');
    const target = bill.files[Number(req.params.index)];
    if (!target) throw fail(404, 'File not found');
    // The stored object is kept: bills are financial records, and the key is unguessable.
    const updated = await SupplierInvoice.findOneAndUpdate(
      { _id: bill._id, restaurantId, status: { $in: EDITABLE_STATUSES } },
      { $pull: { files: { key: target.key } }, $inc: { editSeq: 1 } },
      { new: true },
    ).lean();
    if (!updated) throw fail(409, 'This bill can no longer be edited');
    res.json({ bill: updated });
  } catch (err) { sendError(res, err, next); }
}
```

In `server/src/routes/v2/stock.routes.js` add `import multer from 'multer';` and, in the bills block:
```js
const billUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
function handleBillFile(req, res, next) {
  billUpload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Each file must be 10 MB or less' });
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ error: 'Upload one file at a time' });
    return res.status(400).json({ error: 'Add a photo or PDF of the bill first' });
  });
}
router.post('/bills/:billId/files', ...billGuards, handleBillFile, bills.addBillFile);
router.delete('/bills/:billId/files/:index', ...billGuards, bills.removeBillFile);
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/controllers/v2/billFiles.controller.test.js src/controllers/v2/bills.controller.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/billDeps.js server/src/controllers/v2/bills.controller.js server/src/controllers/v2/billFiles.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory): attach bill photos and PDFs one at a time, flagging a file already on another bill

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Stock history with filters, paging and the bill behind each purchase (#7)

**Files:**
- Modify: `server/src/controllers/v2/stock.controller.js:119-133` (`ingredientHistory`)
- Test: `server/src/controllers/v2/stockHistory.controller.test.js`

**Interfaces:**
- Produces: `GET /stock/:ingredientId/history?type=&from=&to=&before=&limit=` → `{ rows: HistoryRow[], nextCursor: string|null }`. `HistoryRow` = `{ _id, type, quantity, unitCost, referenceType, note, createdAt, performedBy, reason, source: { kind: 'bill'|'bill_void'|'po'|'expense'|'manual', label, billId?, poId?, fileUrl? } | null }`. `before` is the opaque `nextCursor` from the previous page. `from`/`to` are calendar days in the restaurant's timezone (`settings.timezone`, default Asia/Kolkata) via `utils/dateRange.js` `dateRangeInTZ`. Labels: bill → `Bill <number> · <supplier>` (number `(no number)` when blank, supplier part omitted when unknown); bill_void → `Voided bill <number> · <supplier>`; po → `PO <poNumber>`, or `PO <poNumber> · Bill <number>` with `billId`/`fileUrl` when a non-voided bill is attached to that PO (a PO bill is `stockPosted:false`, so the PO row is the only ledger row for that delivery); expense → `Expense`; manual → `Added by hand`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/v2/stockHistory.controller.test.js`:
```js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, ctrl, StockLog, Bill, Supplier, PO;
const RID = new mongoose.Types.ObjectId();
const ING = new mongoose.Types.ObjectId();
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'stockHistory' });
  ctrl = await import('./stock.controller.js');
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  PO = (await import('../../models/v2/PurchaseOrder.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([StockLog, Bill, Supplier, PO].map((m) => m.deleteMany({}))); });

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const history = async (query = {}, ingredientId = ING) => {
  const res = mockRes();
  await ctrl.ingredientHistory({ params: { restaurantId: String(RID), ingredientId: String(ingredientId) }, query, user: { restaurantId: String(RID) } }, res, (e) => { throw e; });
  return res;
};
const log = (fields) => StockLog.collection.insertOne({ restaurantId: RID, ingredientId: ING, unit: 'litre', ...fields });

test('purchase rows name the bill and supplier, with the file', async () => {
  const sup = await Supplier.create({ restaurantId: RID, name: 'Hyperpure' });
  const bill = await Bill.create({ restaurantId: RID, supplierId: sup._id, invoiceNumber: 'INV-123', status: 'posted', files: [{ url: 'https://cdn/x.jpg', key: 'k', contentType: 'image/jpeg' }] });
  const noNumber = await Bill.create({ restaurantId: RID, status: 'voided' });
  const po = await PO.create({ restaurantId: RID, poNumber: 'PO-0007' });
  const poBill = await Bill.create({ restaurantId: RID, poId: po._id, invoiceNumber: 'AD-77', status: 'draft', stockPosted: false, files: [{ url: 'https://cdn/po.jpg', key: 'k2', contentType: 'image/jpeg' }] });
  const t = (m) => new Date(Date.UTC(2026, 9, 1, 10, m));
  await log({ type: 'purchase', quantity: 24, unitCost: 52.5, referenceType: 'supplier_invoice', referenceId: bill._id, createdAt: t(1) });
  await log({ type: 'purchase', quantity: 5, referenceType: 'purchase_order', referenceId: po._id, createdAt: t(2) });
  await log({ type: 'purchase', quantity: -3, referenceType: 'supplier_invoice_void', referenceId: noNumber._id, createdAt: t(3) });
  await log({ type: 'consumption', quantity: -1, referenceType: 'order', createdAt: t(4) });
  await log({ type: 'adjustment', quantity: 2, referenceType: 'manual', createdAt: t(5) });
  const { body } = await history();
  assert.deepEqual(body.rows.map((r) => r.source?.label ?? null), [
    'Added by hand', null, 'Voided bill (no number)', 'PO PO-0007 · Bill AD-77', 'Bill INV-123 · Hyperpure',
  ]);
  const billRow = body.rows.at(-1);
  assert.deepEqual([billRow.source.kind, billRow.source.billId, billRow.source.fileUrl, billRow.unitCost], ['bill', String(bill._id), 'https://cdn/x.jpg', 52.5]);
  assert.deepEqual([body.rows[3].source.poId, body.rows[3].source.billId, body.rows[3].source.fileUrl], [String(po._id), String(poBill._id), 'https://cdn/po.jpg']);
  assert.equal(body.nextCursor, null);
});

test('type and date filters; cursor paging never repeats or skips a row', async () => {
  const base = Date.UTC(2026, 9, 1);
  for (let i = 0; i < 7; i += 1) {
    // Two rows share a timestamp to prove the cursor breaks ties by _id.
    await log({ type: i % 2 ? 'waste' : 'purchase', quantity: i + 1, referenceType: 'manual', createdAt: new Date(base + Math.floor(i / 2) * 86400000) });
  }
  const purchases = await history({ type: 'purchase' });
  assert.ok(purchases.body.rows.every((r) => r.type === 'purchase'));
  // Rows sit at 00:00 UTC = 05:30 IST, so the IST calendar day equals the UTC one here.
  const dated = await history({ from: '2026-10-02', to: '2026-10-02' });
  assert.deepEqual(dated.body.rows.map((r) => r.quantity).sort(), [3, 4]);
  // A row at 20:00 UTC on 1 Oct is 01:30 IST on 2 Oct — it belongs to the 2nd.
  await log({ type: 'purchase', quantity: 99, referenceType: 'manual', createdAt: new Date(Date.UTC(2026, 9, 1, 20)) });
  const ist = await history({ from: '2026-10-02', to: '2026-10-02' });
  assert.ok(ist.body.rows.some((r) => r.quantity === 99));
  const seen = [];
  let cursor;
  do {
    const page = await history({ limit: '2', ...(cursor ? { before: cursor } : {}) });
    seen.push(...page.body.rows.map((r) => r.quantity));
    cursor = page.body.nextCursor;
  } while (cursor);
  assert.deepEqual(seen.sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7]);
});

test('bad inputs are 400s, not 500s', async () => {
  assert.equal((await history({}, 'nope')).statusCode, 400);
  assert.equal((await history({ type: 'teleport' })).statusCode, 400);
  assert.equal((await history({ before: 'garbage' })).statusCode, 400);
  assert.equal((await history({ from: 'yesterday' })).statusCode, 400);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/controllers/v2/stockHistory.controller.test.js`
Expected: FAIL — rows have no `source`, no `nextCursor`, bad inputs not 400.

- [ ] **Step 3: Implement**

In `server/src/controllers/v2/stock.controller.js` add imports (if absent): `import mongoose from 'mongoose';`, `import SupplierInvoice from '../../models/v2/SupplierInvoice.js';`, `import Supplier from '../../models/Supplier.js';`, `import PurchaseOrderV2 from '../../models/v2/PurchaseOrder.js';`, `import Restaurant from '../../models/Restaurant.js';`, `import { dateRangeInTZ } from '../../utils/dateRange.js';`. Replace `ingredientHistory` with:
```js
const HISTORY_TYPES = new Set(['purchase', 'consumption', 'waste', 'adjustment', 'production']);
const badRequest = (res, error) => res.status(400).json({ error });

/** A YYYY-MM-DD in the outlet's timezone → [start, end); null when malformed. */
function dayRange(s, timeZone) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return null;
  try { return dateRangeInTZ(String(s), timeZone); } catch { return null; }
}

// Cursor = "<createdAt ms>_<_id>" of the last row on the page.
const encodeCursor = (row) => `${new Date(row.createdAt).getTime()}_${row._id}`;
function decodeCursor(s) {
  const m = /^(\d+)_([0-9a-f]{24})$/.exec(String(s));
  return m ? { at: new Date(Number(m[1])), id: new mongoose.Types.ObjectId(m[2]) } : null;
}

/** Where each ledger row came from: the bill (with supplier and file), the PO, or nothing. */
async function resolveSources(rows) {
  const ids = (types) => [...new Set(rows.filter((r) => types.includes(r.referenceType) && r.referenceId).map((r) => String(r.referenceId)))];
  const billIds = ids(['supplier_invoice', 'supplier_invoice_void']);
  const poIds = ids(['purchase_order']);
  const [bills, pos, poBills] = await Promise.all([
    billIds.length ? SupplierInvoice.find({ _id: { $in: billIds } }).select('invoiceNumber supplierId supplierNameRaw files.url').lean() : [],
    poIds.length ? PurchaseOrderV2.find({ _id: { $in: poIds } }).select('poNumber').lean() : [],
    poIds.length ? SupplierInvoice.find({ poId: { $in: poIds }, status: { $ne: 'voided' } }).sort({ createdAt: 1 }).select('poId invoiceNumber files.url').lean() : [],
  ]);
  const billByPo = new Map();
  for (const b of poBills) if (!billByPo.has(String(b.poId))) billByPo.set(String(b.poId), b);
  const supplierIds = [...new Set(bills.map((b) => b.supplierId && String(b.supplierId)).filter(Boolean))];
  const suppliers = supplierIds.length ? await Supplier.find({ _id: { $in: supplierIds } }).select('name').lean() : [];
  const supplierName = new Map(suppliers.map((s) => [String(s._id), s.name]));
  const billById = new Map(bills.map((b) => [String(b._id), b]));
  const poById = new Map(pos.map((p) => [String(p._id), p]));

  return rows.map((r) => {
    const ref = r.referenceId ? String(r.referenceId) : null;
    let source = null;
    if ((r.referenceType === 'supplier_invoice' || r.referenceType === 'supplier_invoice_void') && billById.has(ref)) {
      const b = billById.get(ref);
      const who = (b.supplierId && supplierName.get(String(b.supplierId))) || b.supplierNameRaw;
      const voided = r.referenceType === 'supplier_invoice_void';
      source = {
        kind: voided ? 'bill_void' : 'bill',
        label: `${voided ? 'Voided bill' : 'Bill'} ${b.invoiceNumber || '(no number)'}${who ? ` · ${who}` : ''}`,
        billId: ref,
        fileUrl: b.files?.[0]?.url ?? null,
      };
    } else if (r.referenceType === 'purchase_order' && poById.has(ref)) {
      const pb = billByPo.get(ref);
      source = {
        kind: 'po', poId: ref,
        label: `PO ${poById.get(ref).poNumber}${pb ? ` · Bill ${pb.invoiceNumber || '(no number)'}` : ''}`,
        ...(pb ? { billId: String(pb._id), fileUrl: pb.files?.[0]?.url ?? null } : {}),
      };
    } else if (r.referenceType === 'expense' || r.referenceType === 'expense_void') {
      source = { kind: 'expense', label: r.referenceType === 'expense' ? 'Expense' : 'Voided expense' };
    } else if (r.referenceType === 'manual') {
      source = { kind: 'manual', label: 'Added by hand' };
    }
    return { ...r, source };
  });
}

export async function ingredientHistory(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { ingredientId } = req.params;
    if (!mongoose.isValidObjectId(ingredientId)) return badRequest(res, 'Ingredient not found');
    const q = req.query || {};
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const filter = { restaurantId, ingredientId };
    if (q.type) {
      if (!HISTORY_TYPES.has(q.type)) return badRequest(res, 'Unknown history type');
      filter.type = q.type;
    }
    if (q.from || q.to) {
      const r = await Restaurant.findById(restaurantId).select('settings.timezone').lean();
      const tz = r?.settings?.timezone || 'Asia/Kolkata';
      filter.createdAt = {};
      if (q.from) { const d = dayRange(q.from, tz); if (!d) return badRequest(res, 'That date is not valid'); filter.createdAt.$gte = d.start; }
      if (q.to) { const d = dayRange(q.to, tz); if (!d) return badRequest(res, 'That date is not valid'); filter.createdAt.$lt = d.end; }
    }
    if (q.before) {
      const c = decodeCursor(q.before);
      if (!c) return badRequest(res, 'That page link is not valid');
      filter.$or = [{ createdAt: { $lt: c.at } }, { createdAt: c.at, _id: { $lt: c.id } }];
    }
    const found = await StockLog.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .select('type quantity unitCost referenceType referenceId reason note createdAt performedBy')
      .lean();
    const page = found.slice(0, limit);
    const rows = await resolveSources(page);
    res.json({ rows, nextCursor: found.length > limit ? encodeCursor(page.at(-1)) : null });
  } catch (err) {
    next(err);
  }
}
```
Note: `filter.createdAt` and the cursor `$or` combine correctly (both must hold). `settings.timezone` is the path other controllers select (e.g. `offerReport.controller.js:14`).

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/controllers/v2/stockHistory.controller.test.js src/controllers/v2/stock.controller.test.js`
Expected: PASS (the second file only if it exists; run `ls src/controllers/v2/*.test.js` and include any test that calls `ingredientHistory`).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/v2/stock.controller.js server/src/controllers/v2/stockHistory.controller.test.js
git commit -m "feat(inventory): item stock history pages by date and type and names the bill or PO behind each purchase (#7)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: PO tracking — receipts, attach a bill on receive, timeline, supplier filter (#12)

**Files:**
- Create: `server/src/services/v2/poTimeline.js`, `server/src/services/v2/poBills.js`
- Modify: `server/src/controllers/v2/purchaseReceive.controller.js` (claim `$push` receipt; compensation `$pull`; optional bill)
- Modify: `server/src/controllers/v2/purchasing.controller.js` (`listOrders` supplierId; new `getTimeline`)
- Modify: `server/src/routes/v2/stock.routes.js` (timeline route)
- Test: `server/src/services/v2/poTimeline.test.js`, `server/src/controllers/v2/poTracking.controller.test.js`

**Interfaces:**
- Consumes: `prefillLine({ restaurantId, supplierId, ingredientId })` (prefill.js); `taxModeFor` (`services/v2/billTax.js`, Task 5); `buildBill` (Task 3); `postInvoice` (Task 4, test only).
- Produces:
  - `invoiceStatusOf(po, bills) → 'none'|'partial'|'invoiced'` — compares Σ posted bills' `totals.taxable` with the received value: Σ receipt `arrived × unitCost`, plus, per line, any `receivedQty` not covered by receipts (deliveries received before this deploy) at the line's `unitCost`. Invoiced when billed ≥ received − max(₹1, 0.5 % of received) — pack-derived PO prices round to paise on the bill.
  - `buildTimeline(po, { bills, payments }) → Event[]`, events sorted by `at` ascending: `{ kind: 'created'|'sent'|'confirmed'|'received'|'bill'|'payment', at, ... }` — `sent: { via }`, `confirmed: { expectedDeliveryAt }`, `received: { seq, lines: [{ name, unit, arrived, damaged }], invoiceId, beforeTracking? }`, `bill: { billId, invoiceNumber, status, grandTotal, fileUrl }`, `payment: { amount, mode }` (one per non-voided Expense with this `poId`). A PO received partly before deploy gets one `received` event with `beforeTracking: true` (dated just before the first tracked receipt) for the untracked quantity.
  - `createReceiptBill({ restaurantId, po, receipt, bill: { invoiceNumber, invoiceDate }, userId }) → Promise<SupplierInvoice>` (source `po_receive`, `stockPosted: false`, `status: 'draft'`).
  - HTTP: `POST /purchasing/orders/:poId/receive` accepts optional `bill: { invoiceNumber?, invoiceDate? }`; response is still the bare PO (now with `receipts`); `receipts[n].invoiceId` points at the created bill. `GET /purchasing/orders/:poId/timeline` → `{ events, invoiceStatus, bills: BillSummary[] }`. `GET /purchasing/orders?supplierId=`.

- [ ] **Step 1: Write the failing tests**

Create `server/src/services/v2/poTimeline.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invoiceStatusOf, buildTimeline } from './poTimeline.js';

const d = (h) => new Date(Date.UTC(2026, 9, 1, h));
const po = {
  createdAt: d(1), sentAt: d(2), sentVia: 'whatsapp', confirmedAt: d(3), expectedDeliveryAt: d(20),
  lines: [{ _id: 'l1', name: 'Milk', unit: 'litre', orderedQty: 20, receivedQty: 20, unitCost: 50 }],
  receipts: [
    { seq: 0, at: d(5), lines: [{ lineId: 'l1', arrived: 10, damaged: 1, unitCost: 50 }], invoiceId: 'b1' },
    { seq: 2, at: d(8), lines: [{ lineId: 'l1', arrived: 10, damaged: 0, unitCost: null }], invoiceId: null },
  ],
};

test('invoice status compares posted bills with what was received', () => {
  assert.equal(invoiceStatusOf(po, []), 'none');
  // Rounding tolerance: 0.5 % of a large receipt.
  const big = { lines: [{ _id: 'l1', receivedQty: 1000, unitCost: 33.333333 }], receipts: [{ seq: 0, at: d(5), lines: [{ lineId: 'l1', arrived: 1000, damaged: 0, unitCost: null }] }] };
  assert.equal(invoiceStatusOf(big, [{ status: 'posted', totals: { taxable: 33330 } }]), 'invoiced');
  // Received 4 before receipts existed, 6 after: the 4 still count.
  const mixed = { lines: [{ _id: 'l1', receivedQty: 10, unitCost: 10 }], receipts: [{ seq: 3, at: d(5), lines: [{ lineId: 'l1', arrived: 6, damaged: 0, unitCost: 10 }] }] };
  assert.equal(invoiceStatusOf(mixed, [{ status: 'posted', totals: { taxable: 60 } }]), 'partial');
  const ev = buildTimeline({ ...mixed, createdAt: d(1) }, { bills: [] });
  assert.deepEqual(ev.map((e) => [e.kind, e.beforeTracking ?? false, e.lines?.[0]?.arrived]), [['created', false, undefined], ['received', true, 4], ['received', false, 6]]);
  assert.equal(invoiceStatusOf(po, [{ status: 'posted', totals: { taxable: 500 } }]), 'partial');
  assert.equal(invoiceStatusOf(po, [{ status: 'posted', totals: { taxable: 999.5 } }]), 'invoiced');
  assert.equal(invoiceStatusOf(po, [{ status: 'draft', totals: { taxable: 1000 } }, { status: 'voided', totals: { taxable: 1000 } }]), 'none');
  // Received before receipts existed: fall back to the lines.
  assert.equal(invoiceStatusOf({ ...po, receipts: [] }, [{ status: 'posted', totals: { taxable: 1000 } }]), 'invoiced');
  // Nothing received yet.
  assert.equal(invoiceStatusOf({ ...po, receipts: [], lines: [{ receivedQty: 0, unitCost: 5 }] }, []), 'none');
});

test('timeline is chronological and carries what a person needs', () => {
  const events = buildTimeline(po, {
    bills: [{ _id: 'b1', invoiceNumber: 'HP-1', status: 'posted', createdAt: d(6), postedAt: d(9), totals: { grandTotal: 525 }, files: [{ url: 'u' }] }],
    payments: [{ occurredAt: d(10), amount: 525, paymentMode: 'cash' }, { occurredAt: d(11), amount: 100, paymentMode: 'cash' }],
  });
  assert.deepEqual(events.map((e) => e.kind), ['created', 'sent', 'confirmed', 'received', 'received', 'bill', 'payment', 'payment']);
  assert.deepEqual(events[3].lines, [{ name: 'Milk', unit: 'litre', arrived: 10, damaged: 1 }]);
  assert.deepEqual([events[5].invoiceNumber, events[5].grandTotal, events[5].fileUrl, +events[5].at], ['HP-1', 525, 'u', +d(9)]);
  assert.deepEqual(buildTimeline({ createdAt: d(1), lines: [], receipts: [] }, { bills: [] }).map((e) => e.kind), ['created']);
  // Legacy PO: received without receipts → one summary event at receivedAt.
  const legacy = buildTimeline({ createdAt: d(1), receivedAt: d(4), lines: [{ _id: 'l1', name: 'Rice', unit: 'kg', receivedQty: 5, damagedQty: 0 }], receipts: [] }, { bills: [] });
  assert.deepEqual(legacy.map((e) => e.kind), ['created', 'received']);
});
```

Create `server/src/controllers/v2/poTracking.controller.test.js`:
```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, PO, poMod, Bill, Restaurant, Supplier, receive, purchasing, ledger, invoicePost;
const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'poTracking' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  poMod = await import('../../models/v2/PurchaseOrder.js');
  PO = poMod.default;
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  receive = await import('./purchaseReceive.controller.js');
  purchasing = await import('./purchasing.controller.js');
  ledger = await import('../../services/v2/stockLedger.service.js');
  invoicePost = await import('../../services/v2/invoicePost.js');
  await Promise.all([PO.init(), Bill.init()]);
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  receive.__setStockApplier(null);
  await Promise.all([Ingredient, StockLog, PO, Bill, Supplier].map((m) => m.deleteMany({})));
  await Restaurant.collection.deleteMany({});
  await Restaurant.collection.insertOne({ _id: RID, name: 'R', gstin: '27AAACR5055K1Z7', flags: { supplierBillsV2: true }, settings: { inventory: { purchaseGstInCost: true } } });
});

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const call = async (fn, { params = {}, body = {}, query = {} } = {}) => {
  const res = mockRes();
  await fn({ params: { restaurantId: String(RID), ...params }, body, query, user: { restaurantId: String(RID), id: String(USER), name: 'Owner', role: 'owner' } }, res, (e) => { throw e; });
  return res;
};

async function setup() {
  const sup = await Supplier.create({ restaurantId: RID, name: 'Anand Dairy', gstin: '27AAACZ1234A1Z5' });
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 50, gstRatePercent: 5, gstRateSource: 'owner' });
  const po = await poMod.createWithNumber({ restaurantId: RID, supplierId: sup._id, status: 'sent', lines: [{ ingredientId: ing._id, name: 'Milk', unit: 'litre', orderedQty: 20, unitCost: 50 }] });
  return { sup, ing, po, lineId: String(po.lines[0]._id) };
}

describe('PO tracking', () => {
  it('each receive appends a receipt', async () => {
    const { po, lineId } = await setup();
    await call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 0, lines: [{ lineId, arrived: 8, damaged: 2 }] } });
    const r = await call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 1, lines: [{ lineId, arrived: 10, unitCost: 52 }] } });
    assert.deepEqual(r.body.receipts.map((x) => [x.seq, x.lines[0].arrived, x.lines[0].damaged, x.lines[0].unitCost]), [[0, 8, 2, null], [1, 10, 0, 52]]);
    assert.equal(String(r.body.receipts[1].by), String(USER));
  });

  it('a stock failure removes the receipt it added', async () => {
    const { po, lineId } = await setup();
    receive.__setStockApplier(async () => { throw new Error('boom'); });
    await assert.rejects(call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 0, lines: [{ lineId, arrived: 5 }] } }), /boom/);
    const after = await PO.findById(po._id).lean();
    assert.deepEqual(after.receipts, []);
  });

  it('attach a bill on receive: draft bill, linked both ways, stock moved exactly once even after posting', async () => {
    const { ing, po, lineId } = await setup();
    const r = await call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 0, lines: [{ lineId, arrived: 20 }], bill: { invoiceNumber: 'AD-77', invoiceDate: '2026-10-02' } } });
    const billId = r.body.receipts[0].invoiceId;
    assert.ok(billId);
    const bill = await Bill.findById(billId).lean();
    assert.deepEqual([bill.source, bill.stockPosted, bill.status, bill.invoiceNumber, String(bill.poId), bill.receiptSeq, bill.taxMode],
      ['po_receive', false, 'draft', 'AD-77', String(po._id), 0, 'intra']);
    assert.deepEqual([bill.lines[0].billedQty, bill.lines[0].unitPrice, bill.lines[0].gstRatePercent, bill.lines[0].stockQty, bill.totals.grandTotal], [20, 50, 5, 20, 1050]);
    // The supplier really sells crates of 12 at 600 — a stock-unit PO bill must not overwrite that.
    const SupplierItem = (await import('../../models/v2/SupplierItem.js')).default;
    await SupplierItem.create({ restaurantId: RID, supplierId: bill.supplierId, ingredientId: ing._id, purchaseUnit: 'crate', packSize: 12, lastPrice: 600, gstRatePercent: 5 });
    await invoicePost.postInvoice({ restaurantId: String(RID), invoiceId: String(billId), userId: String(USER) });
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 20);
    assert.equal(after.cost, 52.5); // landed with GST
    const si = await SupplierItem.findOne({ ingredientId: ing._id }).lean();
    assert.deepEqual([si.purchaseUnit, si.packSize, si.lastPrice, si.lastPricePerStockUnit, String(si.lastInvoiceId)], ['crate', 12, 600, 50, String(billId)]);
    const check = await ledger.verifyLedgerInvariant(RID);
    assert.equal(check.ok, true);
  });

  it('attach a bill is refused when bills are off, before anything moves', async () => {
    const { ing, po, lineId } = await setup();
    await Restaurant.collection.updateOne({ _id: RID }, { $set: { 'flags.supplierBillsV2': false } });
    const r = await call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 0, lines: [{ lineId, arrived: 5 }], bill: { invoiceNumber: 'X' } } });
    assert.deepEqual([r.statusCode, r.body.error], [403, 'Supplier bills are not switched on for this outlet']);
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 0);
  });

  it('timeline and supplier filter', async () => {
    const { sup, po, lineId } = await setup();
    await call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 0, lines: [{ lineId, arrived: 20 }], bill: { invoiceNumber: 'AD-77' } } });
    const t = await call(purchasing.getTimeline, { params: { poId: String(po._id) } });
    assert.deepEqual(t.body.events.map((e) => e.kind), ['created', 'received', 'bill']);
    assert.equal(t.body.invoiceStatus, 'none'); // the bill is still a draft
    assert.equal(t.body.bills.length, 1);
    const other = await poMod.createWithNumber({ restaurantId: RID, status: 'draft', lines: [] });
    const filtered = await call(purchasing.listOrders, { query: { supplierId: String(sup._id) } });
    assert.deepEqual(filtered.body.orders.map((o) => String(o._id)), [String(po._id)]);
    assert.ok(other);
    const bad = await call(purchasing.listOrders, { query: { supplierId: 'x' } });
    assert.equal(bad.statusCode, 400);
    const missing = await call(purchasing.getTimeline, { params: { poId: String(new mongoose.Types.ObjectId()) } });
    assert.equal(missing.statusCode, 404);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/services/v2/poTimeline.test.js src/controllers/v2/poTracking.controller.test.js`
Expected: FAIL — modules/exports missing, no receipts.

- [ ] **Step 3: Implement**

Create `server/src/services/v2/poTimeline.js`:
```js
/** PO tracking read model (spec §5.5, item #12). Pure. */

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;

/** Per line: quantity received but not in any receipt (received before receipts existed). */
function untracked(po) {
  const tracked = new Map();
  for (const rc of po.receipts || []) {
    for (const l of rc.lines) tracked.set(String(l.lineId), (tracked.get(String(l.lineId)) || 0) + (Number(l.arrived) || 0));
  }
  return (po.lines || [])
    .map((l) => ({ line: l, qty: r3((Number(l.receivedQty) || 0) - (tracked.get(String(l._id)) || 0)) }))
    .filter((u) => u.qty > 0.0005);
}

function receivedValue(po) {
  const lineCost = new Map((po.lines || []).map((l) => [String(l._id), Number(l.unitCost) || 0]));
  const fromReceipts = (po.receipts || []).reduce((s, rc) => s + rc.lines.reduce(
    (t, l) => t + (Number(l.arrived) || 0) * (l.unitCost ?? lineCost.get(String(l.lineId)) ?? 0), 0), 0);
  const fromBefore = untracked(po).reduce((s, u) => s + u.qty * (Number(u.line.unitCost) || 0), 0);
  return r2(fromReceipts + fromBefore);
}

export function invoiceStatusOf(po, bills = []) {
  const billed = r2(bills.filter((b) => b.status === 'posted').reduce((s, b) => s + (Number(b.totals?.taxable) || 0), 0));
  if (billed <= 0) return 'none';
  const received = receivedValue(po);
  return billed >= received - Math.max(1, received * 0.005) ? 'invoiced' : 'partial';
}

export function buildTimeline(po, { bills = [], payments = [] } = {}) {
  const byLine = new Map((po.lines || []).map((l) => [String(l._id), l]));
  const events = [{ kind: 'created', at: po.createdAt }];
  if (po.sentAt) events.push({ kind: 'sent', at: po.sentAt, via: po.sentVia || null });
  if (po.confirmedAt) events.push({ kind: 'confirmed', at: po.confirmedAt, expectedDeliveryAt: po.expectedDeliveryAt || null });
  const before = untracked(po);
  if (before.length) {
    const firstReceipt = po.receipts?.[0]?.at;
    events.push({
      kind: 'received', seq: null, invoiceId: null, beforeTracking: true,
      at: firstReceipt ? new Date(new Date(firstReceipt).getTime() - 1) : po.receivedAt,
      lines: before.map((u) => ({ name: u.line.name, unit: u.line.unit, arrived: u.qty, damaged: po.receipts?.length ? 0 : (u.line.damagedQty || 0) })),
    });
  }
  for (const rc of po.receipts || []) {
    events.push({
      kind: 'received', at: rc.at, seq: rc.seq, invoiceId: rc.invoiceId ? String(rc.invoiceId) : null,
      lines: rc.lines.map((l) => {
        const line = byLine.get(String(l.lineId));
        return { name: line?.name ?? '', unit: line?.unit ?? '', arrived: l.arrived, damaged: l.damaged };
      }),
    });
  }
  for (const b of bills) {
    events.push({
      kind: 'bill', at: b.postedAt || b.createdAt, billId: String(b._id), invoiceNumber: b.invoiceNumber || '',
      status: b.status, grandTotal: b.totals?.grandTotal ?? 0, fileUrl: b.files?.[0]?.url ?? null,
    });
  }
  for (const p of payments) events.push({ kind: 'payment', at: p.occurredAt, amount: p.amount, mode: p.paymentMode });
  return events.filter((e) => e.at).sort((a, b) => new Date(a.at) - new Date(b.at));
}
```

Create `server/src/services/v2/poBills.js`:
```js
import SupplierInvoice from '../../models/v2/SupplierInvoice.js';
import { prefillLine } from './prefill.js';
import { buildBill } from './billCompute.js';
import { taxModeFor } from './billTax.js';

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * The bill a person attaches while receiving a PO (spec §5.5). Stock already
 * moved with the receipt, so the bill is stockPosted:false — posting it later
 * adds tax, MRP, the bill number and the file, and updates cost and memory.
 * Lines are in stock units (PO lines are), so packSize is 1.
 */
export async function createReceiptBill({ restaurantId, po, receipt, bill = {}, userId }) {
  const { taxMode } = await taxModeFor(restaurantId, po.supplierId ? String(po.supplierId) : null);
  const byLine = new Map(po.lines.map((l) => [String(l._id), l]));
  const lines = [];
  for (const rl of receipt.lines) {
    if (!(rl.arrived > 0)) continue;
    const line = byLine.get(String(rl.lineId));
    if (!line) continue;
    let gst = null;
    let hsn = null;
    try {
      const p = await prefillLine({ restaurantId, supplierId: po.supplierId ? String(po.supplierId) : null, ingredientId: String(line.ingredientId) });
      gst = p.gstRatePercent;
      hsn = p.hsnCode;
    } catch { /* an ingredient that vanished still gets a line; the person fixes it */ }
    lines.push({
      ingredientId: line.ingredientId, description: line.name, billedQty: rl.arrived, billedUnit: line.unit, packSize: 1,
      unitPrice: r2(rl.unitCost ?? line.unitCost ?? 0), gstRatePercent: gst, hsnCode: hsn,
      match: { status: 'matched', by: 'user' },
    });
  }
  const built = buildBill({ lines, taxMode });
  const date = bill.invoiceDate ? new Date(bill.invoiceDate) : null;
  return SupplierInvoice.create({
    restaurantId, supplierId: po.supplierId || null, poId: po._id, receiptSeq: receipt.seq,
    invoiceNumber: bill.invoiceNumber ? String(bill.invoiceNumber).trim().slice(0, 60) : '',
    invoiceDate: date && !Number.isNaN(date.getTime()) ? date : null,
    source: 'po_receive', stockPosted: false, status: 'draft', taxMode,
    lines: built.lines, totals: built.totals, checks: built.checks, createdBy: userId,
  });
}
```
Note: `rl.arrived` in stock units can have 3 decimals and `unitPrice` is rounded to 2 decimals so `computeLine`'s precision guard (Task 1) never fires on a PO bill.

Modify `server/src/controllers/v2/purchaseReceive.controller.js`:
1. Imports: `import Restaurant from '../../models/Restaurant.js';` and `import { createReceiptBill } from '../../services/v2/poBills.js';`.
2. Before the claim (after body validation, before `findOneAndUpdate`), add:
```js
    const billReq = req.body?.bill && typeof req.body.bill === 'object' ? req.body.bill : null;
    if (billReq) {
      const r = await Restaurant.findById(restaurantId).select('flags.supplierBillsV2').lean();
      if (r?.flags?.supplierBillsV2 !== true) return res.status(403).json({ error: 'Supplier bills are not switched on for this outlet' });
    }
    const receiptEntry = {
      seq, at: new Date(), by: req.user?.id || null, invoiceId: null,
      lines: receipt.map((r) => ({ lineId: r.line._id, arrived: r.arrived, damaged: r.damaged, unitCost: r.unitCost ?? null })),
    };
```
   (`receipt` is the existing array of `{ line, arrived, damaged, unitCost }` built from the body; if the local names differ, map from whatever the controller calls them — every entry with arrived or damaged > 0.)
3. In the claim's update add `$push: { receipts: receiptEntry }` alongside the existing `$set` / `$inc`.
4. In the compensation `findOneAndUpdate`, add `$pull: { receipts: { seq } }` alongside its `$set`.
5. After the cash-expense block and before `res.json(updated)`:
```js
    if (billReq) {
      try {
        const created = await createReceiptBill({ restaurantId, po: updated, receipt: receiptEntry, bill: billReq, userId: req.user?.id });
        updated = await PurchaseOrderV2.findOneAndUpdate(
          { _id: po._id, restaurantId },
          { $set: { 'receipts.$[r].invoiceId': created._id } },
          { new: true, arrayFilters: [{ 'r.seq': seq }] },
        );
      } catch (err) {
        // Stock is already in; a failed bill must not fail the receive.
        console.error(`[purchaseReceive] bill attach failed for PO ${po._id}:`, err.message);
      }
    }
```
   (`updated` must be declared with `let`; it already is reassigned in the cash block.)

Modify `server/src/controllers/v2/purchasing.controller.js`:
- In `listOrders`, before the find:
```js
    if (req.query?.supplierId) {
      if (!mongoose.isValidObjectId(req.query.supplierId)) return res.status(400).json({ error: 'Supplier not found' });
      filter.supplierId = req.query.supplierId;
    }
```
- Add (with imports `SupplierInvoice`, `Expense` from `../../models/Expense.js`, and `{ invoiceStatusOf, buildTimeline }` from `../../services/v2/poTimeline.js`):
```js
export async function getTimeline(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!mongoose.isValidObjectId(req.params.poId)) return res.status(404).json({ error: 'Purchase order not found' });
    const po = await PurchaseOrderV2.findOne({ _id: req.params.poId, restaurantId }).lean();
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    // Every cash receipt books its own Expense (paidExpenseId keeps only the last), so list them all.
    const [bills, payments] = await Promise.all([
      SupplierInvoice.find({ restaurantId, poId: po._id }).sort({ createdAt: 1 })
        .select('invoiceNumber invoiceDate status totals files.url createdAt postedAt').lean(),
      Expense.find({ restaurantId, poId: po._id, type: 'expense', 'voided.isVoided': { $ne: true } })
        .sort({ occurredAt: 1 }).select('occurredAt amount paymentMode').lean(),
    ]);
    res.json({ events: buildTimeline(po, { bills, payments }), invoiceStatus: invoiceStatusOf(po, bills), bills });
  } catch (err) { next(err); }
}
```
  (Check the controller's existing 404 copy for a missing PO and reuse it if it differs from `Purchase order not found`; also reuse its existing `assertRestaurantMatch` import.)

In `server/src/routes/v2/stock.routes.js`, after the `:poId/receive` line:
```js
router.get('/purchasing/orders/:poId/timeline', ...purchasingGuards, purchasing.getTimeline);
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/services/v2/poTimeline.test.js src/controllers/v2/poTracking.controller.test.js src/controllers/v2/purchaseReceive.controller.test.js src/controllers/v2/purchasing.controller.test.js`
Expected: PASS — including every pre-existing receive test (a receive without `bill` must behave exactly as before, plus `receipts`).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/poTimeline.js server/src/services/v2/poTimeline.test.js server/src/services/v2/poBills.js server/src/controllers/v2/purchaseReceive.controller.js server/src/controllers/v2/purchasing.controller.js server/src/controllers/v2/poTracking.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory): purchase orders keep each delivery, can take the supplier's bill on receive, and show a timeline (#12)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 9: Client — bill API, preview math, and the bill sheet (manual add, post, void, files) (#5)

**Files:**
- Create: `client/src/api/billsV2.js`
- Create: `client/src/pages/owner/inventory/v2/bills/billMath.js`
- Create: `client/src/pages/owner/inventory/v2/bills/BillSheet.jsx`, `BillLines.jsx`, `BillFiles.jsx`
- Modify: `client/src/pages/owner/inventory/v2/SheetShell.jsx` (optional `wide` prop — a bill's line grid does not fit 384 px on desktop)
- Test: `client/src/pages/owner/inventory/v2/bills/__tests__/billMath.test.js`, `client/src/pages/owner/inventory/v2/bills/__tests__/BillSheet.test.jsx` (client tests run under happy-dom)

**Interfaces:**
- Consumes: HTTP from Tasks 5–6; `listSuppliersV2`, `prefillLine` (`api/suppliersV2.js`); `AddItemPicker({ rid, supplierId, excludeIds, onPick })` where `onPick({ ingredientId, name, unit, packSize, purchaseUnit, unitCost })` (`purchasing/AddItemPicker.jsx`); `SheetShell({ title, subtitle, onClose, children })`; `compressImage(file, { maxSide, quality })`.
- Produces: `api/billsV2.js` exports `billsConfig(rid)`, `listBills(rid, params)`, `getBill(rid, id)`, `createBill(rid, body)`, `updateBill(rid, id, body)`, `postBill(rid, id)`, `voidBill(rid, id, reason)`, `uploadBillFile(rid, id, file)`, `removeBillFile(rid, id, index)`, `extractBill(rid, id)` (used in Task 17), `MAX_BILL_UPLOAD_BYTES = 1_000_000`. `billMath.js` exports `computeLine(line, taxMode)`, `computeBill(lines, taxMode) → { lines, totals }`. `BillSheet({ rid, billId, onClose, onChanged, renderMatch?, children? })` — `billId` null = new manual bill; an existing bill renders "Loading…" until fetched (never an editable empty form that would create a second bill). `BillLines({ rid, supplierId, lines, taxMode, onChange, readOnly, renderMatch })` — `onChange` receives an updater function `(prevLines) => nextLines` so async adds never drop concurrent edits. `BillFiles({ files, onAdd(file), onRemove(index), readOnly, busy })`.

- [ ] **Step 1: Write the failing tests**

Create `client/src/pages/owner/inventory/v2/bills/__tests__/billMath.test.js`:
```js
import { describe, it, expect } from 'vitest';
import { computeLine, computeBill } from '../billMath.js';

// Copied literally from server/src/services/v2/billCompute.js SHARED_VECTORS — keep in sync.
const SHARED_VECTORS = [
  { input: { billedQty: 1, unitPrice: 10.01, gstRatePercent: 5 }, taxMode: 'intra', expect: { taxableValue: 10.01, cgst: 0.25, sgst: 0.25, igst: 0, lineTotal: 10.51 } },
  { input: { billedQty: 1, unitPrice: 10.01, gstRatePercent: 5 }, taxMode: 'inter', expect: { taxableValue: 10.01, cgst: 0, sgst: 0, igst: 0.5, lineTotal: 10.51 } },
  { input: { billedQty: 2.5, unitPrice: 33.33, gstRatePercent: 0 }, taxMode: 'intra', expect: { taxableValue: 83.33, lineTotal: 83.33 } },
  { input: { billedQty: 3, unitPrice: 99.99, discount: 10, gstRatePercent: 18 }, taxMode: 'intra', expect: { taxableValue: 289.97, cgst: 26.1, sgst: 26.1, lineTotal: 342.17 } },
  { input: { billedQty: 1, unitPrice: 100, gstRatePercent: 18, cess: 12 }, taxMode: 'unregistered', expect: { taxableValue: 100, cgst: 0, igst: 0, cess: 0, lineTotal: 100 } },
  { input: { billedQty: 4, unitPrice: 12.5, gstRatePercent: 12 }, taxMode: 'inter', expect: { taxableValue: 50, igst: 6, lineTotal: 56 } },
];

describe('billMath matches the server', () => {
  it.each(SHARED_VECTORS)('$taxMode $input.billedQty × $input.unitPrice', ({ input, taxMode, expect: want }) => {
    const got = computeLine(input, taxMode);
    for (const [k, v] of Object.entries(want)) expect(got[k]).toBe(v);
  });

  it('totals round to whole rupees with a round-off; ignored lines count; blanks are zero', () => {
    const { totals, lines } = computeBill([
      { billedQty: 1, unitPrice: 100, gstRatePercent: 5, packSize: 12 },
      { billedQty: 1, unitPrice: 30, gstRatePercent: 18, match: { status: 'ignored' } },
      { billedQty: '', unitPrice: '' },
    ], 'intra');
    expect(lines.map((l) => l.stockQty)).toEqual([12, 0, 0]);
    expect(totals).toMatchObject({ taxable: 130, grandTotal: 140, roundOff: -0.4 });
  });
});
```

Create `client/src/pages/owner/inventory/v2/bills/__tests__/BillSheet.test.jsx`:
```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../../../../api/billsV2.js', () => ({
  getBill: vi.fn(), createBill: vi.fn(), updateBill: vi.fn(), postBill: vi.fn(), voidBill: vi.fn(),
  uploadBillFile: vi.fn(), removeBillFile: vi.fn(), MAX_BILL_UPLOAD_BYTES: 1_000_000,
  shrinkBillFile: vi.fn(async (f) => f),
}));
vi.mock('../../../../../../api/suppliersV2.js', () => ({
  listSuppliersV2: vi.fn().mockResolvedValue({ data: { suppliers: [{ _id: 's1', name: 'Anand Dairy' }] } }),
  prefillLine: vi.fn().mockResolvedValue({ data: { purchaseUnit: 'crate', packSize: 12, lastPrice: 600, mrp: 720, gstRatePercent: 5, hsnCode: '0401' } }),
}));
vi.mock('../../purchasing/AddItemPicker.jsx', () => ({
  default: ({ onPick }) => <button type="button" onClick={() => onPick({ ingredientId: 'i1', name: 'Milk', unit: 'litre', unitCost: 50 })}>Add item</button>,
}));

import * as api from '../../../../../../api/billsV2.js';
import BillSheet from '../BillSheet.jsx';

const saved = (over = {}) => ({
  _id: 'b1', status: 'draft', supplierId: 's1', invoiceNumber: 'AD-1', taxMode: 'intra', files: [], checks: [],
  lines: [{ _id: 'l1', ingredientId: 'i1', description: 'Milk', billedQty: 2, billedUnit: 'crate', packSize: 12, stockQty: 24, unitPrice: 600, gstRatePercent: 5, mrp: 720, lineTotal: 1260, match: { status: 'matched' } }],
  totals: { taxable: 1200, cgst: 30, sgst: 30, igst: 0, cess: 0, roundOff: 0, grandTotal: 1260 },
  ...over,
});

beforeEach(() => vi.clearAllMocks());

describe('BillSheet', () => {
  it('(a) new bill: pick supplier, add an item prefilled from memory, see the live total, save', async () => {
    api.createBill.mockResolvedValue({ data: { bill: saved(), warnings: [] } });
    render(<BillSheet rid="r1" billId={null} onClose={() => {}} onChanged={() => {}} />);
    await screen.findByRole('option', { name: 'Anand Dairy' }); // options load async; changing before they exist reads ''
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 's1' } });
    fireEvent.change(screen.getByLabelText('Bill number'), { target: { value: 'AD-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    expect(await screen.findByDisplayValue('600')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Quantity for Milk'), { target: { value: '2' } });
    expect(screen.getAllByText('₹1,260.00').length).toBeGreaterThan(0); // 2 × 600 + 5%, on the line and the total
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.createBill).toHaveBeenCalledWith('r1', expect.objectContaining({
      supplierId: 's1', invoiceNumber: 'AD-1',
      lines: [expect.objectContaining({ ingredientId: 'i1', billedQty: 2, packSize: 12, unitPrice: 600, gstRatePercent: 5, mrp: 720, billedUnit: 'crate' })],
    })));
  });

  it('(b) post asks first, then posts the saved bill and reports it', async () => {
    api.getBill.mockResolvedValue({ data: { bill: saved(), supplierName: 'Anand Dairy', ingredients: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] } });
    api.updateBill.mockResolvedValue({ data: { bill: saved(), warnings: [] } });
    api.postBill.mockResolvedValue({ data: { bill: saved({ status: 'posted' }), warnings: [] } });
    const onChanged = vi.fn();
    render(<BillSheet rid="r1" billId="b1" onClose={() => {}} onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post bill' }));
    // Post saves first, then asks — the summary comes from the saved bill.
    expect(await screen.findByText(/adds 24 litre of Milk to stock/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, post' }));
    await waitFor(() => expect(api.postBill).toHaveBeenCalledWith('r1', 'b1'));
    expect(await screen.findByText('Posted')).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  it('(c) a server refusal shows its message; a duplicate links nowhere it should not', async () => {
    api.getBill.mockResolvedValue({ data: { bill: saved(), supplierName: 'Anand Dairy', ingredients: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] } });
    api.updateBill.mockResolvedValue({ data: { bill: saved(), warnings: ['Bill AD-1 from this supplier is already posted'] } });
    api.postBill.mockRejectedValue({ response: { status: 409, data: { error: 'Bill AD-1 from this supplier is already posted', existingId: 'b0' } } });
    render(<BillSheet rid="r1" billId="b1" onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post bill' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, post' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Bill AD-1 from this supplier is already posted');
  });

  it('(d) posted bill is read-only and can be voided with a reason', async () => {
    api.getBill.mockResolvedValue({ data: { bill: saved({ status: 'posted' }), supplierName: 'Anand Dairy', ingredients: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] } });
    api.voidBill.mockResolvedValue({ data: { bill: saved({ status: 'voided', voidReason: 'Wrong outlet' }) } });
    render(<BillSheet rid="r1" billId="b1" onClose={() => {}} onChanged={() => {}} />);
    expect(await screen.findByText('Posted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Void bill' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Wrong outlet' } });
    fireEvent.click(screen.getByRole('button', { name: 'Void and remove stock' }));
    await waitFor(() => expect(api.voidBill).toHaveBeenCalledWith('r1', 'b1', 'Wrong outlet'));
    expect(await screen.findByText('Voided')).toBeInTheDocument();
  });

  it('(f) an existing bill shows Loading until it arrives — no editable form that could create a second bill', async () => {
    let release;
    api.getBill.mockReturnValue(new Promise((r) => { release = r; }));
    render(<BillSheet rid="r1" billId="b1" onClose={() => {}} onChanged={() => {}} />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    release({ data: { bill: saved(), supplierName: 'Anand Dairy', ingredients: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] } });
    expect(await screen.findByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  it('(e) attaching a file to a new bill saves the draft first; an over-size file is refused locally', async () => {
    api.createBill.mockResolvedValue({ data: { bill: saved({ lines: [] }), warnings: [] } });
    api.uploadBillFile.mockResolvedValue({ data: { bill: saved({ lines: [], files: [{ url: 'https://cdn/x.jpg', name: 'x.jpg', contentType: 'image/jpeg' }] }), duplicateOf: { id: 'b9', invoiceNumber: 'Z-1', status: 'posted' } } });
    render(<BillSheet rid="r1" billId={null} onClose={() => {}} onChanged={() => {}} />);
    const input = await screen.findByLabelText('Bill photo: choose file');
    fireEvent.change(input, { target: { files: [new File(['x'], 'x.jpg', { type: 'image/jpeg' })] } });
    await waitFor(() => expect(api.createBill).toHaveBeenCalled());
    await waitFor(() => expect(api.uploadBillFile).toHaveBeenCalledWith('r1', 'b1', expect.any(File)));
    expect(await screen.findByText(/already on bill Z-1/)).toBeInTheDocument();
    const big = new File([new Uint8Array(1_000_001)], 'big.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [big] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('This file is over 1 MB');
    expect(api.uploadBillFile).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/bills/__tests__/`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

Create `client/src/api/billsV2.js`:
```js
import axios from './axiosInstance.js';
import { compressImage } from '../utils/compressImage.js';

/** Supplier bills on inventory v2 (spec 2026-10-05 §6.2). */
const base = (rid) => `/restaurants/${rid}/inventory/v2/bills`;

// Prod nginx refuses bodies over ~1 MB (see utils/compressImage.js). Photos are
// shrunk first; a PDF cannot be, so the sheet refuses one this big up front.
export const MAX_BILL_UPLOAD_BYTES = 1_000_000;

export const billsConfig = (rid) => axios.get(`${base(rid)}/config`);
export const listBills = (rid, params = {}) => axios.get(base(rid), { params });
export const getBill = (rid, id) => axios.get(`${base(rid)}/${id}`);
export const createBill = (rid, body) => axios.post(base(rid), body);
export const updateBill = (rid, id, body) => axios.patch(`${base(rid)}/${id}`, body);
export const postBill = (rid, id) => axios.post(`${base(rid)}/${id}/post`);
export const voidBill = (rid, id, reason) => axios.post(`${base(rid)}/${id}/void`, { reason });
export const removeBillFile = (rid, id, index) => axios.delete(`${base(rid)}/${id}/files/${index}`);
export const extractBill = (rid, id) => axios.post(`${base(rid)}/${id}/extract`);

/** Bill text needs more pixels than a receipt: 2000 px long edge, JPEG 0.85. */
export async function shrinkBillFile(original) {
  return compressImage(original, { maxSide: 2000, quality: 0.85 });
}

export async function uploadBillFile(rid, id, file) {
  const fd = new FormData();
  fd.append('file', file);
  // Explicit multipart header: the instance's JSON default would serialise the FormData away.
  return axios.post(`${base(rid)}/${id}/files`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
}
```

Create `client/src/pages/owner/inventory/v2/bills/billMath.js`:
```js
/**
 * Live preview of a bill's tax (spec §5.4). The server recomputes on save and
 * is the authority; this copy must agree with server/src/services/v2/purchaseTax.js
 * on the shared vectors in __tests__/billMath.test.js. Whole-paise, half-up.
 */
const num = (v) => (v === '' || v === null || v === undefined ? 0 : Number(v) || 0);
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;

export function computeLine(line, taxMode) {
  const qtyMilli = Math.round(num(line.billedQty) * 1000);
  const pricePaise = Math.round(num(line.unitPrice) * 100);
  const grossPaise = Math.floor((qtyMilli * pricePaise + 500) / 1000);
  const taxablePaise = Math.max(0, grossPaise - Math.round(num(line.discount) * 100));
  const rate100 = Math.round(num(line.gstRatePercent) * 100);
  let cgst = 0; let sgst = 0; let igst = 0;
  if (taxMode === 'intra') { cgst = Math.floor((taxablePaise * rate100 + 10000) / 20000); sgst = cgst; }
  else if (taxMode === 'inter') igst = Math.floor((taxablePaise * rate100 + 5000) / 10000);
  const cess = taxMode === 'unregistered' ? 0 : Math.round(num(line.cess) * 100);
  const ignored = line.match?.status === 'ignored';
  const pack = num(line.packSize);
  return {
    taxableValue: taxablePaise / 100, cgst: cgst / 100, sgst: sgst / 100, igst: igst / 100, cess: cess / 100,
    lineTotal: r2((taxablePaise + cgst + sgst + igst + cess) / 100),
    stockQty: ignored ? 0 : r3(num(line.billedQty) * (pack > 0 ? pack : 1)),
  };
}

export function computeBill(lines, taxMode) {
  const out = lines.map((l) => ({ ...l, ...computeLine(l, taxMode) }));
  const sum = (k) => r2(out.reduce((s, l) => s + l[k], 0));
  const taxable = sum('taxableValue'); const cgst = sum('cgst'); const sgst = sum('sgst'); const igst = sum('igst'); const cess = sum('cess');
  const subtotal = r2(taxable + cgst + sgst + igst + cess);
  const grandTotal = Math.round(subtotal);
  return { lines: out, totals: { taxable, cgst, sgst, igst, cess, subtotal, roundOff: r2(grandTotal - subtotal), grandTotal } };
}
```

Create `client/src/pages/owner/inventory/v2/bills/BillFiles.jsx`:
```jsx
import { useId, useRef } from 'react';

/** Photos/PDFs on a bill. Camera input for phones, file input for PDFs and gallery. */
export default function BillFiles({ files = [], onAdd, onRemove, readOnly = false, busy = false }) {
  const baseId = useId();
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const pick = (e) => {
    const f = e.target.files?.[0];
    e.target.value = ''; // the same file can be picked again
    if (f) onAdd(f);
  };
  return (
    <div className="mt-3">
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Bill photo or PDF</p>
      <ul className="mt-1 space-y-1">
        {files.map((f, i) => (
          <li key={`${i}-${f.url}`} className="flex items-center justify-between text-sm">
            <a href={f.url} target="_blank" rel="noreferrer" className="truncate text-sky-700 underline">{f.name || `File ${i + 1}`}</a>
            {!readOnly && (
              <button type="button" onClick={() => onRemove(i)} aria-label={`Remove ${f.name || `file ${i + 1}`}`}
                      className="ml-2 min-h-[44px] px-2 text-xs text-red-600">Remove</button>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <div className="mt-2 flex gap-2">
          <input ref={cameraRef} id={`${baseId}-camera`} type="file" accept="image/*" capture="environment"
                 aria-label="Bill photo: take photo" className="sr-only" tabIndex={-1} onChange={pick} />
          <input ref={fileRef} id={`${baseId}-file`} type="file" accept="image/jpeg,image/png,image/webp,application/pdf"
                 aria-label="Bill photo: choose file" className="sr-only" tabIndex={-1} onChange={pick} />
          <button type="button" disabled={busy} onClick={() => cameraRef.current?.click()}
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-300 text-sm">Take photo</button>
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-300 text-sm">Choose file</button>
        </div>
      )}
    </div>
  );
}
```

Create `client/src/pages/owner/inventory/v2/bills/BillLines.jsx`:
```jsx
import AddItemPicker from '../purchasing/AddItemPicker.jsx';
import { prefillLine } from '../../../../../api/suppliersV2.js';
import { computeLine } from './billMath.js';

const GST_OPTIONS = [0, 0.25, 3, 5, 12, 18, 28, 40];
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
let keySeq = 0;
export const newKey = () => `k${(keySeq += 1)}`;

/** The editable line table for a bill. `taxMode` drives the per-line total shown. */
export default function BillLines({ rid, supplierId, lines, taxMode, onChange, readOnly = false, renderMatch }) {
  // Always updater functions: an add that awaits prefill must not overwrite edits made meanwhile.
  const update = (key, patch) => onChange((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const remove = (key) => onChange((ls) => ls.filter((l) => l.key !== key));

  async function add(pick) {
    let p = {};
    try { p = (await prefillLine(rid, { supplierId, ingredientId: pick.ingredientId })).data || {}; } catch { /* prefill is a convenience */ }
    const packSize = p.packSize ?? pick.packSize ?? 1;
    onChange((ls) => [...ls, {
      key: newKey(), ingredientId: pick.ingredientId, ingredientName: pick.name, ingredientUnit: pick.unit,
      description: pick.name, billedQty: 1, billedUnit: p.purchaseUnit || pick.purchaseUnit || pick.unit, packSize,
      unitPrice: p.lastPrice ?? (pick.unitCost ? Math.round(pick.unitCost * packSize * 100) / 100 : ''),
      gstRatePercent: p.gstRatePercent ?? null, mrp: p.mrp ?? '', hsnCode: p.hsnCode ?? null, discount: '',
      match: { status: 'matched', by: 'user' },
    }]);
  }

  return (
    <div className="mt-3">
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Items</p>
      {lines.length === 0 && <p className="mt-1 text-sm text-slate-500">No items yet.</p>}
      <ul className="mt-1 space-y-3">
        {lines.map((l) => {
          const name = l.ingredientName || l.description || 'Item';
          const c = computeLine(l, taxMode);
          const ignored = l.match?.status === 'ignored';
          return (
            <li key={l.key} className={`rounded-lg border p-2 ${ignored ? 'border-slate-100 opacity-60' : 'border-slate-200'}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{name}</p>
                  {l.description && l.description !== name && <p className="truncate text-xs text-slate-500">{l.description}</p>}
                </div>
                <span className="shrink-0 text-sm tabular-nums">{money(c.lineTotal)}</span>
              </div>
              {renderMatch?.(l, (patch) => update(l.key, patch))}
              {!ignored && (
                <div className="mt-2 grid grid-cols-3 gap-2">
                  <label className="text-xs">Qty
                    <input aria-label={`Quantity for ${name}`} inputMode="decimal" disabled={readOnly} value={l.billedQty}
                           onChange={(e) => update(l.key, { billedQty: e.target.value })} className="mt-1 w-full rounded border px-2 py-1 text-sm" />
                  </label>
                  <label className="text-xs">Price / {l.billedUnit || 'unit'}
                    <input aria-label={`Price for ${name}`} inputMode="decimal" disabled={readOnly} value={l.unitPrice}
                           onChange={(e) => update(l.key, { unitPrice: e.target.value })} className="mt-1 w-full rounded border px-2 py-1 text-sm" />
                  </label>
                  <label className="text-xs">GST %
                    <select aria-label={`GST for ${name}`} disabled={readOnly} value={l.gstRatePercent ?? ''}
                            onChange={(e) => update(l.key, { gstRatePercent: e.target.value === '' ? null : Number(e.target.value) })}
                            className="mt-1 w-full rounded border px-1 py-1 text-sm">
                      <option value="">—</option>
                      {GST_OPTIONS.map((g) => <option key={g} value={g}>{g}%</option>)}
                    </select>
                  </label>
                  <label className="text-xs">{l.ingredientUnit || 'Stock'} per {l.billedUnit || 'unit'}
                    <input aria-label={`Pack size for ${name}`} inputMode="decimal" disabled={readOnly} value={l.packSize ?? ''}
                           onChange={(e) => update(l.key, { packSize: e.target.value })} className="mt-1 w-full rounded border px-2 py-1 text-sm" />
                  </label>
                  <label className="text-xs">MRP
                    <input aria-label={`MRP for ${name}`} inputMode="decimal" disabled={readOnly} value={l.mrp ?? ''}
                           onChange={(e) => update(l.key, { mrp: e.target.value })} className="mt-1 w-full rounded border px-2 py-1 text-sm" />
                  </label>
                  <label className="text-xs">Discount ₹
                    <input aria-label={`Discount for ${name}`} inputMode="decimal" disabled={readOnly} value={l.discount ?? ''}
                           onChange={(e) => update(l.key, { discount: e.target.value })} className="mt-1 w-full rounded border px-2 py-1 text-sm" />
                  </label>
                </div>
              )}
              {!readOnly && (
                <button type="button" onClick={() => remove(l.key)} className="mt-1 min-h-[44px] text-xs text-red-600">Remove {name}</button>
              )}
            </li>
          );
        })}
      </ul>
      {!readOnly && (
        <div className="mt-2">
          <AddItemPicker rid={rid} supplierId={supplierId} excludeIds={[]} onPick={add} />
        </div>
      )}
    </div>
  );
}
```
(`excludeIds={[]}`: unlike a PO, a bill may list the same ingredient twice — e.g. two pack sizes.)

In `client/src/pages/owner/inventory/v2/SheetShell.jsx`: signature `({ title, subtitle, onClose, wide = false, children })`, and in the panel's className (line ~93) replace `sm:max-w-sm` with `${wide ? 'sm:max-w-2xl' : 'sm:max-w-sm'}` (turn that className string into a template literal). Existing callers are unchanged.

Create `client/src/pages/owner/inventory/v2/bills/BillSheet.jsx`:
```jsx
import { useEffect, useMemo, useRef, useState } from 'react';
import SheetShell from '../SheetShell.jsx';
import BillLines, { newKey } from './BillLines.jsx';
import BillFiles from './BillFiles.jsx';
import { computeBill } from './billMath.js';
import { fmt } from '../format.js';
import {
  getBill, createBill, updateBill, postBill, voidBill, uploadBillFile, removeBillFile, MAX_BILL_UPLOAD_BYTES, shrinkBillFile,
} from '../../../../../api/billsV2.js';
import { listSuppliersV2 } from '../../../../../api/suppliersV2.js';

const STATUS_LABEL = { draft: 'Draft', extracting: 'Reading…', review: 'To review', failed: 'Could not read', posted: 'Posted', voided: 'Voided' };
const EDITABLE = new Set(['draft', 'review', 'failed']);
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const errorOf = (err, fallback) => err?.response?.data?.error || fallback;
const toDateInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

// Server lines carry ids only; names and stock units come from getBill's
// `ingredients` and from items picked in this session. Row keys are kept by
// position so a save does not remount every row (and drop focus).
function linesFromBill(bill, info, prev = []) {
  return (bill?.lines || []).map((l, i) => {
    const ing = l.ingredientId ? info.get(String(l.ingredientId)) : null;
    return {
      ...l, key: prev[i]?.key ?? newKey(),
      ingredientName: ing?.name || l.description, ingredientUnit: ing?.unit || null,
      mrp: l.mrp ?? '', discount: l.discount || '', packSize: l.packSize ?? '',
    };
  });
}

// Strip client-only keys and turn blanks into numbers/nulls the server expects.
function toPayloadLine(l) {
  const n = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
  return {
    ingredientId: l.ingredientId || null, supplierItemId: l.supplierItemId || null, description: l.description || '',
    hsnCode: l.hsnCode || null, billedQty: Number(l.billedQty) || 0, billedUnit: l.billedUnit || null, packSize: n(l.packSize),
    mrp: n(l.mrp), unitPrice: Number(l.unitPrice) || 0, discount: Number(l.discount) || 0, gstRatePercent: n(l.gstRatePercent),
    cess: Number(l.cess) || 0, billedLineTotal: n(l.billedLineTotal), match: l.match,
  };
}

/**
 * Add, review, post and void a supplier bill (spec §8 #5). `children` renders
 * extra panels above the form (Task 18 adds the reading status there).
 */
export default function BillSheet({ rid, billId, onClose, onChanged, renderMatch, children }) {
  const [bill, setBill] = useState(null);
  const [suppliers, setSuppliers] = useState([]);
  const [form, setForm] = useState({ supplierId: '', invoiceNumber: '', invoiceDate: '', taxMode: '', billedGrandTotal: '' });
  const [lines, setLines] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmPost, setConfirmPost] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [fileNote, setFileNote] = useState('');
  const busyRef = useRef(false);
  const infoRef = useRef(new Map());

  function remember(list = []) { for (const i of list) infoRef.current.set(String(i._id), { name: i.name, unit: i.unit }); }

  function adopt(b) {
    setBill(b);
    setForm({
      supplierId: b.supplierId || '', invoiceNumber: b.invoiceNumber || '', invoiceDate: toDateInput(b.invoiceDate),
      taxMode: b.taxMode || '', billedGrandTotal: b.totals?.billedGrandTotal ?? '',
    });
    setLines((prev) => linesFromBill(b, infoRef.current, prev));
  }

  useEffect(() => {
    let alive = true;
    listSuppliersV2(rid).then(({ data }) => { if (alive) setSuppliers(data?.suppliers || []); }).catch(() => {});
    if (billId) {
      getBill(rid, billId)
        .then(({ data }) => { if (alive) { remember(data.ingredients); adopt(data.bill); } })
        .catch((err) => { if (alive) setError(errorOf(err, 'Could not load this bill')); });
    }
    return () => { alive = false; };
  }, [rid, billId]); // eslint-disable-line react-hooks/exhaustive-deps

  const status = bill?.status || 'draft';
  const editable = EDITABLE.has(status);
  const locked = !editable || busy; // no typing into rows a save is about to replace
  // '' = "from supplier": the server decides on save; until then preview with the last known split.
  const taxMode = form.taxMode || bill?.taxMode || 'intra';
  const preview = useMemo(() => computeBill(lines, taxMode), [lines, taxMode]);

  async function run(fn) {
    if (busyRef.current) return null;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try { return await fn(); } finally { busyRef.current = false; setBusy(false); }
  }

  function payload() {
    return {
      supplierId: form.supplierId || null, invoiceNumber: form.invoiceNumber, invoiceDate: form.invoiceDate || null,
      ...(form.taxMode ? { taxMode: form.taxMode } : {}),
      billedGrandTotal: form.billedGrandTotal === '' ? null : Number(form.billedGrandTotal),
      lines: lines.map(toPayloadLine),
    };
  }

  async function save() {
    if (billId && !bill) throw new Error('This bill has not loaded yet');
    const { data } = bill?._id ? await updateBill(rid, bill._id, payload()) : await createBill(rid, payload());
    adopt(data.bill);
    setWarnings(data.warnings || []);
    onChanged?.();
    return data.bill;
  }

  const onSave = () => run(async () => { try { await save(); } catch (err) { setError(errorOf(err, 'Could not save this bill')); } });

  // Save first so the confirmation describes exactly what will post.
  const onAskPost = () => run(async () => {
    try { await save(); setConfirmPost(true); } catch (err) { setError(errorOf(err, 'Could not save this bill')); }
  });

  const onPost = () => run(async () => {
    try {
      const saved = await save();
      const { data } = await postBill(rid, saved._id);
      adopt(data.bill);
      setWarnings(data.warnings || []);
      setConfirmPost(false);
      onChanged?.();
    } catch (err) {
      setConfirmPost(false);
      setError(errorOf(err, 'Could not post this bill'));
    }
  });

  const onVoid = () => run(async () => {
    try {
      const { data } = await voidBill(rid, bill._id, reason);
      adopt(data.bill);
      setVoiding(false);
      onChanged?.();
    } catch (err) { setError(errorOf(err, 'Could not void this bill')); }
  });

  const onAddFile = (original) => run(async () => {
    setFileNote('');
    try {
      const file = await shrinkBillFile(original);
      if (file.size > MAX_BILL_UPLOAD_BYTES) {
        setError('This file is over 1 MB — take a photo of each page instead');
        return;
      }
      const target = bill?._id ? bill : await save();
      const { data } = await uploadBillFile(rid, target._id, file);
      setBill(data.bill);
      if (data.duplicateOf) setFileNote(`This file is already on bill ${data.duplicateOf.invoiceNumber || '(no number)'}`);
    } catch (err) { setError(errorOf(err, 'Could not upload this file')); }
  });

  const onRemoveFile = (index) => run(async () => {
    try { const { data } = await removeBillFile(rid, bill._id, index); setBill(data.bill); } catch (err) { setError(errorOf(err, 'Could not remove this file')); }
  });

  const onLinesChange = (updater) => setLines((prev) => {
    const next = typeof updater === 'function' ? updater(prev) : updater;
    remember(next.filter((l) => l.ingredientId && l.ingredientUnit).map((l) => ({ _id: l.ingredientId, name: l.ingredientName, unit: l.ingredientUnit })));
    return next;
  });

  if (billId && !bill) {
    return (
      <SheetShell title="Bill" onClose={onClose} wide>
        {error ? <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : <p className="text-sm text-slate-500">Loading…</p>}
      </SheetShell>
    );
  }

  const stockSummary = preview.lines.filter((l) => l.stockQty > 0)
    .map((l) => `${fmt(l.stockQty)} ${l.ingredientUnit || l.billedUnit || ''} of ${l.ingredientName || l.description}`.replace(/\s+/g, ' ')).join(', ');
  const checks = [...(bill?.checks || []), ...warnings];

  return (
    <SheetShell title={bill?.invoiceNumber ? `Bill ${bill.invoiceNumber}` : 'Add bill'} subtitle={STATUS_LABEL[status]} onClose={onClose} wide>
      {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {checks.length > 0 && (
        <ul className="mb-3 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {checks.map((c, i) => <li key={`${i}-${c}`}>{c}</li>)}
        </ul>
      )}
      {children}

      <div className="grid grid-cols-2 gap-2">
        <label className="col-span-2 text-xs">Supplier
          <select aria-label="Supplier" disabled={locked} value={form.supplierId}
                  onChange={(e) => setForm((f) => ({ ...f, supplierId: e.target.value, taxMode: '' }))}
                  className="mt-1 w-full rounded border px-2 py-2 text-sm">
            <option value="">Pick supplier</option>
            {suppliers.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
          </select>
        </label>
        <label className="text-xs">Bill number
          <input aria-label="Bill number" disabled={locked} value={form.invoiceNumber}
                 onChange={(e) => setForm((f) => ({ ...f, invoiceNumber: e.target.value }))} className="mt-1 w-full rounded border px-2 py-2 text-sm" />
        </label>
        <label className="text-xs">Bill date
          <input aria-label="Bill date" type="date" disabled={locked} value={form.invoiceDate}
                 onChange={(e) => setForm((f) => ({ ...f, invoiceDate: e.target.value }))} className="mt-1 w-full rounded border px-2 py-2 text-sm" />
        </label>
        <label className="text-xs">Tax
          <select aria-label="Tax" disabled={locked} value={form.taxMode}
                  onChange={(e) => setForm((f) => ({ ...f, taxMode: e.target.value }))} className="mt-1 w-full rounded border px-2 py-2 text-sm">
            <option value="">From supplier's GSTIN</option>
            <option value="intra">CGST + SGST (same state)</option>
            <option value="inter">IGST (other state)</option>
            <option value="unregistered">No GST</option>
          </select>
        </label>
        <label className="text-xs">Total on the bill ₹
          <input aria-label="Total on the bill" inputMode="decimal" disabled={locked} value={form.billedGrandTotal}
                 onChange={(e) => setForm((f) => ({ ...f, billedGrandTotal: e.target.value }))} className="mt-1 w-full rounded border px-2 py-2 text-sm" />
        </label>
      </div>
      {editable && !form.taxMode && <p className="mt-1 text-xs text-slate-500">The tax split is set from the supplier when you save.</p>}

      <BillFiles files={bill?.files || []} onAdd={onAddFile} onRemove={onRemoveFile} readOnly={!editable} busy={busy} />
      {fileNote && <p className="mt-1 text-sm text-amber-700">{fileNote}</p>}

      <BillLines rid={rid} supplierId={form.supplierId || null} lines={lines} taxMode={taxMode}
                 onChange={onLinesChange} readOnly={locked} renderMatch={renderMatch} />

      <dl className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-sm">
        <div className="flex justify-between"><dt>Taxable</dt><dd className="tabular-nums">{money(preview.totals.taxable)}</dd></div>
        {taxMode === 'inter'
          ? <div className="flex justify-between"><dt>IGST</dt><dd className="tabular-nums">{money(preview.totals.igst)}</dd></div>
          : <div className="flex justify-between"><dt>CGST + SGST</dt><dd className="tabular-nums">{money(preview.totals.cgst + preview.totals.sgst)}</dd></div>}
        {preview.totals.roundOff !== 0 && <div className="flex justify-between"><dt>Round off</dt><dd className="tabular-nums">{money(preview.totals.roundOff)}</dd></div>}
        <div className="flex justify-between font-semibold"><dt>Total</dt><dd className="tabular-nums">{money(preview.totals.grandTotal)}</dd></div>
      </dl>

      {editable && !confirmPost && (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" disabled={busy} onClick={onSave} className="min-h-[44px] rounded-lg border border-slate-300 text-sm">Save</button>
          <button type="button" disabled={busy || status === 'failed'} onClick={onAskPost}
                  className="min-h-[44px] rounded-lg bg-emerald-600 text-sm font-medium text-white">Post bill</button>
        </div>
      )}
      {confirmPost && (
        <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm">
          <p>{bill?.stockPosted === false
            ? 'Posting records this bill and updates prices. The delivery already added the stock.'
            : `Posting adds ${stockSummary || 'nothing'} to stock.`}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setConfirmPost(false)} className="min-h-[44px] rounded-lg border border-slate-300">Cancel</button>
            <button type="button" disabled={busy} onClick={onPost} className="min-h-[44px] rounded-lg bg-emerald-600 font-medium text-white">Yes, post</button>
          </div>
        </div>
      )}
      {status === 'posted' && !voiding && (
        <button type="button" onClick={() => setVoiding(true)} className="mt-4 min-h-[44px] w-full rounded-lg border border-red-300 text-sm text-red-700">Void bill</button>
      )}
      {voiding && (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm">
          <label className="text-xs">Reason
            <input aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded border px-2 py-2" />
          </label>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setVoiding(false)} className="min-h-[44px] rounded-lg border border-slate-300">Cancel</button>
            <button type="button" disabled={busy || !reason.trim()} onClick={onVoid} className="min-h-[44px] rounded-lg bg-red-600 font-medium text-white">Void and remove stock</button>
          </div>
        </div>
      )}
      {status === 'voided' && bill?.voidReason && <p className="mt-3 text-sm text-slate-600">Voided: {bill.voidReason}</p>}
    </SheetShell>
  );
}
```
The test's `₹1,260.00` relies on `en-IN` grouping; jsdom's ICU supports it. If the environment lacks full ICU, change the assertion to the computed number only.

- [ ] **Step 4: Run to verify pass**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/bills/__tests__/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/api/billsV2.js client/src/pages/owner/inventory/v2/bills client/src/pages/owner/inventory/v2/SheetShell.jsx
git commit -m "feat(inventory): bill sheet — add a supplier bill by hand with memory prefill, live GST totals, photo, post and void (#5)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Client — Bills screen, route, and nav link

**Files:**
- Create: `client/src/pages/owner/inventory/v2/bills/BillsGate.jsx`, `client/src/pages/owner/inventory/v2/bills/BillsPage.jsx`
- Modify: `client/src/App.jsx` (lazy import + route after `inventory/order`, ~line 281)
- Modify: `client/src/pages/owner/inventory/v2/AllStockV2.jsx` (nav link when `flags.supplierBillsV2`)
- Test: `client/src/pages/owner/inventory/v2/bills/__tests__/BillsPage.test.jsx`

**Interfaces:**
- Consumes: `billsConfig`, `listBills` (Task 9); `BillSheet` (Task 9); `useRestaurant()`; `InventoryV2Gate({ v2, legacy })`.
- Produces: route `/inventory/bills` (query `?bill=<id>` opens that bill — used by Tasks 11 and 12); `BillsPage({ extraActions? })` renders list + sheet; Task 17 adds the Upload button through `BillsPage`'s own state.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/inventory/v2/bills/__tests__/BillsPage.test.jsx`:
```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../../../api/billsV2.js', () => ({ billsConfig: vi.fn(), listBills: vi.fn(), createBill: vi.fn() }));
vi.mock('../BillSheet.jsx', () => ({ default: ({ billId }) => <div>Sheet for {billId ?? 'new'}</div> }));
const mockUseRestaurant = vi.fn();
vi.mock('../../../../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => mockUseRestaurant() }));

import * as api from '../../../../../../api/billsV2.js';
import BillsGate from '../BillsGate.jsx';

const wrap = (path = '/inventory/bills') => render(<MemoryRouter initialEntries={[path]}><BillsGate /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: { inventoryV2: true, supplierBillsV2: true } });
  api.billsConfig.mockResolvedValue({ data: { extractionEnabled: false, maxFiles: 5 } });
  api.listBills.mockResolvedValue({ data: { bills: [
    { _id: 'b1', supplierName: 'Hyperpure', invoiceNumber: 'HP-9', invoiceDate: '2026-10-01', status: 'review', totals: { grandTotal: 1260 }, lineCount: 2 },
    { _id: 'b2', supplierName: null, supplierNameRaw: 'Ram Traders', invoiceNumber: '', status: 'posted', totals: { grandTotal: 300 }, lineCount: 1 },
  ] } });
});

describe('Bills screen', () => {
  it('(a) lists bills with supplier, number, status and total', async () => {
    wrap();
    expect(await screen.findByText('Hyperpure')).toBeInTheDocument();
    const row = within(screen.getByRole('button', { name: /Hyperpure/ }));
    expect(row.getByText('HP-9')).toBeInTheDocument();
    expect(row.getByText('To review')).toBeInTheDocument(); // the tab has the same text; look inside the row
    expect(screen.getByText('Ram Traders')).toBeInTheDocument();
    expect(screen.getByText('(no number)')).toBeInTheDocument();
  });

  it('(b) status tabs filter on the server', async () => {
    wrap();
    await screen.findByText('Hyperpure');
    fireEvent.click(screen.getByRole('tab', { name: 'To review' }));
    await waitFor(() => expect(api.listBills).toHaveBeenLastCalledWith('r1', { status: 'draft,extracting,review,failed' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Posted' }));
    await waitFor(() => expect(api.listBills).toHaveBeenLastCalledWith('r1', { status: 'posted' }));
  });

  it('(c) Add bill opens a new sheet; a row opens its bill; ?bill= opens directly', async () => {
    wrap();
    fireEvent.click(await screen.findByRole('button', { name: 'Add bill' }));
    expect(screen.getByText('Sheet for new')).toBeInTheDocument();
    wrap('/inventory/bills?bill=b2');
    expect(await screen.findByText('Sheet for b2')).toBeInTheDocument();
  });

  it('(d) the flag off shows a message, not the screen', async () => {
    mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: { inventoryV2: true } });
    wrap();
    expect(screen.getByText(/Bills are off for this outlet/)).toBeInTheDocument();
    expect(api.listBills).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/bills/__tests__/BillsPage.test.jsx`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

Create `client/src/pages/owner/inventory/v2/bills/BillsGate.jsx`:
```jsx
import { Link } from 'react-router-dom';
import { useRestaurant } from '../../../../../context/RestaurantContext.jsx';
import BillsPage from './BillsPage.jsx';

/** Supplier bills ship dark (spec §9): the flag decides, like PurchasingGate. */
export default function BillsGate() {
  const restaurant = useRestaurant();
  if (restaurant?.flags?.supplierBillsV2 === true) return <BillsPage />;
  return (
    <div className="mx-auto max-w-xl p-4 text-sm text-slate-600">
      Bills are off for this outlet. Record deliveries with Add stock on <Link to="/inventory/stock" className="underline">All stock</Link>.
    </div>
  );
}
```

Create `client/src/pages/owner/inventory/v2/bills/BillsPage.jsx`:
```jsx
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useRestaurant } from '../../../../../context/RestaurantContext.jsx';
import { billsConfig, listBills } from '../../../../../api/billsV2.js';
import BillSheet from './BillSheet.jsx';

const TABS = [
  ['all', 'All', null],
  ['review', 'To review', 'draft,extracting,review,failed'],
  ['posted', 'Posted', 'posted'],
  ['voided', 'Voided', 'voided'],
];
const STATUS_LABEL = { draft: 'Draft', extracting: 'Reading…', review: 'To review', failed: 'Could not read', posted: 'Posted', voided: 'Voided' };
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');

/** Supplier bills list (spec §8 #5/#6). `?bill=<id>` opens a bill (stock history and PO timeline link here). */
export default function BillsPage() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState('all');
  const [bills, setBills] = useState([]);
  const [config, setConfig] = useState({ extractionEnabled: false });
  const [error, setError] = useState('');
  const openId = params.get('bill');
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    if (!rid) return;
    const status = TABS.find(([k]) => k === tab)[2];
    listBills(rid, status ? { status } : {})
      .then(({ data }) => { setBills(data?.bills || []); setError(''); })
      .catch(() => setError('Could not load bills'));
  }, [rid, tab]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (rid) billsConfig(rid).then(({ data }) => setConfig(data || {})).catch(() => {}); }, [rid]);

  const open = (id) => setParams(id ? { bill: id } : {});
  const close = () => { setCreating(false); open(null); };

  return (
    <div className="mx-auto max-w-3xl p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <Link to="/inventory/stock" className="text-sm text-slate-500">← All stock</Link>
          <h1 className="text-xl font-semibold">Bills</h1>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => setCreating(true)} className="min-h-[44px] rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white">Add bill</button>
        </div>
      </div>

      <div role="tablist" aria-label="Bill status" className="mb-3 flex gap-1 overflow-x-auto">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}
                  className={`min-h-[44px] rounded-full px-3 text-sm ${tab === k ? 'bg-slate-900 text-white' : 'bg-slate-100'}`}>{label}</button>
        ))}
      </div>

      {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {bills.length === 0 && !error && <p className="text-sm text-slate-500">No bills yet.</p>}
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {bills.map((b) => (
          <li key={b._id}>
            <button type="button" onClick={() => open(b._id)} className="flex min-h-[56px] w-full items-center justify-between px-3 py-2 text-left">
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{b.supplierName || b.supplierNameRaw || 'Supplier not set'}</span>
                <span className="block text-xs text-slate-500"><span>{b.invoiceNumber || '(no number)'}</span> <span>{day(b.invoiceDate)}</span></span>
              </span>
              <span className="text-right">
                <span className="block text-sm tabular-nums">{money(b.totals?.grandTotal)}</span>
                <span className="block text-xs text-slate-500">{STATUS_LABEL[b.status] || b.status}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>

      {(creating || openId) && (
        <BillSheet rid={rid} billId={creating ? null : openId} onClose={close} onChanged={load} />
      )}
    </div>
  );
}
```
`config` is loaded now and read by Task 17's Upload button.

In `client/src/App.jsx`, next to the other v2 lazy imports (~lines 93–97):
```jsx
const BillsGate = lazy(() => import('./pages/owner/inventory/v2/bills/BillsGate.jsx'));
```
and after the `inventory/order` route (~line 281):
```jsx
<Route path="inventory/bills" element={<InventoryV2Gate v2={<div className="inv-fade"><BillsGate /></div>} legacy={<Navigate to="/inventory" replace />} />} />
```

In `client/src/pages/owner/inventory/v2/AllStockV2.jsx`, beside `const dailyRegisterV2 = …` (line ~68):
```jsx
  const supplierBillsV2 = restaurant?.flags?.supplierBillsV2 === true;
```
and inside the `<nav aria-label="Inventory sections">`, after the Daily register link and before `NAV_LINKS.map`, copy the Daily register `<Link>` element exactly (same className) with `to="/inventory/bills"` and text `Bills`, wrapped in `{supplierBillsV2 && (…)}`.

- [ ] **Step 4: Run to verify pass**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/bills/__tests__/ src/pages/owner/inventory/v2/__tests__/`
Expected: PASS (plus the existing AllStockV2 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/inventory/v2/bills client/src/App.jsx client/src/pages/owner/inventory/v2/AllStockV2.jsx
git commit -m "feat(inventory): Bills screen on inventory v2, behind the supplier bills flag (#5)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Client — stock history on the item sheet (#7)

**Files:**
- Create: `client/src/pages/owner/inventory/v2/IngredientHistory.jsx`
- Modify: `client/src/api/stockV2.js:13` (`ingredientHistory` takes params)
- Modify: `client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx` (render in edit mode, after the Buying section ~line 252)
- Test: `client/src/pages/owner/inventory/v2/__tests__/IngredientHistory.test.jsx`

**Interfaces:**
- Consumes: `GET /stock/:id/history` (Task 7) — `{ rows: [{ _id, type, quantity, unitCost, createdAt, note, source }], nextCursor }`; `fmt` (`v2/format.js`).
- Produces: `ingredientHistory(rid, id, params = {})`; `IngredientHistory({ restaurantId, ingredientId, unit })`. Bill chips are `<Link to={`/inventory/bills?bill=${billId}`}>`. Responses from a superseded request (filter switched mid-load) are ignored. A `bill_void` row reads "Bill voided", not "Bought".

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/inventory/v2/__tests__/IngredientHistory.test.jsx`:
```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../../api/stockV2.js', () => ({ ingredientHistory: vi.fn() }));
import * as api from '../../../../../api/stockV2.js';
import IngredientHistory from '../IngredientHistory.jsx';

const wrap = () => render(<MemoryRouter><IngredientHistory restaurantId="r1" ingredientId="i1" unit="litre" /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  api.ingredientHistory.mockResolvedValueOnce({ data: { rows: [
    { _id: 'a', type: 'purchase', quantity: 24, createdAt: '2026-10-01T10:00:00Z', source: { kind: 'bill', label: 'Bill INV-123 · Hyperpure', billId: 'b1' } },
    { _id: 'b', type: 'consumption', quantity: -1.5, createdAt: '2026-10-01T12:00:00Z', source: null },
    { _id: 'c', type: 'waste', quantity: -0.25, createdAt: '2026-10-01T13:00:00Z', source: null },
    { _id: 'e', type: 'purchase', quantity: -3, createdAt: '2026-10-01T14:00:00Z', source: { kind: 'bill_void', label: 'Voided bill X-1', billId: 'b2' } },
  ], nextCursor: 'cur1' } });
});

describe('IngredientHistory', () => {
  it('(a) shows dated signed rows and a bill chip that opens the bill', async () => {
    wrap();
    expect(await screen.findByText('+24 litre')).toBeInTheDocument();
    expect(screen.getByText('−1.5 litre')).toBeInTheDocument();
    const chip = screen.getByRole('link', { name: 'Bill INV-123 · Hyperpure' });
    expect(chip).toHaveAttribute('href', '/inventory/bills?bill=b1');
    expect(screen.getByText('Used')).toBeInTheDocument();
    expect(screen.getByText('Wasted')).toBeInTheDocument();
    expect(screen.getByText('Bill voided')).toBeInTheDocument();
  });

  it('(b) filter chips and Load more pass type and cursor', async () => {
    wrap();
    await screen.findByText('+24 litre');
    api.ingredientHistory.mockResolvedValueOnce({ data: { rows: [{ _id: 'd', type: 'purchase', quantity: 5, createdAt: '2026-09-30T10:00:00Z', source: null }], nextCursor: null } });
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(api.ingredientHistory).toHaveBeenLastCalledWith('r1', 'i1', { limit: 20, before: 'cur1' }));
    expect(await screen.findByText('+5 litre')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    api.ingredientHistory.mockResolvedValueOnce({ data: { rows: [], nextCursor: null } });
    fireEvent.click(screen.getByRole('button', { name: 'In' }));
    await waitFor(() => expect(api.ingredientHistory).toHaveBeenLastCalledWith('r1', 'i1', { limit: 20, type: 'purchase' }));
    expect(await screen.findByText('Nothing here yet.')).toBeInTheDocument();
  });

  it('(c) a load error is shown, not swallowed', async () => {
    api.ingredientHistory.mockReset();
    api.ingredientHistory.mockRejectedValue(new Error('x'));
    wrap();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load history');
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/IngredientHistory.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

In `client/src/api/stockV2.js` change line 13 to:
```js
export const ingredientHistory = (rid, id, params = {}) => axios.get(`${base(rid)}/stock/${id}/history`, { params });
```

Create `client/src/pages/owner/inventory/v2/IngredientHistory.jsx`:
```jsx
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ingredientHistory } from '../../../../api/stockV2.js';
import { fmt } from './format.js';

const FILTERS = [['all', 'All', null], ['in', 'In', 'purchase'], ['out', 'Out', 'consumption'], ['waste', 'Waste', 'waste'], ['count', 'Counts', 'adjustment']];
const TYPE_LABEL = { purchase: 'Bought', consumption: 'Used', waste: 'Wasted', adjustment: 'Count / correction', production: 'Made' };
const PAGE = 20;
const when = (d) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
// A real minus sign reads better than a hyphen next to a number.
const signed = (q, unit) => `${q > 0 ? '+' : q < 0 ? '−' : ''}${fmt(Math.abs(q))} ${unit}`;

/** Per-item stock history with the bill behind each purchase (spec §8 #7). */
export default function IngredientHistory({ restaurantId, ingredientId, unit }) {
  const [filter, setFilter] = useState('all');
  const [rows, setRows] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  async function load({ before = null, append = false } = {}) {
    const type = FILTERS.find(([k]) => k === filter)[2];
    const mine = ++seq.current; // a newer request (filter switch) wins
    setLoading(true);
    try {
      const { data } = await ingredientHistory(restaurantId, ingredientId, { limit: PAGE, ...(type ? { type } : {}), ...(before ? { before } : {}) });
      if (mine !== seq.current) return;
      setRows((prev) => (append ? [...prev, ...(data?.rows || [])] : data?.rows || []));
      setCursor(data?.nextCursor || null);
      setError('');
    } catch {
      if (mine === seq.current) setError('Could not load history');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }

  useEffect(() => { load(); }, [restaurantId, ingredientId, filter]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="mt-4 border-t border-slate-100 pt-3">
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">History</p>
      <div className="mt-2 flex gap-1 overflow-x-auto">
        {FILTERS.map(([k, label]) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
                  className={`min-h-[36px] rounded-full px-3 text-xs ${filter === k ? 'bg-slate-900 text-white' : 'bg-slate-100'}`}>{label}</button>
        ))}
      </div>
      {error && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {!error && !loading && rows.length === 0 && <p className="mt-2 text-sm text-slate-500">Nothing here yet.</p>}
      <ul className="mt-2 divide-y divide-slate-100">
        {rows.map((r) => (
          <li key={r._id} className="flex items-start justify-between gap-2 py-2 text-sm">
            <div className="min-w-0">
              <p>{r.source?.kind === 'bill_void' ? 'Bill voided' : TYPE_LABEL[r.type] || r.type}</p>
              <p className="text-xs text-slate-500">{when(r.createdAt)}</p>
              {r.source?.billId ? (
                <Link to={`/inventory/bills?bill=${r.source.billId}`} className="mt-1 inline-block rounded-full bg-sky-50 px-2 py-0.5 text-xs text-sky-800">{r.source.label}</Link>
              ) : r.source?.label ? (
                <span className="mt-1 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{r.source.label}</span>
              ) : null}
            </div>
            <span className={`shrink-0 tabular-nums ${r.quantity < 0 ? 'text-slate-700' : 'text-emerald-700'}`}>{signed(r.quantity, unit)}</span>
          </li>
        ))}
      </ul>
      {cursor && (
        <button type="button" disabled={loading} onClick={() => load({ before: cursor, append: true })}
                className="mt-2 min-h-[44px] w-full rounded-lg border border-slate-300 text-sm">Load more</button>
      )}
    </div>
  );
}
```

In `client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx`: `import IngredientHistory from './IngredientHistory.jsx';` and after the Buying section's closing `</div>` (~line 252):
```jsx
      {editing && <IngredientHistory restaurantId={restaurantId} ingredientId={row._id} unit={row.unit} />}
```
`IngredientHistory` renders a `<Link>`, so the existing `ingredientDetailsSheet.test.jsx` must render inside a router. If it fails with "useHref() may be used only in the context of a <Router>", wrap its `render(...)` calls with `<MemoryRouter>` (import from `react-router-dom`) and route `/history` URLs in its `mockGet` to `Promise.resolve({ data: { rows: [], nextCursor: null } })`.

- [ ] **Step 4: Run to verify pass**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/`
Expected: PASS (all v2 sheet tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/api/stockV2.js client/src/pages/owner/inventory/v2/IngredientHistory.jsx client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx client/src/pages/owner/inventory/v2/__tests__
git commit -m "feat(inventory): stock history on the item sheet, each purchase linked to its bill (#7)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Client — PO timeline and "attach bill" on receive (#12)

**Files:**
- Create: `client/src/pages/owner/inventory/v2/purchasing/PoTimeline.jsx`
- Modify: `client/src/api/purchasingV2.js` (`getOrderTimeline`; `listOrders(rid, status, supplierId)`)
- Modify: `client/src/pages/owner/inventory/v2/purchasing/PoSheet.jsx` (render timeline for non-draft POs, above the sent/receive box ~line 513)
- Modify: `client/src/pages/owner/inventory/v2/purchasing/ReceiveSheet.jsx` (bill number/date fields when bills are on)
- Test: `client/src/pages/owner/inventory/v2/purchasing/__tests__/PoTimeline.test.jsx`, append to `client/src/pages/owner/inventory/v2/purchasing/__tests__/ReceiveSheet.test.jsx`

**Interfaces:**
- Consumes: `GET /purchasing/orders/:poId/timeline` (Task 8) → `{ events, invoiceStatus, bills }`; receive body `bill: { invoiceNumber, invoiceDate }`.
- Produces: `getOrderTimeline(rid, id)`; `PoTimeline({ rid, poId })` — it refetches on mount; PoSheet is replaced by ReceiveSheet while receiving, so the timeline remounts (and refreshes) after every receive.

- [ ] **Step 1: Write the failing tests**

Create `client/src/pages/owner/inventory/v2/purchasing/__tests__/PoTimeline.test.jsx`:
```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../../../api/purchasingV2.js', () => ({ getOrderTimeline: vi.fn() }));
import * as api from '../../../../../../api/purchasingV2.js';
import PoTimeline from '../PoTimeline.jsx';

beforeEach(() => vi.clearAllMocks());

describe('PoTimeline', () => {
  it('shows each step, receipts with damage, bills linked to the bill screen, and the bill status', async () => {
    api.getOrderTimeline.mockResolvedValue({ data: { invoiceStatus: 'partial', bills: [], events: [
      { kind: 'created', at: '2026-10-01T04:00:00Z' },
      { kind: 'sent', at: '2026-10-01T05:00:00Z', via: 'whatsapp' },
      { kind: 'confirmed', at: '2026-10-01T06:00:00Z', expectedDeliveryAt: '2026-10-03T00:00:00Z' },
      { kind: 'received', at: '2026-10-02T06:00:00Z', lines: [{ name: 'Milk', unit: 'litre', arrived: 18, damaged: 2 }] },
      { kind: 'bill', at: '2026-10-02T07:00:00Z', billId: 'b1', invoiceNumber: 'AD-77', status: 'draft', grandTotal: 1050 },
      { kind: 'payment', at: '2026-10-02T08:00:00Z', amount: 1050, mode: 'cash' },
      { kind: 'received', at: '2026-10-01T03:00:00Z', beforeTracking: true, lines: [{ name: 'Milk', unit: 'litre', arrived: 2, damaged: 0 }] },
    ] } });
    render(<MemoryRouter><PoTimeline rid="r1" poId="po1" /></MemoryRouter>);
    expect(await screen.findByText('Sent on WhatsApp')).toBeInTheDocument();
    expect(screen.getByText(/Milk: 18 litre arrived, 2 damaged/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Bill AD-77/ })).toHaveAttribute('href', '/inventory/bills?bill=b1');
    expect(screen.getByText('Partly billed')).toBeInTheDocument();
    expect(screen.getByText(/Paid ₹1,050 cash/)).toBeInTheDocument();
    expect(screen.getByText(/Received earlier: Milk: 2 litre arrived/)).toBeInTheDocument();
  });
});
```

Append to `client/src/pages/owner/inventory/v2/purchasing/__tests__/ReceiveSheet.test.jsx` (add the context mock at the top of the file, beside the existing `vi.mock` lines):
```jsx
const mockUseRestaurant = vi.fn(() => null);
vi.mock('../../../../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => mockUseRestaurant() }));

describe('ReceiveSheet — attach bill', () => {
  it('sends the bill number and date when bills are on', async () => {
    mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: { supplierBillsV2: true } });
    api.receiveOrder.mockResolvedValue({ data: { ...po, status: 'received' } });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Bill number (optional)'), { target: { value: 'AD-77' } });
    fireEvent.change(screen.getByLabelText('Bill date'), { target: { value: '2026-10-02' } });
    fireEvent.click(screen.getByRole('button', { name: /receive/i }));
    await waitFor(() => expect(api.receiveOrder).toHaveBeenCalledWith('r1', 'po1', expect.objectContaining({
      bill: { invoiceNumber: 'AD-77', invoiceDate: '2026-10-02' },
    })));
  });

  it('no bill fields and no bill key when bills are off or left blank', async () => {
    mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: {} });
    api.receiveOrder.mockResolvedValue({ data: { ...po, status: 'received' } });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    expect(screen.queryByLabelText('Bill number (optional)')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /receive/i }));
    await waitFor(() => expect(api.receiveOrder).toHaveBeenCalled());
    expect(api.receiveOrder.mock.calls[0][2].bill).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/purchasing/__tests__/PoTimeline.test.jsx src/pages/owner/inventory/v2/purchasing/__tests__/ReceiveSheet.test.jsx`
Expected: FAIL — PoTimeline missing; no bill fields.

- [ ] **Step 3: Implement**

In `client/src/api/purchasingV2.js`:
```js
export const listOrders = (rid, status, supplierId) => axios.get(`${base(rid)}/orders`, { params: { status, ...(supplierId ? { supplierId } : {}) } });
export const getOrderTimeline = (rid, id) => axios.get(`${base(rid)}/orders/${id}/timeline`);
```
(replace the existing `listOrders`; keep its existing `params` keys — check its current body and only add `supplierId`.)

Create `client/src/pages/owner/inventory/v2/purchasing/PoTimeline.jsx`:
```jsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getOrderTimeline } from '../../../../../api/purchasingV2.js';
import { fmt } from '../format.js';

const VIA = { whatsapp: 'WhatsApp', email: 'email', manual: 'hand' };
const BILLED = { none: 'Not billed yet', partial: 'Partly billed', invoiced: 'Fully billed' };
const BILL_STATUS = { draft: 'draft', review: 'to review', posted: 'posted', voided: 'voided', failed: 'could not read', extracting: 'reading' };
const when = (d) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function describe(e) {
  switch (e.kind) {
    case 'created': return 'Order created';
    case 'sent': return e.via ? `Sent on ${VIA[e.via] || e.via}` : 'Sent';
    case 'confirmed': return e.expectedDeliveryAt ? `Supplier confirmed, due ${new Date(e.expectedDeliveryAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : 'Supplier confirmed';
    case 'received': {
      const what = e.lines.map((l) => `${l.name}: ${fmt(l.arrived)} ${l.unit} arrived${l.damaged ? `, ${fmt(l.damaged)} damaged` : ''}`).join(' · ') || 'Delivery received';
      return e.beforeTracking ? `Received earlier: ${what}` : what;
    }
    case 'payment': return `Paid ${rupees(e.amount)} ${e.mode || ''}`.trim();
    default: return '';
  }
}

/** What happened to a purchase order, in order (spec §5.5 #12). */
export default function PoTimeline({ rid, poId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    getOrderTimeline(rid, poId)
      .then(({ data: d }) => { if (alive) { setData(d); setError(''); } })
      .catch(() => { if (alive) setError('Could not load the order history'); });
    return () => { alive = false; };
  }, [rid, poId]);

  if (error) return <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>;
  if (!data) return null;
  return (
    <div className="mt-4 rounded-lg border border-slate-200 p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Timeline</p>
        <span className="text-xs text-slate-600">{BILLED[data.invoiceStatus]}</span>
      </div>
      <ol className="mt-2 space-y-2">
        {data.events.map((e, i) => (
          <li key={`${e.kind}-${i}`} className="text-sm">
            <p className="text-xs text-slate-500">{when(e.at)}</p>
            {e.kind === 'bill' ? (
              <Link to={`/inventory/bills?bill=${e.billId}`} className="text-sky-700 underline">
                Bill {e.invoiceNumber || '(no number)'} · {rupees(e.grandTotal)} · {BILL_STATUS[e.status] || e.status}
              </Link>
            ) : <p>{describe(e)}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}
```

In `PoSheet.jsx`: `import PoTimeline from './PoTimeline.jsx';` and render, for `!isDraft`, just above the `{isSentLike && (` box:
```jsx
      {!isDraft && <PoTimeline rid={rid} poId={localPo._id} />}
```
PoSheet now renders a `<Link>` through PoTimeline: wrap renders in the existing PoSheet/OrderSuppliesV2 tests in `MemoryRouter` where they are not already, and add `getOrderTimeline: vi.fn().mockResolvedValue({ data: { events: [], invoiceStatus: 'none', bills: [] } })` to their `purchasingV2.js` mocks.

In `ReceiveSheet.jsx`: `import { useRestaurant } from '../../../../../context/RestaurantContext.jsx';`, then
```jsx
  const restaurant = useRestaurant();
  const billsOn = restaurant?.flags?.supplierBillsV2 === true;
  const [billNo, setBillNo] = useState('');
  const [billDate, setBillDate] = useState('');
```
before the existing `if (paidCash) body.paymentMode = 'cash';` line add:
```jsx
    if (billsOn && (billNo.trim() || billDate)) body.bill = { invoiceNumber: billNo.trim(), invoiceDate: billDate || null };
```
and above the "Paid in cash now" checkbox:
```jsx
      {billsOn && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="text-xs">Bill number (optional)
            <input aria-label="Bill number (optional)" value={billNo} onChange={(e) => setBillNo(e.target.value)} className="mt-1 w-full rounded border px-2 py-2 text-sm" />
          </label>
          <label className="text-xs">Bill date
            <input aria-label="Bill date" type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} className="mt-1 w-full rounded border px-2 py-2 text-sm" />
          </label>
          <p className="col-span-2 text-xs text-slate-500">Creates a draft bill for this delivery. Open it from the timeline to add GST and a photo.</p>
        </div>
      )}
```
Test (a) expects `invoiceDate: '2026-10-02'` — matches `billDate || null`.

- [ ] **Step 4: Run to verify pass**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/purchasing/__tests__/`
Expected: PASS (all purchasing tests, old and new).

- [ ] **Step 5: Commit**

```bash
git add client/src/api/purchasingV2.js client/src/pages/owner/inventory/v2/purchasing
git commit -m "feat(inventory): purchase order timeline and attach-bill on receive (#12)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
# Part C — Bill upload and reading (#6)

### Task 13: Pack parser (pure)

**Files:**
- Create: `server/src/services/v2/packParse.js`
- Test: `server/src/services/v2/packParse.test.js`

**Interfaces:**
- Produces: `parsePack(text: string) → { qty: number, unit: 'kg'|'litre'|'piece' } | null` — total stock in ONE billed unit, in the family base unit; `unitFamily(unit: string) → { base: 'kg'|'litre'|'piece', factor: number } | null`; `toIngredientUnit(qty, baseUnit, ingredientUnit) → number | null` (null when the families differ); `hasMultiplier(text) → boolean` (an explicit `x N` / `N x` / `pack of N`).

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/packParse.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePack, unitFamily, toIngredientUnit, hasMultiplier } from './packParse.js';

test('pack text → stock in one billed unit', () => {
  const cases = [
    ['Amul Taaza Toned Milk 1L x 12', { qty: 12, unit: 'litre' }],
    ['Amul Taaza 1 L × 12', { qty: 12, unit: 'litre' }],
    ['12 x 1L Milk', { qty: 12, unit: 'litre' }],
    ['Onion 5 kg', { qty: 5, unit: 'kg' }],
    ['Onion 5kg Bag', { qty: 5, unit: 'kg' }],
    ['Paneer 200g (Pack of 2)', { qty: 0.4, unit: 'kg' }],
    ['Coca Cola 750ml x 24', { qty: 18, unit: 'litre' }],
    ['Amul Butter 500 g', { qty: 0.5, unit: 'kg' }],
    ['Eggs 30 pcs', { qty: 30, unit: 'piece' }],
    ['Sunflower Oil 1.5 Ltr', { qty: 1.5, unit: 'litre' }],
    ['Fortune Oil 15 Litres Tin', { qty: 15, unit: 'litre' }],
  ];
  for (const [text, want] of cases) assert.deepEqual(parsePack(text), want, text);
});

test('no pack, or words that only look like units, give null', () => {
  for (const text of ['Tomato', 'Gold Coin Atta', 'Item 2 Gold', 'Delivery charges', '', null, 'Rs 10 off']) {
    assert.equal(parsePack(text), null, String(text));
  }
});

test('unit families and conversion into the ingredient unit', () => {
  assert.deepEqual(unitFamily('KGS'), { base: 'kg', factor: 1 });
  assert.deepEqual(unitFamily('gm'), { base: 'kg', factor: 0.001 });
  assert.deepEqual(unitFamily('ML'), { base: 'litre', factor: 0.001 });
  assert.deepEqual(unitFamily('Nos'), { base: 'piece', factor: 1 });
  assert.equal(unitFamily('crate'), null);
  assert.equal(toIngredientUnit(0.4, 'kg', 'g'), 400);
  assert.equal(toIngredientUnit(12, 'litre', 'litre'), 12);
  assert.equal(toIngredientUnit(18, 'litre', 'ml'), 18000);
  assert.equal(toIngredientUnit(5, 'kg', 'litre'), null);
});

test('explicit multipliers are recognised; a bare count is not one', () => {
  for (const t of ['Coke 750ml x 24', '12 x 1L', 'Paneer 200g (Pack of 2)', 'Eggs 6 × 5']) assert.equal(hasMultiplier(t), true, t);
  for (const t of ['Eggs 30 pcs', 'Onion 5 kg', 'Tomato']) assert.equal(hasMultiplier(t), false, t);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/services/v2/packParse.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `server/src/services/v2/packParse.js`:
```js
/**
 * Pack text on a bill line → how much stock ONE billed unit holds (spec §7
 * step 4). Pure. "1L x 12" → 12 litre; "200g (Pack of 2)" → 0.4 kg.
 * Returns null rather than guessing; the caller then asks a person.
 */

const FAMILY = {
  kg: ['kg', 1], kgs: ['kg', 1], kilo: ['kg', 1], kilogram: ['kg', 1], kilograms: ['kg', 1],
  g: ['kg', 0.001], gm: ['kg', 0.001], gms: ['kg', 0.001], gr: ['kg', 0.001], gram: ['kg', 0.001], grams: ['kg', 0.001],
  l: ['litre', 1], lt: ['litre', 1], ltr: ['litre', 1], ltrs: ['litre', 1], litre: ['litre', 1], litres: ['litre', 1], liter: ['litre', 1], liters: ['litre', 1],
  ml: ['litre', 0.001], millilitre: ['litre', 0.001], milliliter: ['litre', 0.001],
  pc: ['piece', 1], pcs: ['piece', 1], piece: ['piece', 1], pieces: ['piece', 1], nos: ['piece', 1], no: ['piece', 1],
};

export function unitFamily(unit) {
  const f = FAMILY[String(unit ?? '').trim().toLowerCase().replace(/\.$/, '')];
  return f ? { base: f[0], factor: f[1] } : null;
}

const r6 = (n) => Math.round((Number(n) + Number.EPSILON) * 1e6) / 1e6;

export function toIngredientUnit(qty, baseUnit, ingredientUnit) {
  const target = unitFamily(ingredientUnit);
  if (!target || target.base !== baseUnit) return null;
  return r6(qty / target.factor);
}

// Longest alternatives first so "ltrs" is not read as "l" + "trs".
const UNIT_RE = '(kilograms|kilogram|kilo|kgs|kg|grams|gram|gms|gm|gr|g|millilitre|milliliter|ml|litres|liters|litre|liter|ltrs|ltr|lt|l|pieces|piece|pcs|pc|nos)';
const SIZE = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${UNIT_RE}(?![a-z])`, 'i');

export function hasMultiplier(text) {
  const s = String(text ?? '').toLowerCase().replace(/×/g, 'x');
  return /\d\s*[a-z]*\s*[x*]\s*\d/.test(s) || /pack\s*of\s*\d/.test(s);
}

export function parsePack(text) {
  const s = String(text ?? '').toLowerCase().replace(/×/g, 'x');
  const m = SIZE.exec(s);
  if (!m) return null;
  const fam = unitFamily(m[2]);
  if (!fam) return null;
  let count = 1;
  const after = s.slice(m.index + m[0].length);
  const before = s.slice(0, m.index);
  const mulAfter = /^\s*[x*]\s*(\d+)(?!\s*(?:g|kg|ml|l)\b)/.exec(after);
  const mulBefore = /(\d+)\s*[x*]\s*$/.exec(before);
  const packOf = /pack\s*of\s*(\d+)/.exec(s);
  if (mulAfter) count = Number(mulAfter[1]);
  else if (mulBefore) count = Number(mulBefore[1]);
  else if (packOf) count = Number(packOf[1]);
  return { qty: r6(Number(m[1]) * fam.factor * count), unit: fam.base };
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/services/v2/packParse.test.js`
Expected: PASS. If a listed case fails, fix the regex — never delete the case.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/packParse.js server/src/services/v2/packParse.test.js
git commit -m "feat(inventory): read pack sizes like 1L x 12 and 200g (Pack of 2) from bill lines

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 14: Line matcher (pure)

**Files:**
- Create: `server/src/services/v2/invoiceMatch.js`
- Test: `server/src/services/v2/invoiceMatch.test.js`

**Interfaces:**
- Consumes: `normaliseAlias(s)` (SupplierItem.js — lower-case, single spaces, trimmed).
- Produces: `nameTokens(s) → string[]`; `matchLine(description, { aliases: [{ alias, ingredientId, supplierItemId }], ingredients: [{ _id, name }] }) → { status: 'matched'|'suggested'|'unmatched', ingredientId: string|null, supplierItemId: string|null, confidence: number|null, by: 'alias'|'name'|null }`.
- Rules: (1) normalised description equals a learned alias → matched by `alias`, confidence 1. (2) Otherwise score each ingredient by containment = share of the ingredient's name tokens found in the description's tokens. The best ingredient (ties: more name tokens wins; still tied → no winner) with containment 1 is **matched** by `name` when the name has ≥2 tokens or the description has no other tokens; otherwise **suggested** (confidence 0.9) — "Coconut Milk" must never auto-match "Milk". Best containment ≥ 0.5 → suggested (confidence = containment). Else unmatched.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/invoiceMatch.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchLine, nameTokens } from './invoiceMatch.js';

const ING = [
  { _id: 'milk', name: 'Milk' },
  { _id: 'toned', name: 'Toned Milk' },
  { _id: 'powder', name: 'Milk Powder' },
  { _id: 'onion', name: 'Onion' },
  { _id: 'tomato', name: 'Tomato' },
  { _id: 'paneer', name: 'Paneer' },
  { _id: 'oil', name: 'Sunflower Oil' },
];

test('tokens drop sizes, filler words and plurals', () => {
  assert.deepEqual(nameTokens('Fresh Tomatoes 1 kg (Pack of 2)'), ['tomato']);
  assert.deepEqual(nameTokens('Onions - Nashik 5kg'), ['onion', 'nashik']);
  assert.deepEqual(nameTokens('Amul Taaza Toned Milk 1L x 12'), ['amul', 'taaza', 'toned', 'milk']);
});

test('a learned alias wins outright', () => {
  const aliases = [{ alias: 'amul taaza 1l x 12', ingredientId: 'milk', supplierItemId: 'si1' }];
  assert.deepEqual(matchLine('Amul  Taaza 1L x 12 ', { aliases, ingredients: ING }),
    { status: 'matched', ingredientId: 'milk', supplierItemId: 'si1', confidence: 1, by: 'alias' });
});

test('name containment: matched when unambiguous, suggested when the bill says much more', () => {
  const m = (d) => matchLine(d, { aliases: [], ingredients: ING });
  assert.deepEqual([m('Onion 5 kg').status, m('Onion 5 kg').ingredientId, m('Onion 5 kg').by], ['matched', 'onion', 'name']);
  // A one-word ingredient plus any other word is only a suggestion ("Coconut Milk" ≠ "Milk").
  assert.deepEqual([m('Onions Nashik').status, m('Onions Nashik').ingredientId], ['suggested', 'onion']);
  assert.deepEqual([m('Coconut Milk 400ml').status, m('Coconut Milk 400ml').ingredientId], ['suggested', 'milk']);
  assert.deepEqual([m('Fresh Tomatoes 1kg').status, m('Fresh Tomatoes 1kg').ingredientId], ['matched', 'tomato']);
  // "Toned Milk" (2 tokens) beats "Milk" (1 token) — more of the name matched.
  assert.deepEqual([m('Amul Taaza Toned Milk 1L').status, m('Amul Taaza Toned Milk 1L').ingredientId], ['matched', 'toned']);
  // Only "Milk" fully contained, but the bill says a lot more → ask.
  assert.deepEqual([m('Amul Gold Full Cream Milk').status, m('Amul Gold Full Cream Milk').ingredientId, m('Amul Gold Full Cream Milk').confidence], ['suggested', 'milk', 0.9]);
  // Half of a two-token name → suggested at 0.5.
  assert.deepEqual([m('Sunflower Seeds').status, m('Sunflower Seeds').ingredientId, m('Sunflower Seeds').confidence], ['suggested', 'oil', 0.5]);
  assert.deepEqual(m('Delivery charges'), { status: 'unmatched', ingredientId: null, supplierItemId: null, confidence: null, by: null });
});

test('a true tie is never matched', () => {
  const r = matchLine('Paneer', { aliases: [], ingredients: [{ _id: 'a', name: 'Paneer' }, { _id: 'b', name: 'paneer' }] });
  assert.equal(r.status, 'suggested');
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/services/v2/invoiceMatch.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `server/src/services/v2/invoiceMatch.js`:
```js
import { normaliseAlias } from '../../models/v2/SupplierItem.js';

/**
 * Bill line → ingredient (spec §7 step 5; deviation: containment, not token-set
 * ratio — see the plan). Pure. Exact learned alias first; then how much of an
 * ingredient's name the bill line contains. A person confirms anything short of
 * an unambiguous match, and confirming teaches the alias for next time.
 */

const FILLER = new Set(['fresh', 'pack', 'of', 'the', 'and', 'with', 'premium', 'loose', 'grade', 'quality', 'pouch',
  'packet', 'pkt', 'bag', 'box', 'tin', 'jar', 'bottle', 'x', 'pc', 'pcs', 'nos', 'kg', 'g', 'gm', 'l', 'ltr', 'ml']);

function singular(w) {
  if (w.length > 4 && w.endsWith('oes')) return w.slice(0, -2);   // tomatoes → tomato
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function nameTokens(s) {
  const words = String(s ?? '').toLowerCase()
    .replace(/(\d)([a-z])/g, '$1 $2')          // 5kg → 5 kg
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && !/\d/.test(w) && !FILLER.has(w))
    .map(singular);
  return [...new Set(words)];
}

const NONE = { status: 'unmatched', ingredientId: null, supplierItemId: null, confidence: null, by: null };

export function matchLine(description, { aliases = [], ingredients = [] } = {}) {
  const alias = normaliseAlias(description);
  if (alias) {
    const hit = aliases.find((a) => a.alias === alias);
    if (hit) return { status: 'matched', ingredientId: String(hit.ingredientId), supplierItemId: hit.supplierItemId ? String(hit.supplierItemId) : null, confidence: 1, by: 'alias' };
  }
  const desc = new Set(nameTokens(description));
  if (!desc.size) return NONE;

  const scored = ingredients.map((ing) => {
    const t = nameTokens(ing.name);
    const found = t.filter((w) => desc.has(w)).length;
    return { id: String(ing._id), size: t.length, score: t.length ? found / t.length : 0 };
  }).filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || b.size - a.size);

  const best = scored[0];
  if (!best) return NONE;
  const tied = scored.length > 1 && scored[1].score === best.score && scored[1].size === best.size;
  if (best.score === 1 && !tied && (best.size >= 2 || desc.size === best.size)) {
    return { status: 'matched', ingredientId: best.id, supplierItemId: null, confidence: 1, by: 'name' };
  }
  if (best.score === 1) return { status: 'suggested', ingredientId: best.id, supplierItemId: null, confidence: 0.9, by: 'name' };
  if (best.score >= 0.5) return { status: 'suggested', ingredientId: best.id, supplierItemId: null, confidence: Math.round(best.score * 100) / 100, by: 'name' };
  return NONE;
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/services/v2/invoiceMatch.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/invoiceMatch.js server/src/services/v2/invoiceMatch.test.js
git commit -m "feat(inventory): match bill lines to ingredients by learned alias, then by name

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 15: Bill extractor — the Claude call

**Files:**
- Create: `server/src/services/v2/invoiceExtract.js`
- Modify: `server/src/services/claudeClient.js` (add `AI_MODELS.vision`)
- Modify: `server/src/services/v2/billDeps.js` (add `extract`)
- Test: `server/src/services/v2/invoiceExtract.test.js`

**Interfaces:**
- Consumes: default `client` + `AI_MODELS` from `services/claudeClient.js` (`@anthropic-ai/sdk` 0.74).
- Produces: `BILL_SCHEMA`, `SYSTEM_PROMPT`, `buildRequest(files: [{ contentType, data: Buffer }]) → params`, `parseResponse(message) → { ok: true, bill: RawBill, model, usage } | { ok: false, error: ErrorCode, model?, usage? }`, `classifyError(err) → ErrorCode`, `extractBill(files, { create? }) → Promise<same as parseResponse>`. `ErrorCode` ∈ `refused | incomplete | unreadable | bad_output | timeout | rate_limited | provider_unavailable | bad_request | not_configured | provider_error`. `RawBill` = the schema below. `billDeps.extract(files)`.
- Request shape (decided, see Deviations): `client.beta.messages.create({ model: AI_MODELS.vision, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: { effort: 'medium', format: { type: 'json_schema', schema: BILL_SCHEMA } }, system: SYSTEM_PROMPT, messages: [...] }, { timeout: 150_000, maxRetries: 1 })` — a 30-line bill at medium effort can exceed 60 s; the client polls for 5 minutes. With no API key configured, `extractBill` returns `not_configured` without calling (the SDK's missing-key error is a plain `Error`). Nullable schema fields use `anyOf: [{ type }, { type: 'null' }]`. Each line has `kind: 'goods'|'fee'|'discount'|'roundoff'` instead of a boolean, so discounts and round-off rows can be handled rather than added to the total. No `tool_choice` (400 on current models), no `thinking` override (Opus 5.5 always thinks adaptively; effort is the control). `fallbacks: 'default'` lets the API retry a safety refusal on a fallback model.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/invoiceExtract.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { buildRequest, parseResponse, classifyError, extractBill, BILL_SCHEMA } from './invoiceExtract.js';

const rawBill = {
  vendor: 'hyperpure', supplierName: 'Zomato Hyperpure Private Limited', supplierGstin: '27AAACZ1234A1Z5', buyerGstin: null,
  invoiceNumber: 'HP/24/991', invoiceDate: '2026-10-01', legible: true,
  lines: [{ description: 'Amul Taaza 1L x 12', hsn: '0401', qty: 2, unit: 'crate', mrp: 720, rate: 600, discount: null, taxable: 1200, gstRate: 5, cgst: 30, sgst: 30, igst: null, cess: null, total: 1260, kind: 'goods' }],
  totals: { taxable: 1200, cgst: 30, sgst: 30, igst: null, cess: null, roundOff: null, grandTotal: 1260 },
  notes: [],
};
const message = (over = {}) => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 1500, output_tokens: 800 },
  content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(rawBill) }], ...over });

test('request: images as base64 image blocks, PDFs as document blocks, structured output, no forced tool', () => {
  const p = buildRequest([
    { contentType: 'image/jpeg', data: Buffer.from('jpg') },
    { contentType: 'application/pdf', data: Buffer.from('%PDF') },
  ]);
  const [img, pdf, text] = p.messages[0].content;
  assert.deepEqual(img, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from('jpg').toString('base64') } });
  assert.deepEqual(pdf, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: Buffer.from('%PDF').toString('base64') } });
  assert.equal(text.type, 'text');
  assert.deepEqual(p.output_config.format, { type: 'json_schema', schema: BILL_SCHEMA });
  assert.equal(p.tool_choice, undefined);
  assert.equal(p.tools, undefined);
  assert.equal(p.max_tokens, 16000);
  assert.ok(p.system.includes('Hyperpure'));
});

test('schema is strict: every object closes additionalProperties and requires all its keys', () => {
  const walk = (s) => {
    if (s.anyOf) assert.ok(s.anyOf.some((x) => x.type === 'null'), 'nullable via anyOf');
    if (s.type === 'object') {
      assert.equal(s.additionalProperties, false);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
      Object.values(s.properties).forEach(walk);
    }
    if (s.items) walk(s.items);
  };
  walk(BILL_SCHEMA);
});

test('parse: good JSON, refusal, truncation, unreadable, garbage', () => {
  const ok = parseResponse(message());
  assert.equal(ok.ok, true);
  assert.equal(ok.bill.invoiceNumber, 'HP/24/991');
  assert.deepEqual(ok.usage, { inputTokens: 1500, outputTokens: 800 });
  assert.equal(parseResponse(message({ stop_reason: 'refusal' })).error, 'refused');
  assert.equal(parseResponse(message({ stop_reason: 'max_tokens' })).error, 'incomplete');
  assert.equal(parseResponse(message({ content: [{ type: 'text', text: JSON.stringify({ ...rawBill, legible: false }) }] })).error, 'unreadable');
  assert.equal(parseResponse(message({ content: [{ type: 'text', text: '{not json' }] })).error, 'bad_output');
  assert.equal(parseResponse(message({ content: [{ type: 'text', text: '{"lines": "nope"}' }] })).error, 'bad_output');
});

test('errors are classified, most specific first', () => {
  assert.equal(classifyError(new Anthropic.APIConnectionTimeoutError()), 'timeout');
  assert.equal(classifyError(new Anthropic.APIConnectionError({ message: 'x' })), 'provider_unavailable');
  assert.equal(classifyError(new Anthropic.RateLimitError(429, {}, 'slow', new Headers())), 'rate_limited');
  assert.equal(classifyError(new Anthropic.InternalServerError(500, {}, 'oops', new Headers())), 'provider_unavailable');
  assert.equal(classifyError(new Anthropic.BadRequestError(400, {}, 'bad', new Headers())), 'bad_request');
  assert.equal(classifyError(new Anthropic.AuthenticationError(401, {}, 'key', new Headers())), 'not_configured');
  assert.equal(classifyError(new Error('?')), 'provider_error');
});

test('extractBill never throws', async () => {
  const files = [{ contentType: 'image/png', data: Buffer.from('p') }];
  const good = await extractBill(files, { create: async (params, opts) => { assert.deepEqual(opts, { timeout: 150_000, maxRetries: 1 }); return message(); } });
  assert.equal(good.ok, true);
  const bad = await extractBill(files, { create: async () => { throw new Anthropic.RateLimitError(429, {}, 'slow', new Headers()); } });
  assert.deepEqual(bad, { ok: false, error: 'rate_limited' });
  // The default caller refuses up front when no key is configured.
  const saved = [process.env.CLAUDE_API_KEY, process.env.ANTHROPIC_API_KEY];
  delete process.env.CLAUDE_API_KEY; delete process.env.ANTHROPIC_API_KEY;
  assert.deepEqual(await extractBill(files), { ok: false, error: 'not_configured' });
  if (saved[0] !== undefined) process.env.CLAUDE_API_KEY = saved[0];
  if (saved[1] !== undefined) process.env.ANTHROPIC_API_KEY = saved[1];
});
```
If an SDK error constructor signature differs in 0.74, read `node_modules/@anthropic-ai/sdk/core/error.d.ts` (or `error.d.ts`) and construct the error the way its type says — do not loosen `classifyError`.

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/services/v2/invoiceExtract.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

In `server/src/services/claudeClient.js` add to `AI_MODELS`:
```js
  /** Vision transcription of supplier bills — wrong reads become wrong stock, so the strongest default. */
  vision: process.env.CLAUDE_MODEL_VISION || 'claude-opus-5-5',
```

Create `server/src/services/v2/invoiceExtract.js`:
```js
import Anthropic from '@anthropic-ai/sdk';
import client, { AI_MODELS } from '../claudeClient.js';

/**
 * One supplier bill (1–5 photos/PDF pages) → structured JSON (spec §7 step 3).
 * No database here. Structured outputs (output_config.format) instead of a
 * forced tool: forced tool_choice is rejected by current Claude models.
 */

const str = { anyOf: [{ type: 'string' }, { type: 'null' }] };
const num = { anyOf: [{ type: 'number' }, { type: 'null' }] };

const LINE = {
  type: 'object',
  additionalProperties: false,
  properties: {
    description: { type: 'string' }, hsn: str, qty: num, unit: str, mrp: num, rate: num, discount: num,
    taxable: num, gstRate: num, cgst: num, sgst: num, igst: num, cess: num, total: num,
    kind: { type: 'string', enum: ['goods', 'fee', 'discount', 'roundoff'] },
  },
  required: ['description', 'hsn', 'qty', 'unit', 'mrp', 'rate', 'discount', 'taxable', 'gstRate', 'cgst', 'sgst', 'igst', 'cess', 'total', 'kind'],
};

export const BILL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    vendor: { type: 'string', enum: ['hyperpure', 'blinkit', 'zepto', 'other'] },
    supplierName: str, supplierGstin: str, buyerGstin: str,
    invoiceNumber: str, invoiceDate: str,
    legible: { type: 'boolean' },
    lines: { type: 'array', items: LINE },
    totals: {
      type: 'object',
      additionalProperties: false,
      properties: { taxable: num, cgst: num, sgst: num, igst: num, cess: num, roundOff: num, grandTotal: num },
      required: ['taxable', 'cgst', 'sgst', 'igst', 'cess', 'roundOff', 'grandTotal'],
    },
    notes: { type: 'array', items: { type: 'string' } },
  },
  required: ['vendor', 'supplierName', 'supplierGstin', 'buyerGstin', 'invoiceNumber', 'invoiceDate', 'legible', 'lines', 'totals', 'notes'],
};

export const SYSTEM_PROMPT = `You transcribe Indian supplier bills (tax invoices) for a restaurant's stock records. A person reviews every bill before it changes stock, so accuracy matters more than completeness: copy what is printed and use null for anything absent or unreadable — never estimate a number.

Fields:
- supplierName / supplierGstin: the seller. buyerGstin: the GSTIN of the buyer / "bill to" party, if printed.
- invoiceNumber exactly as printed. invoiceDate as YYYY-MM-DD; Indian bills write dates day first (05/10/2026 is 5 October 2026).
- lines: one entry per item row, in printed order. description: the item text as printed, including any pack size ("Amul Taaza Toned Milk 1 L x 12"). qty: the billed quantity. unit: the billed unit as printed (kg, pcs, crate, pkt…). rate: price per billed unit before tax. If only an amount is printed, leave rate null and fill taxable. discount: rupee discount on the line. gstRate: the total GST percent (CGST% + SGST%, or IGST%). cgst/sgst/igst/cess: rupee amounts. total: the line amount including tax, if printed. Numbers only: no currency symbols, no thousands separators.
- kind: "goods" for items; "fee" for delivery, handling, packaging or platform fees and tips; "discount" for a separate discount or coupon row (give its amount as a positive number in taxable); "roundoff" for a round-off row. A discount printed inside an item row goes in that row's discount field instead.
- totals: as printed at the bottom of the bill.
- legible: false if this is not a bill, or most item rows cannot be read.
- notes: short notes a reviewer needs (for example "page 2 is cut off", or the other invoice numbers when one document holds several invoices — then transcribe the items of all of them).

Known layouts:
- vendor "hyperpure": seller Zomato Hyperpure Private Limited ("Hyperpure by Zomato"). Item rows usually carry HSN, quantity, unit price, taxable value and GST split.
- vendor "blinkit": seller shown with Blinkit / Blink Commerce Private Limited, or a marketplace seller on a Blinkit invoice. Item descriptions carry the pack size; quantity counts packs.
- vendor "zepto": seller shown with Zepto, Kiranakart Technologies or a marketplace seller on a Zepto invoice. Item descriptions carry the pack size; quantity counts packs.
- otherwise vendor "other" — including handwritten local bills (no GSTIN, no tax: leave the tax fields null).`;

function block(f) {
  const data = Buffer.from(f.data).toString('base64');
  if (f.contentType === 'application/pdf') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } };
  return { type: 'image', source: { type: 'base64', media_type: f.contentType, data } };
}

export function buildRequest(files) {
  return {
    model: AI_MODELS.vision,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: BILL_SCHEMA } },
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: [...files.map(block), { type: 'text', text: 'Transcribe this supplier bill.' }] }],
  };
}

export function parseResponse(message) {
  const model = message?.model;
  const usage = { inputTokens: message?.usage?.input_tokens ?? null, outputTokens: message?.usage?.output_tokens ?? null };
  if (message?.stop_reason === 'refusal') return { ok: false, error: 'refused', model, usage };
  if (message?.stop_reason === 'max_tokens') return { ok: false, error: 'incomplete', model, usage };
  const text = (message?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  let bill;
  try { bill = JSON.parse(text); } catch { return { ok: false, error: 'bad_output', model, usage }; }
  if (!bill || typeof bill !== 'object' || !Array.isArray(bill.lines)) return { ok: false, error: 'bad_output', model, usage };
  if (bill.legible === false) return { ok: false, error: 'unreadable', model, usage };
  return { ok: true, bill, model, usage };
}

export function classifyError(err) {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return 'timeout';
  if (err instanceof Anthropic.APIConnectionError) return 'provider_unavailable';
  if (err instanceof Anthropic.RateLimitError) return 'rate_limited';
  if (err instanceof Anthropic.InternalServerError) return 'provider_unavailable';
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return 'not_configured';
  if (err instanceof Anthropic.BadRequestError) return 'bad_request';
  return 'provider_error';
}

const defaultCreate = (params, opts) => client.beta.messages.create(params, opts);

/** Never throws: every failure is an { ok: false, error } the runner can show. */
export async function extractBill(files, { create = defaultCreate } = {}) {
  // The SDK reports a missing key as a plain Error; say what is wrong instead of "try again".
  if (create === defaultCreate && !process.env.CLAUDE_API_KEY && !process.env.ANTHROPIC_API_KEY) {
    return { ok: false, error: 'not_configured' };
  }
  try {
    const message = await create(buildRequest(files), { timeout: 150_000, maxRetries: 1 });
    return parseResponse(message);
  } catch (err) {
    return { ok: false, error: classifyError(err) };
  }
}
```

In `server/src/services/v2/billDeps.js` add `import { extractBill } from './invoiceExtract.js';` and the property:
```js
  extract: (files) => extractBill(files),
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/services/v2/invoiceExtract.test.js src/controllers/v2/billFiles.controller.test.js`
Expected: PASS. (No network: every test injects `create`.)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/invoiceExtract.js server/src/services/v2/invoiceExtract.test.js server/src/services/claudeClient.js server/src/services/v2/billDeps.js
git commit -m "feat(inventory): read a supplier bill with Claude vision into structured JSON

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 16: Normalise an extraction into a draft bill (pure)

**Files:**
- Create: `server/src/services/v2/normaliseExtraction.js`
- Test: `server/src/services/v2/normaliseExtraction.test.js`

**Interfaces:**
- Consumes: `parsePack`, `unitFamily`, `toIngredientUnit` (Task 13); `matchLine` (Task 14); `normaliseAlias` (SupplierItem.js); `resolveTaxMode`, `normaliseGstin`, `isValidGstin` (purchaseTax.js); `GST_RATES`.
- Produces: `normaliseExtraction(raw: RawBill, ctx) → { supplierId, supplierNameRaw, supplierGstinRaw, vendorPreset, invoiceNumber, invoiceDate, taxMode, billedGrandTotal, lines: InputLine[], warnings: string[] }`. `ctx` = `{ suppliers: [{ _id, name, gstin, stateCode }], supplierItems: [{ _id, supplierId, ingredientId, aliases, supplierItemName, packSize }], ingredients: [{ _id, name, unit }], restaurant: { gstin, stateCode }, currentSupplierId?: string|null, now?: Date }`. Lines are ready for `buildBill` (Task 3) — 3-decimal quantities, 2-decimal money, allowed GST rates or null.
- Also exported for Task 17: `packSizeFor({ unit, description }, ingredient, { memory?, byAlias? }) → { packSize, warning: string|null }`.
- Pack size order per matched line: (1) matched by learned alias and the SupplierItem has a `packSize` → that; (2) billed unit is a weight/volume → 1 billed unit in the ingredient's unit; (3) billed unit is a count, the ingredient is counted in pieces, and the text has no explicit multiplier → 1 ("Eggs 30 pcs" × 30 is 30 eggs, not 900); (4) `parsePack(description)` in the ingredient's unit (warn if memory disagrees); (5) memory `packSize` with a warning; (6) else 1 with warning `check how much stock one <unit> is`.
- Line kinds: `roundoff` rows are dropped (buildBill computes its own round-off); `discount` rows become an ignored zero line plus a warning to put the discount on the item it belongs to; `fee` rows become an ignored line, quantity 1, price from taxable/rate/total; `goods` rows with a negative quantity or price are set to 0 with a warning, and a discount larger than the line is capped with a warning — so `buildBill` never throws on a reading.
- Supplier name match: every token of the saved supplier's name must appear in the printed name (company suffixes dropped), and exactly one supplier may match — "Ram" never matches "Ramesh Traders".

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/normaliseExtraction.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseExtraction } from './normaliseExtraction.js';
import { buildBill } from './billCompute.js';

const SUP = { _id: 's1', name: 'Hyperpure', gstin: '27AAACZ1234A1Z5' };
const ctx = (over = {}) => ({
  suppliers: [SUP, { _id: 's2', name: 'Ram Traders' }],
  supplierItems: [{ _id: 'si1', supplierId: 's1', ingredientId: 'milk', aliases: ['amul taaza 1l x 12'], supplierItemName: 'Amul Taaza 1L x 12', packSize: 12 }],
  ingredients: [{ _id: 'milk', name: 'Milk', unit: 'litre' }, { _id: 'onion', name: 'Onion', unit: 'kg' }, { _id: 'paneer', name: 'Paneer', unit: 'g' }, { _id: 'egg', name: 'Egg', unit: 'piece' }],
  restaurant: { gstin: '27AAACR5055K1Z7' },
  now: new Date('2026-10-05T00:00:00Z'),
  ...over,
});
const line = (o) => ({ description: '', hsn: null, qty: 1, unit: null, mrp: null, rate: null, discount: null, taxable: null, gstRate: null, cgst: null, sgst: null, igst: null, cess: null, total: null, kind: 'goods', ...o });
const bill = (o) => ({ vendor: 'hyperpure', supplierName: 'Zomato Hyperpure Pvt Ltd', supplierGstin: '27aaacz1234a1z5', buyerGstin: null, invoiceNumber: ' HP-1 ', invoiceDate: '2026-10-01', legible: true, lines: [], totals: { grandTotal: null }, notes: [], ...o });

test('supplier by GSTIN, preset, number, date, tax split', () => {
  const r = normaliseExtraction(bill({ totals: { grandTotal: 1260 } }), ctx());
  assert.deepEqual([r.supplierId, r.vendorPreset, r.invoiceNumber, r.invoiceDate.toISOString().slice(0, 10), r.taxMode, r.billedGrandTotal],
    ['s1', 'hyperpure', 'HP-1', '2026-10-01', 'intra', 1260]);
  assert.deepEqual(r.warnings, []);
});

test('supplier by name when there is no GSTIN; unknown supplier asks; a chosen supplier wins', () => {
  assert.equal(normaliseExtraction(bill({ supplierGstin: null, supplierName: 'RAM TRADERS' }), ctx()).supplierId, 's2');
  const u = normaliseExtraction(bill({ supplierGstin: null, supplierName: 'New Vendor', vendor: 'other' }), ctx());
  assert.equal(u.supplierId, null);
  assert.equal(u.vendorPreset, 'generic');
  assert.ok(u.warnings.includes('Pick the supplier — New Vendor is not in your suppliers yet'));
  assert.equal(normaliseExtraction(bill({}), ctx({ currentSupplierId: 's2' })).supplierId, 's2');
});

test('lines: alias match with remembered pack, unit conversion, pack text, pieces, unknown pack', () => {
  const r = normaliseExtraction(bill({ lines: [
    line({ description: 'Amul Taaza 1L x 12', qty: 2, unit: 'crate', rate: 600, gstRate: 5, total: 1260, mrp: 720, hsn: '0401' }),
    line({ description: 'Onion', qty: 5, unit: 'kg', rate: 30, gstRate: 0 }),
    line({ description: 'Paneer 200g (Pack of 2)', qty: 3, unit: 'pkt', rate: 90, gstRate: 5 }),
    line({ description: 'Egg', qty: 30, unit: 'pcs', rate: 6, gstRate: 0 }),
    line({ description: 'Onion', qty: 2, unit: 'sack', rate: 1000, gstRate: 0 }),
  ] }), ctx());
  const L = r.lines;
  assert.deepEqual(L.map((l) => [l.ingredientId, l.packSize, l.match.status, l.match.by]), [
    ['milk', 12, 'matched', 'alias'], ['onion', 1, 'matched', 'name'], ['paneer', 400, 'matched', 'name'], ['egg', 1, 'matched', 'name'], ['onion', 1, 'matched', 'name'],
  ]);
  assert.equal(L[0].supplierItemId, 'si1');
  assert.deepEqual([L[0].mrp, L[0].hsnCode, L[0].billedLineTotal, L[0].billedUnit], [720, '0401', 1260, 'crate']);
  assert.ok(r.warnings.includes('Line 5: check how much stock one sack is'));
});

test('numbers: rounding warns, price from amount, GST rate derived or dropped, non-goods ignored', () => {
  const r = normaliseExtraction(bill({ lines: [
    line({ description: 'Onion', qty: 1.23456, unit: 'kg', rate: 30.556, gstRate: 0 }),
    line({ description: 'Onion', qty: 4, unit: 'kg', rate: null, taxable: 130, gstRate: null, cgst: 3.25, sgst: 3.25 }),
    line({ description: 'Onion', qty: 1, unit: 'kg', rate: 10, gstRate: 7 }),
    line({ description: 'Delivery fee', qty: null, taxable: 30, gstRate: 18, kind: 'fee' }),
    line({ description: 'Mystery item', qty: null, rate: 5 }),
  ] }), ctx());
  const L = r.lines;
  assert.deepEqual([L[0].billedQty, L[0].unitPrice], [1.235, 30.56]);
  assert.ok(r.warnings.includes('Line 1: quantity rounded to 1.235'));
  assert.ok(r.warnings.includes('Line 1: price rounded to 30.56'));
  assert.deepEqual([L[1].unitPrice, L[1].gstRatePercent], [32.5, 5]);
  assert.ok(r.warnings.includes('Line 2: price worked out from the amount'));
  assert.equal(L[2].gstRatePercent, null);
  assert.ok(r.warnings.includes('Line 3: GST 7% is not a valid rate — check it'));
  assert.deepEqual([L[3].match.status, L[3].billedQty, L[3].unitPrice], ['ignored', 1, 30]);
  assert.deepEqual([L[4].billedQty, L[4].match.status], [0, 'unmatched']);
  assert.ok(r.warnings.includes('Line 5: quantity not read'));
});

test('round-off, discount rows, negatives and over-large discounts never break the bill', () => {
  const r = normaliseExtraction(bill({ lines: [
    line({ description: 'Onion', qty: 5, unit: 'kg', rate: 30, gstRate: 0 }),
    line({ description: 'Round off', qty: null, rate: -0.4, kind: 'roundoff' }),
    line({ description: 'Coupon', qty: null, taxable: 40, kind: 'discount' }),
    line({ description: 'Onion', qty: -2, unit: 'kg', rate: -5, gstRate: 0 }),
    line({ description: 'Onion', qty: 1, unit: 'kg', rate: 10, discount: 15, gstRate: 0 }),
  ] }), ctx());
  assert.equal(r.lines.length, 4); // round-off row dropped
  assert.deepEqual([r.lines[1].match.status, r.lines[1].billedQty, r.lines[1].unitPrice], ['ignored', 0, 0]);
  assert.ok(r.warnings.includes('Line 2: a discount of ₹40.00 is on the bill — enter it on the item it applies to'));
  assert.deepEqual([r.lines[2].billedQty, r.lines[2].unitPrice], [0, 0]);
  assert.ok(r.warnings.includes('Line 3: quantity was negative — check it'));
  assert.ok(r.warnings.includes('Line 3: price was negative — check it'));
  assert.equal(r.lines[3].discount, 10);
  assert.ok(r.warnings.includes('Line 4: discount was more than the line — capped at ₹10.00'));
  assert.doesNotThrow(() => buildBill({ lines: r.lines, taxMode: r.taxMode }));
});

test('pack size: counted items are not multiplied twice; memory only trusted on an alias match', () => {
  const memo = ctx({ supplierItems: [{ _id: 'si1', supplierId: 's1', ingredientId: 'milk', aliases: ['amul taaza 1l x 12'], supplierItemName: 'Amul Taaza 1L x 12', packSize: 12 }] });
  const r = normaliseExtraction(bill({ lines: [
    line({ description: 'Eggs 30 pcs', qty: 30, unit: 'pcs', rate: 6, gstRate: 0 }),
    line({ description: 'Milk 500 ml pouch', qty: 10, unit: 'pcs', rate: 28, gstRate: 0 }),
  ] }), memo);
  assert.deepEqual(r.lines.map((l) => [l.ingredientId, l.packSize]), [['egg', 1], ['milk', 0.5]]);
  assert.ok(r.warnings.includes('Line 2: last time one pcs was 12 litre — check it'));
});

test('supplier name: every saved-name word must be printed; one match only', () => {
  const c = ctx({ suppliers: [{ _id: 's9', name: 'Ram' }] });
  assert.equal(normaliseExtraction(bill({ supplierGstin: null, supplierName: 'Ramesh Traders' }), c).supplierId, null);
  assert.equal(normaliseExtraction(bill({ supplierGstin: null, supplierName: 'Ram & Sons Pvt Ltd' }), c).supplierId, 's9');
});

test('warnings: buyer GSTIN not ours, future date, tax type contradicts the bill, model notes', () => {
  const r = normaliseExtraction(bill({
    buyerGstin: '29AAACR9999K1Z1', invoiceDate: '2026-12-01', notes: ['page 2 is cut off'],
    lines: [line({ description: 'Onion', qty: 1, unit: 'kg', rate: 10, gstRate: 5, igst: 0.5 })],
  }), ctx());
  assert.ok(r.warnings.includes('This bill is made out to GSTIN 29AAACR9999K1Z1, not your outlet'));
  assert.ok(r.warnings.includes('The bill date is in the future — check it'));
  assert.ok(r.warnings.includes('The bill shows IGST but this supplier is in your state — check the tax type'));
  assert.ok(r.warnings.includes('Note from the reader: page 2 is cut off'));
  const bad = normaliseExtraction(bill({ invoiceDate: '31/13/2026' }), ctx());
  assert.equal(bad.invoiceDate, null);
  assert.ok(bad.warnings.includes('The bill date could not be read'));
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/services/v2/normaliseExtraction.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `server/src/services/v2/normaliseExtraction.js`:
```js
import { GST_RATES } from '../../data/hsnPurchaseRates.js';
import { normaliseAlias } from '../../models/v2/SupplierItem.js';
import { normaliseGstin, isValidGstin, resolveTaxMode } from './purchaseTax.js';
import { parsePack, unitFamily, toIngredientUnit, hasMultiplier } from './packParse.js';
import { matchLine } from './invoiceMatch.js';

/**
 * Raw extracted bill → draft bill fields (spec §7 steps 4–5). Pure. Every
 * change to a printed value becomes a warning a person sees during review, and
 * the output always passes buildBill (a reading must never fail the whole bill).
 */

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const KINDS = new Set(['goods', 'fee', 'discount', 'roundoff']);
const simple = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')
  .replace(/\b(pvt|private|ltd|limited|llp|co|company|and|the|m s)\b/g, ' ').replace(/\s+/g, ' ').trim();
const words = (s) => simple(s).split(' ').filter(Boolean);

function matchSupplier(raw, suppliers) {
  const g = normaliseGstin(raw.supplierGstin);
  if (isValidGstin(g)) {
    const byGstin = suppliers.find((s) => s.gstin && normaliseGstin(s.gstin) === g);
    if (byGstin) return byGstin;
  }
  const printed = new Set(words(raw.supplierName));
  if (!printed.size) return null;
  const hits = suppliers.filter((s) => { const w = words(s.name); return w.length && w.every((t) => printed.has(t)); });
  return hits.length === 1 ? hits[0] : null;
}

function parseDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ''));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() === Number(m[2]) - 1 ? d : null;
}

function gstRateOf(l) {
  if (isNum(l.gstRate) && GST_RATES.includes(l.gstRate)) return l.gstRate;
  const tax = (l.cgst || 0) + (l.sgst || 0) + (l.igst || 0);
  if (isNum(l.taxable) && l.taxable > 0 && tax > 0) {
    const pct = (tax / l.taxable) * 100;
    const nearest = GST_RATES.reduce((a, b) => (Math.abs(b - pct) < Math.abs(a - pct) ? b : a));
    if (Math.abs(nearest - pct) <= 0.6) return nearest;
  }
  return null;
}

/** Stock units in one billed unit, with a warning when a person should check it. */
export function packSizeFor({ unit, description }, ing, { memory = null, byAlias = false } = {}) {
  const mem = memory?.packSize > 0 ? memory.packSize : null;
  if (byAlias && mem) return { packSize: mem, warning: null };
  const fam = unitFamily(unit);
  if (fam && fam.base !== 'piece') {
    const v = toIngredientUnit(fam.factor, fam.base, ing.unit);
    if (v !== null) return { packSize: v, warning: null };
  }
  if (fam?.base === 'piece' && unitFamily(ing.unit)?.base === 'piece' && !hasMultiplier(description)) {
    return { packSize: 1, warning: null };
  }
  const pack = parsePack(description);
  if (pack) {
    const v = toIngredientUnit(pack.qty, pack.unit, ing.unit);
    if (v !== null) {
      const differs = mem !== null && Math.abs(mem - v) > 1e-6;
      return { packSize: v, warning: differs ? `last time one ${unit || 'unit'} was ${mem} ${ing.unit} — check it` : null };
    }
  }
  if (mem) return { packSize: mem, warning: 'pack size taken from the last bill — check it' };
  return { packSize: 1, warning: `check how much stock one ${unit || 'unit'} is` };
}

export function normaliseExtraction(raw, ctx) {
  const warnings = [];
  const { suppliers = [], supplierItems = [], ingredients = [], restaurant = {}, now = new Date() } = ctx;

  const current = ctx.currentSupplierId ? suppliers.find((s) => String(s._id) === String(ctx.currentSupplierId)) : null;
  const supplier = current || matchSupplier(raw, suppliers);
  if (!supplier && raw.supplierName) warnings.push(`Pick the supplier — ${raw.supplierName} is not in your suppliers yet`);
  else if (!supplier) warnings.push('Pick the supplier for this bill');

  const { taxMode, warnings: taxWarnings } = resolveTaxMode({
    supplierGstin: supplier?.gstin || raw.supplierGstin, supplierStateCode: supplier?.stateCode,
    restaurantGstin: restaurant.gstin, restaurantStateCode: restaurant.stateCode,
  });
  warnings.push(...taxWarnings);

  const buyer = normaliseGstin(raw.buyerGstin);
  if (isValidGstin(buyer) && isValidGstin(restaurant.gstin) && buyer !== normaliseGstin(restaurant.gstin)) {
    warnings.push(`This bill is made out to GSTIN ${buyer}, not your outlet`);
  }

  let invoiceDate = null;
  if (raw.invoiceDate) {
    invoiceDate = parseDate(raw.invoiceDate);
    if (!invoiceDate) warnings.push('The bill date could not be read');
    else if (invoiceDate.getTime() > now.getTime() + 86400000) warnings.push('The bill date is in the future — check it');
  }

  const sid = supplier ? String(supplier._id) : null;
  const memories = supplierItems.filter((si) => sid && String(si.supplierId) === sid);
  const aliases = memories.flatMap((si) => [...(si.aliases || []), normaliseAlias(si.supplierItemName)].filter(Boolean)
    .map((alias) => ({ alias, ingredientId: String(si.ingredientId), supplierItemId: String(si._id) })));
  const ingById = new Map(ingredients.map((i) => [String(i._id), i]));

  let sawIgst = false; let sawCgst = false;
  const kept = (raw.lines || []).filter((l) => (KINDS.has(l.kind) ? l.kind : 'goods') !== 'roundoff');
  const lines = kept.map((l, i) => {
    const warn = (m) => warnings.push(`Line ${i + 1}: ${m}`);
    const kind = KINDS.has(l.kind) ? l.kind : 'goods';
    if ((l.igst || 0) > 0) sawIgst = true;
    if ((l.cgst || 0) > 0 || (l.sgst || 0) > 0) sawCgst = true;
    const description = String(l.description || '').trim().slice(0, 300);
    const common = {
      description,
      hsnCode: /^\d{4,8}$/.test(String(l.hsn ?? '').replace(/\D/g, '')) ? String(l.hsn).replace(/\D/g, '') : null,
      billedUnit: l.unit ? String(l.unit).slice(0, 30) : null,
      mrp: isNum(l.mrp) && l.mrp >= 0 ? r2(l.mrp) : null,
      cess: isNum(l.cess) && l.cess >= 0 ? r2(l.cess) : 0,
      gstRatePercent: gstRateOf(l),
      ingredientId: null, supplierItemId: null, packSize: null,
    };
    if (common.gstRatePercent === null && isNum(l.gstRate)) warn(`GST ${l.gstRate}% is not a valid rate — check it`);
    const ignored = { status: 'ignored', confidence: null, by: null };

    if (kind === 'discount') {
      const amount = Math.abs(isNum(l.taxable) ? l.taxable : isNum(l.rate) ? l.rate : isNum(l.total) ? l.total : 0);
      warn(`a discount of ₹${amount.toFixed(2)} is on the bill — enter it on the item it applies to`);
      return { ...common, billedQty: 0, unitPrice: 0, discount: 0, gstRatePercent: null, billedLineTotal: null, match: ignored };
    }
    if (kind === 'fee') {
      const amount = Math.abs(isNum(l.taxable) ? l.taxable : isNum(l.rate) ? l.rate * (isNum(l.qty) ? Math.abs(l.qty) : 1) : isNum(l.total) ? l.total : 0);
      return { ...common, billedQty: 1, unitPrice: r2(amount), discount: 0, billedLineTotal: isNum(l.total) ? Math.abs(l.total) : null, match: ignored };
    }

    let billedQty = 0;
    if (!isNum(l.qty)) warn('quantity not read');
    else if (l.qty < 0) warn('quantity was negative — check it');
    else { billedQty = r3(l.qty); if (billedQty !== l.qty) warn(`quantity rounded to ${billedQty}`); }

    let unitPrice = 0;
    if (isNum(l.rate) && l.rate < 0) warn('price was negative — check it');
    else if (isNum(l.rate)) { unitPrice = r2(l.rate); if (unitPrice !== l.rate) warn(`price rounded to ${unitPrice}`); }
    else if (isNum(l.taxable) && l.taxable >= 0 && billedQty > 0) { unitPrice = r2((l.taxable + Math.abs(l.discount || 0)) / billedQty); warn('price worked out from the amount'); }
    else warn('price not read');

    let discount = isNum(l.discount) ? r2(Math.abs(l.discount)) : 0;
    const gross = Math.floor(billedQty * unitPrice * 100) / 100;
    if (discount > gross) { discount = gross; warn(`discount was more than the line — capped at ₹${gross.toFixed(2)}`); }

    const m = matchLine(description, { aliases, ingredients });
    const ing = m.ingredientId ? ingById.get(m.ingredientId) : null;
    const memory = ing ? memories.find((si) => String(si.ingredientId) === m.ingredientId) : null;
    let packSize = null;
    if (ing) {
      const p = packSizeFor({ unit: l.unit, description }, ing, { memory, byAlias: m.by === 'alias' });
      packSize = p.packSize;
      if (p.warning) warn(p.warning);
    }
    return {
      ...common,
      billedQty, unitPrice, discount,
      billedLineTotal: isNum(l.total) ? l.total : null,
      ingredientId: m.ingredientId,
      supplierItemId: m.supplierItemId || (memory ? String(memory._id) : null),
      packSize,
      match: { status: m.status, confidence: m.confidence, by: m.by },
    };
  });

  if (taxMode === 'intra' && sawIgst) warnings.push('The bill shows IGST but this supplier is in your state — check the tax type');
  if (taxMode === 'inter' && sawCgst) warnings.push('The bill shows CGST/SGST but this supplier is in another state — check the tax type');
  for (const n of raw.notes || []) warnings.push(`Note from the reader: ${String(n).slice(0, 200)}`);

  return {
    supplierId: sid,
    supplierNameRaw: raw.supplierName ? String(raw.supplierName).slice(0, 200) : null,
    supplierGstinRaw: raw.supplierGstin ? normaliseGstin(raw.supplierGstin).slice(0, 20) : null,
    vendorPreset: ['hyperpure', 'blinkit', 'zepto'].includes(raw.vendor) ? raw.vendor : 'generic',
    invoiceNumber: raw.invoiceNumber ? String(raw.invoiceNumber).trim().slice(0, 60) : '',
    invoiceDate,
    taxMode,
    billedGrandTotal: isNum(raw.totals?.grandTotal) ? raw.totals.grandTotal : null,
    lines,
    warnings,
  };
}
```
Check the expectations by hand: Paneer (unit `g`), billed `pkt` → not a family → parsePack 0.4 kg → 400 g. Onion `sack` → no family, no pack text → warning + 1. Eggs `pcs` against a `piece` ingredient with no multiplier → 1. "Milk 500 ml pouch" matched by name (not alias) → parsePack 0.5 litre, memory says 12 → 0.5 with a warning.

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/services/v2/normaliseExtraction.test.js src/services/v2/packParse.test.js src/services/v2/invoiceMatch.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/normaliseExtraction.js server/src/services/v2/normaliseExtraction.test.js
git commit -m "feat(inventory): turn a read bill into a draft — supplier, tax split, matched lines, pack sizes, and every doubt as a warning

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 17: Extraction runner, endpoint, budget, stale sweep

**Files:**
- Create: `server/src/services/v2/billExtraction.service.js`
- Modify: `server/src/services/v2/billDeps.js` (add `checkBudget`)
- Modify: `server/src/controllers/v2/bills.controller.js` (add `startBillExtraction`)
- Modify: `server/src/routes/v2/stock.routes.js` (route)
- Modify: `server/src/services/cron.service.js` (`startBillExtractionSweepCron`), `server/server.js` (call it next to `startSelfiePurgeCron()`)
- Modify: `server/.env.example` (two keys)
- Test: `server/src/services/v2/billExtraction.service.test.js`

**Interfaces:**
- Consumes: `billDeps.fetchBytes`, `billDeps.extract` (Tasks 6, 15); `normaliseExtraction` (Task 16); `buildBill` (Task 3); `checkAndIncrementBudget(rid, tier) → { allowed }`, `checkAndIncrement() → boolean` (`services/claudeBudget.js`).
- Produces: `STALE_MS = 600000`, `MAX_ATTEMPTS = 3`, `EXTRACTION_MESSAGES` (code → sentence), `runExtraction(billId) → Promise<void>`, `sweepStaleExtractions(now?) → Promise<number>`; `billDeps.checkBudget(restaurantId, planTier) → Promise<boolean>`; HTTP `POST /bills/:billId/extract` → 202 `{ id }`. Also in `bills.controller.js`: `fillPackSizes(restaurantId, lines) → Promise<string[]>` (warnings) — called by `createBill`/`updateBill` before `buildBill`, it derives `packSize` with `packSizeFor` (Task 16) for every non-ignored line that has an ingredient but no pack size (a line a person just matched during review).
- Order in the extract endpoint (decided in review): gates → claim (status → extracting, attempts +1) → budget; a budget refusal puts the bill back (status, attempts −1) and answers 429. A double tap therefore never spends budget. Reading is only offered on a bill with no lines (it replaces lines), and total file size over 20 MB is refused (the API takes 32 MB per request, base64 adds a third).

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/billExtraction.service.test.js`:
```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, svc, ctrl, Bill, Supplier, Ingredient, SupplierItem, Restaurant, billDeps;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'billExtraction' });
  svc = await import('./billExtraction.service.js');
  ctrl = await import('../../controllers/v2/bills.controller.js');
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  SupplierItem = (await import('../../models/v2/SupplierItem.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  ({ billDeps } = await import('./billDeps.js'));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); delete process.env.INVOICE_EXTRACTION_ENABLED; });
beforeEach(async () => {
  process.env.INVOICE_EXTRACTION_ENABLED = 'true';
  await Promise.all([Bill, Supplier, Ingredient, SupplierItem].map((m) => m.deleteMany({})));
  await Restaurant.collection.deleteMany({});
  await Restaurant.collection.insertOne({ _id: RID, name: 'R', gstin: '27AAACR5055K1Z7', plan: { tier: 'growth' }, flags: { supplierBillsV2: true } });
  billDeps.fetchBytes = async () => Buffer.from('img');
  billDeps.checkBudget = async () => true;
  billDeps.extract = async () => ({ ok: true, model: 'claude-opus-5-5', usage: { inputTokens: 10, outputTokens: 5 }, bill: {
    vendor: 'hyperpure', supplierName: 'Hyperpure', supplierGstin: '27AAACZ1234A1Z5', buyerGstin: null, invoiceNumber: 'HP-1', invoiceDate: '2026-10-01', legible: true,
    lines: [{ description: 'Onion 5 kg', hsn: null, qty: 2, unit: 'bag', mrp: null, rate: 150, discount: null, taxable: 300, gstRate: 0, cgst: null, sgst: null, igst: null, cess: null, total: 300, kind: 'goods' }],
    totals: { taxable: 300, cgst: null, sgst: null, igst: null, cess: null, roundOff: null, grandTotal: 300 }, notes: [],
  } });
});

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const start = async (billId) => {
  const res = mockRes();
  await ctrl.startBillExtraction({ params: { restaurantId: String(RID), billId: String(billId) }, body: {}, query: {}, user: { restaurantId: String(RID), id: 'u1', role: 'owner' } }, res, (e) => { throw e; });
  return res;
};
const until = async (id, pred) => {
  for (let i = 0; i < 100; i += 1) { const b = await Bill.findById(id).lean(); if (pred(b)) return b; await new Promise((r) => setTimeout(r, 20)); }
  throw new Error('timed out');
};
const uploadBill = (over = {}) => Bill.create({ restaurantId: RID, source: 'upload', files: [{ url: 'https://cdn/x.jpg', key: 'k', contentType: 'image/jpeg' }], ...over });

describe('bill extraction', () => {
  it('reads the bill into review: supplier by GSTIN, line matched, pack from text, totals computed', async () => {
    const sup = await Supplier.create({ restaurantId: RID, name: 'Hyperpure', gstin: '27AAACZ1234A1Z5' });
    const onion = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
    const bill = await uploadBill();
    const r = await start(bill._id);
    assert.deepEqual([r.statusCode, r.body], [202, { id: String(bill._id) }]);
    const done = await until(bill._id, (b) => b.status !== 'extracting');
    assert.equal(done.status, 'review');
    assert.deepEqual([String(done.supplierId), done.invoiceNumber, done.invoiceNumberNorm, done.vendorPreset], [String(sup._id), 'HP-1', 'HP1', 'hyperpure']);
    assert.deepEqual([String(done.lines[0].ingredientId), done.lines[0].packSize, done.lines[0].stockQty, done.totals.grandTotal], [String(onion._id), 5, 10, 300]);
    assert.deepEqual([done.extraction.attempts, done.extraction.model, done.extraction.error, done.extraction.usage.inputTokens], [1, 'claude-opus-5-5', null, 10]);
  });

  it('a failed read says why, and can be retried until three attempts', async () => {
    billDeps.extract = async () => ({ ok: false, error: 'unreadable' });
    const bill = await uploadBill();
    await start(bill._id);
    const failed = await until(bill._id, (b) => b.status === 'failed');
    assert.equal(failed.extraction.error, 'The photo is too blurry to read — retake it in good light.');
    await start(bill._id); await until(bill._id, (b) => b.status === 'failed' && b.extraction.attempts === 2);
    await start(bill._id); await until(bill._id, (b) => b.status === 'failed' && b.extraction.attempts === 3);
    const fourth = await start(bill._id);
    assert.deepEqual([fourth.statusCode, fourth.body.error], [409, 'Tried 3 times — enter this bill by hand']);
  });

  it('gates: env off 404, no files 400, budget 429, already read 409', async () => {
    const bill = await uploadBill();
    process.env.INVOICE_EXTRACTION_ENABLED = 'false';
    assert.equal((await start(bill._id)).statusCode, 404);
    process.env.INVOICE_EXTRACTION_ENABLED = 'true';
    const empty = await Bill.create({ restaurantId: RID, source: 'upload' });
    assert.deepEqual((await start(empty._id)).body, { error: 'Add a photo or PDF of the bill first' });
    billDeps.checkBudget = async () => false;
    const limited = await start(bill._id);
    assert.deepEqual([limited.statusCode, limited.body], [429, { error: 'Daily AI limit reached. Try again tomorrow.', code: 'BRAIN_BUDGET' }]);
    const after = await Bill.findById(bill._id).lean();
    assert.deepEqual([after.status, after.extraction.attempts], ['draft', 0]); // the refusal put the claim back
    billDeps.checkBudget = async () => true;
    const typed = await uploadBill({ lines: [{ description: 'typed by hand', billedQty: 1, unitPrice: 1 }] });
    assert.deepEqual((await start(typed._id)).body, { error: 'This bill already has lines — finish it by hand' });
    const huge = await uploadBill({ files: [{ url: 'u', key: 'k', contentType: 'application/pdf', bytes: 21 * 1024 * 1024 }] });
    assert.deepEqual((await start(huge._id)).body, { error: 'These files are too large to read together — upload fewer pages' });
    await Bill.updateOne({ _id: bill._id }, { $set: { status: 'review' } });
    assert.equal((await start(bill._id)).statusCode, 409);
  });

  it('a line matched by hand during review gets its pack size worked out on save', async () => {
    const paneer = await Ingredient.create({ restaurantId: RID, name: 'Paneer', unit: 'g' });
    const bill = await uploadBill({ status: 'review' });
    const res = mockRes();
    await ctrl.updateBill({ params: { restaurantId: String(RID), billId: String(bill._id) }, query: {}, user: { restaurantId: String(RID), id: 'u1', role: 'owner' },
      body: { lines: [{ ingredientId: String(paneer._id), description: 'Paneer 200g (Pack of 2)', billedQty: 3, billedUnit: 'pkt', unitPrice: 90, gstRatePercent: 5, match: { status: 'matched', by: 'user' } }] } }, res, (e) => { throw e; });
    assert.deepEqual([res.body.bill.lines[0].packSize, res.body.bill.lines[0].stockQty], [400, 1200]);
  });

  it('a user edit made while reading is not overwritten by a late result', async () => {
    let release;
    billDeps.extract = () => new Promise((r) => { release = r; });
    const bill = await uploadBill();
    await start(bill._id);
    await until(bill._id, (b) => b.status === 'extracting');
    await Bill.updateOne({ _id: bill._id }, { $set: { status: 'failed' } }); // the sweep got there first
    release({ ok: true, bill: { lines: [], totals: {}, notes: [] }, usage: {} });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await Bill.findById(bill._id).lean()).status, 'failed');
  });

  it('the sweep fails reads stuck for more than ten minutes', async () => {
    const old = await uploadBill({ status: 'extracting', extraction: { startedAt: new Date(Date.now() - 11 * 60000), attempts: 1 } });
    const fresh = await uploadBill({ status: 'extracting', extraction: { startedAt: new Date(), attempts: 1 } });
    assert.equal(await svc.sweepStaleExtractions(), 1);
    const o = await Bill.findById(old._id).lean();
    assert.deepEqual([o.status, o.extraction.error], ['failed', svc.EXTRACTION_MESSAGES.interrupted]);
    assert.equal((await Bill.findById(fresh._id).lean()).status, 'extracting');
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/services/v2/billExtraction.service.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `server/src/services/v2/billExtraction.service.js`:
```js
import SupplierInvoice, { normaliseInvoiceNumber } from '../../models/v2/SupplierInvoice.js';
import Supplier from '../../models/Supplier.js';
import Ingredient from '../../models/v2/Ingredient.js';
import SupplierItem from '../../models/v2/SupplierItem.js';
import Restaurant from '../../models/Restaurant.js';
import { billDeps } from './billDeps.js';
import { normaliseExtraction } from './normaliseExtraction.js';
import { buildBill } from './billCompute.js';

/**
 * In-process bill reading (spec §7 step 7), the menu-extraction pattern: the
 * controller claims the bill (status → extracting) and returns 202; this runs
 * after. Every write is conditional on status 'extracting', so a sweep or a
 * person who moved on is never overwritten by a late answer.
 */

export const STALE_MS = 10 * 60 * 1000;
export const MAX_ATTEMPTS = 3;

export const EXTRACTION_MESSAGES = {
  refused: 'This bill could not be read automatically. Enter it by hand.',
  incomplete: 'The bill was too long to read in one go — upload fewer pages.',
  unreadable: 'The photo is too blurry to read — retake it in good light.',
  bad_output: 'Reading the bill went wrong — try again.',
  timeout: 'Reading the bill took too long — try again.',
  rate_limited: 'Bill reading is busy right now — try again in a minute.',
  provider_unavailable: 'Bill reading is unavailable right now — try again in a minute.',
  provider_error: 'Reading the bill went wrong — try again.',
  bad_request: 'This file could not be read — upload a JPEG, PNG or PDF of the bill.',
  not_configured: 'Bill reading is not set up on this server. Enter the bill by hand.',
  fetch_failed: 'The uploaded file could not be opened — upload it again.',
  interrupted: 'Reading was interrupted — try again.',
};

async function fail(bill, code, startedAt, extra = {}) {
  await SupplierInvoice.updateOne(
    { _id: bill._id, status: 'extracting' },
    { $set: {
      status: 'failed',
      'extraction.error': EXTRACTION_MESSAGES[code] || EXTRACTION_MESSAGES.provider_error,
      'extraction.at': new Date(),
      'extraction.durationMs': Date.now() - startedAt,
      ...extra,
    } },
  );
}

export async function runExtraction(billId) {
  const bill = await SupplierInvoice.findById(billId).lean();
  if (!bill || bill.status !== 'extracting') return;
  const startedAt = Date.now();

  let files;
  try {
    files = await Promise.all(bill.files.map(async (f) => ({ contentType: f.contentType, data: await billDeps.fetchBytes(f.url) })));
  } catch {
    return fail(bill, 'fetch_failed', startedAt);
  }

  const res = await billDeps.extract(files);
  const meta = { 'extraction.model': res.model ?? null, 'extraction.usage': { inputTokens: res.usage?.inputTokens ?? null, outputTokens: res.usage?.outputTokens ?? null } };
  if (!res.ok) return fail(bill, res.error, startedAt, meta);

  const rid = bill.restaurantId;
  const [suppliers, supplierItems, ingredients, restaurant] = await Promise.all([
    Supplier.find({ restaurantId: rid, isActive: { $ne: false } }).select('name gstin stateCode').lean(),
    SupplierItem.find({ restaurantId: rid, isActive: true }).select('supplierId ingredientId aliases supplierItemName packSize').lean(),
    Ingredient.find({ restaurantId: rid, isActive: { $ne: false }, kind: { $ne: 'made' } }).select('name unit').lean(),
    Restaurant.findById(rid).select('gstin stateCode').lean(),
  ]);

  let norm; let built;
  try {
    norm = normaliseExtraction(res.bill, {
      suppliers, supplierItems, ingredients, restaurant: restaurant || {},
      currentSupplierId: bill.supplierId ? String(bill.supplierId) : null,
    });
    built = buildBill({ lines: norm.lines, taxMode: norm.taxMode, billedGrandTotal: norm.billedGrandTotal });
  } catch (err) {
    console.error(`[billExtraction] normalise failed for bill ${bill._id}:`, err.message);
    return fail(bill, 'bad_output', startedAt, meta);
  }

  const invoiceNumber = bill.invoiceNumber || norm.invoiceNumber;
  await SupplierInvoice.updateOne(
    { _id: bill._id, status: 'extracting' },
    { $set: {
      status: 'review',
      supplierId: bill.supplierId || norm.supplierId,
      supplierNameRaw: norm.supplierNameRaw,
      supplierGstinRaw: norm.supplierGstinRaw,
      vendorPreset: norm.vendorPreset,
      invoiceNumber,
      invoiceNumberNorm: normaliseInvoiceNumber(invoiceNumber),
      invoiceDate: bill.invoiceDate || norm.invoiceDate,
      taxMode: norm.taxMode,
      lines: built.lines,
      totals: built.totals,
      checks: built.checks,
      'extraction.at': new Date(),
      'extraction.durationMs': Date.now() - startedAt,
      'extraction.warnings': norm.warnings,
      'extraction.error': null,
      ...meta,
    }, $inc: { editSeq: 1 } },
  );
}

export async function sweepStaleExtractions(now = new Date()) {
  const r = await SupplierInvoice.updateMany(
    { status: 'extracting', 'extraction.startedAt': { $lt: new Date(now.getTime() - STALE_MS) } },
    { $set: { status: 'failed', 'extraction.error': EXTRACTION_MESSAGES.interrupted, 'extraction.at': now } },
  );
  return r.modifiedCount;
}
```

In `server/src/services/v2/billDeps.js` add `import { checkAndIncrementBudget, checkAndIncrement } from '../claudeBudget.js';` and:
```js
  /** Per-restaurant daily Claude budget, then the global cap (spec §6.2). */
  checkBudget: async (restaurantId, planTier) => {
    const b = await checkAndIncrementBudget(restaurantId, planTier || 'starter');
    if (!b.allowed) return false;
    return checkAndIncrement();
  },
```

Append to `server/src/controllers/v2/bills.controller.js` (imports: `Restaurant` from `../../models/Restaurant.js`; `{ runExtraction, MAX_ATTEMPTS }` from `../../services/v2/billExtraction.service.js`):
```js
const READABLE = ['draft', 'failed'];
const MAX_READ_BYTES = 20 * 1024 * 1024;

export async function startBillExtraction(req, res, next) {
  try {
    if (process.env.INVOICE_EXTRACTION_ENABLED !== 'true') return res.status(404).json({ error: 'Not found' });
    const restaurantId = assertRestaurantMatch(req);
    const bill = await loadBill(restaurantId, req.params.billId);
    if (!READABLE.includes(bill.status)) throw fail(409, 'This bill has already been read');
    if (!bill.files.length) throw fail(400, 'Add a photo or PDF of the bill first');
    if (bill.lines.length) throw fail(409, 'This bill already has lines — finish it by hand');
    if (bill.files.reduce((s, f) => s + (f.bytes || 0), 0) > MAX_READ_BYTES) throw fail(400, 'These files are too large to read together — upload fewer pages');
    if ((bill.extraction?.attempts || 0) >= MAX_ATTEMPTS) throw fail(409, `Tried ${MAX_ATTEMPTS} times — enter this bill by hand`);
    // Claim first, so a double tap or a lost race never spends the AI budget.
    const claimed = await SupplierInvoice.findOneAndUpdate(
      { _id: bill._id, restaurantId, status: { $in: READABLE }, lines: { $size: 0 }, 'extraction.attempts': { $not: { $gte: MAX_ATTEMPTS } } },
      { $set: { status: 'extracting', 'extraction.startedAt': new Date(), 'extraction.error': null }, $inc: { 'extraction.attempts': 1, editSeq: 1 } },
      { new: true },
    ).lean();
    if (!claimed) throw fail(409, 'This bill has already been read');
    const restaurant = await Restaurant.findById(restaurantId).select('plan.tier').lean();
    if (!(await billDeps.checkBudget(restaurantId, restaurant?.plan?.tier))) {
      await SupplierInvoice.updateOne(
        { _id: bill._id, status: 'extracting' },
        { $set: { status: bill.status, 'extraction.startedAt': bill.extraction?.startedAt ?? null }, $inc: { 'extraction.attempts': -1 } },
      );
      return res.status(429).json({ error: 'Daily AI limit reached. Try again tomorrow.', code: 'BRAIN_BUDGET' });
    }
    res.status(202).json({ id: String(claimed._id) });
    runExtraction(claimed._id).catch((err) => console.error('[billExtraction] run failed:', err.message));
  } catch (err) { sendError(res, err, next); }
}
```

Also in `bills.controller.js` (import `Ingredient` is already there from Task 5; add `import { packSizeFor } from '../../services/v2/normaliseExtraction.js';`):
```js
/** Lines a person matched by hand during review have no pack size yet — work it out like the reader would. */
export async function fillPackSizes(restaurantId, lines) {
  const need = lines.filter((l) => l.ingredientId && (l.packSize === null || l.packSize === undefined) && l.match?.status !== 'ignored');
  if (!need.length) return [];
  const ings = await Ingredient.find({ _id: { $in: need.map((l) => l.ingredientId) }, restaurantId }).select('unit').lean();
  const unitOf = new Map(ings.map((i) => [String(i._id), i.unit]));
  const warnings = [];
  lines.forEach((l, i) => {
    if (!need.includes(l) || !unitOf.has(String(l.ingredientId))) return;
    const p = packSizeFor({ unit: l.billedUnit, description: l.description }, { unit: unitOf.get(String(l.ingredientId)) });
    l.packSize = p.packSize;
    if (p.warning) warnings.push(`Line ${i + 1}: ${p.warning}`);
  });
  return warnings;
}
```
In `createBill` and `updateBill`, right after the `lines` array is built with `pickLine` and before `buildBill`, add `const packWarnings = await fillPackSizes(restaurantId, lines);` (in `createBill`, first assign `const lines = (b.lines || []).map(pickLine);` and pass `lines` to `buildBill`), and include `...packWarnings` in the response `warnings`.

In `server/src/routes/v2/stock.routes.js` (bills block): `router.post('/bills/:billId/extract', ...billGuards, bills.startBillExtraction);`

In `server/src/services/cron.service.js` (import `sweepStaleExtractions` from `./v2/billExtraction.service.js`), following `startSelfiePurgeCron`'s style:
```js
/** Supplier bills: fail reads stuck >10 min (process restart mid-read), every 5 min. */
export function startBillExtractionSweepCron() {
  const run = async () => {
    try {
      const n = await sweepStaleExtractions();
      if (n) console.log(`[cron] bill extraction sweep failed ${n} stuck read(s)`);
    } catch (err) {
      console.error('[cron] bill extraction sweep error:', err.message);
    }
  };
  run(); // at boot: anything 'extracting' from before this process is dead
  cron.schedule('*/5 * * * *', run);
}
```
In `server/server.js`, add `startBillExtractionSweepCron();` directly after `startSelfiePurgeCron();` and add it to that file's import from `./src/services/cron.service.js`.

In `server/.env.example` append:
```
# Supplier bill photo → draft (inventory v2, spec 2026-10-05 §7). Off → POST /bills/:id/extract 404s; manual bills still work.
INVOICE_EXTRACTION_ENABLED=false
# Model for bill reading (default claude-opus-5-5).
# CLAUDE_MODEL_VISION=claude-opus-5-5
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/services/v2/billExtraction.service.test.js src/controllers/v2/bills.controller.test.js src/controllers/v2/billFiles.controller.test.js`
Expected: PASS. Then `node -e "import('./src/services/cron.service.js').then(()=>console.log('ok'))"` prints `ok` (import graph intact).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/billExtraction.service.js server/src/services/v2/billExtraction.service.test.js server/src/services/v2/billDeps.js server/src/controllers/v2/bills.controller.js server/src/routes/v2/stock.routes.js server/src/services/cron.service.js server/server.js server/.env.example
git commit -m "feat(inventory): read an uploaded bill in the background into a draft for review, within the AI budget (#6)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 18: Client — upload, reading status, and the review screen (#6)

**Files:**
- Create: `client/src/pages/owner/inventory/v2/bills/MatchChip.jsx`, `client/src/pages/owner/inventory/v2/bills/NewIngredientInline.jsx`, `client/src/pages/owner/inventory/v2/bills/ExtractionPanel.jsx`
- Modify: `client/src/pages/owner/inventory/v2/bills/BillSheet.jsx` (poll while reading; `extractionEnabled` prop; Read bill / Try again / Enter by hand; renderMatch default)
- Modify: `client/src/pages/owner/inventory/v2/bills/BillsPage.jsx` (Upload bill button)
- Test: `client/src/pages/owner/inventory/v2/bills/__tests__/BillReview.test.jsx`

**Interfaces:**
- Consumes: `extractBill`, `createBill`, `getBill`, `updateBill` (Task 9); `createIngredient(rid, body)` (`api/stockV2.js`); `AddItemPicker`.
- Produces: `MatchChip({ rid, supplierId, line, onPatch, readOnly })`; `ExtractionPanel({ bill, extractionEnabled, onRead, onManual, busy, stalled })`; `NewIngredientInline({ rid, line, onCreated, onCancel })` — sends the line's HSN and GST rate with the new ingredient (spec §7 step 6); `BillSheet` gains `extractionEnabled` prop and polls `getBill` every 3 s while `status === 'extracting'` (stops after 100 polls ≈ 5 min — the server read times out at 150 s plus one retry — with `Still reading — check back in a minute`); an `Add <name> as a supplier` button when the reader found a supplier that is not on the list; Post is disabled with `<n> line(s) need an item` while any line is `unmatched` or `suggested`. Pack size of a line matched by hand is worked out by the server on save (Task 17 `fillPackSizes`), and Post always saves first.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/inventory/v2/bills/__tests__/BillReview.test.jsx`:
```jsx
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

vi.mock('../../../../../../api/billsV2.js', () => ({
  getBill: vi.fn(), createBill: vi.fn(), updateBill: vi.fn(), postBill: vi.fn(), voidBill: vi.fn(), extractBill: vi.fn(),
  uploadBillFile: vi.fn(), removeBillFile: vi.fn(), MAX_BILL_UPLOAD_BYTES: 1_000_000, shrinkBillFile: vi.fn(async (f) => f),
}));
vi.mock('../../../../../../api/suppliersV2.js', () => ({
  listSuppliersV2: vi.fn().mockResolvedValue({ data: { suppliers: [{ _id: 's1', name: 'Hyperpure' }] } }),
  prefillLine: vi.fn().mockResolvedValue({ data: {} }),
  createSupplierV2: vi.fn(),
}));
vi.mock('../../../../../../api/stockV2.js', () => ({ createIngredient: vi.fn() }));
import * as suppliersApi from '../../../../../../api/suppliersV2.js';
vi.mock('../../purchasing/AddItemPicker.jsx', () => ({
  default: ({ onPick }) => <button type="button" onClick={() => onPick({ ingredientId: 'i9', name: 'Cheese', unit: 'kg' })}>Pick from list</button>,
}));

import * as api from '../../../../../../api/billsV2.js';
import * as stock from '../../../../../../api/stockV2.js';
import BillSheet from '../BillSheet.jsx';

const base = { _id: 'b1', source: 'upload', supplierId: 's1', taxMode: 'intra', checks: [], totals: { grandTotal: 0 }, extraction: { attempts: 1, warnings: [] },
  files: [{ url: 'https://cdn/x.jpg', name: 'x.jpg', contentType: 'image/jpeg' }] };
const line = (o) => ({ _id: o.description, billedQty: 1, unitPrice: 10, gstRatePercent: 0, packSize: 1, ...o });
const sheet = (props = {}) => render(<BillSheet rid="r1" billId="b1" extractionEnabled onClose={() => {}} onChanged={() => {}} {...props} />);

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.useRealTimers(); });

describe('bill review', () => {
  it('(a) an uploaded draft with a photo offers Read bill, then polls until it is ready', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.getBill
      .mockResolvedValueOnce({ data: { bill: { ...base, status: 'draft', lines: [] }, ingredients: [] } })
      .mockResolvedValueOnce({ data: { bill: { ...base, status: 'extracting', lines: [] }, ingredients: [] } })
      .mockResolvedValue({ data: { bill: { ...base, status: 'review', invoiceNumber: 'HP-1', lines: [line({ description: 'Onion 5 kg', ingredientId: 'i1', match: { status: 'matched', by: 'name' } })] }, ingredients: [{ _id: 'i1', name: 'Onion', unit: 'kg' }] } });
    api.extractBill.mockResolvedValue({ data: { id: 'b1' } });
    sheet();
    fireEvent.click(await screen.findByRole('button', { name: 'Read bill' }));
    await waitFor(() => expect(api.extractBill).toHaveBeenCalledWith('r1', 'b1'));
    expect(await screen.findByText(/Reading the bill/)).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(3100); });
    expect(await screen.findByText('Onion')).toBeInTheDocument();
    expect(screen.getByText('Matched')).toBeInTheDocument();
  });

  it('(b) suggested and unmatched lines block posting until resolved; confirming and ignoring work', async () => {
    api.getBill.mockResolvedValue({ data: { bill: { ...base, status: 'review', extraction: { attempts: 1, warnings: ['Line 2: check how much stock one sack is'] }, lines: [
      line({ description: 'Amul Gold Milk', ingredientId: 'i1', match: { status: 'suggested', confidence: 0.9, by: 'name' } }),
      line({ description: 'Delivery fee', match: { status: 'unmatched' } }),
      line({ description: 'Cheddar block', match: { status: 'unmatched' } }),
    ] }, ingredients: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] } });
    sheet();
    expect(await screen.findByText('Line 2: check how much stock one sack is')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post bill' })).toBeDisabled();
    expect(screen.getByText('3 lines need an item')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, it is Milk' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Not stock' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Pick item' })[0]);
    // BillLines' own bottom picker uses the same mock, so MatchChip's (first in the DOM) is [0].
    fireEvent.click(screen.getAllByRole('button', { name: 'Pick from list' })[0]);
    expect(screen.getByRole('button', { name: 'Post bill' })).not.toBeDisabled();
    api.updateBill.mockResolvedValue({ data: { bill: { ...base, status: 'review', lines: [] }, warnings: [] } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.updateBill).toHaveBeenCalled());
    const sent = api.updateBill.mock.calls[0][2].lines;
    expect(sent.map((l) => [l.ingredientId, l.match.status, l.match.by])).toEqual([
      ['i1', 'matched', 'user'], [null, 'ignored', 'user'], ['i9', 'matched', 'user'],
    ]);
  });

  it('(c) a new ingredient can be created from an unmatched line', async () => {
    api.getBill.mockResolvedValue({ data: { bill: { ...base, status: 'review', lines: [line({ description: 'Mozzarella 1kg', match: { status: 'unmatched' } })] }, ingredients: [] } });
    stock.createIngredient.mockResolvedValue({ data: { _id: 'i7', name: 'Mozzarella', unit: 'kg' } });
    sheet();
    fireEvent.click(await screen.findByRole('button', { name: 'New item' }));
    expect(screen.getByLabelText('New item name')).toHaveValue('Mozzarella');
    fireEvent.change(screen.getByLabelText('New item unit'), { target: { value: 'kg' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create and use' }));
    await waitFor(() => expect(stock.createIngredient).toHaveBeenCalledWith('r1', { name: 'Mozzarella', unit: 'kg' }));
    expect(await screen.findByText('Matched')).toBeInTheDocument();
  });

  it('(e) a supplier the reader found but you do not have can be added in one tap', async () => {
    api.getBill.mockResolvedValue({ data: { bill: { ...base, supplierId: null, supplierNameRaw: 'Fresh Farms', supplierGstinRaw: '27AAACF1234A1Z5', status: 'review', lines: [] }, ingredients: [] } });
    suppliersApi.createSupplierV2.mockResolvedValue({ data: { _id: 's7', name: 'Fresh Farms' } });
    sheet();
    fireEvent.click(await screen.findByRole('button', { name: 'Add Fresh Farms as a supplier' }));
    await waitFor(() => expect(suppliersApi.createSupplierV2).toHaveBeenCalledWith('r1', { name: 'Fresh Farms', gstin: '27AAACF1234A1Z5' }));
    await waitFor(() => expect(screen.getByLabelText('Supplier')).toHaveValue('s7'));
  });

  it('(d) a failed read shows why, and offers Try again and Enter by hand', async () => {
    api.getBill.mockResolvedValue({ data: { bill: { ...base, status: 'failed', lines: [], extraction: { attempts: 1, error: 'The photo is too blurry to read — retake it in good light.' } }, ingredients: [] } });
    api.updateBill.mockResolvedValue({ data: { bill: { ...base, status: 'review', lines: [] }, warnings: [] } });
    sheet();
    expect(await screen.findByText('The photo is too blurry to read — retake it in good light.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enter by hand' }));
    await waitFor(() => expect(api.updateBill).toHaveBeenCalledWith('r1', 'b1', expect.any(Object)));
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/bills/__tests__/BillReview.test.jsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

Create `client/src/pages/owner/inventory/v2/bills/NewIngredientInline.jsx`:
```jsx
import { useState } from 'react';
import { createIngredient } from '../../../../../api/stockV2.js';

const UNITS = ['kg', 'g', 'litre', 'ml', 'piece'];
// Strip pack text so "Mozzarella 1kg" proposes "Mozzarella".
const proposeName = (s) => String(s || '').replace(/\d+(\.\d+)?\s*(kg|g|gm|l|ltr|ml|pcs?|x)\b.*$/i, '').trim();

/** Create a bought ingredient from a bill line (spec §7 step 6). */
export default function NewIngredientInline({ rid, line, onCreated, onCancel }) {
  const [name, setName] = useState(proposeName(line.description));
  const [unit, setUnit] = useState('kg');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    setError('');
    try {
      // The bill printed the HSN and rate — keep them instead of a name-based guess.
      const { data } = await createIngredient(rid, {
        name: name.trim(), unit,
        ...(line.hsnCode ? { hsnCode: line.hsnCode } : {}),
        ...(line.gstRatePercent !== null && line.gstRatePercent !== undefined ? { gstRatePercent: line.gstRatePercent } : {}),
      });
      const ing = data?.ingredient || data;
      onCreated({ ingredientId: ing._id, ingredientName: ing.name, ingredientUnit: ing.unit });
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not create this item');
    } finally { setBusy(false); }
  }
  return (
    <div className="mt-2 rounded border border-slate-200 p-2">
      <div className="grid grid-cols-3 gap-2">
        <input aria-label="New item name" value={name} onChange={(e) => setName(e.target.value)} className="col-span-2 rounded border px-2 py-1 text-sm" />
        <select aria-label="New item unit" value={unit} onChange={(e) => setUnit(e.target.value)} className="rounded border px-1 py-1 text-sm">
          {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={onCancel} className="min-h-[44px] flex-1 rounded border text-sm">Cancel</button>
        <button type="button" disabled={busy || !name.trim()} onClick={create} className="min-h-[44px] flex-1 rounded bg-slate-900 text-sm text-white">Create and use</button>
      </div>
    </div>
  );
}
```
(Check `createIngredient`'s response shape in `server/src/controllers/v2/ingredient.controller.js`; the `data?.ingredient || data` covers both `{ ingredient }` and the bare document.)

Create `client/src/pages/owner/inventory/v2/bills/MatchChip.jsx`:
```jsx
import { useState } from 'react';
import AddItemPicker from '../purchasing/AddItemPicker.jsx';
import NewIngredientInline from './NewIngredientInline.jsx';

const matched = (patch) => ({ ...patch, match: { status: 'matched', confidence: null, by: 'user' } });

/** How a bill line maps to stock, and the one-tap fixes (spec §7 step 6). */
export default function MatchChip({ rid, supplierId, line, onPatch, readOnly }) {
  const [mode, setMode] = useState(null); // 'pick' | 'new'
  const status = line.match?.status || 'matched';
  if (readOnly) return null;
  if (status === 'matched') return <span className="mt-1 inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-800">Matched</span>;
  if (status === 'ignored') {
    return (
      <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
        <span className="rounded-full bg-slate-100 px-2 py-0.5">Not stock</span>
        <button type="button" onClick={() => onPatch({ match: { status: line.ingredientId ? 'matched' : 'unmatched', confidence: null, by: 'user' } })} className="min-h-[36px] underline">Undo</button>
      </div>
    );
  }
  return (
    <div className="mt-1">
      {status === 'suggested' ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">Check this</span>
          <button type="button" onClick={() => onPatch(matched({}))} className="min-h-[36px] rounded border border-emerald-300 px-2">Yes, it is {line.ingredientName}</button>
          <button type="button" onClick={() => setMode('pick')} className="min-h-[36px] rounded border px-2">Pick item</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-red-50 px-2 py-0.5 text-red-800">Not matched</span>
          <button type="button" onClick={() => setMode('pick')} className="min-h-[36px] rounded border px-2">Pick item</button>
          <button type="button" onClick={() => setMode('new')} className="min-h-[36px] rounded border px-2">New item</button>
          <button type="button" onClick={() => onPatch({ match: { status: 'ignored', confidence: null, by: 'user' } })} className="min-h-[36px] rounded border px-2">Not stock</button>
        </div>
      )}
      {mode === 'pick' && (
        <div className="mt-2">
          <AddItemPicker rid={rid} supplierId={supplierId} excludeIds={[]}
                         onPick={(p) => { setMode(null); onPatch(matched({ ingredientId: p.ingredientId, ingredientName: p.name, ingredientUnit: p.unit })); }} />
        </div>
      )}
      {mode === 'new' && (
        <NewIngredientInline rid={rid} line={line}
                             onCancel={() => setMode(null)} onCreated={(patch) => { setMode(null); onPatch(matched(patch)); }} />
      )}
    </div>
  );
}
```

Create `client/src/pages/owner/inventory/v2/bills/ExtractionPanel.jsx`:
```jsx
/** Reading state of an uploaded bill (spec §7). Rendered by BillSheet above the form. */
export default function ExtractionPanel({ bill, extractionEnabled, onRead, onManual, busy, stalled }) {
  if (!bill) return null;
  const { status, source, files = [], extraction = {} } = bill;
  if (status === 'extracting') {
    return (
      <p className="mb-3 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-800" aria-live="polite">
        {stalled ? 'Still reading — check back in a minute.' : 'Reading the bill… this takes up to a minute.'}
      </p>
    );
  }
  if (status === 'failed') {
    return (
      <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
        <p>{extraction.error || 'The bill could not be read.'}</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {extractionEnabled && (extraction.attempts || 0) < 3 && (
            <button type="button" disabled={busy} onClick={onRead} className="min-h-[44px] rounded-lg border border-red-300 bg-white">Try again</button>
          )}
          <button type="button" disabled={busy} onClick={onManual} className="min-h-[44px] rounded-lg border border-slate-300 bg-white">Enter by hand</button>
        </div>
      </div>
    );
  }
  if (status === 'draft' && source === 'upload' && extractionEnabled) {
    return files.length ? (
      <button type="button" disabled={busy} onClick={onRead} className="mb-3 min-h-[44px] w-full rounded-lg bg-sky-700 text-sm font-medium text-white">Read bill</button>
    ) : <p className="mb-3 text-sm text-slate-600">Take a photo of the bill (one photo per page), then tap Read bill.</p>;
  }
  if (status === 'review' && extraction.warnings?.length) {
    return (
      <ul className="mb-3 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
        {extraction.warnings.map((w) => <li key={w}>{w}</li>)}
      </ul>
    );
  }
  return null;
}
```

Modify `BillSheet.jsx`:
1. Signature: `export default function BillSheet({ rid, billId, onClose, onChanged, extractionEnabled = false, renderMatch, children })`; imports `ExtractionPanel`, `MatchChip`, and `extractBill` from the API.
2. Polling, after the load effect:
```jsx
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (bill?.status !== 'extracting') return undefined;
    let polls = 0;
    setStalled(false);
    const t = setInterval(async () => {
      polls += 1;
      if (polls > 100) { clearInterval(t); setStalled(true); return; }
      try {
        const { data } = await getBill(rid, bill._id);
        if (data.bill.status !== 'extracting') { remember(data.ingredients); adopt(data.bill); onChanged?.(); }
      } catch { /* keep polling */ }
    }, 3000);
    return () => clearInterval(t);
  }, [bill?.status, bill?._id, rid]); // eslint-disable-line react-hooks/exhaustive-deps
```
3. Actions:
```jsx
  const onRead = () => run(async () => {
    try {
      await extractBill(rid, bill._id);
      const { data } = await getBill(rid, bill._id);
      remember(data.ingredients);
      adopt(data.bill);
    } catch (err) { setError(errorOf(err, 'Could not start reading this bill')); }
  });
  const onManual = () => run(async () => { try { await save(); } catch (err) { setError(errorOf(err, 'Could not save this bill')); } });
```
   (`save()` PATCHes; the server moves a `failed` bill to `review` on any edit — Task 5.)
4. Render `<ExtractionPanel bill={bill} extractionEnabled={extractionEnabled} onRead={onRead} onManual={onManual} busy={busy} stalled={stalled} />` directly after the checks list, before `{children}`.
5. Add-supplier shortcut (import `createSupplierV2` from `api/suppliersV2.js`), rendered right under the Supplier select:
```jsx
  const onAddSupplier = () => run(async () => {
    try {
      const { data } = await createSupplierV2(rid, { name: bill.supplierNameRaw, ...(bill.supplierGstinRaw ? { gstin: bill.supplierGstinRaw } : {}) });
      setSuppliers((list) => [...list, data]);
      setForm((f) => ({ ...f, supplierId: data._id, taxMode: '' }));
    } catch (err) { setError(errorOf(err, 'Could not add this supplier')); }
  });
```
```jsx
      {editable && !form.supplierId && bill?.supplierNameRaw && (
        <button type="button" disabled={busy} onClick={onAddSupplier} className="mt-1 min-h-[44px] text-sm text-sky-700 underline">
          Add {bill.supplierNameRaw} as a supplier
        </button>
      )}
```
(`createSupplier` answers with the bare supplier document — `suppliers.controller.js:50`. An invalid printed GSTIN comes back as a 400 `That GSTIN is not valid`, shown in the alert.)
6. Default match renderer — pass to `BillLines`:
```jsx
  const matchRenderer = renderMatch || ((l, patch) => (
    <MatchChip rid={rid} supplierId={form.supplierId || null} line={l} onPatch={patch} readOnly={!editable} />
  ));
```
   and use `renderMatch={matchRenderer}`. Manual lines are `matched` so they show only the small "Matched" chip. Hide that chip for `source === 'manual'` bills: `renderMatch={bill?.source === 'upload' ? matchRenderer : renderMatch}`.
7. Post gating: compute `const unresolved = lines.filter((l) => ['unmatched', 'suggested'].includes(l.match?.status)).length;`, add `|| unresolved > 0` to the Post button's `disabled`, and render under the buttons `{unresolved > 0 && <p className="mt-1 text-xs text-amber-700">{unresolved} {unresolved === 1 ? 'line needs' : 'lines need'} an item</p>}`.
8. While `status === 'extracting'`, treat the sheet as read-only: `const editable = EDITABLE.has(status);` already excludes it.
9. In `BillLines.jsx`, when a line has `match.status === 'suggested'` but an `ingredientId`, its `ingredientName` comes from `getBill`'s `ingredients` — already handled by `linesFromBill`.

Modify `BillsPage.jsx`: import `createBill`; add beside Add bill:
```jsx
          {config.extractionEnabled && (
            <button type="button" onClick={async () => {
              try { const { data } = await createBill(rid, { source: 'upload' }); load(); open(data.bill._id); }
              catch { setError('Could not start an upload'); }
            }} className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm">Upload bill</button>
          )}
```
and pass `extractionEnabled={config.extractionEnabled}` to `<BillSheet>`. (`BillsPage.test.jsx` already mocks `createBill`.) Add:
```jsx
  it('(e) Upload bill appears only when reading is on, and opens a new upload draft', async () => {
    api.billsConfig.mockResolvedValue({ data: { extractionEnabled: true, maxFiles: 5 } });
    api.createBill.mockResolvedValue({ data: { bill: { _id: 'b5' } } });
    wrap();
    fireEvent.click(await screen.findByRole('button', { name: 'Upload bill' }));
    await waitFor(() => expect(api.createBill).toHaveBeenCalledWith('r1', { source: 'upload' }));
    expect(await screen.findByText('Sheet for b5')).toBeInTheDocument();
  });
```

- [ ] **Step 4: Run to verify pass**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/bills/__tests__/`
Expected: PASS (BillSheet, BillsPage, BillReview, billMath).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/inventory/v2/bills
git commit -m "feat(inventory): upload a bill photo, watch it being read, fix matches and post (#6)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 19: Go/no-go harness, release checklist, and docs

**Files:**
- Create: `server/src/scripts/bill-extraction-check.js`
- Test: `server/src/scripts/billExtractionCheck.test.js`
- Modify: `docs/superpowers/specs/2026-10-05-inventory-sales-upgrades-design.md` (append §14 Phase 2 release checklist + deviations note)
- Modify: `CLAUDE.md` (one paragraph under "Unified Inventory Architecture" or a new "Supplier bills" heading)

**Interfaces:**
- Consumes: `extractBill(files)` (Task 15).
- Produces: `scoreBill(expected, actual) → { lines: number, linesRight: number, totalRight: boolean, misses: string[] }`; CLI `BILL_EXTRACTION_LIVE=1 node src/scripts/bill-extraction-check.js <dir> [--min=0.9]` — for every `<name>.(jpg|jpeg|png|webp|pdf)` with a sibling `<name>.expected.json`, runs one live extraction and prints per-bill and per-vendor line accuracy; exits 1 below `--min` overall or below 80 % for any vendor. Single-file bills only (photograph multi-page bills as one PDF). Expected lines list goods only — `scoreBill` compares against the extraction's `kind: 'goods'` lines. `expected.json` = `{ vendor, lines: [{ description, qty, rate, gstRate }], grandTotal }`. A line is right when `qty` matches within 0.001, `rate` within ₹0.01 and `gstRate` exactly, paired in order.

- [ ] **Step 1: Write the failing test**

Create `server/src/scripts/billExtractionCheck.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreBill } from './bill-extraction-check.js';

test('scores lines in order and the grand total', () => {
  const expected = { lines: [{ description: 'Milk', qty: 2, rate: 600, gstRate: 5 }, { description: 'Onion', qty: 5, rate: 30, gstRate: 0 }], grandTotal: 1410 };
  const actual = { lines: [{ qty: 2, rate: 600, gstRate: 5 }, { qty: 5, rate: 31, gstRate: 0 }], totals: { grandTotal: 1410 } };
  assert.deepEqual(scoreBill(expected, actual), { lines: 2, linesRight: 1, totalRight: true, misses: ['Onion: rate 31 ≠ 30'] });
  const short = scoreBill(expected, { lines: [{ qty: 2, rate: 600, gstRate: 5 }], totals: { grandTotal: 1 } });
  assert.deepEqual([short.linesRight, short.totalRight, short.misses], [1, false, ['Onion: missing', 'total 1 ≠ 1410']]);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/scripts/billExtractionCheck.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `server/src/scripts/bill-extraction-check.js`:
```js
/**
 * Go/no-go for bill reading (spec §10): run ≥ 20 real bills (≥ 5 each of
 * Hyperpure, Blinkit, Zepto and handwritten local) BEFORE turning on
 * INVOICE_EXTRACTION_ENABLED anywhere. Real bills stay out of git — keep them in
 * a local folder with a hand-checked <name>.expected.json beside each file.
 *
 *   BILL_EXTRACTION_LIVE=1 node src/scripts/bill-extraction-check.js ~/bills [--min=0.9]
 *
 * Every run calls Claude once per bill and spends real money.
 */
import 'dotenv/config'; // claudeClient reads the key at import time; server.js is not loaded here
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };

export function scoreBill(expected, actual) {
  const misses = [];
  let linesRight = 0;
  const goods = (actual.lines || []).filter((l) => (l.kind ?? 'goods') === 'goods');
  expected.lines.forEach((e, i) => {
    const a = goods[i];
    if (!a) { misses.push(`${e.description}: missing`); return; }
    const wrong = [];
    if (!(Math.abs((a.qty ?? NaN) - e.qty) <= 0.001)) wrong.push(`qty ${a.qty} ≠ ${e.qty}`);
    if (!(Math.abs((a.rate ?? NaN) - e.rate) <= 0.01)) wrong.push(`rate ${a.rate} ≠ ${e.rate}`);
    if (a.gstRate !== e.gstRate) wrong.push(`gst ${a.gstRate} ≠ ${e.gstRate}`);
    if (wrong.length) misses.push(`${e.description}: ${wrong.join(', ')}`); else linesRight += 1;
  });
  const totalRight = Math.abs((actual.totals?.grandTotal ?? NaN) - expected.grandTotal) <= 1;
  if (!totalRight) misses.push(`total ${actual.totals?.grandTotal} ≠ ${expected.grandTotal}`);
  return { lines: expected.lines.length, linesRight, totalRight, misses };
}

async function main() {
  if (process.env.BILL_EXTRACTION_LIVE !== '1') { console.error('Set BILL_EXTRACTION_LIVE=1 — this calls Claude and costs money.'); process.exit(1); }
  const dir = process.argv[2];
  const min = Number((process.argv.find((a) => a.startsWith('--min=')) || '--min=0.9').slice(6));
  if (!dir || !fs.existsSync(dir)) { console.error('Usage: node src/scripts/bill-extraction-check.js <dir> [--min=0.9]'); process.exit(1); }
  const { extractBill } = await import('../services/v2/invoiceExtract.js');
  const byVendor = new Map();
  let lines = 0; let right = 0; let n = 0;
  for (const name of fs.readdirSync(dir).sort()) {
    const ext = name.split('.').pop().toLowerCase();
    if (!MIME[ext]) continue;
    const expectedPath = path.join(dir, name.replace(/\.[^.]+$/, '.expected.json'));
    if (!fs.existsSync(expectedPath)) { console.warn(`skip ${name}: no .expected.json`); continue; }
    const expected = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
    const res = await extractBill([{ contentType: MIME[ext], data: fs.readFileSync(path.join(dir, name)) }]);
    const s = res.ok ? scoreBill(expected, res.bill) : { lines: expected.lines.length, linesRight: 0, totalRight: false, misses: [`failed: ${res.error}`] };
    n += 1; lines += s.lines; right += s.linesRight;
    const v = byVendor.get(expected.vendor) || { lines: 0, right: 0, bills: 0 };
    byVendor.set(expected.vendor, { lines: v.lines + s.lines, right: v.right + s.linesRight, bills: v.bills + 1 });
    console.log(`${s.misses.length ? '✗' : '✓'} ${name}: ${s.linesRight}/${s.lines} lines, total ${s.totalRight ? 'ok' : 'wrong'}${s.misses.length ? ` — ${s.misses.join('; ')}` : ''}`);
  }
  let vendorOk = true;
  for (const [vendor, v] of byVendor) {
    const va = v.right / Math.max(v.lines, 1);
    if (va < 0.8) vendorOk = false;
    console.log(`  ${vendor}: ${v.bills} bills, ${(100 * va).toFixed(1)}% lines right${va < 0.8 ? ' — BELOW 80%' : ''}`);
  }
  const acc = right / Math.max(lines, 1);
  console.log(`${n} bills, ${(100 * acc).toFixed(1)}% lines right (min ${(100 * min).toFixed(0)}% overall, 80% per vendor)`);
  process.exit(acc >= min && vendorOk ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
```

Append to the spec `docs/superpowers/specs/2026-10-05-inventory-sales-upgrades-design.md`:
```markdown
## 14. Phase 2 release checklist (bills, history, PO tracking, upload)

Plan: `docs/superpowers/plans/2026-10-05-inventory-sales-upgrades-phase-2.md` (its "Deviations" table records where the build differs from §6.2 and §7: one-file-per-request uploads, client-side image shrinking instead of `sharp`, structured outputs instead of a forced tool, `claude-opus-5-5` via `CLAUDE_MODEL_VISION`, containment matching).

1. No migration. New collection `supplierinvoices_v2`; indexes build on first use (`SupplierInvoice.init()` at boot through Mongoose autoIndex) — confirm the partial unique index exists in production after deploy.
2. Turn on per outlet: `flags.supplierBillsV2 = true` (requires `inventoryV2`; PO attach-bill also needs `purchasingV2`). Manual bills work with the env flag off.
3. Before `INVOICE_EXTRACTION_ENABLED=true` anywhere: run `BILL_EXTRACTION_LIVE=1 node src/scripts/bill-extraction-check.js <dir>` on ≥ 20 real bills (≥ 5 each Hyperpure / Blinkit / Zepto / handwritten). Go = ≥ 90 % lines right overall and no vendor under 80 %.
4. nginx: prod refuses bodies over ~1 MB. Photos are shrunk on the phone and fit; a PDF bill over 1 MB is refused in the app with a message. To accept larger PDFs, raise `client_max_body_size` to 10m for `location ~ /inventory/v2/bills/.+/files$` on the API server — server-side config, not in this repo.
5. Bill files sit on the public bucket under unguessable keys, like expense receipts (§11). Private bucket + signed URLs remains a follow-up.
6. Claude cost: one call per bill attempt (max 3), counted in the restaurant's daily Claude budget and `CLAUDE_DAILY_MAX_CALLS`.
7. Known limits: PDF page count is not checked (the API accepts up to 100 pages per request on 200k-context models, far beyond a bill); files over 20 MB in total are refused for reading.
```

Add to `CLAUDE.md`, after the "Unified Inventory Architecture" section:
```markdown
### Supplier bills (inventory v2)

Spec `docs/superpowers/specs/2026-10-05-inventory-sales-upgrades-design.md`; gated by `Restaurant.flags.supplierBillsV2`, AI reading additionally by `INVOICE_EXTRACTION_ENABLED=true`. `SupplierInvoice` (`supplierinvoices_v2`) is the only bill document; `services/v2/invoicePost.js` is the only code that turns a bill into stock (`referenceType: 'supplier_invoice' | 'supplier_invoice_void'` through `applyStockChange`) and learns `SupplierItem` memory. A bill attached on PO receive is `stockPosted: false` — the receipt already moved stock. Upload is create draft → `POST /bills/:id/files` (one file per request, nginx ~1 MB) → `POST /bills/:id/extract` (202; runner in `billExtraction.service.js`, stale sweep every 5 min). All bill I/O goes through the mutable `billDeps` object so tests can stub it.
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/scripts/billExtractionCheck.test.js`
Expected: PASS. Then run the whole Phase 2 server set and the full client v2 set to check for regressions:
`cd server && node --test src/services/v2/*.test.js src/controllers/v2/*.test.js src/models/v2/*.test.js src/middleware/requireSupplierBillsV2.test.js src/scripts/backfillPhase1.test.js src/scripts/billExtractionCheck.test.js`
`cd client && npx vitest run src/pages/owner/inventory/v2`
Expected: PASS apart from the baseline failures listed in Global Constraints.

- [ ] **Step 5: Commit**

```bash
git add server/src/scripts/bill-extraction-check.js server/src/scripts/billExtractionCheck.test.js docs/superpowers/specs/2026-10-05-inventory-sales-upgrades-design.md CLAUDE.md
git commit -m "docs(inventory): bill-reading go/no-go harness and the Phase 2 release checklist

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
