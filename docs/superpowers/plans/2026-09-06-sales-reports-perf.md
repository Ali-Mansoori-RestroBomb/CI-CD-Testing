# Sales & Reports Latency Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the server-side sequential-await latency in the Sales Summary and P&L report paths, and the one found in the Offers report, without changing any reported numbers.

**Architecture:** Every fix here is the same shape — replace `await X(); await Y();` with `await Promise.all([X(), Y()])` wherever `Y` does not actually depend on `X`'s result, and narrow one `.findById().lean()` overfetch to a `.select()`. No new abstractions, no schema changes, no new dependencies. This is Phase 4 (Implementation) of a root-cause investigation already completed in conversation — every finding below was verified by reading the actual code and confirming the independence of the parallelized calls before writing this plan. Findings that turned out to be genuine dependencies (e.g. `todayReport.controller.js`, `gstReport.service.js`, `giveawayReport.service.js` — restaurant timezone/GST-fields feed the query itself, or the restaurant doc's business fields are used far downstream) are explicitly OUT of scope — see Global Constraints.

**Tech Stack:** Node.js (ES modules), Express, Mongoose, `node:test` + `mongodb-memory-server` for the existing regression tests.

**Spec:** No separate spec doc — this plan is the direct output of an in-conversation root-cause investigation (systematic-debugging skill) into "QSR-POS / reports / cash register are slow on a busy day." This plan covers only the Sales & Reports portion; Cash Register (`shift.controller.js`) and the QSR-POS print-blocking fix are separate, later plans.

## Global Constraints

- Every task is a pure refactor of *when* a read happens, never *what* is read or computed — no task may change a returned value. The existing test file for each touched function is the correctness oracle: if its assertions still pass unmodified, the refactor is safe.
- Do not run the full `npm test` / `npm run test:vitest` suite as a completion gate — both suites currently stall/die partway through on a clean `main` checkout for reasons unrelated to this work (see `docs/superpowers/plans/` history / project memory `test-suites-cannot-complete`). Run only the specific test file named in each task with `node --test <file>` from the `server/` directory.
- Do not touch `gstReport.service.js`, `giveawayReport.service.js`, `todayReport.controller.js`, `offerReport.controller.js`, or `giveawayReport.controller.js` in this plan — each was checked and its `Restaurant.findById` (or full-order pull) is a genuine dependency (timezone/GST-rate feeds the query window, or restaurant name/GSTIN/address is used far downstream in PDF/CSV rendering), not a latency bug.
- Every commit message must describe the fix as a pure latency change (no behavior change), per repo convention.
- Work is done directly on the current checked-out branch (`content/blog-restaurant-software-india`, which mirrors `origin/main` for server code) unless told otherwise — these are small, isolated, low-risk diffs, not a feature needing its own branch/flag.

---

### Task 1: Verify the already-applied `salesReport.service.js` fix

This fix was already made earlier in this session (`salesSummary`'s `Restaurant.findById` folded into the existing `Promise.all` with the two order aggregations). This task is just verification — confirm it didn't break anything before moving on, since every later task in this plan follows the identical pattern.

**Files:**
- Modified (already done): `server/src/services/salesReport.service.js:88-96`
- Test: `server/src/services/salesReport.service.test.js`

**Interfaces:**
- Consumes: nothing new.
- Produces: nothing new — `salesSummary(rid, start, end, timezone)` keeps its existing return shape.

- [ ] **Step 1: Confirm the current state of the file matches this diff**

The function should now read (the destructured `restaurantDoc` is not yet consumed elsewhere — confirm `gstRatePercent` is still derived from it, not from a lingering separate variable):

```js
export async function salesSummary(rid, start, end, timezone) {
  const rMatch = revenueMatch(rid, start, end);
  // An outlet with no GST rate charges no tax, so none of what it took is tax.
  // Independent of the two aggregations below — fetch it in the same round trip
  // rather than blocking on it first.
  const [restaurantDoc, [revAgg], [opAgg]] = await Promise.all([
    Restaurant.findById(rid).select('settings.gstRatePercent').lean(),
    Order.aggregate([
      // ...unchanged...
    ]),
    Order.aggregate([
      // ...unchanged...
    ]),
  ]);
  const gstRatePercent = restaurantDoc?.settings?.gstRatePercent;
  // ...rest of the function unchanged, still references `gstRatePercent`...
}
```

If `gstRatePercent` below still reads from a variable named `gstRatePercent` (not `restaurantDoc`), add the line `const gstRatePercent = restaurantDoc?.settings?.gstRatePercent;` right after the `Promise.all` and before its first use — the earlier in-session edit may have left this assignment implicit; make it explicit.

- [ ] **Step 2: Run the existing test file**

Run (from `server/`): `node --test src/services/salesReport.service.test.js`
Expected: PASS, same test count as before the edit (no new failures, no new skips).

- [ ] **Step 3: Commit**

```bash
cd server
git add src/services/salesReport.service.js
git commit -m "perf(reports): parallelize salesSummary's restaurant lookup with its aggregations

No sequential DB round-trip before the two independent Order aggregations.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01EjNXC65qeaj1GJvi6D7XFk"
```

---

### Task 2: Parallelize `buildPnlPeriod`'s three independent computations

**Files:**
- Modify: `server/src/services/pnl.service.js:121-123`
- Test: `server/src/services/pnl.service.test.js`

**Interfaces:**
- Consumes: `computePnlRevenue(restaurantId, start, end, tz, gstRate)` → `{ netSales, byChannel }`; `computePnlCosts(restaurantId, start, end)` → `{ cogs, labour, operating }`; `computeRecipeCogs(restaurantId, start, end)` → `{ theoretical } | null`. All three are defined earlier in the same file (lines 26, 59, 88) and take only primitives/IDs — none reads a value produced by another.
- Produces: `buildPnlPeriod(restaurantId, fromYmd, toYmd)` keeps its exact existing return shape (see lines 133-152) — this task changes nothing about it, only how `revenue`/`costs`/`recipe` are obtained.

- [ ] **Step 1: Confirm the failing-fast baseline — run the existing test before touching anything**

Run (from `server/`): `node --test src/services/pnl.service.test.js`
Expected: PASS (this is the "before" baseline, not a failing test — this plan is a refactor of already-correct code, not a bugfix, so there is no new test to add; the existing suite is the safety net).

- [ ] **Step 2: Replace the three sequential awaits with one `Promise.all`**

In `server/src/services/pnl.service.js`, inside `buildPnlPeriod`, replace:

```js
  const revenue = await computePnlRevenue(restaurantId, start, end, tz, gstRate);
  const costs = await computePnlCosts(restaurantId, start, end);
  const recipe = await computeRecipeCogs(restaurantId, start, end);
```

with:

```js
  // All three are independent reads over the same window — no ordering dependency.
  const [revenue, costs, recipe] = await Promise.all([
    computePnlRevenue(restaurantId, start, end, tz, gstRate),
    computePnlCosts(restaurantId, start, end),
    computeRecipeCogs(restaurantId, start, end),
  ]);
```

- [ ] **Step 3: Run the test again to confirm no regression**

Run (from `server/`): `node --test src/services/pnl.service.test.js`
Expected: PASS, identical test count and identical assertions passing as Step 1 (numeric results must be byte-identical — this is a pure timing change).

- [ ] **Step 4: Commit**

```bash
cd server
git add src/services/pnl.service.js
git commit -m "perf(pnl): run buildPnlPeriod's revenue/costs/recipe queries in parallel

The three were independent reads over the same window awaited sequentially.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01EjNXC65qeaj1GJvi6D7XFk"
```

---

### Task 3: Narrow `buildPnlPeriod`'s restaurant fetch to the fields it actually uses

**Files:**
- Modify: `server/src/services/pnl.service.js:113`
- Test: `server/src/services/pnl.service.test.js`

**Interfaces:**
- Consumes: nothing new.
- Produces: nothing new — verified the only fields `buildPnlPeriod` reads off `restaurant` are `restaurant.settings?.timezone` (line 115), `restaurant.settings?.gstRatePercent` (line 116), and `restaurant.settings?.businessDayStart` (read inside `businessDayOffsetMinutes(restaurant)`, `server/src/utils/operatingHours.js:95`) — all three live under `settings`, so `.select('settings')` is a complete, safe projection.

- [ ] **Step 1: Replace the full-document fetch with a projection**

In `server/src/services/pnl.service.js`, inside `buildPnlPeriod`, replace:

```js
  const restaurant = await Restaurant.findById(restaurantId).lean();
```

with:

```js
  const restaurant = await Restaurant.findById(restaurantId).select('settings').lean();
```

- [ ] **Step 2: Run the test**

Run (from `server/`): `node --test src/services/pnl.service.test.js`
Expected: PASS, same as Task 2's Step 3 result — this must not have moved any number since the only fields used are still returned.

- [ ] **Step 3: Commit**

```bash
cd server
git add src/services/pnl.service.js
git commit -m "perf(pnl): project buildPnlPeriod's restaurant lookup to settings only

The full Restaurant document (integrations, printAgents, plan, flags, ...) was
fetched to read three settings fields.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01EjNXC65qeaj1GJvi6D7XFk"
```

---

### Task 4: Parallelize the current/previous period comparison in `buildPnlReport`

This is the biggest single win in this plan: with `compare: true` (the "vs last period" toggle), `buildPnlReport` today awaits two full `buildPnlPeriod` calls back-to-back — each of which is itself 3 parallel queries after Task 2. Running both periods concurrently turns "2 sequential batches of 3 parallel queries" into "1 batch of 6 parallel queries."

**Files:**
- Modify: `server/src/services/pnl.service.js:155-165`
- Test: `server/src/services/pnl.service.test.js`

**Interfaces:**
- Consumes: `buildPnlPeriod(restaurantId, fromYmd, toYmd)` (as modified by Tasks 2-3) — same signature and return shape.
- Produces: `buildPnlReport(restaurantId, fromYmd, toYmd, { compare })` keeps its exact existing return shape `{ current, previous, deltas }` (lines 167-175 unchanged).

- [ ] **Step 1: Confirm `previous`'s date range does not depend on `current`'s result**

Read `server/src/services/pnl.service.js:159-164` — `prevFrom`/`prevTo` are computed purely from `fromMs`/`toMs`/`lenDays` (date arithmetic on the input `fromYmd`/`toYmd` strings), never from anything `buildPnlPeriod(restaurantId, fromYmd, toYmd)` returns. This confirms `current` and `previous` are independent and safe to run concurrently. (This step is a read-only confirmation — no code change.)

- [ ] **Step 2: Restructure to compute both periods concurrently**

Replace:

```js
export async function buildPnlReport(restaurantId, fromYmd, toYmd, { compare = false } = {}) {
  const current = await buildPnlPeriod(restaurantId, fromYmd, toYmd);
  if (!compare) return { current, previous: null, deltas: null };

  // Equal-length window ending the day before `from`.
  const fromMs = Date.parse(`${fromYmd}T00:00:00Z`);
  const toMs = Date.parse(`${toYmd}T00:00:00Z`);
  const lenDays = Math.round((toMs - fromMs) / MS_PER_DAY); // diff in calendar days (Apr1->Apr30 = 29); used as offset so the previous window is equal length
  const prevTo = new Date(fromMs - MS_PER_DAY);
  const prevFrom = new Date(prevTo.getTime() - lenDays * MS_PER_DAY);
  const previous = await buildPnlPeriod(restaurantId, ymd(prevFrom), ymd(prevTo));

  const deltas = {
```

with:

```js
export async function buildPnlReport(restaurantId, fromYmd, toYmd, { compare = false } = {}) {
  if (!compare) {
    const current = await buildPnlPeriod(restaurantId, fromYmd, toYmd);
    return { current, previous: null, deltas: null };
  }

  // Equal-length window ending the day before `from`.
  const fromMs = Date.parse(`${fromYmd}T00:00:00Z`);
  const toMs = Date.parse(`${toYmd}T00:00:00Z`);
  const lenDays = Math.round((toMs - fromMs) / MS_PER_DAY); // diff in calendar days (Apr1->Apr30 = 29); used as offset so the previous window is equal length
  const prevTo = new Date(fromMs - MS_PER_DAY);
  const prevFrom = new Date(prevTo.getTime() - lenDays * MS_PER_DAY);

  // current/previous are independent periods — no ordering dependency.
  const [current, previous] = await Promise.all([
    buildPnlPeriod(restaurantId, fromYmd, toYmd),
    buildPnlPeriod(restaurantId, ymd(prevFrom), ymd(prevTo)),
  ]);

  const deltas = {
```

(The rest of the function — the `deltas` object literal and `return { current, previous, deltas }` — is unchanged; only the lines above it move.)

- [ ] **Step 3: Run the test**

Run (from `server/`): `node --test src/services/pnl.service.test.js`
Expected: PASS — specifically the `pnl.service — buildPnlReport compare` describe block (both the `compare: true` and `compare: false` cases) must still pass with identical `current`/`previous`/`deltas` values.

- [ ] **Step 4: Commit**

```bash
cd server
git add src/services/pnl.service.js
git commit -m "perf(pnl): compute current and previous compare periods concurrently

compare:true awaited two independent buildPnlPeriod calls sequentially —
each is 3 parallel queries after the prior commit, so this was 2 sequential
batches of 3 instead of 1 batch of 6.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01EjNXC65qeaj1GJvi6D7XFk"
```

---

### Task 5: Parallelize `buildOfferReport`'s discount breakdown and active-offers lookup

**Files:**
- Modify: `server/src/services/offerReport.service.js:23-55`
- Test: `server/src/services/offerReport.service.test.js`

**Interfaces:**
- Consumes: `computeDiscountBreakdown(restaurantId, { start, end })` (from `server/src/utils/discountBreakdown.js`, unchanged signature) → array of `{ offerId, key, kind, label, code, redemptions, discountGiven, revenue }`. `Offer.find({ restaurantId, isActive: true }).select('label code').lean()` (unchanged).
- Produces: `buildOfferReport(restaurantId, start, end)` keeps its exact existing return shape `{ rows, totals, unused }`.

- [ ] **Step 1: Confirm `active` (the Offer query) does not depend on `base`/`rows`**

Read `server/src/services/offerReport.service.js:23-55` — `active` is fetched with only `restaurantId` and a static `isActive: true` filter; only the later `.filter()` on `active` (line 53-54) depends on `usedIds`, which is derived from `rows` (derived from `base`). The fetch itself is independent — only the filtering needs to happen after both resolve. (Read-only confirmation — no code change.)

- [ ] **Step 2: Fetch `base` and `active` concurrently; keep the `usedIds` filter after both resolve**

Replace:

```js
export async function buildOfferReport(restaurantId, start, end) {
  const base = await computeDiscountBreakdown(restaurantId, { start, end });

  const rows = base
```

with:

```js
export async function buildOfferReport(restaurantId, start, end) {
  // The offer catalogue lookup below doesn't depend on the discount breakdown —
  // only the later "used vs configured" filter does. Fetch both concurrently.
  const [base, active] = await Promise.all([
    computeDiscountBreakdown(restaurantId, { start, end }),
    Offer.find({ restaurantId, isActive: true }).select('label code').lean(),
  ]);

  const rows = base
```

Then remove the now-duplicate original `active` fetch further down — replace:

```js
  const usedIds = new Set(rows.filter((r) => r.kind !== 'manual' && r.offerId).map((r) => String(r.offerId)));
  const active = await Offer.find({ restaurantId, isActive: true }).select('label code').lean();
  const unused = active
```

with:

```js
  const usedIds = new Set(rows.filter((r) => r.kind !== 'manual' && r.offerId).map((r) => String(r.offerId)));
  const unused = active
```

- [ ] **Step 3: Run the test**

Run (from `server/`): `node --test src/services/offerReport.service.test.js`
Expected: PASS, identical `rows`/`totals`/`unused` values as before.

- [ ] **Step 4: Commit**

```bash
cd server
git add src/services/offerReport.service.js
git commit -m "perf(reports): fetch active offers concurrently with the discount breakdown

Only the later used-vs-configured filter needed both results — the two reads
themselves were independent.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01EjNXC65qeaj1GJvi6D7XFk"
```

---

## Explicitly out of scope (flagged, not forgotten)

- **`computePnlRevenue` and `gstReport.service.js`'s `buildGstReportData` both pull every raw `Order` document for the full date range with no field projection**, then classify/sum in a JS loop (`pnl.service.js:27`, `gstReport.service.js:94-96`). For a long date range (P&L/GST reports allow up to a year) on a busy restaurant this is a real cost — but `computeSessionBill` and the classification logic touch a wide, not-fully-enumerated set of order fields (items, appliedOffer, appliedCombos, charges, billing, payment...), so writing a `.select()` projection here risks silently dropping a field GST/P&L math depends on. This needs a dedicated pass (read `sessionBill.service.js` in full, enumerate every field it touches, or convert to a Mongo aggregation pipeline) — not a mechanical parallelization fix, and not safe to bundle into this plan. Revisit as its own plan if these reports are still slow after the above.
- **A caching layer for report data** (Redis, short-TTL, bust-on-write) — holding as a separate design decision per earlier discussion; money-facing data needs an explicit invalidation design, not a quick patch.
