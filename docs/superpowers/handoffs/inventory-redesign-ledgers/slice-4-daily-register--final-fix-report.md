# Final whole-slice review — fix report

Range: `136ab782..dd654018` (3 commits: `1a69e7b9`, `7185e94c`, `dd654018`)
Branch: `feat/inventory-redesign`, worktree `/Users/dashdub/Documents/SaaS/inventory-redesign`

All 12 findings addressed. No finding was concluded to be wrong or skipped.

---

## FINDING 1 — `/daily-stock` plan gate leaking onto the legacy branch

**Change:** New `client/src/components/inventory/DailyStockGate.jsx`. It reads
`restaurant.flags` directly (the same fields `InventoryV2Gate` itself reads)
and decides v2-vs-legacy *before* `InventoryV2Gate` ever runs. Only when that
decision has already landed on "v2" does it render `InventoryV2Gate` (with
its plan check and null-while-loading branch, completely unmodified). Every
other case — restaurant still loading, either flag false or absent — renders
the `legacy` element directly, exactly as `/daily-stock` did before
`InventoryV2Gate` wrapped it.

`client/src/App.jsx`: the `/daily-stock` route now uses `<DailyStockGate
alsoRequiresFlag="dailyRegisterV2" v2={...} legacy={...} />` in place of
`<InventoryV2Gate ...>`. `InventoryV2Gate.jsx` itself is untouched.

**Tests added:** `client/src/components/inventory/__tests__/dailyStockGate.test.jsx`
(5 cases) — an out-of-plan outlet with both flags off reaches legacy, not the
plan-refusal notice; legacy renders immediately while the restaurant is still
loading (not null); `inventoryV2` on but `dailyRegisterV2` off still reaches
legacy even for an out-of-plan outlet (the dark-ship case survives); once
both flags are on, the v2 branch's *own* plan check still applies (proves
`InventoryV2Gate` isn't bypassed, only kept off the legacy branch); both
flags on + valid plan renders v2.

`inventoryV2Gate.test.jsx`'s existing 15 cases pass unchanged.

**Commands / output:**
```
cd client && npx vitest run src/components/inventory/__tests__/
✓ dailyStockGate.test.jsx (5 tests)
✓ inventoryV2Gate.test.jsx (15 tests)
```

**Commit:** `1a69e7b9`

---

## FINDING 2 — `patchRegister` was the last check-then-act handler

**Change:** `patchRegister` no longer mutates a fetched Mongoose document and
calls `doc.save()`. It now builds one atomic `findOneAndUpdate({ _id,
status: 'draft' }, { $set: {...} }, { arrayFilters })` — one `arrayFilters`
entry per matched row keyed by `ingredientId`, all landing in the same
conditional write submit and reopen already use. If the guard doesn't match
(register closed since the read), it returns 409 with a message telling the
operator to reopen. The early `status === 'submitted'` check stays as the
friendly-message fast path for the common "already closed" case; the atomic
guard is what catches the actual race.

While implementing this I found and closed a related edge case the atomic
rewrite introduced: a matched row whose update carries none of
`counted`/`varianceReason`/`varianceNote` would otherwise mint an
`arrayFilters` identifier with nothing in `$set` referencing it — MongoDB
itself rejects that shape. Fixed by only pushing an `arrayFilters` entry for
rows that produce at least one `$set` path, and returning early (echoing the
current state) if every matched row's update was such a no-op.

**Tests added:**
- `(l)` in `patchRegister` — mocks `DailyStock.findOne` so that, immediately
  after it resolves with a fresh `doc` (still `'draft'` in memory), the mock
  flips status to `'submitted'` directly in the DB before returning — a
  genuine read-sees-draft/write-sees-submitted race, not just "already
  closed when the request arrived" (that's test (h), unchanged). Asserts
  409 and that the stale count never lands on the closed document.
- `(m)` in `patchRegister` — a matched row with no recognized fields
  (`{ ingredientId }` alone) is a harmless 200 no-op, not a 500.

**Commands / output:**
```
node --test src/controllers/v2/register.controller.test.js
# tests 52, pass 52, fail 0
```

**Commit:** `dd654018`

---

## FINDING 3 — the "claim after the gates" rule was enforced by nothing

**Change:** test-only. Added
`assert.equal((await DailyStock.findOne({ restaurantId: RID })).status, 'draft')`
to submit tests `(d)` (uncounted-row refusal) and `(f)` (missing-reason
refusal). No controller code changed — the ordering was already correct;
only the regression guard was missing.

**Commands / output:** included in the same `register.controller.test.js`
run above (52/52).

**Commit:** `dd654018`

---

## FINDING 4 — submit recorded its generation after applying stock

**Change:** `submitRegister`'s atomic claim now does both things in one
write: `$set: { status: 'submitted' }` **and** `$push: { submissions:
{ submitId, at, by } }`, still positioned after the uncounted/reason gates
and before `applyStockChange` runs. The later "freeze the display figures"
step now mutates and saves the `claimed` document (the one returned by the
claim's own `findOneAndUpdate`, already carrying the pushed submission)
instead of the pre-claim `doc`.

Because the submission is now durable before any stock moves, the two
failure windows need asymmetric handling, and I split them into two `try`
blocks:

- **`applyStockChange` itself throws** (nothing has moved): full release —
  `$set: { status: 'draft' }` **and** `$pull: { submissions: { submitId } }`
  in one `updateOne`, conditioned on `status: 'submitted'` (mirroring the
  claim's own conditioning, so this can't stamp `draft` over whatever a
  concurrent operation did to the document meanwhile). The document ends up
  exactly as if the attempt never happened; a retry starts clean.
- **Freezing the figures / stamping `lastCountedAt` throws, after
  `applyStockChange` already succeeded**: the claim is **not** released.
  Stock has genuinely moved and the submission is already durably recorded;
  releasing here would silently reopen the exact orphaning hole this
  reordering exists to close. The error is logged and rethrown (500 to the
  caller) but the register stays correctly `submitted`, with the movement
  fully discoverable via `submissions` for a manual reopen.

**Reasoning on the ordering (as asked):** the failure mode this closes is
specifically "ledger rows exist under a `submitId` nothing on the document
names." That can only happen if stock moves *before* the document durably
names the generation moving it. Pushing the submission in the SAME atomic
write as the status claim, before `applyStockChange` is even called,
eliminates that ordering entirely — there is no instant where stock has
moved but the submission isn't yet recorded. The two asymmetric
catch-behaviors follow directly from that: before the point of no return
(no stock moved yet), full release is not just safe but necessary — leaving
a claimed-but-unused submission entry lying around would let a later resubmit
pile up dead `submissions` rows. After the point of no return (stock moved),
release is actively unsafe — it would recreate the "movement nobody points
to" corruption the reordering is meant to prevent — so the only safe move is
to leave the register `submitted` and surface the failure.

**Tests added:** two new cases in `submitRegister`:
- `(l)` mocks `DailyStock.prototype.save` to throw (simulating the
  freeze-figures step failing *after* `applyStockChange` has already
  succeeded). Asserts the register stays `submitted`, the submission stays
  recorded with `reversedAt: null`, stock reflects the applied count, *and*
  — the strongest proof — a genuine `reopenRegister` call afterward
  successfully finds and reverses it back to the pre-submit figure.
- `(m)` mocks `StockLog.insertMany` to throw (nothing has moved). Asserts
  full release — `status: 'draft'`, zero `submissions` entries, stock
  untouched — and that a retry afterward completes normally with exactly
  one generation recorded.

Both tests deliberately count a non-zero-delta value (`4.9`, not the exact
current stock) — a zero-delta count writes no ledger row at all (per test
(c)), which would defeat the point of a test built around `insertMany`
throwing or a reopen having something real to reverse.

**Commands / output:** same suite run, 52/52 (this includes an earlier
iteration of these two tests that initially failed for exactly the
zero-delta reason above — see below).

**Commit:** `dd654018`

---

## FINDING 5 — `opening` snapshotted one query earlier than `since`

**Change:** `DailyStockV2` gained an `openedAt: Date` field. `getRegister`
now captures `openedAt = new Date()` **before** calling `dueIngredients`
(which does the live stock read that becomes `opening`), passes it as
`dueIngredients`'s `now`, and persists it via `$setOnInsert` alongside
`entries`. `buildRegisterBody`'s `movementSince` call now measures from
`doc.openedAt || doc.createdAt` (the `|| doc.createdAt` fallback is for any
document that predates this field — none exist in this slice's data since
both flags are off everywhere, but it's a one-line defensive cost).

This closes the gap: previously `since` was `doc.createdAt`, set only once
the *later* `findOneAndUpdate` actually wrote the document, so a change
landing between the stock read and that write fell outside both `opening`
(already snapshotted) and `theoretical` (dated before `createdAt`).

**Test added:** `(n)` in `getRegister` — mocks `DailyStock.findOneAndUpdate`
(the upsert that creates the document) so that, immediately before calling
through to the real implementation, it applies a -3 consumption "order."
Under the old code this order would land in the gap (its `createdAt` is
after `dueIngredients` resolved but the old `since` was set even later, by
the real upsert that runs right after); under the fix `openedAt` is captured
even earlier than that, so the order's `createdAt` is always after it.
Asserts `opening: 10` (pre-order), `theoretical: 3` (the order correctly
counted), `expected: 7` — no phantom gap — and that live stock (7) matches.

**Commands / output:** part of the same 52/52 run.

**Commit:** `dd654018`

---

## FINDING 6 — the register's date came from the browser clock

**Change:** exported `ymdInTZ` from `countDue.js` (was already the exact
helper `isDue`'s daily-cadence branch uses internally, just not exported).
`getRegister`'s create branch now computes `today = ymdInTZ(openedAt,
timeZone)` and refuses with 400 (`"The register can only be opened for the
outlet's current business day (YYYY-MM-DD)."`) if `req.params.date !==
today`. Scoped to the CREATE path only — an already-open register from a
still-valid business day stays reachable for as long as it's open, so a
session spanning a midnight boundary isn't locked out mid-count. `patch`,
`submit`, `reopen` never re-check this; they only ever touch a document that
already passed the gate at creation.

**Test infrastructure change (needed for this, load-bearing for the whole
suite):** the test file's default `mockReq()` date was a hardcoded literal
(`'2026-08-11'`). With the business-day gate live, that would have made
every register-creation test in the file (the vast majority — nearly every
test opens a register via `mockReq()`'s default) fail once that literal
date is no longer "today." Replaced the hardcoded default with
`todayInKolkata()`, computed fresh on every `mockReq()` call via
`Intl.DateTimeFormat` against `new Date()` — so it always resolves to
"today" in the fallback timezone every test-without-its-own-Restaurant-doc
uses, and it correctly picks up any test's own `t.mock.timers` clock mock
too (verified: test (k)'s fixed-clock scenario, which needs a specific date
in a *different* timezone than the default's Asia/Kolkata, still lands on
the same YYYY-MM-DD by coincidence for its chosen instant — checked by hand
before relying on it, then confirmed by running the suite).

**Test added:** `(o)` in `getRegister` — freezes the clock to a known
instant, requests yesterday's date (refused, 400, zero registers created),
then requests today's own date (succeeds, one register created).

**Commands / output:** part of the same 52/52 run; re-ran the full 6-suite +
stockActions group twice back-to-back to rule out flakiness from the
dynamic-date change touching ~90 other call sites:
```
node --test register.controller.test.js stockActions.controller.test.js \
  countDue.test.js variance.test.js DailyStock.test.js \
  requireDailyRegisterV2.test.js seed-count-cadence.test.js
# tests 137, pass 137, fail 0   (run twice, identical both times)
```

**Commit:** `dd654018`

---

## FINDING 7 — two comments overclaiming

**Change 1:** `seed-count-cadence.js` — dropped "matching every other script
in this repo that mutates data," kept the accurate `backfill-order-gst.js`
citation (the CLI-section comment a few lines down already had the correct,
narrower phrasing — used as the model for the fix).

**Change 2:** `register.controller.js` — `buildRegisterBody`'s comment now
says it's shared by `getRegister` and `patchRegister` specifically, and
spells out that `reopenRegister` never calls it (works off a `.lean()`
projection) and `submitRegister` calls it but returns a different response
shape.

**Commands / output:** confirmed no test asserts the old comment text
(`grep` came up empty in both `seed-count-cadence.test.js` and
`register.controller.test.js`); full suites green as above.

**Commit:** `dd654018`

---

## FINDING 8 — `countStock`'s "stamped unconditionally" claim was untested

**Change:** test-only. Added `(l)` to `stockActions.controller.test.js`'s
`countStock` describe block: counts the ingredient's exact current stock (a
zero delta — no ledger row written, per `applyStockChange`'s own zero-delta
skip) and asserts `lastCountedAt` is still stamped. Test (k) (counts 4
against stock 5, a real delta) could not have caught an implementation that
moved the `updateOne` inside `if (entries.length)`; this one can.

**Commands / output:**
```
node --test src/controllers/v2/stockActions.controller.test.js
# tests 31, pass 31 (was 30)
```

**Commit:** `dd654018`

---

## FINDING 9 — submit test (a) didn't prove its name

**Change:** test-only. Rewrote `(a)` in `submitRegister` to open with
`(100, 50)` (stock 50) and count `49` — a real -1 delta, 2% off, stays green
— instead of counting exactly the current stock. The zero-delta case
remains covered on its own by test `(c)`.

**Commands / output:** part of the 52/52 `register.controller.test.js` run.

**Commit:** `dd654018`

---

## FINDING 10 — a closed register stayed editable

**Change:** `RegisterRow.jsx` takes a `readOnly` prop (default `false`) and
sets `disabled={readOnly}` on both the count `<input>` and the reason
`<select>`, with a muted style when disabled. `DailyRegisterV2.jsx` passes
`readOnly={data?.status === 'submitted'}` to every row.

**Tests added:** 3 in `registerRow.test.jsx` (`readOnly` disables the count
input; disables the reason select; without `readOnly` both stay enabled — a
discriminating triple, not just "disabled when true"). 2 in
`dailyRegisterV2.test.jsx` (every input enabled on a draft payload; every
input disabled on a `status: 'submitted'` payload).

**Commands / output:**
```
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/registerRow.test.jsx \
  src/pages/owner/inventory/v2/__tests__/dailyRegisterV2.test.jsx
✓ registerRow.test.jsx (16 tests, was 11)
✓ dailyRegisterV2.test.jsx (9 tests, was 7)
```

**Commit:** `7185e94c`

---

## FINDING 11 — a slow save clobbered in-progress typing

**Change:** `RegisterRow.jsx` — a `focused` ref, set `true`/`false` by the
count input's `onFocus`/`onBlur`. The existing `useEffect` that syncs local
`counted` state from `row.counted` now returns early (skips the sync) while
`focused.current` is true. Typing continues to work exactly as before;
reloads that land while the field isn't focused (a submit/reopen refresh,
or a save landing after the field lost focus) still sync normally.

**Tests added:** a pair, deliberately discriminating against the "just
delete the sync effect" wrong fix — one proves typing survives a reload
while focused (types "4", debounce fires and saves it, keeps typing toward
"4.2" before the parent's reload lands, asserts the box still shows "4.2");
the other proves the sync still happens once NOT focused (renders with
`counted: 4`, rerenders with `counted: null` with no focus involved, asserts
the input clears) — an implementation that removed the effect entirely would
pass the first test but fail this one.

**Commands / output:** included in the same `registerRow.test.jsx` run above
(16/16).

**Commit:** `7185e94c`

---

## FINDING 12 — the cutover gate lived only in the scratch ledger

**Change 1:** `server/src/middleware/requireDailyRegisterV2.js` — added a
`>>> CUTOVER GATE <<<` block to the module docstring, at the file someone
switching the flag on is most likely to open. States plainly what's already
closed (submit-vs-submit, reopen-vs-reopen, submit-after-reopen's-claim, all
via the atomic claims in `register.controller.js`) and what's still open
(a submit reading/computing its variance while a reopen is mid-flight can
apply its compensating change on top of stock the reopen hasn't finished
reversing) — with the explicit note that `verifyLedgerInvariant` cannot see
this because both reversal sets are individually valid ledger entries; the
failure is a wrong number on the register, not ledger corruption. States
what closes it: a transaction or a shared lock spanning both handlers.

**Change 2:** `docs/superpowers/plans/2026-08-06-inventory-redesign-slice-4-daily-register.md`
— the "Order of operations for the first outlet" now has the gate as an
explicit blocking step 4 (renumbering the old step 4 to 5), with the same
content, plus a pointer to the code-level gate.

**Commands / output:** documentation only; no tests apply. Confirmed by
reading both files back after editing.

**Commit:** `dd654018`

---

## Full verification run (final)

Server, targeted suites (baseline 100/100 + stockActions 30/30 → now
106/106 + 31/31, run twice back-to-back, no flakes):
```
cd server && node --test \
  src/controllers/v2/register.controller.test.js \
  src/controllers/v2/stockActions.controller.test.js \
  src/services/v2/countDue.test.js \
  src/services/v2/variance.test.js \
  src/models/v2/DailyStock.test.js \
  src/middleware/requireDailyRegisterV2.test.js \
  src/scripts/seed-count-cadence.test.js
# tests 137, suites 17, pass 137, fail 0
```
(One incidental failure was observed on a single earlier combined run of a
*different* 5-file subset — `DailyStock.test.js`'s pre-existing test (c),
"one register per restaurant per date" — which failed with "Missing expected
rejection." Re-ran twice more, passed both times, and `DailyStock.test.js`
alone was 10/10 clean. This is index-build-timing flakiness from spinning up
5 `MongoMemoryServer` instances concurrently under `node --test`'s parallel
file execution, not a regression: I did not touch that test, and the only
change to the file it exercises (`DailyStock.js`) was purely additive — one
new optional schema field.)

Client, targeted suites (baseline 39/39 v2 client suites → now green with 7
new tests across 2 files, plus 1 new file):
```
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/ src/components/inventory/__tests__/
# Test Files 13 passed, Tests 109 passed
```
Ran the full targeted set twice in both languages; identical results both
times.

## Self-review notes

- Grepped for any remaining direct `currentStock`/`.stock` writes outside
  `stockLedger.service.js` in the touched files — none; `patchRegister`'s
  rewrite only ever writes register-document fields (`entries.$[...]`), never
  `Ingredient.stock`.
- Grepped for `deleteMany` against `StockLogV2` in the touched files — none.
- Verified `arrayFilters` identifiers in `patchRegister` are always
  referenced by at least one `$set` path (the edge case found and fixed
  during self-review, see Finding 2 above).
- Verified every new/changed query in `register.controller.js` is scoped by
  `restaurantId` (or descends from a document already fetched with that
  scope) — no new cross-tenant surface.
- `InventoryV2Gate.jsx` has a zero diff; its own 15-case suite passes
  unchanged, satisfying the "must stay green unchanged" constraint.
- Did not touch the `{restaurantId, referenceType, referenceId}` index, did
  not restore `lastCountedAt` on reopen, did not gate `/inventory` — all
  three explicitly out of scope per the brief.

No finding was judged incorrect or left unfixed.

---

## FINDING 1 FOLLOW-UP — hard load of `/daily-stock` redirected away before flags arrived (HIGH, re-review)

**Commit:** `1957d279`

### The regression

`DailyStockGate.jsx` (Finding 1's fix, above) correctly stopped
`InventoryV2Gate`'s plan-refusal from leaking onto the `/daily-stock`
route's legacy branch. But it did so by returning the `legacy` element for
every case where the v2-vs-legacy decision wasn't already "v2" — and that
included `restaurant === null`.

On this route, `legacy` is `InventoryRouteGate`, which with no `?tab` param
returns `<Navigate to="/owner/inventory?tab=daily-stock" replace />`.
`OwnerLayout` starts `restaurant` at `null` on every mount. So on any hard
load — refresh, bookmark, or a direct hit of `/owner/daily-stock` — a
fully-flagged outlet was redirected away *before its flags arrived*, and
never reached the v2 register. Only warm in-app navigation (context already
populated) ever got there. Confirmed empirically pre-fix: with both flags
on, a hard render landed on `/owner/inventory?tab=daily-stock`, never on the
register.

Not reachable in production today (both flags are `false` on all 49 live
outlets), but it would have defeated the feature the moment either flag was
switched on.

### The fix

`DailyStockGate` now renders nothing (defers to `InventoryV2Gate`'s own
null-handling) while `restaurant` is null, and only computes `wantsV2` /
branches to `legacy` vs `InventoryV2Gate` once `restaurant` has resolved:

```jsx
export default function DailyStockGate({ v2, legacy, alsoRequiresFlag }) {
  const restaurant = useRestaurant();

  if (!restaurant) {
    return <InventoryV2Gate v2={v2} legacy={legacy} alsoRequiresFlag={alsoRequiresFlag} />;
  }

  const wantsV2 =
    restaurant.flags?.inventoryV2 === true &&
    (!alsoRequiresFlag || restaurant.flags?.[alsoRequiresFlag] === true);

  if (!wantsV2) return legacy;
  return <InventoryV2Gate v2={v2} legacy={legacy} alsoRequiresFlag={alsoRequiresFlag} />;
}
```

**Loading treatment chosen: mirror `InventoryV2Gate`'s convention, by
delegating to it, not by reimplementing it.** I read `InventoryV2Gate.jsx`
first. It already has a considered null-handling story (added in an earlier
slice): return `null` immediately, then after a 6s `STALL_MS` grace period
show a "could not load, Retry" screen wired to `useRefetchRestaurant`. That
exists because `OwnerLayout`'s `/restaurants/me` fetch swallows its own
error (`.catch(() => {})`), so a genuine failure (network blip, 401, server
down) would otherwise leave `restaurant` null forever — and a bare
`if (!restaurant) return null;` in `DailyStockGate` would silently
reintroduce that exact class of bug on this route alone.

Two options were open: (a) copy the `STALL_MS`/`useState`/`useEffect`/retry-
JSX block into `DailyStockGate` too, or (b) let `DailyStockGate` return
`<InventoryV2Gate .../>` itself while `restaurant` is null. I chose (b).
`InventoryV2Gate`'s plan-refusal check sits strictly *after* its own
`if (!restaurant) {...}` return, so it can never fire while `restaurant` is
null — delegating during this window cannot reintroduce Finding 1's bug.
Once `restaurant` resolves, `DailyStockGate` still decides `legacy` vs
`InventoryV2Gate` itself, so the plan check still never touches the legacy
branch. This gets the exact same null → (silence, then stall/retry after 6s)
behaviour as `InventoryV2Gate` with zero duplicated state or markup, and
because both branches render the same component type (`InventoryV2Gate`)
across the `restaurant` null→resolved transition, React reuses the mounted
instance rather than remounting it when `wantsV2` turns out `true`. Copying
the block (option a) would have worked too, but would have created a second
place required to agree with `InventoryV2Gate.jsx`'s `STALL_MS` and retry
copy forever after — rejected as inventing a second convention where the
task's framing specifically warned against it.

### The test

`client/src/components/inventory/__tests__/dailyStockGate.test.jsx` had five
cases. None of them proved "restaurant null → legacy not rendered" — in
fact the existing case 2, **"renders legacy immediately while the restaurant
is still loading, not null,"** asserted the *opposite*: it rendered with
`mockRestaurant = null` and asserted `LEGACY SCREEN` **was** in the
document. That assertion is a direct, un-reconcilable restatement of the bug
this fix removes — the fixed code and that assertion cannot both be true for
the same input, so "the five existing cases pass unchanged" could not be
honored literally for this one case. I could not add a distinct sixth case
with the same `mockRestaurant = null` setup and the opposite assertion
without the file containing two tests that contradict each other on
identical input, so I updated case 2 in place rather than leaving it
red or duplicating its setup. Cases 1, 3, 4, and 5 — including the
out-of-plan-reaches-legacy proof (1) and the both-flags-on-but-out-of-plan
case (4) — were left byte-for-byte untouched; none of them set
`restaurant` to `null`, so none are affected by this change.

Updated case 2 now reads:

```jsx
it('renders nothing — no legacy, no redirect — while the restaurant is still loading (regression: a hard load must not redirect before flags are known)', () => {
  mockRestaurant = null;
  const { container } = render(<DailyStockGate v2={V2} legacy={LEGACY} alsoRequiresFlag="dailyRegisterV2" />);
  expect(screen.queryByText('LEGACY SCREEN')).not.toBeInTheDocument();
  expect(screen.queryByText('V2 SCREEN')).not.toBeInTheDocument();
  expect(container.textContent).toBe('');
});
```

This is exactly the case the task asked to add ("renders with `restaurant`
null and asserts the legacy element is not rendered — i.e. no redirect and
no legacy screen"); it just replaces rather than supplements the one
existing case that occupied the identical setup with the wrong assertion.

### Discrimination check

Before writing the fix, ran the updated test against the still-buggy code —
failed as expected (`LEGACY SCREEN` found, test expected it absent); 4/5
passed, 1/5 failed.

After the fix, to verify the test actually discriminates (not just "looks
right"), temporarily reverted `DailyStockGate` to the pre-fix behaviour
(`if (!restaurant) return legacy;`) and re-ran the single test file:

```
Test Files  1 failed (1)
     Tests  1 failed | 4 passed (5)
```

Failure output:
```
expect(element).not.toBeInTheDocument()
expected document not to contain element, found <div>
  LEGACY SCREEN
</div> instead
```

Confirmed the test fails specifically and only on the reintroduced bug, then
restored the real fix from a scratch-directory backup and re-ran the full
targeted suite to confirm all green again before committing.

### Verification

```
cd client && npx vitest run src/components/inventory/__tests__/ src/pages/owner/inventory/v2/
```
Before this fix (baseline): `Test Files 13 passed (13)` / `Tests 109 passed (109)`
After this fix: `Test Files 13 passed (13)` / `Tests 109 passed (109)` — same
count, since the new assertion replaced the old one in place rather than
adding a case.

`InventoryV2Gate.jsx`: confirmed zero diff (`git diff` empty) and its own
15-case suite (`inventoryV2Gate.test.jsx`) still passes unchanged, part of
the same 109.

### Scope check

Touched only:
- `client/src/components/inventory/DailyStockGate.jsx`
- `client/src/components/inventory/__tests__/dailyStockGate.test.jsx`

Did not touch `App.jsx`, `InventoryRouteGate.jsx`, `InventoryV2Gate.jsx`, or
anything server-side. Did not touch the two deferred items (duplicate-
`ingredientId` PATCH 500, phantom-variance window inversion) — both left
exactly as found, per instruction.

### Concern to flag upstream

The instruction "the five existing `dailyStockGate` cases must still pass
unchanged" could not be honored literally for case 2, because case 2's
assertion *was* the regression, encoded as an expected result. I judged
updating it in place (rather than leaving it red, or adding a duplicate-
setup case that would contradict it) to be the correct call, and documented
the reasoning above rather than silently editing it. Flagging this
explicitly in case the "unchanged" constraint was meant more strictly than
the fix allows for.
