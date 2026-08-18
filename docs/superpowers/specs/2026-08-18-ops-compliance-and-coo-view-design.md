# Operations compliance — the outlet report and the COO's view

**Date:** 2026-08-18
**Status:** Approved (design), not implemented
**Branch:** `chain-product`
**Follows:** `2026-08-12-restaurant-operations-design.md` (slice 1),
`2026-08-14-ops-categories-and-builder-ux-design.md`, and the compliance section of
`2026-08-15-ops-reminders-compliance-templates-design.md`, which this supersedes.

---

## Why

Staff tick a checklist every day and **nothing reads it back.** An owner can see today and
one past day at a time. A COO with twelve branches has nothing at all — which is the screen
the whole operations feature was requested for.

This is slice 2 of operations, and it also delivers the per-outlet report the earlier spec
scoped separately. **One aggregation, two groupings** — because the per-outlet report is the
chain view filtered to a single branch, and building them apart means building them twice.

---

## The shape

A pure-ish service, `opsCompliance.service.js`, aggregates `OpsRun` entries for **one**
restaurant over a date range and returns the four views below. Two callers:

| Caller | Route | Renders |
|---|---|---|
| Outlet | `GET /restaurants/:rid/ops/report?from&to` | the **Report** tab beside Today and Build |
| Chain | `GET /group/operations/compliance?from&to` | the **COO** cross-branch screen |

The chain caller runs it per branch through **`forEachBranch`** — the existing fan-out that
already carries each branch's `access`, and catches a per-branch failure so one bad outlet
cannot take the whole report down. No new fan-out concept.

---

## The four answers

1. **Who is skipping what** — per person: completion rate over the range and their
   most-missed tasks. The reason an owner opens this.
2. **Which tasks fail most** — per task: completion rate. Surfaces a checklist line that is
   unrealistic or scheduled at the wrong time. Reading only #1 blames people for a badly
   written list.
3. **Day-by-day trend** — completion percentage per day, so drift shows before it hardens.
4. **Photo proof** — every photo in the range by task and date, so the opening photos an
   owner asked for can be reviewed rather than opened one day at a time.

At chain level the same four exist, plus the branch ranking that is the COO's landing view.

---

## The third state — the decision this hangs on

A task fed by a system signal cannot be ticked by hand, and there is no un-tick. So an
entry with an `autoSource` whose signal never fired is stuck. Today that counts as *not
done*, and it is why a branch can sit at a permanent artificial ceiling.

**Every entry resolves to exactly one of three states:**

| State | Meaning |
|---|---|
| `done` | ticked — by a person, or by its signal |
| `pending` | not ticked, and still could be |
| `never_fired` | has an `autoSource`, still pending, **and its business day has ended** |

**`never_fired` is excluded from the completion denominator** and reported as its own
count. A percentage must only ever be over work that could actually have been done.

Two cases make this necessary rather than cosmetic:

- **`aggregator_live`** ticks when someone resumes a paused aggregator. An outlet that
  never pauses never resumes, so the row is red every day for a branch doing everything
  right. That is a pure false negative.
- **`day_closed`** fires from the operator's own drawer close, deliberately not from the
  cron that closes a drawer nobody closed. There the work genuinely was not done — so
  `never_fired` is surfaced prominently rather than hidden, with its own count and reason.

The distinction is **the business day has ended**, not "it is pending". Today's un-fired
auto task is ordinary `pending`; it may still fire this evening. Only a past day can
produce `never_fired`.

---

## Counting rules, because they decide whether the number is honest

- **Auto-satisfied counts as done**, and is labelled so. It was done; a person simply did
  not do it.
- **A person's rate counts only what was assigned to them** — by name, or by a role they
  hold. A role-assigned task nobody ticked counts against the role and appears under
  **unclaimed**, never silently dropped.
- **Denominator is entries materialised**, not tasks defined. A task whose recurrence
  excluded a day was never owed that day.
- **A branch with `flags.ops` off is `not_enabled`, not 0%.** Without this the COO's very
  first screen shows every branch that has not adopted the feature as catastrophically
  non-compliant, and the ranking is meaningless. This is the chain-level equivalent of the
  `never_fired` mistake.
- Range defaults to the last 30 days, capped at **90**. Beyond that this needs
  pre-aggregation, and pretending otherwise ships a screen that times out.

---

## Permissions

A new chain module, `operations`, in `server/src/config/groupModules.js` and its client
mirror, with one segment: `compliance`.

The governance guard added in the cleanups computes the hollow set from the **live router**
and compares it against the `comingSoon` marks in both directions — so the module cannot be
declared before its route exists without failing the build. Declare and route together.

Per-outlet, the report sits under the existing `ops` module and its `ops:view` tick; it
needs no new key.

---

## Surfaces

**Per outlet** — a **Report** tab beside Today and Build. Date range, the four views, and
the `never_fired` count called out rather than folded into a percentage.

**Chain** — a COO screen: branches ranked by completion, each row showing rate, trend
direction, `never_fired` count, and `not_enabled` where it applies. Drilling into a branch
shows that branch's four views — the same components the outlet report uses, which is the
whole point of one aggregation.

Both are read-only. Nothing here writes.

---

## Testing

- **The three states:** a done entry; a pending entry today; an `autoSource` entry pending
  on a past day resolves `never_fired`; the same entry *today* resolves `pending`, not
  `never_fired`.
- **The denominator:** `never_fired` is excluded; auto-satisfied is included as done. Bite-
  test by folding `never_fired` back in and watching the percentage change.
- **Attribution:** a task assigned by name counts to that person; assigned by role counts to
  every holder of the role; ticked by nobody lands in `unclaimed`. A person's denominator
  excludes tasks never assigned to them.
- **Recurrence:** a day a task's recurrence excluded is absent from both numerator and
  denominator.
- **Chain:** a branch with `flags.ops` off reports `not_enabled` and is excluded from the
  ranking average; a branch that throws is reported as failed without taking down the
  report; a `view` access branch still appears.
- **Range:** 90 days is accepted, 91 refused.

Every new guard is bite-tested — reverted, watched fail, restored. **Twenty-one tests
across the two previous operations slices turned out to assert nothing**, and the recurring
shape was a fixture where two different quantities coincidentally produced the same number.
Percentages are exactly that kind of trap: build fixtures where the completion rate,
the entry count and the person count are all different numbers.

---

## Out of scope

Writing anything — targets, un-ticking, overrides. Chain template push-down (the other half
of ops slice 2, deliberately separated so this ships on its own). Ops targets and the live
board (slice 3). Pre-aggregation for ranges beyond 90 days.
