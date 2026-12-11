# Cash Register Latency Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the two concrete server-side latency sources found in the Cash Register's `getCurrentShift` endpoint — a sequential DB round-trip that could be parallelized, and an unindexed query that becomes a collection scan as a restaurant's `TableSession` history grows — without changing any reported number.

**Architecture:** Two independent, small fixes to `server/src/controllers/shift.controller.js`'s `getCurrentShift` (the endpoint the Cash Register page loads on open and re-fetches on every order-related socket event, per the client-side investigation earlier in this session): (1) fold a sequential `Restaurant.findById` into the function's existing `Promise.all`, identical in shape to the fix already applied to `salesReport.service.js` and `pnl.service.js` in this same branch; (2) add a compound index to `TableSession` for the exact filter shape `getCurrentShift` already queries by, verified via a schema-level test (no DB connection needed) following this codebase's existing pattern (`server/src/models/opsModels.test.js:83-88`).

**Tech Stack:** Node.js (ES modules), Express, Mongoose, `node:test` + `mongodb-memory-server` for the existing regression tests.

**Spec:** No separate spec doc — direct continuation of the same in-conversation root-cause investigation that produced `docs/superpowers/plans/2026-09-06-sales-reports-perf.md` (Reports, already implemented on this branch). This plan covers the Cash Register portion only.

## Global Constraints

- Task 1 is a pure refactor of *when* a read happens, never *what* is read or computed — no task may change a returned value. The five existing test files that exercise `getCurrentShift` are the correctness oracle for Task 1.
- Task 2 adds a new, non-unique, plain compound index. This is safe to add via a simple schema `.index()` call and let Mongoose's default `autoIndex: true` build it automatically on deploy — there is **no manual migration step required**. Do not confuse this with the pre-existing warning in `TableSession.js` (around line 94) about not enabling `autoIndex` for the *unique* partial index (`uniq_open_session_per_table`) — that warning is specifically about a *unique* constraint colliding with pre-existing duplicate data in prod; it does not apply to a new non-unique index, which cannot fail to build due to duplicate data. Precedent: the `{restaurantId:1, readyAt:-1}` index added to `Order.js` during the earlier punch-latency fix built automatically on deploy with no manual step (see project memory `project_fast_pos_punch_perf`).
- Do not run the full `npm test` / `npm run test:vitest` suite as a completion gate — both suites are documented (project memory `test-suites-cannot-complete`, and independently reproduced earlier in this session) to fail to complete cleanly on this machine for reasons unrelated to this work. Run only the specific test files named in each task, one file per `node --test` invocation (running multiple test files that each spin up a `MongoMemoryServer` instance together causes spurious `hookFailed` timeouts under resource contention — independently confirmed earlier in this session).
- Every commit message must describe Task 1 as a pure latency change (no behavior change) and Task 2 as adding query support (a new capability the query needed, not a behavior change to any existing code path).
- This plan continues on the same branch as the Reports plan (`perf/sales-reports-latency`, currently checked out at `.worktrees/perf-sales-reports-latency`) — do not create a new worktree or branch for this plan.

---

### Task 1: Parallelize `getCurrentShift`'s restaurant lookup with its window reads

**Files:**
- Modify: `server/src/controllers/shift.controller.js:292-310`
- Test: `server/src/controllers/currentShift.test.js`, `server/src/controllers/pettyFund.test.js`, `server/src/controllers/discountNotDoubleCounted.test.js`, `server/src/controllers/internalExclusion.test.js`, `server/src/controllers/lateOpenWindow.test.js` (all five exercise `getCurrentShift`; run each individually, never together)

**Interfaces:**
- Consumes: nothing new.
- Produces: `getCurrentShift(req, res, next)` keeps its exact existing response shape — this task changes nothing about it, only when the restaurant document is fetched. `gstRatePercent` is used exactly once downstream, at `shift.controller.js:444` (`gstCollected: await sumGstCollected(orders, gstRatePercent)`), well after both the old and new fetch point — confirmed independent of `orders`/`expenses`/`discSessions`/`creditPOsRaw`.

- [ ] **Step 1: Confirm the current state of the file matches this diff**

In `server/src/controllers/shift.controller.js`, the code currently reads:

```js
    // All four window reads are independent — fetch in parallel, then tally in memory.
    const [orders, expenses, discSessions, creditPOsRaw] = await Promise.all([
      Order.find({ restaurantId: rid, createdAt: { $gte: from, $lte: to }, 'internal.isInternal': { $ne: true } })
        .select('total paymentMethod payment.split payment.status orderType status orderNumber createdAt tableNumber items discountAmount sessionId charges appliedOffer appliedCombos manualDiscount').lean(),
      Expense.find({
        restaurantId: rid, 'approval.status': 'approved',
        'voided.isVoided': { $ne: true }, occurredAt: { $gte: from, $lte: to },
      }).select('type amount paymentMode cashSource paidTo category subCategory poId occurredAt notes inventoryItems')
        .populate('category', 'name').lean(),
      TableSession.find({
        restaurantId: rid, 'payment.status': 'paid', 'payment.method': { $in: ['cash', 'manual'] },
        'payment.paidAt': { $gte: from, $lte: to }, discountAmount: { $gt: 0 },
      }).select('discountAmount').lean(),
      PurchaseOrder.find({
        restaurantId: rid, paymentStatus: 'unpaid', status: 'received',
        receivedAt: { $gte: from, $lte: to },
      }).select('totalAmount supplierId receivedAt').populate('supplierId', 'name').lean(),
    ]);
    const gstRatePercent = (await Restaurant.findById(rid).select('settings.gstRatePercent').lean())?.settings?.gstRatePercent;
```

If the file doesn't match this exactly, stop and report NEEDS_CONTEXT — do not guess at a different shape.

- [ ] **Step 2: Fold the restaurant lookup into the Promise.all**

Replace the block above with:

```js
    // All four window reads plus the restaurant's GST rate are independent —
    // fetch in one round trip, then tally in memory.
    const [orders, expenses, discSessions, creditPOsRaw, restaurantDoc] = await Promise.all([
      Order.find({ restaurantId: rid, createdAt: { $gte: from, $lte: to }, 'internal.isInternal': { $ne: true } })
        .select('total paymentMethod payment.split payment.status orderType status orderNumber createdAt tableNumber items discountAmount sessionId charges appliedOffer appliedCombos manualDiscount').lean(),
      Expense.find({
        restaurantId: rid, 'approval.status': 'approved',
        'voided.isVoided': { $ne: true }, occurredAt: { $gte: from, $lte: to },
      }).select('type amount paymentMode cashSource paidTo category subCategory poId occurredAt notes inventoryItems')
        .populate('category', 'name').lean(),
      TableSession.find({
        restaurantId: rid, 'payment.status': 'paid', 'payment.method': { $in: ['cash', 'manual'] },
        'payment.paidAt': { $gte: from, $lte: to }, discountAmount: { $gt: 0 },
      }).select('discountAmount').lean(),
      PurchaseOrder.find({
        restaurantId: rid, paymentStatus: 'unpaid', status: 'received',
        receivedAt: { $gte: from, $lte: to },
      }).select('totalAmount supplierId receivedAt').populate('supplierId', 'name').lean(),
      Restaurant.findById(rid).select('settings.gstRatePercent').lean(),
    ]);
    const gstRatePercent = restaurantDoc?.settings?.gstRatePercent;
```

- [ ] **Step 3: Run each of the five test files individually**

Run (from `server/`), one at a time:
```
node --test src/controllers/currentShift.test.js
node --test src/controllers/pettyFund.test.js
node --test src/controllers/discountNotDoubleCounted.test.js
node --test src/controllers/internalExclusion.test.js
node --test src/controllers/lateOpenWindow.test.js
```
Expected: PASS for all five, same pass count in each as before the edit.

- [ ] **Step 4: Commit**

```bash
cd server
git add src/controllers/shift.controller.js
git commit -m "$(cat <<'EOF'
perf(register): parallelize getCurrentShift's restaurant lookup with its window reads

No sequential DB round-trip before the four independent window queries.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01EjNXC65qeaj1GJvi6D7XFk
EOF
)"
```

---

### Task 2: Add the missing index for `getCurrentShift`'s TableSession query

**Files:**
- Modify: `server/src/models/TableSession.js`
- Create: `server/src/models/tableSession.registerLookupIndex.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: nothing new at the JS level — this is a schema/index-only change. `TableSession.js`'s existing exports (`export default mongoose.model('TableSession', TableSessionSchema)`) are unchanged.

- [ ] **Step 1: Write the failing test**

Create `server/src/models/tableSession.registerLookupIndex.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import TableSession from './TableSession.js';

// getCurrentShift (shift.controller.js) filters TableSession by exactly
// restaurantId + payment.status + payment.paidAt (range) on every Cash
// Register load and every order-event-triggered refresh. No index covered
// this shape — see docs/superpowers/plans/2026-09-06-cash-register-perf.md.
test('the register lookup (restaurantId + payment.status + payment.paidAt) is indexed', () => {
  const idx = TableSession.schema.indexes().find(([k]) =>
    k.restaurantId === 1 && k['payment.status'] === 1 && k['payment.paidAt'] === 1);
  assert.ok(idx, 'no index on (restaurantId, payment.status, payment.paidAt)');
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run (from `server/`): `node --test src/models/tableSession.registerLookupIndex.test.js`
Expected: FAIL — `AssertionError` with the message `no index on (restaurantId, payment.status, payment.paidAt)`. This test needs no `MongoMemoryServer` (it inspects the schema definition directly, no DB connection), so it runs in well under a second and cannot be flaky.

- [ ] **Step 3: Add the index**

In `server/src/models/TableSession.js`, immediately after the existing two `TableSessionSchema.index(...)` calls (currently at lines 89-90, before the unique partial index at line 97), add:

```js
// getCurrentShift (Cash Register) filters by exactly this shape on every
// load and every order-event refresh — see
// docs/superpowers/plans/2026-09-06-cash-register-perf.md. Not unique, so
// (unlike uniq_open_session_per_table below) autoIndex can build this safely
// even with pre-existing duplicate open sessions in prod.
TableSessionSchema.index({ restaurantId: 1, 'payment.status': 1, 'payment.paidAt': 1 });
```

- [ ] **Step 4: Run the test to verify it passes**

Run (from `server/`): `node --test src/models/tableSession.registerLookupIndex.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd server
git add src/models/TableSession.js src/models/tableSession.registerLookupIndex.test.js
git commit -m "$(cat <<'EOF'
perf(register): index TableSession for getCurrentShift's lookup shape

getCurrentShift filters by restaurantId + payment.status + payment.paidAt
range on every Cash Register load and order-event refresh; nothing covered
it. Non-unique — autoIndex builds it automatically on deploy, same as the
Order.js index added during the earlier punch-latency fix.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01EjNXC65qeaj1GJvi6D7XFk
EOF
)"
```

---

## Explicitly out of scope (flagged, not forgotten)

- **A cache layer for `getCurrentShift`.** The function still recomputes the entire open-shift window from scratch on every load and every order-event-triggered refresh. Both fixes in this plan reduce the cost of that recompute; neither removes it. Caching this is money-facing state (the register total) and needs an explicit invalidation design (bust on every order/expense/discount write that falls in the open window) — holding as a separate design decision, same reasoning as the Reports plan's deferred caching item.
