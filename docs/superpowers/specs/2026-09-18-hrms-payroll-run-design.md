# HRMS C2/C3 — Deduction Rules Engine and the Pay Run — Design

**Date:** 2026-09-18
**Status:** Designed. Precondition 1 (atomic approval) is BUILT; the rest is not started.
**Branch:** `hrms+payroll`
**Issue:** #66
**Project:** C2 + C3 of project C — C1: recorded adjustments (built) → **C2: rules engine → C3: the pay run**

**Companions:** `2026-08-18-hrms-payroll-overview.md` (programme), `2026-08-18-hrms-attendance-design.md`
(project A, built), `2026-09-02-hrms-pay-adjustments-design.md` (C1, built)

---

## Why

Project A knows who worked. C1 knows who owes what. Neither pays anybody.

This is the half that produces a number: read a month of locked attendance, apply each
person's wage basis and the restaurant's deduction rules, consume the advances C1 has been
accumulating, and hand the owner a net figure per person, a payslip that explains it, and
an `Expense` that makes Labour % true without anybody typing it.

## Why C2 and C3 share one spec

The overview splits them — C2 the rules engine, C3 the run. They are spec'd together
because **a rules engine with no run is untestable against anything that matters**. The
engine's whole contract is the shape of the line it produces on a payslip; writing that
contract without the document it feeds is writing it twice. The implementation plan still
sequences them: the engine is a pure module with its own tests and lands first.

---

## Preconditions, revisited

C1's design named three things a pay run must not assume. All three are now answered.

### 1. Approving a pay adjustment is not atomic — **CLOSED**

Built ahead of this spec, in `services/ledgerLock.service.js` + `models/LedgerLock.js`.

A short-lived lease, keyed `${restaurantId}:${staffId}`, taken around every read-verify-write
over one person's ledger. Acquisition is a single `findOneAndUpdate` whose filter matches
only a lapsed lease; when one is live the upsert falls through to an insert that the unique
index on `key` refuses, and that duplicate-key error is the contention signal. Release is
scoped to a random per-acquisition holder token, so a body that overran its TTL cannot free
the lease its successor holds. Contention exhausts a retry budget and surfaces as **409**,
not 500 — the caller is being asked to retry a write that is momentarily unsafe.

Two things found while closing it, both recorded because they are easy to reintroduce:

- **The spec named only the approval path. There were two doors.** `recordAdjustment`
  writes an OWNER's row `approved` on arrival, so it performs the identical
  read-verify-write with no approval endpoint involved. Both paths now take the lease.
- **The write is additionally a compare-and-set.** `findOneAndUpdate` guarded on
  `'approval.status': 'pending'` (and, for a void, on `approved` + not-yet-voided) rather
  than `doc.save()`. A lease is a lease, not a fenced lock: if one ever lapsed mid-flight,
  the CAS still refuses to overwrite a row somebody else has already moved.

Why not a transaction: nothing in this codebase uses one, `.env.example` points at a
standalone `mongodb://localhost:27017`, and the suite runs on a standalone
`MongoMemoryServer`. It would also be insufficient alone — two approvals touching two
different rows are a write skew under snapshot isolation, not a write conflict, so both
commit unless forced through a shared document anyway. Why not a stored balance guarded by
a conditional update: that is a number that can drift from the history it claims to
summarise, and C1's whole design rests on the balance being derived. **[DECIDED]**

The honest limit, stated so nobody assumes more than is there: if a body outlives its TTL a
second one can begin, and the two are back to the bounded, money-conserving `overRecovered`
outcome that existed before. It is never worse than the status quo.

### 2. There is no way to settle an over-recovery — **answered: net it into the run**

No `refund` kind. The run adds `overRecovered` to net pay as a named payslip line
("excess recovery returned") and writes the reversing row stamped with `payRunId`.
**[DECIDED]** The money comes back through the same channel the wages do, and the payslip
is the document that explains it — which is the point of a ledger whose justification is
being explainable in a dispute.

### 3. `recordedBy` comes from `req.user` — **answered: no synthetic actor**

The rows a run writes are attributed to **the owner who approved the run**, plus `payRunId`
naming the run that produced them. **[DECIDED]** A synthetic `system` actor would file a
wage deduction against nobody; approving a pay run is a decision a person made, and that
person is the row's author.

---

## C2 — the rules

### Storage

`Restaurant.settings.payroll`. A closed set of named knobs, not a rule list and not a
condition builder. **[DECIDED]** — the overview's `[PROPOSED]`, taken.

| Key | Default | Meaning |
|---|---|---|
| `lateGraceMinutes` | `10` | A day counts as late only past this. `lateMinutes` is frozen at attendance lock. |
| `latesPerDayCut` | `3` | N lates = one day's wage cut. `0` disables it. |
| `absenceDeduction` | `'full_day'` | `full_day` \| `none`. |
| `halfDayThresholdHours` | `4` | Hours below which a present day counts as half. |
| `overtimeMultiplier` | `1.5` | Hourly basis only — see below. |
| `paidLeavePerYear` | `12` | The 13th paid leave is unpaid. |
| `leaveResetOn` | `'financial_year'` | `financial_year` \| `calendar_year` \| `joining_anniversary`. |
| `monthlyDaysBasis` | `'calendar'` | `calendar` \| `fixed_30` — the divisor for a monthly day rate. |
| `advanceRecoveryMode` | `'full'` | `full` \| `capped_percent`. |
| `advanceRecoveryMaxPercent` | `50` | Used only by `capped_percent`. |

Adding a rule means shipping code. That is the trade: a general DSL is where this feature
reliably balloons, and no restaurant has asked for one.

### The engine is a pure module

`server/src/services/payrollRules.service.js`. No database, no clock — the same discipline
as `adjustmentBalance.service.js`, and for the same reason: this decides money.

```js
computePayLine({ employment, days, rules, period, paidLeaveAlreadyTaken, incentiveTotal })
  → { payable, blockers[], dayCounts, work, earnings, deductions[], gross }
```

`incentiveTotal` arrives as a plain number — the caller sums the person's approved, unpaid
C1 incentives — so step 6 of the order below stays inside the engine without the engine
ever touching the database.

Everything impure is the caller's job: loading `StaffEmployment`, loading the month's
`DailyAttendance` entries, and counting how much paid leave the person has already used in
the current entitlement year. The engine sees plain data.

Each deduction is a row, never a lump sum:

```js
{ ruleKey: 'late_to_absence', label: '6 lates → 2 days', basis: { lates: 6, per: 3 },
  days: 2, amount: 1200 }
```

That shape is the whole justification for the engine existing. A payslip that says
"deductions ₹1,200" is a document that starts arguments; one that says which rule, on what
count, for how many days, ends them.

### Order of application — fixed, and part of the contract

1. **Classify each day** from its `DailyAttendance` entry into a paid fraction.
2. **Late → absence conversion.** `floor(lateDays / latesPerDayCut)` whole days cut.
3. **Base earning** by wage basis.
4. **Overtime.**
5. **Deductions** subtract from base.
6. **Incentives** add (`incentiveTotal`, passed in).
7. **Advance recovery** (C3, under the lease).
8. **Over-recovery returned** (C3).

Steps 1–6 are the engine. Steps 7–8 touch the C1 ledger and belong to the run.

**Lates do not carry across a period boundary.** Two lates in March do not become the first
two of April's three. The remainder is discarded, deliberately: a carried remainder is
invisible state that makes a payslip unexplainable from its own period. **[DECIDED]**

### Day classification

| Attendance status | Monthly | Daily / per-shift / hourly |
|---|---|---|
| `present` | paid 1.0 | paid |
| `half_day`, or present with hours < `halfDayThresholdHours` | 0.5 | 0.5 |
| `week_off` | paid 1.0 | **0** — not worked, not paid |
| `leave`, `leavePaid: true` (manager override) | 1.0 | 1.0 (monthly/daily only) |
| `leave`, `leavePaid: false` (manager override) | 0 | 0 |
| `leave`, `leavePaid: null`, within entitlement | 1.0 | 1.0 (monthly/daily only) |
| `leave`, `leavePaid: null`, beyond `paidLeavePerYear` | 0 | 0 |
| `absent` | 0 (or 1.0 when `absenceDeduction: 'none'`) | 0 |

A weekly off is paid for a monthly salary and unpaid for everyone else. That asymmetry is
not a special case — it is what those wage bases mean. Paid leave follows the same logic:
it earns for `monthly` and `daily`, and earns nothing on `per_shift` or `hourly`, which pay
for work actually done. `paidLeavePerYear` therefore only bites on the first two.

### `leavePaid` is a manager override and the run honours it

Project A is explicit: `leavePaid: null` means "C's rules decide", and a set value is a
manager saying *this one's on me*. So an override is never recomputed against entitlement
— but a `true` override **does consume** entitlement, otherwise the allowance is bypassed
by simply ticking every leave paid. **[DECIDED]**

### Half-day by hours needs both times

`halfDayThresholdHours` converts a `present` day to 0.5 — but **only when both `inTime`
and `outTime` are recorded**. Project A deliberately collects an out-time only for hourly
and per-shift staff; monthly and daily staff are finished from the morning. Without that
guard, every monthly employee's every day would fall under the threshold and halve their
salary. A `present` day with no out-time is a full day. **[DECIDED]**

### A person with no wage is not payable

`StaffEmployment.wageBasis` and `wageAmount` are **optional** — a manager can set someone
up without being able to decide what they are paid. Project A's design says project C must
treat that as "cannot pay, surface it", never as zero. The engine returns
`payable: false` with a `no_wage` blocker and no figures. A zero-rupee payslip for someone
who worked all month is the exact failure the rule exists to prevent. **[DECIDED]**

### Joining and exit mid-period

Days outside `[joinedOn, exitedOn]` are not absence — they are outside employment, and are
excluded from every count. A monthly salary is pro-rated by employed days over
`daysInBasis`. **[DECIDED]**

**The employed window is derived from the CALENDAR, never by counting rows**, and this is
not a stylistic choice. `attendancePrefill.service.js` builds the register with
`.filter((e) => isEmployedOn(e, date))`, so a person who joined on the 15th has no row at
all for the 1st to the 14th. Counting "rows outside employment" therefore always returns
zero in production, the proration never fires, and every mid-month joiner draws a full
month's salary. The first implementation did exactly that and its unit test passed, because
the test hand-fed the count the engine can never derive. Anything reading the employed
window out of the attendance rows is wrong the same way.

### Base earning by wage basis

- **monthly** — `wageAmount − (unpaidDays × dayRate)`, where
  `dayRate = wageAmount / daysInBasis` and `daysInBasis` is the calendar length of the
  month or a flat 30, per `monthlyDaysBasis`.
- **daily** — `paidDays × wageAmount`.
- **per_shift** — `totalShiftCount × wageAmount`, from the `shiftCount` project A records.
- **hourly** — `hoursWorked × wageAmount`, from in/out times.

### Deductions are lines for monthly, and absence of earning for the rest

On `monthly`, base is the full `wageAmount` and every shortfall is its own deduction line —
`absent_days`, `unpaid_leave`, `half_day`, `late_to_absence`. On `daily`, `per_shift` and
`hourly`, base is earned from what was actually worked, so an absence deducts nothing
because it never earned anything; only `late_to_absence` is a line, since it takes back pay
that was earned. Same arithmetic either way; the difference is which one a payslip can
explain.

### Overtime — hourly only, and why

The decision was "hourly and per-shift, automatic". Read literally that is one rule for
hourly and **nothing to do** for per-shift: a person paid per shift who works an extra
shift is already paid for it, because project A records `shiftCount` and the base earning
multiplies by it. A multiplier on top would pay the extra shift twice.

So `overtimeMultiplier` applies to the **hourly** basis only — hours beyond
`dutyEnd − dutyStart` on a given day earn `hours × wageAmount × overtimeMultiplier`.
Per-shift overtime is expressed by the shift count and needs no rule. Monthly and daily
earn none. **[DECIDED]** — recorded explicitly rather than quietly narrowed.

**Overtime hours earn 1.5x in total, not 2.5x.** The base excludes them
(`hoursWorked - overtimeHours`) and `computeOvertime` then pays them at
`hours x wage x overtimeMultiplier`. Read literally, the two rules above could be taken to
mean the base pays every hour AND overtime pays the excess again; it does not, and a future
reader must not "correct" it into paying overtime twice.

Hours are computed from `inTime`/`outTime`, both `'HH:mm'`. When `outTime` is earlier than
`inTime` the shift crossed midnight and gains 24 hours — a restaurant closing at 00:30 is
the normal case here, not an edge case. The same reading applies to `dutyEnd` before
`dutyStart` when deriving scheduled hours.

### Blockers

The engine returns a `blockers[]` alongside its figures, and **approval refuses while any
line has one**. The vocabulary is closed: `no_wage` (no wage on the employment record, or a wage of
zero, or a `wageBasis` outside the four known values), `no_attendance` (not one locked day
in the period), `partial_attendance` (some days locked but fewer than the employed window
holds), `incomplete_attendance` (project A flagged a row at lock), `missing_hours` (an
hourly worker present with no out-time).

`no_attendance` is worth naming explicitly. An empty register produces no deductions, so a
monthly salary computes at its full amount — which means a month nobody locked would pay
everybody in full and look entirely normal doing it. **[DECIDED]**

`partial_attendance` is the same failure at smaller scale, and was missed on the first pass:
ten locked days out of thirty deducts for ten and silently gifts the other twenty. Both come
from the same mistake — inferring the expected calendar from whichever rows the engine was
handed. The engine derives the employed window from the calendar instead, and blocks when it
holds fewer days than that window. **[DECIDED]**

### `incomplete` blocks approval, not computation

Project A flags a row `incomplete` when it locks with something unusable — an hourly worker
with no out-time. A draft run computes anyway and lists them. **Approval refuses** while any
covered day carries one, naming the dates. **[DECIDED]** Guessing an hourly worker's hours
is inventing the number the whole system exists to stop people inventing.

---

## C3 — the run

### `PayRun`

One document per restaurant per calendar month. Unique on `(restaurantId, period.year,
period.month)`.

```
restaurantId, period: { year, month }
status: 'draft' | 'approved' | 'paid'
rulesSnapshot            // settings.payroll AS IT WAS when computed
lines: [{
  staffId, name, designation, wageBasis, wageAmount,
  dayCounts: { present, halfDay, weekOff, paidLeave, unpaidLeave, absent, lateDays },
  hoursWorked, shiftCount,
  earnings:   { base, overtime, incentives },
  deductions: [{ ruleKey, label, basis, days, amount }],
  advanceRecovered, overRecoveryReturned,
  netPay,
  adjustmentIds: []      // every C1 row this line consumed
}]
totals: { gross, deductions, incentives, advanceRecovered, netPay, headcount }
blockers: [{ date, staffId, reason }]
approval: { status, by, byName, at }
paidAt, paymentMode, expenseId
computedAt, computedBy
```

**`rulesSnapshot` is load-bearing.** Rules live on the restaurant and get edited. Without a
frozen copy, opening March's approved run in June restates it under June's rules and the
payslip stops matching the money that left the bank. **[DECIDED]**

`adjustmentIds` per line is the audit trail in the other direction: from a payslip figure
back to the exact ledger rows it consumed.

**Two different figures are called `gross`, and C3 must not add one to the other.** The
engine's `computePayLine` returns `gross` meaning *everything owed before advance recovery* —
base plus overtime plus incentives, less deductions. `PayRun.totals.gross` sits beside
`totals.deductions` and means *earnings before deductions*. C3 names its own field
explicitly rather than summing the engine's `gross` into it.

### Lifecycle: draft → approved → paid

**draft** — computed from locked attendance, freely recomputable, freely deletable. Reads
C1 balances **without** the lease: a draft moves no money, and queueing a read behind a
lease would make previewing a month contend with an owner approving an advance.

**approved** — owner only. Freezes the numbers, and is the only step that writes to the C1
ledger. For each line, inside `withLedgerLock(restaurantId, staffId, …)`:

1. Re-read the person's ledger and derive `advanceOutstanding` and `overRecovered` fresh.
   The draft's figures are a preview, never an input.
2. Recover `min(advanceOutstanding, recoverable)`, where `recoverable` is net-before-recovery
   under `full`, or `advanceRecoveryMaxPercent` of it under `capped_percent`. Net never
   goes below zero.
3. Write one `repayment` row: `paymentMode: 'payroll'`, `payRunId`, `recordedBy` = the
   approving owner, `approval.status: 'approved'`.
4. Return `overRecovered` as its own row and payslip line, stamped the same way.
5. Stamp each approved-but-unpaid `incentive` consumed with `paidAt` and `payRunId`.

The run's own `draft → approved` transition is a compare-and-set on `status`. Double
recovery is therefore closed twice over: the per-person lease stops a concurrent human
approval from interleaving, and the CAS stops the run itself being approved twice.
`payRunId` makes a replay visible after the fact — a row already claimed by a run is a row
no later run may claim.

`paymentMode: 'payroll'` already exists in the C1 enum and is already excluded from
`RECORDABLE_PAYMENT_MODES`. The seam was cut for this; nothing about it changes.

**paid** — owner only. Posts the expense, stamps `paidAt` and `paymentMode`. Terminal.

### The attendance collision

A locked day inside an approved or paid run cannot be re-opened. `reopenDay` returns **409**
naming the run. **[DECIDED]** Corrections ride the next period as an explicit adjustment,
which is the same argument C1 makes for never deleting a ledger row: the wrong number was
paid, and the record should say so rather than quietly stop being wrong.

A draft run imposes nothing — that window is exactly when corrections are cheap.

### Posting to Salary / Wages

On **paid**: one `Expense` under the `Salary / Wages` category for the run's net total, not
one per person. **[DECIDED]** Per-person detail lives on the run and its payslips; twenty
expense rows a month would bury the rest of the P&L to duplicate data that is already
better held elsewhere. `payRun.expenseId` links them. `pnlGroup: 'labour'` picks it up and
Labour % stops being a typed guess.

### Payslip

PDFKit, following `invoice.service.js`. One per person, available on approved and paid runs
only — a draft payslip is a document that can change after someone has been handed it.
Earnings, each deduction as its own labelled line, incentives, advance recovered with the
outstanding balance carried forward, over-recovery returned, net.

Delivery is out of scope. Sending salary data over the Baileys WhatsApp transport needs an
opt-out and a failure path, and the surface staff would read it on is project B.

### Bank sheet — the seam only

Parked pending which banks customers actually use. What this spec fixes is the shape the
exporter consumes — `{ name, accountNumber, ifsc, amount, reference }` per line, derived
from the run — so that adding HDFC, ICICI or a generic CSV later is an exporter, not a
refactor. `StaffEmployment` gains optional `bankAccountNumber` / `bankIfsc`, owner-only on
the same per-field guard the wage fields already use. **[OPEN]** which formats.

---

## Permissions

**Owner-only, every endpoint, including the reads.** **[DECIDED]**

Not the usual `requireOwnerOrManager`. Every payroll line carries a wage, and the `hr`
permission module declares exactly one segment: `hr:view` grants every GET in the module,
so there is no tick a restaurant could clear that hides the wage column from a manager. A
route gate is the only place the distinction can be made. Same reasoning that put
compensation in `StaffEmployment` instead of `Staff`.

Gate chain unchanged otherwise: `requireOwner` → `requireOutletMatch` → `requireHrFlag` →
`requireActivePlan` → `requirePlanFeature('hr')`. Same `hr` plan feature, same
`Restaurant.flags.hrms` per-outlet switch. No new flag.

## Endpoints

All under `/:restaurantId/hr/payroll`, in `hr.routes.js`, controller
`payroll.controller.js`.

| Method | Path | Does |
|---|---|---|
| `GET` | `/rules` | Current `settings.payroll`. |
| `PUT` | `/rules` | Edit the knobs. Does not touch any existing run. |
| `GET` | `/` | Runs, newest first. |
| `POST` | `/:year/:month/compute` | Create or replace the draft. |
| `GET` | `/:runId` | The run with its lines. |
| `DELETE` | `/:runId` | Draft only. |
| `POST` | `/:runId/approve` | Freeze + consume C1 rows under the lease. |
| `POST` | `/:runId/pay` | Post the `Expense`, mark paid. |
| `GET` | `/:runId/payslip/:staffId` | PDF. Approved or paid only. |

## Screen

One page, `/owner/payroll`, three states matching the lifecycle. A month picker, a table of
people with gross / deductions / advance recovered / net, a row expanding to the deduction
lines, a blockers panel that must be empty before Approve enables, and a rules panel behind
a settings affordance. Approve and Pay are both confirmations that name the total.

## Testing

- **`payrollRules.service.test.js`** — the bulk of it, and all pure. Each wage basis; each
  rule in isolation; the fixed order of application; lates not carrying; entitlement
  exhaustion mid-month; `monthlyDaysBasis` both ways; a month of every status mixed.
- **Run lifecycle** — draft recompute is free; approve freezes; a rules edit after approval
  does not restate the run; a second approve is refused by the CAS.
- **Ledger consumption** — recovery never exceeds outstanding; recovery never drives net
  below zero; `payRunId` stamped on every written row; a replayed approval claims nothing
  twice; over-recovery returns and nets to zero.
- **Concurrency** — a run approving while an owner approves a repayment for the same person:
  exactly one lands first, and the totals reconcile. The same assertion shape as
  `staffAdjustment.lifecycle.test.js`.
- **Blockers** — a covered day with an `incomplete` entry refuses approval and names it.
- **Reopen collision** — `reopenDay` inside an approved run is 409; inside a draft is fine.
- **Permissions** — a manager gets 403 on every payroll endpoint including the GETs; the
  existing `staffListNoWages.test.js` guard stays green.

## Migration

None. New collection, and `settings.payroll` defaults on the schema. Rollout is the
existing `hrms` flag per outlet.

## Known and deliberate

**A draft's preview can disagree with what approval actually recovers.** The draft reads
balances unlocked; approval re-derives them under the lease. An advance approved in between
changes the figure. This is correct — approval's number is the one that moves money — but
the screen must say the preview is a preview, and the approve confirmation must show the
figure it is about to commit, not the one the table was rendered with.

**The payroll expense is an accrual, and it is not the cash that left the building.**
The spec originally said the `Expense` posts the run's net pay on the day it was paid. All
three parts of that were changed after the whole-branch review, and the reasons are worth
keeping:

- **Amount is the wage EARNED** — Σ `grossBeforeRecovery`, not net. An advance is a
  receivable, not a cost; this spec's own C1 half says an advance posts no `Expense` and
  would be an excluded withdrawal if it ever did. Posting net books labour net of a loan
  repayment, understating Labour % by every rupee recovered, permanently, in the
  flattering direction. The programme's headline claim is that Labour % stops being a
  guess — shipping it wrong by design would be worse than the typed figure it replaces.
- **Date is the last day of the period it pays for**, not the day it was paid. Payroll runs
  once a month has closed, so dating by payment puts every month's wages in the following
  month while `pnl.service.js` buckets revenue by service date — the two sides of Labour %
  would not even be on the same basis.
- **`cashSource: 'reserve'`, unconditionally.** Without it the schema default `'drawer'`
  applies and drawer close subtracts the expense from that evening's expected cash, so a
  cash pay run reports a whole month's wages as one shift's shortfall.

The deliberate consequence: this expense does not equal cash that moved on the day it is
dated. That was already true of this system — an advance payout is unbooked, which C1
records as a known gap — and the P&L, not the cash book, is the stated reason the expense
exists at all. `PayRun.paidAt` and `paymentMode` remain the record of the payment itself.

**One run per month, and a draft is deletable.** There is no cancelled state and no run
history per period. Deleting a draft is free because a draft has written nothing; once
approved, a run is permanent and a correction is next month's business.

## Deferred

- Bank sheet formats (**[OPEN]**).
- Payslip delivery — needs project B's surface.
- Weekly runs for daily/per-shift staff. One cadence first.
- Target-based incentive schemes ("0 lates = ₹200"). The overview notes they are the same
  computation with the opposite sign, so they belong to this engine — but they need a
  target vocabulary this spec does not define, and no deduction rule depends on them.
- Statutory anything. Still out, permanently. See the overview §1.
