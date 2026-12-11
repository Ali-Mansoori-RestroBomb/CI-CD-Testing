# Operations — findings register

**Date:** 2026-08-15
**Branch:** `chain-product`
**Why this file exists:** every finding below was recorded in an SDD ledger under
`.superpowers/`, which is **gitignored**. Deleting those workspaces destroys the record.
This is the durable copy, with each open item assigned to the plan that should absorb it.

Findings come from two feature slices (restaurant operations; categories + builder UX),
their 16 task reviews, 9 fix rounds, and a final whole-feature review that ran 36 mutations.

---

## A · Infrastructure hazards — not ops-specific, found while building it

These affect the whole repo and outlive this feature. **They are the most valuable items
here** and none belongs to the ops feature.

### A1 — `MONGODB_URI` points at production · **high**

`server/.env`'s bare `MONGODB_URI` is the **production** database `restrobomb`; only
`MONGODB_URI_DEV` is `restrobomb_test`. Every script that does not check `USE_DEV_DB`
therefore defaults to prod — including `migrate-ops-categories.js`, `set-store-flag.js`
and the rest of `src/scripts/`.

One subagent this session correctly refused to touch a database it could not verify. It was
right to; the reasoning that "the running server is on the test DB" only held because the
process was started with `USE_DEV_DB=1`.

**Fix:** scripts should print the resolved database name and refuse to write to a database
whose name is not explicitly confirmed — an `--i-mean-production` style flag, or a
confirmation prompt. A one-line guard in a shared helper covers every script at once.

### A2 — neither test suite completes · **high**

- `npm test` in `server/` hangs past ~283 tests and never finishes. Long-standing.
  Likely `node --test` running ~100 files in parallel, each starting its own
  `mongodb-memory-server`.
- A full-repo `vitest run` in `client/` hangs reproducibly at the same point, and hangs
  identically on a pre-change snapshot, so it is not from this work.

**Consequence:** there is no whole-suite gate anywhere in this repo. Every task in both
slices had to capture a per-file baseline by hand, and a regression outside the touched
files would not be caught by anything. Worth `--test-concurrency=1` or a shared Mongo
instance on the server, and bisecting the client hang.

### A3 — 17 client tests fail on `chain-product` before any of this work · **medium**

Across 6 files: `menuTodaysSpecialToggle` (4), `ordersCounterSettle` (5),
`ordersCounterSettleLoyalty` (4), `ordersRowActions` (2), `staffAccessPanel` (1),
`roleMatrix` (1). Plus `finderInsights/format.test.js`, a `node:test` file vitest cannot
collect. None is ops-related. They are the reason "is the suite green" cannot be answered
with a yes or no here.

### A4 — WhatsApp quiet hours are compared in UTC · **medium**

`antiBanPolicy.js` uses `quietStartHour: 22, quietEndHour: 8` against `getUTCHours()`.
That is **03:30–13:30 IST** — the entire Indian morning is inside quiet hours, so no
WhatsApp send before 1:30pm IST goes out. Confirm whether this is intended or a latent bug
before anything schedules a morning message. *(Carried into the reminders plan.)*

### A5 — `businessDayStartFor` computes in server-local time · **low**

It uses `setHours`, so a non-IST host derives a different business day. Pre-existing and
untouched; noted because the ops day-close signal now depends on it. The ops code itself
derives its date explicitly in IST and is host-independent.

---

## B · Open findings in the ops feature

### B1 — an outlet whose drawer is auto-closed shows a permanent red mark · **product**

`autoSource` tasks cannot be ticked by hand — the server refuses — and there is no un-tick
endpoint. `day_closed` is satisfied by the operator's `closeShift`, deliberately **not** by
the `autoCloseOverdueDrawers` cron, because that cron fires precisely when nobody did the
work. Correct as a rule; the consequence is that an outlet habitually letting the cron
close its drawer will show `day_closed` pending and un-tickable **every single day**. Same
for `aggregator_live` at an outlet that never pauses.

**Needs a product answer**, not a code fix. → *compliance report plan*, since that is where
a permanently-red row becomes visible and starts distorting the completion rate.

### B2 — approving an expense ticks today, not the day it was recorded · **low**

`decide()` / `approveExpense` fires `expense_recorded` with no date, so approving an expense
recorded last week ticks **today's** checklist. Defensible — the approval does happen now —
but `updated.occurredAt` would be tighter. → *reminders plan* (it touches the same signal
paths).

### B3 — transient recurrence defaults persist · **low**

Switching Repeats weekly → monthly → weekly saves `daysOfMonth: [13]`, a value the owner
never chose. Inert for `appliesOn` under `kind: 'weekly'`, accepted by Mongoose, but it
pre-selects `13` if that task is later switched to monthly. Left deliberately: pruning
foreign-kind fields is what caused a regression during the categories slice. → *templates
plan*, alongside other builder polish.

### B4 — duplicate section **labels** are accepted · **low**

`categoryProblem` checks for duplicate keys, not labels, so one process can have two
sections both called "Opening" — two identically-worded options in the picker. The staff
screen merges them harmlessly (it groups by normalised label), so this is confusing rather
than broken. → *templates plan*.

### B5 — migration counters report documents visited, not writes landed · **low**

No `matchedCount` / `modifiedCount` is inspected, so a compare-and-swap that no-ops for an
unexpected reason looks identical to success in the operator-facing output. Mitigation
costs nothing and is already in the runbook: after the real run, run `--dry-run` again and
require `0 processes, 0 runs, 0 fallbacks`. → *fold into whichever plan runs next*, or
leave as runbook.

### B6 — accessibility residue in the builder · **low**

The Recurrence hint is associated with a `role="group"` wrapper rather than
`RecurrenceEditor`'s own control (the task was scoped to `OpsBuilder.jsx` and the editor
exposes no hook); `aria-controls` on "More options" dangles while the panel is unmounted;
a Tailwind class-override specificity risk in the preview's empty state. → *templates
plan*, next time `RecurrenceEditor.jsx` is opened anyway.

### B7 — the shipped client bundle imports server source · **note, not a defect**

`StaffPreview.jsx` imports `appliesOn` from `server/src/services/opsRecurrence.service.js`.
This is deliberate — a re-implementation would drift from the engine it predicts — and it
works: the dev server serves it and `npm run build` bundles it. It is the only *shipped*
cross-package import (all others are test-only). Noted because it couples the client build
to `../server/src` existing.

### B8 — three sidebar entries share one icon · **cosmetic**

`/room-orders`, `/inventory` and `/ops` all render `IconClipboardList`, ambiguous in the
icon-only collapsed sidebar.

---

## C · Fixed during the work — recorded so nobody re-finds them

- `.lean()` skipping the categories schema default, which broke the builder entirely on any
  pre-migration process.
- The snapshot promise ("a rename cannot rewrite history") being unpinned at the read layer
  — every fixture gave the live section the same label as the snapshot, so the two layers
  were indistinguishable.
- Templates defeating progressive disclosure — 10/10 cafe-daily rows opened expanded.
- Photo upload silently sending `{"file":{}}` because the axios instance sets a JSON
  content type globally.
- The "system tasks aren't hand-tickable" guard keying off a field only ever true once the
  task was already done, so a pending system task offered a button the server refuses.
- Tick attribution recording **blank** for every phone-only role.
- The day-close checklist date landing on the wrong business day, in three successive forms.
- An `ops` module whose permission tick-boxes enforced nothing.
- A cross-tenant IDOR in the ops routes.
- A `$set`/`$setOnInsert` migration that reverted concurrent ticks and never converged.
- Recurrences that could be saved but could never fire.

## D · The standing lesson

**Twenty-one tests across these two slices turned out to assert nothing or to pass for the
wrong reason** — several written into the plans by the author, several caught only by
deliberately breaking the code a test claimed to guard. The recurring shape is a fixture
where two different quantities coincidentally produce the same value: an orphan count equal
to the total count, a category label equal to its key, an array position equal to its
`order`, a live section label equal to the entry's snapshot.

The practice that caught them is cheap and should stay standard: **break the thing the test
names, watch it go red, restore.** A test that stays green against its own broken guard is
worse than no test, because it is counted as coverage.
