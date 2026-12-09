# HRMS — People Records & Attendance Register — Design

**Date:** 2026-08-18
**Status:** Approved (design), not implemented
**Branch:** `hrms+payroll`
**Project:** A of 3 — **A: people records + attendance** → C: payroll run → B: verified self-marking

---

## Why

`Staff` today is an auth record: an identity, a password hash, a role, and a permission
list. It knows who may sign in and what they may click. It knows nothing about the person
as an employee — no wage, no duty timing, no joining date, and no record of whether they
turned up.

So attendance happens in a paper register, and salary is worked out on a phone calculator
at month end. The `Salary / Wages` expense category exists and maps to P&L group `labour`,
which means `pnl.service.js` already reports Labour % and Prime Cost — off a number the
owner types in by hand. Those ratios are the two most-watched numbers in a restaurant, and
today they are an estimate.

This project builds the record that makes them real. It does not calculate salary; that is
project C, which reads what this produces.

## Decomposition

HRMS is three projects, not one. Specing it as one produces a document nobody can
implement.

| | Project | Contents |
|---|---|---|
| **A** | People records + attendance | This spec. Employment data, daily register, manager-marked. |
| **C** | Payroll run | Advances, deduction rules, monthly run, payslip, bank sheet, posts to `Salary / Wages`. |
| **B** | Verified self-marking | Selfie + geolocation, geofence, staff-facing surface. |

Build order is **A → C → B**, decided with the following reasoning. Payroll is the business
value; A alone pays nobody. Self-marking is not a hardening layer over all attendance —
it is specifically the price of admission for letting staff mark *themselves*, so
manager-marked attendance in A needs none of it. And B carries the largest unknown: there
is no staff-facing mobile surface in this product, and the mobile-first admin redesign is
spec'd but not built.

## What it is not

**Not rostering.** A holds a *standing pattern* — each person's duty timing and weekly off
— and records how reality differed from it. Deciding who should work next Saturday is a
separate project. The prefill is deliberately shaped so a roster can later override it
without the attendance model changing at all, which is the seam `OpsProcess.js` anticipated
when it noted that HRMS would arrive with rosters.

**Not a leave system.** A records that a day was leave and of what type. Entitlement,
balance, accrual, carry-forward and approval belong to C's rules engine, because "12 casual
leaves a year, the 13th is unpaid" is the same kind of rule as "3 lates = 1 day cut" and
must not be decided in two places. Leave *applications* additionally need a surface for
staff to request from, which does not exist until B.

**Not statutory.** No PF, ESI, professional tax or TDS computation, no Form 16, no
challans. Some customers may run these; they will continue to run them elsewhere. C's
output is the salary payable and a sheet the bank pays from.

**Not chain-level.** Branch scope only. A group-level people view is a later decision.

---

## Decisions

Settled during design, recorded here so the plan does not relitigate them:

| Question | Decision |
|---|---|
| Who marks attendance | Manager marks in A. Staff self-marking is B. Both modes eventually, restaurant selects. |
| Wage bases in use | All four: monthly, daily, per-shift, hourly. Per person, not per restaurant. |
| Hours capture | In-time **and** out-time, not a typed hours total — lateness rules need a real in-time. |
| Whose in-time | Everyone's, prefilled from their duty timing. Manager edits only the exceptions. |
| Rostering | Standing pattern now; roster as its own project later, with the seam designed in. |
| Leave | Recorded in A; entitlement owned by C's rules. |
| Locking | Automatic at the business-day boundary; drawer close locks early where available. |
| Plan tier | Growth+, alongside inventory, analytics and cash register. |

---

## The model

### `Staff` — unchanged

No HR fields are added to `Staff`, for two reasons.

**It is a clean auth model** and the boundary is genuinely clearer with employment data
elsewhere.

**More importantly, `staff.controller.js:list` projects with a blacklist** —
`.select('-passwordHash')` — and returns every other field to any caller passing
`requireOwnerOrManager`. A `wageAmount` field on `Staff` would therefore expose every
person's salary to every manager, silently, with no change to that endpoint and nothing in
review to catch it. Keeping compensation in its own collection makes that leak structurally
impossible rather than dependent on somebody remembering a projection.

### `StaffEmployment` — the employee record

One per person. `staffId` unique. Owned entirely by the HR module; `Staff` is still the
identity everything hangs off, so this is an attribute record, not a second people concept.

| Field | Notes |
|---|---|
| `restaurantId` | required, indexed |
| `staffId` | ref `Staff`, **unique** |
| `designation` | free text — "Head Chef", "Helper" |
| `employmentType` | `full_time` \| `part_time` \| `casual` |
| `joinedOn` | Date |
| `exitedOn` | Date, null while employed |
| `exitReason` | free text |
| `wageBasis` | `monthly` \| `daily` \| `per_shift` \| `hourly` |
| `wageAmount` | Number; its meaning follows `wageBasis` |
| `dutyStart` | `'HH:mm'` — drives in-time prefill and lateness |
| `dutyEnd` | `'HH:mm'` |
| `weeklyOff` | `[Number]` 0–6. An array because some staff get two; empty means none. |

### `DailyAttendance` — one per restaurant per date

| Field | Notes |
|---|---|
| `restaurantId` | required |
| `date` | unique compound with `restaurantId` |
| `status` | `draft` \| `locked` |
| `lockedBy` | null when locked by the boundary cron |
| `lockedAt` | Date |
| `entries[]` | embedded, one per employed person |
| `editHistory[]` | who changed what after a re-open, mirroring `Expense.editHistory` |

### Entry — inside a day

| Field | Notes |
|---|---|
| `staffId` | ref `Staff` |
| `status` | `present` \| `absent` \| `half_day` \| `week_off` \| `leave` |
| `leaveType` | `casual` \| `sick` \| `earned` \| `other`, null unless `status: 'leave'` |
| `leavePaid` | Boolean, **null by default** — null means C's rules decide; set means the manager forced an exception |
| `inTime` | `'HH:mm'`, prefilled from `dutyStart` |
| `outTime` | `'HH:mm'`, required for `hourly` and `per_shift` only |
| `shiftCount` | Number, `per_shift` only |
| `lateMinutes` | computed at lock, then frozen |
| `note` | free text |
| `incomplete` | Boolean, set at lock when the row failed validation — see Locking |

Three deliberate omissions.

**No staff name on the row.** Names come from the join. Denormalising means a renamed
person shows two names across months.

**No wage amount on the row.** The row records what happened; C applies the rate when it
runs. Freezing a rate into every row means a mid-month raise either silently rewrites
history or silently does not, and the data cannot tell you which.

**`lateMinutes` is the exception and *is* frozen**, computed at lock from `inTime` against
that person's `dutyStart`. If a duty timing changes in March, February's lateness must stay
what it was.

---

## Behaviour

### Prefill

On the first read of a date with no record, one is created — pre-filled, not blank.

Active `Staff` are joined to `StaffEmployment` and filtered to those employed on that date:
`joinedOn` on or before it, and `exitedOn` absent or after it. Each remaining person gets a
row. If the date falls on their `weeklyOff`, the row is `week_off`; otherwise it is
`present` with `inTime` set to their `dutyStart`.

The manager therefore edits the two or three exceptions rather than typing twenty names.

**People with no `StaffEmployment` record get no row.** They cannot be prefilled without a
duty timing and cannot be paid without a wage. But omitting them silently is how somebody
works a full month and nobody notices they are missing from payroll — so the response
carries a separate `needsSetup: [staffId]` list, and the screen says so plainly.

### While the day is open

Rows are edited and saved. Re-reading a `draft` day reconciles it against the current
team, **additively**: rows appear for anyone who gained an employment record since, and
never disappear.

Rows do not disappear for someone deactivated, because someone deactivated at 15:00 who
was marked present at 09:00 genuinely worked that morning and is owed for it — dropping
their row would erase a real day's attendance and silently underpay them. A `locked` day
is never reconciled at all; its figures are history.

### Locking

A day stops being editable at the **business-day boundary**, via cron, reusing the same
timezone-aware boundary `autoCloseOverdueDrawers` and `dateRangeInTZ` already work from.

Where the store has the cash register, **drawer close locks the day early** — the existing
`day_closed` signal at `shift.controller.js:92`, which the ops checklist already consumes.

The boundary cron is the primary mechanism and the drawer is an accelerator, not the other
way round. Drawer close sits behind `requirePlanFeature('shiftReports')`, which is `false`
on the base tier; locking only on that event would leave those stores editable forever.

Before locking, the day is validated: `present` and `half_day` rows need an `inTime`,
`hourly` rows need an `outTime`, `per_shift` rows need a `shiftCount`. A day that fails
validation locks anyway with the offending rows flagged (`entry.incomplete`) — refusing to lock would leave the
register permanently open, which is worse. `lateMinutes` is computed and frozen at this
point.

Unlike `DailyStock`, locking writes through to nothing. Stock has a live running figure to
update; attendance has no equivalent. Nothing downstream moves until C runs.

### Re-opening

`requireOwner`, matching `reopenDailyStock`. The person who marks attendance must not be
able to rewrite it afterwards. Every edit to a re-opened day is appended to `editHistory`,
because backdating is a genuine fraud surface and the only defence is attribution.

Future dates are rejected. Attendance records what happened; what is planned belongs to the
roster project.

**Known collision with C:** re-opening a day inside a period that has already been paid must
either be blocked or force a recompute. That is C's problem, but this endpoint is where it
lands.

---

## Endpoints

`server/src/routes/hr.routes.js`, mounted under `/api/v1/restaurants`.

| Method | Path | Gate |
|---|---|---|
| `GET` | `/:rid/hr/attendance/:date` | owner or manager |
| `PATCH` | `/:rid/hr/attendance/:date` | owner or manager |
| `POST` | `/:rid/hr/attendance/:date/reopen` | **owner** |
| `GET` | `/:rid/hr/attendance?from=&to=` | owner or manager |
| `GET` | `/:rid/hr/people` | owner or manager |
| `PUT` | `/:rid/hr/people/:staffId` | **owner** — carries wage fields |

All additionally behind `requireActivePlan` + `requirePlanFeature('hr')`.

Controllers: `attendance.controller.js`, `staffEmployment.controller.js`.

A `PATCH` against a locked day returns `409`, not a silent no-op — the caller must be told
the day is closed rather than believing an edit landed. Re-opening first is the only route
in, and it is owner-only.

## Permissions

A new `hr` module in `server/src/config/modules.js` with **one segment, `hr`** — the same
key as the module itself, matching `ops` and `inventory`.

This is not cosmetic. `moduleForPath` keys off `parts[1]`, the first path segment after the
restaurant id, which for every `/hr/*` route is literally `hr`. The `ops` module carries a
comment recording exactly this bug: it originally declared `processes` and `today` as
segments, "could never be looked up, so the permission lookup missed every time and the
tick-box enforced nothing." Declaring `attendance`, `people` or `wages` as segments would
repeat it — three tick-boxes that silently enforce nothing, which is worse than not
offering them.

Finer control comes from `actions`, which map an HTTP verb and a path regex to a write
power handed back on top of view-only.

**Wage visibility is a role gate, not a module tick.** The permission model cannot express
it: ticking `hr:view` grants *every* GET in the module, so there is no way to let a manager
read the team list while hiding the wage column. Wage-bearing endpoints are therefore
`requireOwner`, and `GET /:rid/hr/people` projects `wageBasis` and `wageAmount` out of its
response unless the caller is the owner. Combined with `StaffEmployment` being its own
collection, compensation is protected by role and structurally — but deliberately not by a
tick-box that could not enforce it.

`payroll` is added as an action set by C.

## Plan gating

New feature key `hr`, true on Growth and above, false on the base tier — the same tier as
inventory, analytics and the cash register.

---

## Screens

A new **HR** section in the owner dashboard, two pages.

**Attendance.** Today's list, pre-filled, edited in seconds. Plus a month view — people down
the side, dates across the top — which is both the owner's overview and the surface C reads
from.

**People.** The team with employment details: designation, joining date, wage basis and
amount, duty timing, weekly off. Where prefill data is set up.

The existing Staff page under Team is **not** merged into this. That page is about access —
logins, roles, permissions — a different job, done by a different person, at a different
time. Merging them into one tabbed page is probably better eventually, but it means
rebuilding a working page as part of a feature that does not need it. HR People links across
instead. Revisit once both exist and the split can be judged in practice.

---

## Testing

Server tests follow the existing split: `node:test` for pure logic, vitest for the rest.

- **Prefill** — weekly off lands as `week_off`; someone joining mid-month is absent from the
  register before their joining date; someone who left is absent after theirs; people with
  no employment record appear in `needsSetup` rather than vanishing.
- **Validation at lock**, per wage basis — hourly needs an out-time, per-shift needs a shift
  count, present needs an in-time; a failing day still locks, flagged.
- **`lateMinutes` frozen** — changing a duty timing afterwards must not move last month's
  lateness.
- **Locking** at the business-day boundary, and early on drawer close where the store has
  `shiftReports`. Specifically: a store *without* `shiftReports` still locks.
- **Owner-only re-open**, and `editHistory` appended on every post-reopen edit.
- **Salary never appears in `staff.list` output.** A permanent guard on the blacklist
  projection described above.

Client tests with vitest and RTL, matching the existing `__tests__` layout.

---

## Migration

No backfill. `StaffEmployment` starts empty and is filled in per person; until then those
people surface in `needsSetup`. No existing collection is modified, so there is nothing to
migrate and nothing to roll back beyond dropping two new collections.

## Deferred

- **Rostering** — its own project; the prefill seam is built for it.
- **Leave entitlement, accrual, carry-forward** — C's rules engine.
- **Leave applications and approval** — needs B's staff surface.
- **Supervisor marking attendance** — supervisors cannot reach most management routes today,
  and widening that as a side effect of an HR feature would be a quiet change to the
  permission model. Explicit decision if wanted.
- **Group-level people view** — branch scope only for now.
