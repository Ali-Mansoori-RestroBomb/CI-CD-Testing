# Inventory v2 — client epics roadmap (sizes, invoices, counting, smart purchasing)

**Status:** draft for owner review, 2026-09-27
**Base:** `feat/inventory-redesign` @ 01c4bd77 (slices 3–8a + S13 built, NOT on `main`, no outlet on v2 yet)

Four client epics, analysed against the v2 code as it stands, then cut into slices.

---

## 1. Gap analysis

### Epic 1 — Size-based deduction (packaging / cups by size)

**Already exists in v2** — this epic is mostly finishing, not building:

- `RecipeV2.lines[]` carries `variants[{key,label,qty}]` (how much per size) and `when.variantKey` / `when.orderType` (does this line fire at all). `server/src/models/v2/Recipe.js:24-41`.
- `collectOrderDeltas` honours both: `conditionHolds` (`services/v2/orderScopes.js:49`) and `lineQuantity` → `resolveLineQuantity` (key, then label, then base qty).
- Order lines persist `variantKey` / `variantLabel` (`models/Order.js:56-57`); packaging is ordinary rule lines (item / category / option / bill / order_type scopes).
- `GET /recipes/item/:id` returns the dish's real `variantOptions`; the editor's Packaging tab writes `when.variantKey` lines ("Large cup only on Large").

**Gaps:**

| # | Gap | Where |
|---|---|---|
| G1 | Category and add-on rules get `variantOptions: []` — "all coffees: Small cup on Small, Large cup on Large" cannot be set once; owner must repeat per dish | `controllers/v2/recipe.controller.js:100-106` |
| G2 | No UI to *create* a category or add-on rule — `RecipesV2` only opens uncovered dishes, existing rules, bill, order types | `client/.../v2/RecipesV2.jsx:87,118,152,161` |
| G3 | Combo components deduct at the **combo's** size, ignoring `comboSelections[].variantId` / `comboItems[].variantId` | `orderScopes.js` step 6 |
| G4 | Silent failure modes: a sized dish whose rules ignore size (every size uses a Small cup), and a rule keyed on a size the menu no longer sells (renamed key → line never fires). Neither is reported | `services/v2/recipeCoverage.js` |
| G5 | No way to see "what does a Large Latte on delivery take out of stock?" before real orders prove it | — |
| G6 | Legacy `ModifierOption.variantLinks` (size-specific add-on stock) is not migrated; an option with *only* variantLinks is skipped entirely | `scripts/migrate-inventory-v2.js:327-363` |

Not a gap: AC / non-AC. Zone pricing is not a size; `zonePrices` never reach the order. Items modelled with `ac`/`non_ac` price-variant keys already work through `when.variantKey`.

### Epic 2 — Invoice parsing & inwarding

**Exists:** receive writes stock through `applyStockChange(... {type:'purchase', referenceType:'purchase_order'})` (`purchaseReceive.controller.js:140`); the daily register picks purchases up from the ledger automatically (`register.controller.js:57-85`) — so "inward into today's stock" = post ledger rows, nothing more. Upload pipeline: multer + `putPublicObject` (R2 / DO Spaces), `expenses.routes.js:12`. `Expense` holds `receiptUrl`, `supplierId`, `poId`, `inventoryItems[]`.

**Missing:** everything else. `inventory_scan.py` is not OCR (it re-runs alerts); `document_parser.py` is regex over plain text; no vision call anywhere. No invoice / draft model, no line→ingredient matching, no supplier item-name aliases, no `referenceType: 'invoice'`, no pack-unit normalisation of free-text ("Amul Taaza 1L x 12").

### Epic 3 — Staff count & reconcile UI

**Exists:** `DailyRegisterV2` (grouped by location, progress bar, submit/reopen), `CountItSheet`, `VarianceTab`, variance bands + reasons on `DailyStockV2`.

**Gaps:** kitchen and supervisor roles cannot reach inventory at all (nav `OwnerLayout.jsx:51,97,100`; `roleMatrix.js:41-48`); register is an owner-style table, not a one-item-at-a-time count flow; no pack+loose entry ("3 boxes + 7 pcs"); variance reason asked in a report, not at count time; no draft resume if the phone sleeps mid-count. Known blocker: submit-vs-reopen race on `requireDailyRegisterV2` (memory: keep `dailyRegisterV2` off until fixed) — must be fixed inside this epic.

### Epic 4 — Smart PO & multi-vendor WhatsApp quoting

**Exists:** `PurchaseOrderV2` draft→sent→partial→received; `reorder.js suggestQuantity` (par + lead-time cover, whole packs, minus on-order) grouped per supplier; `poMessage.js` text + `wa.me` link; Meta Cloud API outbound (`whatsapp.service.js`, template send gated on unset `META_WA_PO_TEMPLATE`); Brain `expected_stock` / `par_suggester` repointed to v2.

**Gaps:**
- **One supplier per ingredient** (`Ingredient.supplierId`). No supplier↔item catalog, no per-supplier price / pack / last-ordered, so "items this vendor supplies + their last price" and "items with multiple vendors" are both unrepresentable. `Supplier.items[]` points at legacy ingredients and is ignored on v2. → **needs a `SupplierItem` model; this is the foundation for Epics 2 and 4.**
- No free-form "pick supplier → add items" PO; POs come only from suggestion groups.
- Reorder qty is Node-only, 30-day flat average; no weekday/seasonal forecast; Brain has no per-item order-quantity endpoint.
- WhatsApp inbound is a stub (`app.js:157-172`, `// TODO`); no signature verification; no approved templates; Baileys sessions have no inbound handler either. `Supplier` has no WhatsApp opt-in.
- `Expense.poId` refs legacy `PurchaseOrder` while storing v2 ids (populate misses).

---

## 2. New libraries / external APIs

| Need | Recommendation | Notes / constraints |
|---|---|---|
| Invoice OCR + extraction | **Claude vision via existing `@anthropic-ai/sdk`** (PDF document blocks + image blocks, structured output via tool schema). No OCR library. | Already a dependency (`services/claudeClient.js`). Evaluate on ~20 real client invoices (Hyperpure, Blinkit, Zepto, handwritten local vendor) before committing. Fallbacks if accuracy is short: Google Document AI Invoice Parser or AWS Textract `AnalyzeExpense` — new vendor, new creds, per-page billing. |
| Photo downscale | `sharp` (new server dep) | 12 MP phone photos cost tokens and time; resize to ~2000 px long edge before the model call. |
| Upload size | multer limit 5 MB → 10–15 MB for multi-page PDFs | `expenses.routes.js:12` pattern. |
| Hyperpure / Blinkit / Zepto | **No public buyer-side APIs that I know of — confirm with client.** Treat them as known invoice *layouts*: a vendor hint sharpens the prompt and the unit parser. | Ingestion = upload, or (later slice) email-forward inbox. |
| Email-forward inbox (optional) | SendGrid Inbound Parse / Postmark Inbound / Mailgun Routes / Cloudflare Email Workers | New vendor + per-restaurant address (`invoices+<rid>@…`). Defer until upload proves value. |
| WhatsApp quoting | **Meta Cloud API (already wired)** + new `META_WA_APP_SECRET` for `X-Hub-Signature-256` inbound verification | Business-initiated messages to vendors need **pre-approved utility templates** (approval takes hours–days, per-message charges apply; free-form only inside 24 h of vendor's last message). Build inbound handler (currently TODO). **Avoid Baileys for this**: unofficial, ban risk on the restaurant's own number, no inbound handler. |
| Quote replies | Tokenised public quote form link inside the template (vendor taps → fills price/qty/lead time) | Structured data, no free-text parsing. LLM parse of a free-text reply as fallback only. |
| Brain forecast | No new libs (pandas already in Brain) | Weekday-weighted demand + lead time; reuse `expected_stock` pattern. |

---

## 3. Roadmap — slices

Each slice ships behind existing flags (`inventoryV2`, `purchasingV2`, `dailyRegisterV2`) plus a new flag where marked, and is independently testable.

| Slice | Epic | Scope | Depends on |
|---|---|---|---|
| **E1 Size-aware deduction, finished** | 1 | G1–G6 above: sizes on category/add-on rules, create those rules from UI, combo components at own size, size coverage warnings, "try an order" preview, variantLinks migration | — |
| **E2 Supplier catalog** | 4a (foundation for 2) | `SupplierItem {supplierId, ingredientId, supplierItemName, aliases[], purchaseUnit, packSize, lastPrice, lastOrderedAt, isPreferred}`; backfill from `Ingredient.supplierId` + `cost`; receive writes `lastPrice` per supplier; suppliers API moved under `/v2`; fix `Expense.poId` ref | E1 not required |
| **E3 Supplier-scoped PO** | 4a | "New order → pick supplier → only their items, last price, pack math"; suggestions grouped by preferred SupplierItem | E2 |
| **E4 Invoice ingest core** | 2 | upload (PDF/photo) → `InvoiceDraft` (status `extracting / review / posted / failed`) → Claude extraction → match lines via SupplierItem aliases + fuzzy name → review screen (edit, map unknown, create ingredient) → post via `applyStockChange({type:'purchase', referenceType:'invoice'})` + cost update + optional Expense; learn alias on confirm; idempotent post; optional "match against open PO" | E2 |
| **E5 Vendor presets + inbox** | 2 | Hyperpure / Blinkit / Zepto layout hints + unit normalisation tests on real samples; duplicate-invoice detection (supplier + invoice no.); optional email-forward inbox | E4 |
| **E6 Staff count mode** | 3 | fix register submit/reopen race; kitchen/supervisor access (count-only); full-screen one-item-at-a-time count by location; pack+loose entry; reason chips at count time for out-of-band variance; draft autosave/resume; simplified reconcile summary | independent — can run parallel to E2–E5 |
| **E7 Brain reorder quantity** | 4b | Python `reorder_forecast` (weekday-weighted demand × lead time + safety − stock − on-order) → Node proxy; PO lines show "AI suggests N (why)" next to rule-based qty; plan-gated | E3 |
| **E8 WhatsApp quote requests** | 4c | Meta templates (quote request, PO), `META_WA_APP_SECRET` inbound verification + handler, supplier WA opt-in, `QuoteRequest` / `QuoteResponse` models, tokenised public quote form | E2 |
| **E9 Compare & award** | 4c | compare table (price, pack, lead time, last-price delta), award per line (split across vendors) → auto-create PO per winning vendor → send via template | E8, E3 |

Suggested order: **E1 → E2 → E3 → E4 → E5**, with **E6** in parallel once someone is free, then **E7 → E8 → E9**.

## 4. Decisions needed from the owner

1. **Branch base.** Build on `feat/inventory-redesign` (unmerged, no outlet live) or wait for slices 3–8a to hit `main`? Recommendation: new branch per slice off `feat/inventory-redesign`, merged back into it.
2. **Extraction host (E4).** Node `claudeClient` (file already in memory, simpler) vs Brain Python (keeps "AI lives in Brain", reuses `brainBudget`). Recommendation: Node for the call, `brainBudget` for the cap.
3. **WhatsApp channel (E8).** Meta Cloud API with RestroBomb's business number sending on the restaurant's behalf vs each restaurant's own WABA. Affects template approval and who pays per message.
4. **Aggregator APIs.** Does the client have any Hyperpure / Blinkit / Zepto business API access, or is it invoice files only?
