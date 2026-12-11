# Inventory sales-team upgrades — bills, GST, supplier ledger, PO tracking

**Status:** approved scope (owner, 2026-10-05) · **Branch:** `feat/inventory-sales-upgrades` off `origin/main` @ 728566d3
**Builds on:** inventory v2 (PR #120, merged 2026-09-29) and the epics roadmap `2026-09-27-inventory-v2-client-epics-roadmap.md` (this spec realises its E2, E4 and E5 and adds GST, the supplier ledger and PO tracking that the roadmap did not cover).

## 1. Purpose

The sales team collected feedback from restaurants. An audit of `main` (2026-10-05) found these inventory asks partly or not built:

| # | Ask (sales team's words, shortened) | Before this work |
|---|---|---|
| 3 | Purchase-order ingredient list should have a search bar | v2 PO screen cannot add items at all; legacy uses a plain `<select>` |
| 5 | "Add bill" option in inventory | Only an expense can carry a receipt photo; no invoice number, date, total, or link to stock |
| 6 | Add stock by uploading any bill (Hyperpure, Blinkit, Zepto…) | Not built |
| 7 | Stock history per item, with the invoice of each purchase | API exists, no UI, no invoice link |
| 8 | Enter MRP and IGST/SGST/CGST on a GST bill; remember and prefill next time for the same item | Not built; no tax fields on the purchase side |
| 9 | GST-exempt items (dairy, vegetables…) default to 0% GST, from government data | Not built |
| 12 | PO tracked in detail, with all invoices of that supplier's orders | Statuses exist; no invoices, no receipt history, no timeline |
| 13 | Supplier ledger: all purchases and a report up to date | Not built |

**Success:** a restaurant on inventory v2 can photograph a Hyperpure bill, check the extracted lines, and post it — stock goes up, each item's history shows the bill, the supplier's ledger shows the amount owed, GST is split correctly, and next time the same item's MRP and GST rate fill in by themselves.

## 2. Decisions (owner, 2026-10-05)

| Decision | Choice |
|---|---|
| Generation | **v2 only.** Legacy inventory is being retired (Slice 8b). Features appear only where `flags.inventoryV2` is on. |
| Bill reading | **Claude vision from the Node server** via the existing `@anthropic-ai/sdk` client (`services/claudeClient.js`). No OCR library. Every extraction is reviewed by a person before it touches stock. |
| Vendor integration | **Bill files only.** Hyperpure / Blinkit / Zepto are known bill *layouts* (presets), not APIs. |
| GST-exempt source | **Bundled HSN purchase-rate table** compiled from the official CBIC rate schedule, with source and effective date per row; the owner can override per item; the rate printed on a bill always wins. No live government API (none is freely available). |

## 3. Scope

**In:** items #3, #5, #6, #7, #8, #9, #12, #13 above, on inventory v2.

**Out (explicitly):** legacy inventory screens; vendor APIs; email-forward inbox (roadmap E5 optional part); input-tax-credit accounting / GSTR-2 reconciliation; three-way match beyond quantity (no price-variance approval workflow); TDS; multi-currency; e-invoice IRN validation; item #1 (AI change history), #4 (Chhotu), #14 (KDS) — not inventory.

## 4. Architecture overview

```
                 ┌───────────── Supplier (extended) ─────────────┐
                 │ gstin, stateCode, address, openingBalance      │
                 └──────────────┬────────────────────────────────┘
                                │ 1..n
                  ┌─────────────▼─────────────┐        ┌──────────────────────┐
                  │ SupplierItem (new)        │◄───────┤ IngredientV2 (+hsn,  │
                  │ memory: name/aliases,     │  n..1  │ gstRatePercent)      │
                  │ pack, lastPrice, MRP, GST │        └──────────▲───────────┘
                  └─────────────▲─────────────┘                   │ applyStockChange
                                │ learns on post                  │ referenceType
  upload ─► extraction ─► ┌─────┴──────────────────┐  post ───────► 'supplier_invoice'
  manual entry ─────────► │ SupplierInvoice (new)  │──────────────► StockLogV2
  PO receive "attach" ──► │ lines + GST + totals   │
                          └─────┬───────────┬──────┘
                                │ poId      │ allocations
                    PurchaseOrderV2         Expense (payment, supplierId)
                    (+receipts[])                 │
                                └──────► Supplier ledger (read model)
```

Pure, separately-tested units:

| Unit | File | Responsibility |
|---|---|---|
| HSN purchase-rate table | `server/src/data/hsnPurchaseRates.js` | Data only: `{hsn, description, ratePercent, keywords[], note, source, effectiveFrom}` |
| GST defaults | `server/src/services/v2/gstDefaults.js` | `suggestHsn(name, category)`, `rateForHsn(hsn, at)` |
| Purchase tax math | `server/src/services/v2/purchaseTax.js` | Line and invoice totals; CGST/SGST vs IGST split; rounding; GST-in-cost decision |
| Pack/unit parser | `server/src/services/v2/packParse.js` | "Amul Taaza 1L x 12", "Onion 5 kg", "Paneer 200g (Pack of 2)" → `{packQty, packSize, unit}` |
| Line matcher | `server/src/services/v2/invoiceMatch.js` | Bill line → SupplierItem alias (exact) → ingredient name (fuzzy) → unmatched |
| Bill extractor | `server/src/services/v2/invoiceExtract.js` | Calls Claude with a tool schema; returns raw structured bill; no DB |
| Invoice posting | `server/src/services/v2/invoicePost.js` | The only writer that turns a SupplierInvoice into ledger rows, cost updates and SupplierItem memory |
| Supplier ledger | `server/src/services/v2/supplierLedger.js` | Read model: opening, debits (invoices), credits (payments), closing, ageing |

## 5. Data model

### 5.1 Supplier (extend existing `models/Supplier.js`)

Add: `gstin` (15-char, validated format, uppercase, optional), `stateCode` (2-digit, derived from GSTIN when present, else editable), `address`, `openingBalance` (₹, default 0, amount owed before using RestroBomb), `openingBalanceAt` (date). The legacy model stays the single supplier model; v2 gets its own routes (§6.1). `items[]` (legacy ingredient refs) is ignored on v2.

### 5.2 IngredientV2 (extend)

Add: `hsnCode` (string, 4–8 digits, optional), `gstRatePercent` (Number, one of 0, 0.25, 3, 5, 12, 18, 28, 40 — validated against the table's allowed set), `gstRateSource` (`'hsn_default' | 'owner' | 'invoice' | null`). On create, `gstDefaults.suggestHsn` pre-fills hsn + rate with source `hsn_default`; the owner can change it (source `owner`); posting a bill whose printed rate differs records it on the SupplierItem, not the ingredient (the same item can be taxed differently by different suppliers, e.g. loose vs pre-packaged). The one exception: an ingredient with no rate yet (`gstRateSource: null`) takes the first posted bill's rate, with source `invoice`. `owner` is never overwritten by anything automatic.

### 5.3 SupplierItem (new, `supplieritems_v2`) — the "memory"

```
{ restaurantId, supplierId, ingredientId,
  supplierItemName, aliases: [String] (normalised, max 20),
  purchaseUnit, packSize,                // supplier's pack, in stock units
  lastPrice,                              // per purchase unit, pre-tax
  lastPricePerStockUnit,
  mrp,                                    // per purchase unit, as printed
  hsnCode, gstRatePercent,                // as last billed by THIS supplier
  lastBilledAt, lastInvoiceId,
  isPreferred, isActive }
unique (restaurantId, supplierId, ingredientId); index (restaurantId, supplierId), (restaurantId, aliases)
```

Prefill order for a line (#8): this supplier's SupplierItem → any SupplierItem for the ingredient (most recent) → IngredientV2 `gstRatePercent` → HSN default (only when defaults are enabled) → none (null, never 0). Backfill: one SupplierItem per IngredientV2 with a `supplierId`, `lastPrice = cost × packSize`.

### 5.4 SupplierInvoice (new, `supplierinvoices_v2`)

```
{ restaurantId, supplierId, invoiceNumber, invoiceNumberNorm, invoiceDate, dueDate,
  poId (ref PurchaseOrderV2, optional), receiptSeq (which PO receipt, optional),
  source: 'manual' | 'upload' | 'po_receive',
  status: 'draft' | 'extracting' | 'review' | 'posted' | 'failed' | 'voided',
  files: [{ url, key, contentType, bytes, sha256 }],
  vendorPreset: 'hyperpure' | 'blinkit' | 'zepto' | 'generic' | null,
  taxMode: 'intra' | 'inter' | 'unregistered',      // CGST+SGST / IGST / no GST
  gstInCost: Boolean,                                 // snapshot of the restaurant setting at post time
  lines: [{ ingredientId, supplierItemId, description, hsnCode,
            billedQty, billedUnit, packSize, stockQty,   // stockQty in the ingredient's stock unit
            mrp, unitPrice, discount, taxableValue,
            gstRatePercent, cgst, sgst, igst, cess, lineTotal,
            match: { status: 'matched'|'suggested'|'unmatched'|'ignored', confidence, by: 'alias'|'name'|'user' } }],
  totals: { taxable, cgst, sgst, igst, cess, roundOff, grandTotal, billedGrandTotal },
  stockPosted: Boolean,              // false when the stock came in through a PO receive
  extraction: { model, at, durationMs, warnings: [String], error, attempts },
  payment: { status: 'unpaid'|'partial'|'paid', paidAmount },   // derived by the ledger, cached
  postedAt, postedBy, voidedAt, voidedBy, voidReason, createdBy }
unique partial (restaurantId, supplierId, invoiceNumberNorm) where status in [posted]
index (restaurantId, supplierId, invoiceDate:-1), (restaurantId, poId), (restaurantId, status, createdAt:-1), (restaurantId, 'files.sha256')
```

- **Posting** (`invoicePost.js`, idempotent via a conditional `status: review|draft → posted` claim, same pattern as `receiveOrder`'s `receiveSeq`):
  1. validate every non-ignored line is matched and has `stockQty > 0`;
  2. if `stockPosted` — `applyStockChange(rid, lines→{ingredientId, delta: stockQty, unitCost: landedCostPerStockUnit}, {type:'purchase', referenceType:'supplier_invoice', referenceId: invoice._id, note: 'Bill <no> from <supplier>'})`;
  3. update `IngredientV2.cost` + `costHistory` (source `'invoice'`) when the landed cost changed;
  4. upsert SupplierItem memory (name/alias, pack, price, MRP, HSN, GST rate, lastBilledAt);
  5. on any failure after the claim, revert status to the pre-claim state (receive's restore pattern).
- **Landed cost per stock unit** = (taxableValue + (gstInCost ? cgst+sgst+igst+cess : 0)) / stockQty. Restaurant setting `settings.inventory.purchaseGstInCost` defaults to **true** (most restaurants pay 5% GST on sales and cannot claim input credit, so GST is a real cost).
- **Void**: a posted invoice can be voided by owner/manager with a reason; it writes reversing ledger rows (`referenceType: 'supplier_invoice_void'`) when `stockPosted`, never deletes. Cost is not rolled back (last-price-wins, consistent with today).
- **Duplicates** (#6, roadmap E5): same supplier + normalised invoice number → refuse post (409, link to the existing bill); same file sha256 → warn on upload.

### 5.5 PurchaseOrderV2 (extend) — tracking (#12)

Add `receipts: [{ seq, at, by, lines: [{lineId, arrived, damaged, unitCost}], invoiceId }]` appended by `receiveOrder` inside its existing claim. Derived (not stored): `invoiceStatus` = `none | partial | invoiced` from linked SupplierInvoices' totals vs received value. New read endpoint returns a **timeline**: created → sent (via) → confirmed (expected delivery) → each receipt (arrived/damaged per line) → each bill (number, total, file) → payments. Receiving gains an optional "attach bill" step that creates a `source:'po_receive'`, `stockPosted:false` SupplierInvoice prefilled from the receipt (stock already moved by the receipt; the bill adds tax, MRP, invoice number and the file).

### 5.6 Expense (extend) — payments for the ledger (#13)

Fix `poId` ref to `'PurchaseOrderV2'` (roadmap E2 bug). Add `invoiceAllocations: [{ invoiceId, amount }]`. A supplier payment **is** an Expense with `supplierId` (money-out stays in one place, so the cash drawer, day close and expense reports already see it). `paymentMode: 'credit'` is never a payment. PO cash-on-receipt (existing) allocates to the bill when one is attached.

### 5.7 StockLogV2 (extend)

Add `referenceType` values `'supplier_invoice'` and `'supplier_invoice_void'`.

## 6. API (all under `/api/v1/restaurants/:rid/inventory/v2`, `guards` = `requireInventoryAccess` + `requireActivePlan` + `requirePlanFeature('inventory')` + `requireInventoryV2`)

### 6.1 Suppliers and memory
- `GET|POST /suppliers`, `PATCH|DELETE /suppliers/:supplierId` — v2 supplier CRUD incl. GSTIN/state/opening balance (legacy routes untouched).
- `GET /suppliers/:supplierId/items` — SupplierItems with ingredient name/unit.
- `GET /prefill?supplierId=&ingredientId=` — the §5.3 prefill result for one line.
- `GET /gst/suggest?name=&category=` — HSN + rate suggestion; `GET /gst/rates` — the table (for pickers).

### 6.2 Bills (`billGuards` = guards + `requireSupplierBills` → `flags.supplierBillsV2`)
- `GET /bills?supplierId=&status=&from=&to=` · `GET /bills/:id`
- `POST /bills` (manual draft) · `PATCH /bills/:id` (draft/review only) · `POST /bills/:id/post` · `POST /bills/:id/void` (owner/manager)
- `POST /bills/upload` (multipart, 1–5 files, jpeg/png/webp/pdf, ≤10 MB each) → creates `extracting` draft, starts extraction, returns 202 `{ id }`
- `POST /bills/:id/retry-extraction`
- Upload/extraction additionally requires `INVOICE_EXTRACTION_ENABLED=true` (404 otherwise, like `MENU_EXTRACTION_ENABLED`) and a Claude budget slot (`claudeBudget.checkAndIncrementBudget(rid, planTier).allowed` + global cap) — 429 with a clear message when exhausted.

### 6.3 Stock history (#7)
- Extend `GET /stock/:ingredientId/history` with `from`, `to`, `before` (cursor), `limit≤200`, `type`; purchase rows resolve their source: `{ kind: 'bill'|'po'|'manual'|'expense', label: 'Bill INV-123 · Hyperpure', billId, poId, fileUrl }`.

### 6.4 PO tracking (#12) — `purchasingGuards`
- `GET /purchasing/orders/:poId/timeline`
- `POST /purchasing/orders/:poId/receive` gains optional `bill: { invoiceNumber, invoiceDate, fileIds? }` → creates the linked `po_receive` bill.
- `GET /purchasing/orders?supplierId=` filter (for "all orders and bills of this supplier").

### 6.5 Supplier ledger (#13)
- `GET /suppliers/summary?from=&to=` — per supplier: purchases in range, paid, outstanding (all-time), last bill date, overdue (bills past `dueDate`, default `invoiceDate + paymentTerms days`).
- `GET /suppliers/:supplierId/ledger?from=&to=` — opening balance, dated entries (bill debit, payment credit, void reversal), running balance, closing; `?format=csv`.
- `POST /suppliers/:supplierId/payments` — creates the payment Expense; allocations default oldest-unpaid-first, editable.

## 7. Extraction pipeline (#6)

1. **Upload**: files stored with `putPublicObject` under `supplier-bills/<rid>/<uuid>.<ext>` (unguessable keys; same exposure model as expense receipts — noted risk, §11). Images downscaled to ≤2000 px long edge with `sharp` (new dependency) before the model call; PDFs sent as document blocks (≤ 10 pages).
2. **Preset detection**: GSTIN / name / layout cues on the first page (Hyperpure = Zomato Hyperpure Pvt Ltd; Blinkit; Zepto) → `vendorPreset`; a preset adds layout hints and known unit patterns to the prompt and to `packParse`. Unknown → `generic`.
3. **Model call**: `AI_MODELS.smart`, one tool (`record_bill`) whose input schema is the bill: supplier name/GSTIN, invoice number/date, tax mode hints, lines `{description, hsn, qty, unit, mrp, rate, discount, taxable, gstRate, cgst, sgst, igst, cess, total}`, totals. `tool_choice` forces the tool. Timeout 60 s; one retry on transient errors; malformed output → `failed` with a readable error (never a 500).
4. **Normalise**: `packParse` per line → stockQty in the matched ingredient's unit via `utils/unitConvert`; `purchaseTax` recomputes every line and the totals; any line or total that differs from the printed value by more than ₹1 adds a warning (the printed value is kept for the user to see).
5. **Match**: `invoiceMatch` → SupplierItem alias exact → ingredient name similarity (token-set ratio ≥ 0.85 suggested, ≥ 0.95 matched) → unmatched. The supplier is matched by GSTIN, then name; unknown supplier → user picks or creates one.
6. **Review** (status `review`): the user fixes lines, maps unmatched ones (or creates an ingredient inline with HSN/GST prefilled), ignores non-stock lines (delivery fee, packaging charge — kept in totals, not in stock), then posts. Confirming a mapping learns the alias.
7. Runner: in-process async after the 202 (pattern of the menu-extraction runner), with a stale sweep that fails drafts stuck in `extracting` > 10 min.

## 8. Client (inventory v2 screens only)

| Where | Change |
|---|---|
| `inventory/order` → PoSheet (draft) | **#3** "Add item" with an always-visible search (`SearchableSelect searchable`), this supplier's items first with last price, then all bought ingredients; also "New order" → pick supplier → add items |
| `inventory/stock` → IngredientDetailsSheet | **#7** History section: dated rows (in/out/waste/count), filters, "Bill INV-123 · Hyperpure" chips opening the bill viewer; HSN + GST rate fields with the suggestion (**#9**) |
| New `inventory/bills` (gate `supplierBillsV2`) | **#5/#6** Bills list (status chips, supplier, total, paid); "Add bill" (manual) and "Upload bill" (camera/file); review screen with line table, match chips, tax mode, totals check, post |
| Bill line entry (manual and review) | **#8** MRP, rate, GST % (or CGST/SGST/IGST amounts), prefilled from memory; tax split follows supplier vs restaurant state |
| `inventory/order` → order detail | **#12** Timeline; "Attach bill" on receive; bills listed per order |
| `inventory/order` → Suppliers tab | GSTIN/state/address/opening balance fields; **#13** Ledger sheet (running balance, CSV), "Record payment"; summary columns (purchases, outstanding, overdue) |

## 9. Rollout and flags

- New `Restaurant.flags.supplierBillsV2` (default false) gates bills, uploads, ledger and payments. GST fields, SupplierItem memory, history UI and the PO search ship under the existing `inventoryV2` / `purchasingV2` flags.
- `INVOICE_EXTRACTION_ENABLED` env gates the AI path; manual bills work without it.
- Migration/backfill scripts (idempotent, `--dry-run` default): `backfill-supplier-items.js`, `backfill-ingredient-gst.js` (suggests only; writes source `hsn_default`, never overwrites `owner`).
- Plan gate: existing `inventory` feature (Growth+). Extraction counts against the restaurant's Claude daily budget.

## 10. Testing

- Pure units (`gstDefaults`, `purchaseTax`, `packParse`, `invoiceMatch`, `supplierLedger`): table-driven node:test, including GST split rounding (₹ to paise, round-off line), inter vs intra state, exempt lines, mixed-rate bills.
- Extraction: model call behind a seam (`__setExtractor`); fixtures = anonymised real bills' expected JSON. A live go/no-go harness (opt-in env) runs ≥ 20 real bills (≥ 5 each Hyperpure/Blinkit/Zepto + handwritten local) and reports line accuracy before `INVOICE_EXTRACTION_ENABLED` is turned on anywhere.
- Posting: ledger invariant (`verifyLedgerInvariant`) after post and void; idempotent double post; duplicate invoice 409; PO-receive bill never double-counts stock.
- Client: vitest + RTL per new sheet; gate tests for `supplierBillsV2`.

## 11. Risks

| Risk | Mitigation |
|---|---|
| Extraction errors put wrong stock in | Mandatory review; totals cross-check warnings; idempotent post; void with reversing rows |
| Bills are financial documents on a public-URL bucket | Unguessable keys (same as expense receipts today). Follow-up: private bucket + signed URLs (no helper exists yet) |
| HSN/GST rates change (e.g. the 2025 rate rationalisation) | Table rows carry `source` + `effectiveFrom`; printed bill rate always wins; owner override; table compiled and reviewed by the owner before release (plan task) |
| GST-in-cost assumption wrong for ITC-claiming restaurants | Per-restaurant setting, snapshotted on each bill |
| Claude cost | Per-restaurant daily budget + global cap; images downscaled; one call per bill |
| Legacy `Supplier` model shared by both generations | v2 routes add fields only; legacy screens ignore unknown fields |

## 12. Phases (each is its own plan; Phase 1 plan: `docs/superpowers/plans/2026-10-05-inventory-sales-upgrades-phase-1.md`)

| Phase | Items | Contents |
|---|---|---|
| **1 Foundation** | #3, #8 (memory), #9 | HSN table + `gstDefaults`; `purchaseTax`; Supplier/IngredientV2 fields; `SupplierItem` + backfill; v2 suppliers API + prefill; ingredient GST fields UI; PO add-item search |
| **2 Bills** | #5, #7, #12 | `SupplierInvoice`; manual bill entry + post + void; history endpoint + UI; PO receipts[], attach bill, timeline |
| **3 Upload** | #6 | upload, `sharp`, extractor, presets, `packParse`, `invoiceMatch`, review screen, dedupe, go/no-go harness |
| **4 Ledger** | #13 | Expense allocations, payments, `supplierLedger`, summary, CSV, UI |

## 13. Phase 1 release checklist (before any outlet sees GST defaults)
1. Owner verifies every row of `server/src/data/hsnPurchaseRates.js` against the current CBIC goods rate schedule and sets `HSN_TABLE_META.ownerReviewed = true` in a reviewed commit.
2. Run `node src/scripts/backfill-ingredient-gst.js` (dry run), review the count per outlet, then `--apply`.
3. Run `node src/scripts/backfill-supplier-items.js` (dry run), then `--apply`.
4. HSN defaults are gated in code by `gstDefaultsEnabled()` (`server/src/services/v2/gstDefaults.js`): while `ownerReviewed` is false no outlet gets a default — ingredient create writes none, gst-suggest answers `{ suggestion: null, enabled: false }`, prefill falls to none, and the GST backfill refuses `--apply`. Set `ownerReviewed: true` after the review in step 1; `HSN_DEFAULTS_ENABLED=true` is for staging only, never production.
5. Both backfills print counts per outlet and refuse a missing or invalid `--restaurant`; each `--apply` first writes a rollback snapshot to `server/backfill-snapshots/` (git-ignored) — keep it until the run is verified.

## 14. Phase 2 release checklist (bills, history, PO tracking, upload)

Plan: `docs/superpowers/plans/2026-10-05-inventory-sales-upgrades-phase-2.md` (its "Deviations" table records where the build differs from §6.2 and §7: one-file-per-request uploads, client-side image shrinking instead of `sharp`, structured outputs instead of a forced tool, `claude-opus-5-5` via `CLAUDE_MODEL_VISION`, containment matching).

1. No migration. New collection `supplierinvoices_v2`. Its indexes, and SupplierItem's, are built explicitly at boot with `createIndexes()` in `server/src/config/db.js` (production runs with autoIndex off); the server refuses to start if they cannot be built. After deploy, confirm the partial unique index on `(restaurantId, supplierId, invoiceNumberNorm)` exists.
2. Turn on per outlet: `flags.supplierBillsV2 = true` (requires `inventoryV2`; PO attach-bill also needs `purchasingV2`). Manual bills work with the env flag off.
3. Before `INVOICE_EXTRACTION_ENABLED=true` anywhere: run `BILL_EXTRACTION_LIVE=1 node src/scripts/bill-extraction-check.js <dir>` on ≥ 20 real bills (≥ 5 each Hyperpure / Blinkit / Zepto / handwritten). Go = ≥ 90 % lines right overall and no vendor under 80 %.
4. nginx: prod refuses bodies over ~1 MB. Photos are shrunk on the phone and fit; a PDF bill over 1 MB is refused in the app with a message. To accept larger PDFs, raise `client_max_body_size` to 10m for `location ~ /inventory/v2/bills/.+/files$` on the API server — server-side config, not in this repo.
5. Bill files sit on the public bucket under unguessable keys, like expense receipts (§11). Private bucket + signed URLs remains a follow-up.
6. Claude cost: one call per bill attempt (max 3), counted in the restaurant's daily Claude budget and `CLAUDE_DAILY_MAX_CALLS`; the go/no-go harness calls Claude directly and is not counted in those budgets.
7. Known limits: PDF page count is not checked (the API accepts up to 100 pages per request on 200k-context models, far beyond a bill); files over 20 MB in total are refused for reading.

## 15. Phase 4 detailed design — supplier ledger (#13)

Plan: `docs/superpowers/plans/2026-10-06-inventory-sales-upgrades-phase-4.md`. This section refines §5.6 and §6.5 now that Phases 1–2 exist; where it differs, this section wins.

### 15.1 What counts, per supplier (v2 data only)

| Source | Ledger entry | Side | Date | Takes part in settlement |
|---|---|---|---|---|
| `Supplier.openingBalance` ≠ 0 | Opening balance (> 0) / Opening advance (< 0) | debit / credit | `openingBalanceAt`, else the earlier of supplier `createdAt` and its first entry | yes |
| SupplierInvoice `posted` | Bill `<no>` — `totals.grandTotal` | debit | `invoiceDate`, else `postedAt` | yes |
| SupplierInvoice `voided` (was posted) | Bill `<no>` **and** "Bill `<no>` voided" | debit + credit | `invoiceDate` / `voidedAt` | no (the pair nets to zero) |
| PurchaseOrderV2 delivery (each `receipts[]` entry, plus quantity received before receipts existed) whose `invoiceId` is not a currently posted bill | "`PO-12` delivery 2 — no bill yet", value = Σ arrived × unit cost (pre-tax, as §5.5's received value) | debit | receipt `at` | yes |
| — reduced oldest-first by Σ `totals.taxable` of posted bills linked to that PO without a `receiptSeq` (a manual bill for the PO) | | | | |
| Expense `type:'expense'`, `supplierId`, approved, not voided, `paymentMode:'credit'` | Bought on credit | debit | `occurredAt` | yes |
| Expense as above, any other mode | Payment · `<mode>` | credit | `occurredAt` | yes |
| Expense as above with `inventoryItems` (quick purchase paid on the spot) | Bought and paid on the spot **and** the payment | debit + credit | `occurredAt` | no (pair) |
| Expense `approval.status: 'pending'` | not in the balance; listed under "Awaiting approval" | — | — | — |

- **Cut-off:** when `openingBalanceAt` is set, everything dated before it is left out (the opening balance stands for it). A voided bill is kept or dropped as a pair by its bill date.
- **Balance** = Σ debits − Σ credits. Positive = we owe the supplier; negative = advance with the supplier.
- **Any expense with a `supplierId` is a supplier payment** (§5.6): an owner who already logs supplier payments on the Expenses screen sees them in the ledger without re-entering anything.

### 15.2 Settlement (which bills are paid)

Integer paise. Credits in date order: (1) explicit `Expense.invoiceAllocations` to the named bills, each capped at what that bill still owes; (2) a payment carrying `poId` (PO cash on receipt) settles that PO's bills and deliveries oldest first; (3) whatever is left joins a pool. After all credits, the pool settles every remaining debit oldest first; what the pool still holds is the advance. So `balance = Σ outstanding − advance` always (tested invariant). Allocations are a preference, never a second balance: an allocation to a bill later voided simply returns to the pool. Allocations are **computed on read**, not cached on `SupplierInvoice.payment` (deviation from §5.4: a cache goes stale when a payment is edited or voided on the Expenses screen).

- **Bill payment status**: outstanding 0 → `paid`; less than the bill → `partial`; else `unpaid`.
- **Due date**: `SupplierInvoice.dueDate`, else bill date + `Supplier.paymentTermsDays` (new integer 0–365, null = no terms). Deliveries and credit purchases: date + terms. No terms and no `dueDate` → never overdue.
- **Overdue** = Σ outstanding of debits whose due date is before now. **Ageing** buckets of outstanding by age since the debit date: 0–30, 31–60, 61–90, 90+ days.

### 15.3 API (under `billGuards` — `flags.supplierBillsV2`)

- `GET /suppliers/summary?from=YYYY-MM-DD&to=YYYY-MM-DD` (default: current month in the restaurant's timezone) → per supplier (active, plus inactive with a non-zero balance): `purchases` and `paid` in range, all-time `balance`, `advance`, `overdue`, `lastBillAt`, `ageing`.
- `GET /suppliers/:supplierId/ledger?from=&to=` (default all-time to today) → `openingBalance` (before `from`), `entries[]` with running `balance`, `closingBalance`, period totals, `bills[]` with paid/outstanding/status/due, `pending[]`, `overdue`, `ageing`. `&format=csv` → `text/csv` (formula-injection safe).
- `POST /suppliers/:supplierId/payments` `{ amount, paymentMode: cash|upi|card|bank, cashSource?, paidAt?, expenseCategoryId?, reference?, allocations?: [{ invoiceId, amount }] }` → creates the payment Expense. An owner's payment is approved; a manager's payment at or above `settings.expenses.approvalThreshold` (default 2000, the same gate as the Expenses screen) is created `approval.status: 'pending'` and the ledger lists it as awaiting approval until the owner approves it. Response `{ payment, balance, pending }`. Owner/manager only (deviation: no cashier approval flow — a cashier still records via the Expenses screen, which feeds the ledger). `allocations` omitted → oldest-due posted bills first; `[]` → on account.
- Bills list and bill read return a computed `payment: { status, paid, outstanding }` for posted bills.
- Voiding a payment uses the existing `POST /expenses/:id/void` (owner/manager). Ledger rows carry `voidable`: only a plain payment (settles, no `poId`) can be voided from the ledger; a spot-purchase payment (voiding reverses stock) or a PO cash-on-receipt payment (the PO stays marked paid) shows "Void from Expenses".

### 15.4 Known limits

- A manual bill for goods that arrived on a PO but was not linked to that PO counts twice (bill + "no bill yet" delivery). Phase 2 already warns at bill entry; the ledger shows both lines so it can be spotted and fixed by linking or voiding.
- Two payments recorded at the same moment can both allocate to one bill; settlement caps each bill at its total, so the balance stays right and the excess goes to the pool.
- Legacy purchase orders are not in the ledger (v2 only, §2).
- A PO paid in cash on receipt records the pre-tax receipt value; when its bill carries GST, the GST part stays owed until a payment for it is recorded. Follow-up: offer cash at the bill total when a bill is attached on receive.
- The P&L counts expenses on a cash basis: a purchase logged as 'credit' (udhaar) and its later payment are both expenses, so the P&L counts that purchase twice. Pre-existing; follow-up.

### 15.5 Phase 4 release checklist

1. No migration. `Supplier.paymentTermsDays` and `Expense.invoiceAllocations` default empty; `Expense.poId` now refs `PurchaseOrderV2` (only `populate` is affected; nothing populates it).
2. The ledger and payments appear wherever `flags.supplierBillsV2` is on.
3. For an outlet that has been paying suppliers outside RestroBomb, set each supplier's opening balance **and** its as-of date before switching on, or older bills will show as owed; past supplier expenses (including legacy PO cash) will otherwise show as an advance.

### 15.6 Build notes

- Ledger and payment dates (`from`, `to`, `paidAt`) must be real calendar dates (`isRealYmd` in `supplierLedger.controller.js`); `2026-02-31` answers 400 `That date is not valid`.
- On the Suppliers tab, the ledger sheet steps aside while the Record payment sheet is open (only one sheet mounted, so Esc closes one) and comes back after.
- The payment sheet keeps amount and Save disabled until the supplier's bills have loaded, so a payment cannot silently go on account.
- The ledger sheet ignores late responses from an older date range.
