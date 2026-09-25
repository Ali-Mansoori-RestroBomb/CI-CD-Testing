# SDD ledger — plan: docs/superpowers/plans/2026-09-24-inventory-redesign-slice-6-purchasing.md

Spec: `docs/superpowers/specs/2026-08-11-rule-conditions-and-purchasing-design.md` (Part B §4)
Worktree: `~/Desktop/restrobomb.worktrees/inventory-redesign`, branch `feat/inventory-redesign`.
Start HEAD `40e2b5fc`. Slice ends at `090c2221` (Task 13); this note (Task 14) adds one
docs commit on top.

## Pre-flight scan

Verified in code before dispatch: `sendWhatsAppTemplate` exported (`whatsapp.service.js:82`);
`Expense` has `supplierId`+`poId`; `StockLogV2` `referenceType` enum has
`purchase_order`/`expense`/`expense_void`; `IngredientV2` has
`kind`/`purchaseUnit`/`packSize`/`supplierId`/`costHistory` (source enum incl.
`purchase_order`); `migrate-inventory-v2` has `buildIdMap`/`migrateLedger`/`rollback`/
`runMigration`; `Restaurant.flags.dailyRegisterV2` @1201; `expenses.controller` has local
`refuseIfInventoryV2` (@45, callers @70,@259), `voidExpense` exists; `App.jsx:276`
inventory/order route; `legacyRefusal.test.js` exists; `server/src/models/expense.test.js`
is `node:test`.

| Pair / task | Produces → consumes | Finding |
|---|---|---|
| T1→T5 | `requirePurchasingV2` → `purchasingGuards` | ok |
| T2→T5,T7,T9 | `createWithNumber`/`OPEN_STATUSES`/model → controllers, tests, migration | ok |
| T3→T4 | `averageDailyConsumption` → `buildSuggestions` | ok |
| T4→T5 | `buildSuggestions` → `getSuggestions` | ok |
| T5→T6,T7 | `purchasing.controller` (append), `totalOf` → receive | ok; T5/T6/T7 all edit `stock.routes.js` sequentially |
| T6 → T11 | send contract `{delivered,text,waLink,mailto}` → PoSheet | ok |
| T7 → T10/T12 | receive body `{receiveSeq, lines[{lineId,arrived,damaged,unitCost}]}` → api + ReceiveSheet | consistent |
| T8 ↔ T7 | both write purchase rows; different `referenceType` | ok |
| T10 → T11,T12 | api + packMath | ok |
| T11 ↔ T12 | PoSheet created T11, modified T12 to open ReceiveSheet | T11 text said Receive "opens ReceiveSheet (Task 12)" before it existed → R2 |
| T13 ↔ T11 | supplier link set on ingredient; suppliers tab uses legacy endpoints | ok |

## Rulings

- **R1** — PoSheet shows "Send on WhatsApp" unless the supplier is loaded AND has no
  phone; "Send by email" only when supplier email is known; "Copy order" always. If the
  server returns `waLink: null` for a WhatsApp send, fall back to the copy flow. Reason:
  test (c)'s fixture has no supplier and must still pass; spec §4.5's fallback is
  preserved. Cost if wrong: a WhatsApp button visible for a supplier whose list failed to
  load; tapping it degrades to copy, never marks sent.
- **R2** — Task 11's PoSheet omits the Receive button (or renders it only via a prop Task
  12 wires); Task 12 adds it. Reason: keeps each task's tests self-contained. Cost if
  wrong: none; Task 12 adds it.
- **R3** — Task 8 runs `expense.test.js` with `node --test` (it imports `node:test`).
  Reason: global constraint — server tests use `node --test`. Cost if wrong: none.
- **R4** — Task 14's implementer runs the automated suites and writes docs only; the
  dev-DB flag flip + UI walk is handed to the user as a checklist, not run by a subagent.
  Reason: writing to a shared DB is outside the worktree; the UI walk needs a human. Cost
  if wrong: the walk is delayed until the user runs it.
- **Task 7, I1** — fold the PO state write (lines `receivedQty`/`damagedQty`/`unitCost`,
  `status`, `totalAmount`, `receivedAt`) into the claim's `findOneAndUpdate`, filtered on
  `{_id, restaurantId, receiveSeq: seq, status ∈ open, updatedAt: po.updatedAt}` +
  `$inc receiveSeq`; then `applyStockChange`; if `applyStockChange` throws, compensate by
  restoring the pre-read lines/status/totalAmount/receivedAt conditional on
  `receiveSeq: seq+1` (seq stays bumped) and rethrow. Reason: D6's intent (one winner,
  incremental) holds under concurrency, and a cancel/draft-edit can no longer be
  overwritten; `applyStockChange` validates before writing, so a throw leaves no ledger
  rows. Cost if wrong: if compensation itself fails, the PO shows received without
  stock (logged; operator re-adds with Add stock).
- **Task 7, I2** — each cash receipt books its own approved expense valued at THIS
  receipt (Σ arrived × effective unitCost, round2), linked by `poId`; the
  `paymentStatus !== 'paid'` skip is dropped; `paymentStatus='paid'`,
  `paidExpenseId`=latest. Reason: partial deliveries paid as they arrive is the
  market-buying case; all expenses stay findable by `Expense.poId`. Cost if wrong: an
  owner who pays once at the end gets one expense per cash receipt anyway, which is what
  they did.
- **Task 7, amends I1** — the claim token is an exact-match `lines: po.lines` (the
  implementer measured `updatedAt` ms-collisions ~60% under back-to-back writes); the
  status filter still catches a cancel. Reason: `lines` is the only field the receipt
  overwrites. Cost if wrong: a concurrent notes/supplier edit is not detected (harmless —
  the receipt doesn't overwrite them).
- **Task 8, I1** — on a v2 void, resolve each item id: an owned `IngredientV2` id → use
  it; else the `IngredientV2` twin with `{legacyId: id, legacySource: 'ingredient'}` → use
  the twin (the migration's opening balance included that purchase, so reversing on the
  twin is correct); if any item resolves to neither → 409 naming it, nothing voided. Also
  assert `applyStockChange`'s applied count equals items reversed. Reason: keeps stock
  honest across cutover. Cost if wrong: a rare pre-cutover void with a deleted ingredient
  is blocked until the operator fixes it.
- **Task 9, I1** — per-PO try/catch in `migratePurchaseOrders`: on `11000` duplicate
  `poNumber`, retry once with `${poNumber}-${last4 of legacy _id}`; any other error →
  `skipped.push({poNumber, reason: err.message})` and continue; truncate legacy notes to
  1000 chars on copy. Reason: an open order at cutover must stay receivable (D10), and
  one bad row must not abort a migration whose ledger already committed. Cost if wrong: a
  renamed PO number the vendor won't recognise (printed in `skipped`/the report so the
  operator sees it).
- **Task 11** — fix round 1 also took three minors because they were cheap and on the
  same code: non-integer-pack lines fall back to stock-unit input (migrated D10 drafts);
  a 502 template failure keeps text/waLink/mailto so the copy/share fallback is offered;
  no-supplier group lines are read-only. Cost if wrong: slightly larger fix diff.
- **Task 12, R5** — Damaged mode sends `damaged` = entered amount and
  `arrived = max(0, outstanding − damaged)`; Short sends `arrived` = entered, `damaged`
  0; All arrived sends `arrived` = outstanding, `damaged` 0. Lines with outstanding 0 are
  shown read-only and sent as nothing. Reason: server receive
  (`purchaseReceive.controller.js:94-141`) adds only `arrived` to stock and records
  `damaged` separately, so damaged goods must not also count as arrived. Cost if wrong: an
  owner who got N good + M damaged on top of the order under-counts stock by M; fixable
  with Add stock.
- **Task 13** — accept `listStock` (`stock.controller.js`) now returning
  `purchaseUnit`/`packSize`/`packLabel`/`supplierId` per row, outside the brief's file
  list — `IngredientDetailsSheet`'s row comes from `listStock` and resends the whole form
  on save, so without it any unrelated edit would blank a saved supplier/pack. Reason:
  additive fields, tested. Cost if wrong: slightly larger `/stock` payload.

## Tasks

Task 1: `requirePurchasingV2` gate. ⚠️ gate-mounting-order question resolved: Task 5 mounts
via `purchasingGuards = [...guards, requirePurchasingV2]`. Complete (commits
`40e2b5f..9ebb047`, review clean).

Task 2: `purchaseorders_v2` model, race-safe PO numbers (`createWithNumber`,
`OPEN_STATUSES`). 5 tests; mutation step run. Complete (commits `9ebb047..35bb3ff`,
review clean).

Task 3: one average-daily-usage source shared by cadence and reorder
(`averageDailyConsumption`). 4 tests; cadence refactor behaviour change flagged by the
plan. Complete (commits `35bb3ff..fcb24bd`, review clean).

Task 4: reorder suggestions (`buildSuggestions`), rounding to whole purchase units. 11
tests. Complete (commits `fcb24bd..20b9160`, review clean).

Task 5: purchase order drafts, edits, cancel. 9 tests. Complete (commits
`20b9160..0f9cd9b`, review clean).

Task 6: send a PO — WhatsApp share link by default, Meta template only when approved. 4
message + 6 controller tests; `Restaurant` not loaded in test → 'our restaurant' fallback,
code has `.catch`. Complete (commits `0f9cd9b..079a21d`, review clean).

Task 7: receive a PO line by line through the ledger — the highest-risk task in the
slice. 11 tests.
- Note: `Expense.poId` ref is the legacy `'PurchaseOrder'` string but stores a
  `PurchaseOrderV2` id — `populate()` would miss.
- Review → Needs fixes: **I1** unconditional PO write-back after claim (lost
  `receivedQty` under concurrent receipts; could undo a cancel) — plan-mandated; **I2**
  cash on a 2nd partial receipt was silently dropped by the `paymentStatus !== 'paid'`
  guard — plan-mandated. See Rulings above (I1, I2, amends-I1).
- Pre-existing flake noted: `register.controller.test.js` `submitRegister` under parallel
  `node --test` (not this slice — see Task 14 evidence below).
- Fix round 1/5 (2 Important addressed + minors 3,4 addressed, 0 Important open; commits
  `2c9ce14..678da82`).
- Complete (commits `079a21d..678da82`, review clean after 1 fix round).

Task 8: expense stock purchases move v2 stock instead of refusing.
- Review → Needs fixes: **I1** `voidExpense` on v2 silently no-ops the stock reversal
  when `inventoryItems` ids are legacy `Ingredient` ids (expense created pre-cutover,
  voided post-cutover); `applyStockChange` skips unowned ids; the deleted legacy-refusal
  test left it untested — plan-mandated. See Ruling Task 8-I1 above.
- Pre-existing failures noted (implementer confirmed via `stash`): `expenses.controller.test.js`
  summary block 2 timeouts (`node:test`); `closeShift` netting 1 vitest.
- Fix round 1/5 (1 addressed, 0 open; commits `a6a05ec..ea443ab`).
- Complete (commits `678da82..ea443ab`, review clean after 1 fix round).

Task 9: migration carries open purchase orders across.
- ⚠️ legacy unitCost unit — resolved: legacy `Ingredient` has no `packSize`/
  `purchaseUnit` (only `costPerUnit`), so legacy PO `unitCost` is per stock unit; copying
  it as-is is right (the unit-family mismatch between legacy and the v2 twin is the
  handoff §3.2.1 gap, out of scope here).
- Review → Needs fixes: **I1** `migratePurchaseOrders` had no per-PO error handling — one
  bad legacy PO (duplicate `poNumber`, or notes >1000) threw out of `runMigration` after
  the ledger had already committed — plan-mandated. See Ruling Task 9-I1 above.
- Fix round 1/5 (1 addressed, 0 open; commits `86f1bed..bdc6a81`).
- Complete (commits `ea443ab..bdc6a81`, review clean after 1 fix round).

Task 10: purchasing API client and pack/unit conversion (`packMath`). Complete (commits
`bdc6a81..b25cc3f`, review clean).

--- PAUSE (user, 2026-09-24): stopped after Task 11 (incl. its review). Tasks 12-14 +
final whole-branch review deferred to a later session. ---

Task 11: Order supplies — what to order, drafts per supplier, honest send.
- Review → Needs fixes: spec ❌ "Copy order" (via manual) opened `waLink` instead of the
  clipboard (broke R1); spec ❌ a supplier-fetch failure hid WhatsApp entirely (R1 says
  only loaded-and-no-phone should hide it); **I1** autosave keyed `lineQty` by line `_id`
  but `updateOrder` re-mints `_id`s, so edits broke after the first save; **I2** send/close
  didn't flush a pending debounced save (vendor got stale qty; edits dropped); **I3** no
  tests for autosave/copy/confirm/cancel/fallbacks/gate.
- ⚠️ per-pack price entry (review focus #4) — resolved: owned by Task 12's ReceiveSheet
  (price per bag, test (b)); Task 11 has no price input and passes `unitCost` (per stock
  unit) through correctly.
- Fix round 1/5 (5 addressed, 1 open — no Cancel test; new minor: `flushPendingSave`
  ignores an in-flight save; commits `ec1c2ed..bc0f2ba`).
- RESUME (2026-09-25): uncommitted round-2 WIP found in `PoSheet.jsx` (in-flight-save-ref
  flush + Cancel flushes first; no Cancel test, no fix report). Original implementer was
  gone; a fresh implementer finished round 2 on top of the WIP. FIX_BASE `bc0f2ba`.
- Fix round 2/5 (2 addressed, 1 open — new Important: Cancel re-entrant during the flush
  window → double `cancelOrder`; commits `bc0f2ba..f532a5a`).
- Fix round 3/5 (1 addressed, 0 open; commits `f532a5a..a21cd46`).
- Complete (commits `b25cc3f..a21cd46`, review clean after 3 fix rounds).

Task 12: receive a delivery in one sheet: full, short, damaged, price. BASE `a21cd46`. See
Ruling R5 above for the damaged/short/all-arrived math.
- ⚠️ `paymentMode` omission — resolved: the server acts only on `paymentMode === 'cash'`
  (`purchaseReceive.controller.js:186`); omitting it is correct.
- ⚠️ arrived-only stock — resolved earlier by R5.
- Review → Needs fixes: **I1** ReceiveSheet was nested inside PoSheet's live SheetShell,
  so one Escape fired both keydown listeners and closed the whole PO sheet (+ double
  backdrop).
- Fix round 1 also took the minor "no test for Paid in cash now" (cheap, same file).
- Fix round 1/5 (2 addressed, 0 open; commits `2c1ce3e..4852aa9`).
- Complete (commits `a21cd46..4852aa9`, review clean after 1 fix round).

Task 13: set a supplier and pack on an ingredient; expense pickers read v2 stock. BASE
`4852aa9`. Complete (commits `4852aa9..090c222`, review clean, no fix rounds).

## Task 14 — whole-slice verification and cutover notes

### Step 1 — both v2 suites, in full

```bash
cd server && node --test $(grep -rl "from 'node:test'" src/services/v2 src/controllers/v2 src/models/v2 src/middleware/requirePurchasingV2.test.js src/controllers/expenses.v2stock.test.js src/scripts/migrate-inventory-v2.purchasing.test.js --include='*.test.js')
```
Result: **476 tests, 476 pass, 0 fail, 72 suites, 0 skipped.**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2 src/components/inventory src/api/__tests__/recipesV2.test.js
```
Result: **21 test files, 188 tests, 188 pass, 0 fail.**

Additionally (Task 13 added tests under `client/src/pages/owner/expenses` and
`client/src/pages/owner/cash-register`, outside the v2-scoped globs above):

```bash
cd client && npx vitest run src/pages/owner/expenses src/pages/owner/cash-register
```
Result: **15 test files, 89 tests, 89 pass, 0 fail.**

No failures occurred in any of the three runs (476/476, 188/188, 89/89 — see counts
above), so the brief's triage step ("if anything fails, check whether it's one of the
pre-existing failures... any NEW failure → stop and report BLOCKED") was never triggered:
there was nothing to classify as pre-existing or new. For the record, on the three files
the ledger names as pre-existing-flaky, checked for their real location:

- `register.controller.test.js` is at `server/src/controllers/v2/register.controller.test.js`
  — it IS inside `controllers/v2`, imports `node:test`, and so WAS matched and run by the
  Step 1 server command, as part of the 476/476 pass. The known `submitRegister` flake
  (which the ledger says surfaces only under parallel `node --test` runs) simply didn't
  flake in this run.
- `expenses.controller.test.js` is at `server/src/controllers/expenses.controller.test.js`
  — NOT under `controllers/v2`, so it was correctly outside the Step 1 server glob and
  did not run here.
- The `closeShift` netting vitest test was not found under any literal "netting" name; the
  closest match by content is `DailyReport.test.jsx`'s "renders the Digital block with Net
  to bank when there is digital activity" (`client/src/pages/owner/cash-register/DailyReport.test.jsx:138`),
  which IS inside `client/src/pages/owner/cash-register` and so WAS run by the Task 13
  extra command, as part of its 89/89 pass (10/10 in that file).

No worktree comparison against `40e2b5fc` was run, because the brief only calls for one
when a failure needs triaging, and none occurred here.

### Step 2 — manual walk (NOT run by this implementer; Ruling R4)

Per controller ruling R4, Task 14 does not touch any database — no
`set-store-flag.js`, no `USE_DEV_DB`, no `node -e` against a DB. The walk below is handed
to the owner to run by hand on `restrobomb_test`.

**Manual walk — to be run by the owner on `restrobomb_test`.** Sip & Kush,
id `69a9a9afd8c7faa0e4f76bf3`. Never run this against a live store.

- [ ] 1. Turn on `flags.purchasingV2` with `USE_DEV_DB=1 node src/scripts/set-store-flag.js`.
      **Read the apply output: the store name matches by substring and also hits Branch B.**
- [ ] 2. Set a supplier and a pack size on two ingredients. Set par above stock on both.
- [ ] 3. Open **Order supplies**. Both appear under the supplier, in whole packs.
- [ ] 4. Make a draft, send it with "Copy order", then answer **Yes, it went**. Confirm a
      date.
- [ ] 5. Receive one line short with a new price. Confirm on All stock that the stock rose
      by exactly the amount received, and that the ingredient's history shows one
      `purchase` row.
- [ ] 6. Receive the rest. The PO shows `received`.
- [ ] 7. Record an expense with a stock line. Stock rises. Void it. Stock falls back.
- [ ] 8. Run `verifyLedgerInvariant` on the outlet (a one-liner through `node -e` importing
      the service). `ok: true`.

### Deferred items (Step 3, brief-mandated)

- The PDF attachment (D4).
- A registered Meta template, name to be set in `META_WA_PO_TEMPLATE` (D2).
- The Brain `/brain/reorder` endpoint, which is not used and still reads legacy.
- `Supplier.items[]`, which is ignored on v2 (D8).

## Deferred minors for the final review

Every `minor (deferred)` line from the task-by-task ledger, verbatim in substance:

- Task 1: spec §9 item 3 CONFIRMED marker splits the sentence ("...orders ✅ CONFIRMED in
  this pass") — move to sentence end.
- Task 1: `requirePurchasingV2.test.js` lacks a `next(err)`/CastError path test
  (plan-mandated scope).
- Task 2: `createWithNumber` rescans all of a restaurant's POs per attempt (plan-mandated;
  fine at expected volume).
- Task 2: `numberOf` maps non-`PO-\d+` numbers (e.g. a migrated fallback `PO-Lxxxxxx`) to
  0; the unique index backstops it.
- Task 3: `seed-count-cadence` `WINDOW_DAYS=30` duplicates `usage.js`'s
  `USAGE_WINDOW_DAYS` — import it instead.
- Task 4: no test at the `projected === par` boundary; the plan's mutation #1
  (`>=` → `> p+1`) survives test (a). Add
  `suggestQuantity({stock:7,par:5,avgDaily:1,leadTimeDays:2}) === null`.
- Task 5: no direct `getOrder` test; no cross-tenant 404 tests for
  `getOrder`/`updateOrder`/`cancelOrder` (queries scoped by inspection only).
- Task 5: `cancelOrder` does an extra `exists()` round-trip to split 404/409.
- Task 6: `sendOrder`'s draft-check + template send is not atomic — two concurrent sends
  could message the vendor twice (only when `META_WA_PO_TEMPLATE` is set); the second call
  gets `po: null` with `delivered: true`.
- Task 6: send tests restore env/sender at the end of the test body, not in after-hooks;
  the report claimed try/finally.
- Task 7: no test isolates the claim-filter status term (a cancel between read and claim)
  — use `__setPreClaimHook` to cancel, expect 409, 0 `StockLog`, `receiveSeq` 0.
- **Task 7 (FINAL REVIEW PLEASE TRIAGE):** `lines: po.lines` as the claim token strands a
  PO permanently (409 forever) if a stored line's key order/fields differ from the schema
  cast — e.g. a future defaulted `LineSchema` field, or a raw collection edit. Consider a
  dedicated edit counter bumped by `updateOrder`, or at least a `LineSchema` warning
  comment.
- Task 7: compensation `findOneAndUpdate` returning null (another receipt claimed
  `seq+2`) is not logged.
- Task 8: v2 expense stock purchase never refreshes `IngredientV2.cost`/`costHistory`
  (the legacy `bulkWrite` no-ops on v2 ids) — follow-up.
- Task 8: `voidExpense`'s defence-in-depth `expectedCount` dedups by ingredient, but
  applied counts per line → a false-positive `console.error` when two lines resolve to the
  same ingredient.
- Task 9: `runMigration`'s non-PO phases added `purchaseOrders: null` on failure returns
  (unrequested, but consistent); per-PO `IngredientV2.find` is N+1 (one-off script, low
  cost).
- Task 10: `packMath` lacks tests for `packSize` 0/negative and negative prices (guarded
  by `size()` elsewhere).
- Task 11: `window.open` after an `await` may be popup-blocked (brief-mandated call form)
  — consider `<a target=_blank>` in the "Did it go?" box; `scheduleSave` runs inside a
  setState updater; the confirm date is not prefilled from `expectedDeliveryAt`; no
  confirm dialog on Cancel order / supplier Delete; `OrderSuppliesV2.jsx` is 443 lines —
  consider splitting `SupplierSheet`/`SuppliersTab` out.
- **Task 11 (FINAL REVIEW PLEASE TRIAGE):** PoSheet saves are never serialized — a
  re-edit while a save is in flight starts a second concurrent `updateOrder`;
  `inFlightSaveRef` tracks only the latest save (predates fix round 2).
- Task 11: `handleClose` is also re-enterable during the flush window (parent `onClose` is
  idempotent, so blast radius is low).
- Task 12: `packModeOf` (ReceiveSheet, keyed on `outstanding`) and `lineDisplayMode`
  (PoSheet, keyed on `orderedQty`) duplicate the same fallback rule.
- Task 13: QuickAdd category chips collapse to one "Other" bucket on v2 (v2 rows carry no
  legacy category); the picker still works.
- Task 13: the `listStock → {_id,name,unit}` map is duplicated verbatim in QuickAdd and
  RecordExpenseForm (mirrors a pre-existing legacy duplication) — worth a helper in
  `stockV2.js`.
- Task 13: `stock.controller.js:731` reads a `packSize` of 0 as `0`, not `''` (the client
  never writes 0 today).

Two of the above are explicitly flagged in the ledger as **FINAL REVIEW PLEASE TRIAGE**
(Task 7's `lines: po.lines` claim-token fragility, and Task 11's unserialized PoSheet
saves) — call these out first in the final whole-slice review.

## Final review fix wave

Range reviewed: `40e2b5fc..818b6bc7`. The controller took C1, I1–I7 and minors M3, M8;
every other minor above stays deferred. One commit per finding, each TDD (red first).

| Finding | What the owner saw | Fix | Commit |
|---|---|---|---|
| C1 + I3 | An untouched "All arrived" on a pack line rewrote the cost (₹0.045/g → ₹0.05/g), added a costHistory row, overvalued the cash expense; a cleared price wrote ₹0 | ReceiveSheet sends `unitCost` only for a price the owner changed to a real positive number; `perUnitCost` keeps 6 dp; server compares within 1e-6, and a line with no price keeps its unitCost and leaves `Ingredient.cost` alone | `a910e525` |
| I1 | A PO whose stored line lacked a defaulted field (or had another key order) 409'd on every receive, forever | `updateOrder` bumps `receiveSeq`; the claim filters on `receiveSeq` + open status only (no `lines`); a null compensation is logged; PoSheet keeps the flushed save's `receiveSeq` | `9d9bd428` |
| I2 | On a slow network, a save returning after more typing reset the field and Send carried the old quantity | Edit-generation counter (re-seed only if nothing typed since the save started); saves chained, one at a time; flush awaits the tail | `275801fa` |
| I4 | A partial PO could never be closed (every Damaged receipt lands there) | `POST /purchasing/orders/:poId/close`: partial → received, `receivedAt`, `receiveSeq` bumped, no stock, no ledger row; else 409. PoSheet "Close — nothing more coming" with a confirm step; the cancel refusal names it | `4fc0c863` |
| I5 | Order supplies re-suggested what a draft already covered → duplicate drafts | Outstanding quantity on open POs (draft/sent/partial) counts as stock before `suggestQuantity`; lines carry `onOrder` | `c0bd7a79` |
| I6 | Migrated POs for pack ingredients have ambiguous units | Still copied as-is; listed in `purchaseOrders.flagged` (`check quantity units — pack ingredient`) and printed by the script | `395fe2c4` |
| I7 | iOS Safari blocked the share link opened after an await | "Did it go?" always shows a real "Open WhatsApp" / "Open email" anchor | `d7b2eebe` |
| M3, M8 | A 0-day supplier became 1-day; PurchasingGate comment was wrong | Blank → 1, 0 stays 0 (list shows `0d lead`); comment corrected | `7029e8f5` |

Not fixed, noted: the legacy `createSupplier` (`inventory.controller.js:219`) still does
`Number(leadTimeDays) || 1`, so a supplier *created* with 0 days is stored as 1 (editing
it to 0 afterwards sticks). D8 freezes the legacy supplier CRUD, so it was left alone.

Tests, full commands from the brief: server **488/488** (was 476; +12), client
**293/293** (36 files; +16 in purchasing).

