# HRMS & Payroll — Programme Overview

**Date:** 2026-08-18
**Status:** Reference document. Project A designed; C and B scoped but not designed.
**Branch:** `hrms+payroll`
**Companion:** `2026-08-18-hrms-attendance-design.md` (project A, full design)

> **How to read this.** Every claim below is tagged. **[DECIDED]** was settled with the
> owner and should not be relitigated without a reason. **[PROPOSED]** is a
> recommendation with reasoning, still open. **[OPEN]** is a real question with no
> answer yet. Anything untagged is a fact verified against the codebase on this branch.

---

## 1. What this is

A people-and-pay system for restaurants, built into RestroBomb rather than bolted on.

`Staff` today is an auth record — an identity, a password hash, a role, a permission
list. It knows who may sign in and what they may click. It knows nothing about the
person as an employee: no wage, no duty timing, no joining date, no record of whether
they turned up.

So attendance lives in a paper register and salary gets worked out on a phone
calculator. Meanwhile the `Salary / Wages` expense category maps to P&L group `labour`,
and `pnl.service.js` already reports **Labour %** and **Prime Cost** — computed off a
figure the owner types in by hand. Those are two of the three numbers a restaurant
owner actually watches, and today they are a guess.

The endgame: attendance is marked in thirty seconds a day, payroll runs off it, the
payment lands as a real expense, and Labour % becomes true without anybody typing it.

### What it is deliberately not

**Not statutory payroll.** No PF, ESI, professional tax or TDS computation. No Form 16,
no challans, no filings. **[DECIDED]** — some customers do run these and will continue
to run them elsewhere. Taking on compliance liability for a ₹6,500/year product is a bad
trade, and Zoho, Keka and RazorpayX own that ground.

**Not an enterprise HRMS.** No recruitment, onboarding workflows, appraisals,
performance cycles, org charts, or training records.

**Not rostering — yet.** The system holds a standing duty pattern and records how
reality differed from it. Deciding who *should* work next Saturday is a separate
project, deliberately seamed for but not built. **[DECIDED]**

### A prior decision this reverses

`2026-05-03-petpooja-parity-gap-analysis.md` lists **Payroll** under *"Strategic skips
(don't build, don't apologize)"* with the note "SMBs use Khatabook/Tally", and rated
**Attendance** as ❌ **M — common operator ask**.

So attendance was always wanted; payroll was a deliberate pass. Building it now is a
reversal, made with better reasons than existed in May — chiefly the Labour % hook, which
nothing else closes. Recorded here so nobody rediscovers the old decision as an objection
six months from now.

---

## 2. The three projects

HRMS is three subsystems. Specing them as one produces a document nobody can implement.

| | Project | What it delivers | Status |
|---|---|---|---|
| **A** | People records + attendance | Employment data, daily register, manager-marked | Designed |
| **C** | Payroll run | Advances, deduction rules, payslip, bank sheet | Scoped only |
| **B** | Verified self-marking | Selfie + geolocation, geofence, staff surface | Scoped only |

**Build order: A → C → B.** **[DECIDED]**

The reasoning, because it is not obvious:

- **Payroll is the business value.** A alone pays nobody. Shipping A then stopping leaves
  a digital attendance register that replaces a paper one — genuinely useful, but not
  what anyone buys.
- **Self-marking is not a hardening layer over all attendance.** It is specifically the
  price of admission for letting staff mark *themselves*. When a manager marks the
  register, the manager is accountable and a selfie proves nothing extra. So B is
  optional to A's correctness, not prerequisite to it.
- **B carries the largest unknown.** There is no staff-facing mobile surface in this
  product. Staff live in the owner dashboard, which is not mobile-first (that redesign is
  spec'd, not built — `3cc03ba8` / `4b79e6f3`). B drags that question in with it.

---

## 3. Project A — People records & attendance

**Full design: `2026-08-18-hrms-attendance-design.md`. Summary only here.**

### The shape

`Staff` is untouched. Two new collections:

- **`StaffEmployment`** — one per person. Designation, employment type, joining and exit
  dates, wage basis and amount, duty start and end, weekly off.
- **`DailyAttendance`** — one per restaurant per date. Status `draft` or `locked`, plus
  one entry per employed person carrying status, leave type, in/out times, shift count,
  frozen `lateMinutes`, and an `incomplete` flag.

### The daily experience

The manager opens **Attendance** and the list is already filled in — everyone marked
present at their usual start time, anyone whose weekly off falls today marked `week_off`.
They correct the exceptions and save. Thirty seconds.

In the evening, only staff paid hourly or per shift come back for an out-time. Everyone
on monthly or daily wage is finished from the morning.

At the business-day boundary the day locks itself. Only an owner can re-open it, and every
edit afterwards is attributed.

### Decisions made

| Question | Decision |
|---|---|
| Who marks | Manager, in A. Self-marking is B. Both modes eventually, restaurant selects. |
| Wage bases | All four — monthly, daily, per-shift, hourly. Per person, not per restaurant. |
| Hours capture | In-time **and** out-time, not a typed total — lateness rules need a real in-time. |
| Whose in-time | Everyone's, prefilled from duty timing; manager edits exceptions only. |
| Rostering | Standing pattern now; roster as its own project, seam built in. |
| Leave | Recorded in A; entitlement owned by C's rules. |
| Locking | Business-day boundary by cron; drawer close locks early where available. |
| Plan tier | Growth+, alongside inventory, analytics, cash register. |

### Deferred out of A

Supervisor marking (would widen the permission model as a side effect); group-level
people view (branch scope only); merging HR People with the existing Staff access page.

---

## 4. Project C — Payroll run

**Not designed. This is what is known and what still has to be decided.**

### What C does

Reads locked attendance days for a period, applies each person's wage basis and the
restaurant's deduction rules, and produces per-person net pay. Output is a **payslip**
and a **bank payment sheet**. The payment posts as an `Expense` under `Salary / Wages`,
which flows into P&L `labour` and makes Labour % real. **[DECIDED]**

### Decided

- **Advances (udhaar) are in scope.** **[DECIDED]** For most small Indian restaurants this
  is the real payroll pain — bigger than the arithmetic. Staff draw against wages
  mid-month, repeatedly, and nobody tracks the running balance.
- **A configurable rules engine.** **[DECIDED]** HR sets how salary is deducted and on what
  criteria. Canonical examples: "3 lates = 1 day cut", "absent = one day's wage",
  "12 casual leaves a year, the 13th is unpaid".
- **Leave entitlement lives here, not in A.** **[DECIDED]** One place decides whether a day
  gets paid. Two places would eventually disagree.
- **No statutory computation.** **[DECIDED]** See §1.
- **Output is a bank payment sheet**, not a bank integration. **[DECIDED]** We produce the
  file; the owner uploads it to their bank.

### Existing plumbing C can use

Verified present on this branch:

| Need | What exists |
|---|---|
| Post the payout | `Expense` model — `paidTo`, `spentBy.staffId`, approval workflow, `paymentMode` cash/upi/card/bank/credit |
| Feed Labour % | `ExpenseCategory` "Salary / Wages" → `pnlGroup: 'labour'` → `pnl.service.js` |
| Payslip PDF | `invoice.service.js` (PDFKit) — a working precedent for generated documents |
| Deliver payslips | `whatsapp.service.js` (Baileys) |
| Bank sheet export | CSV export precedent in `gstReport`, `pnlReport`, `customer`, `menu`, `group` controllers |
| Staff meal deduction | `Order.internal` with `reason: 'staff_meal'`, `staffId`, and `costValue` — already costed |

That last one is worth noticing: staff meals are already recorded and priced. A deduction
rule for them needs no new capture at all.

### Open questions

- **[OPEN] Which bank formats?** Bulk-payment file formats differ per bank — HDFC, ICICI,
  SBI and Axis each have their own column layout. Need to know which banks your customers
  actually use, or ship a generic CSV plus two or three named formats.
- **[OPEN] Rules engine scope.** **[PROPOSED]** a fixed set of parameterised rules — late
  grace period, late-to-absence conversion, absence deduction, half-day threshold,
  overtime rate, leave entitlement and reset policy — rather than a free-form rule builder.
  A general rules DSL is where this kind of feature reliably balloons, and no restaurant
  has asked for one.
- **[OPEN] How are advances recorded?** Reusing `Expense` with a category is tempting and
  cheap, but an advance is a *receivable*, not an expense — it is money the business
  expects back out of future wages. Booking it as an expense would overstate labour cost
  in the month it is drawn and understate it in the month it is recovered. Probably needs
  its own model with a running balance per person.
- **[OPEN] Payroll period.** Calendar month, or a custom cycle (e.g. 26th to 25th)?
- **[OPEN] Approval before payment.** Does a pay run need owner sign-off before it can be
  marked paid, or is running it enough?
- **[OPEN] Re-opening a paid period.** A's re-open endpoint can unlock a day inside a
  period that has already been paid. C must either block that or force a recompute. This
  is the known collision between the two projects.
- **[OPEN] Overtime.** Which wage bases earn it, at what multiplier, and is it authorised
  or automatic from hours worked?

---

## 5. Project B — Verified self-marking

**Not designed. Scope and constraints only.**

### What B does

Lets staff mark their own attendance, with a **selfie and a location** captured at the
moment of marking, so the restaurant can trust a mark it did not witness. **[DECIDED]**
Restaurants choose per-store whether attendance is manager-marked or self-marked.
**[DECIDED]**

### The honest limitation, stated up front

**Selfie plus GPS raises the cost of cheating substantially. It does not make cheating
impossible.** GPS can be spoofed by a freely available app. A selfie can be a photograph
of a photograph. Real liveness detection is a different order of expense and complexity.

Design for **"cheating leaves a trace an owner can see"**, not for "cheating is
impossible". A selfie taken at the same pixel-identical angle thirty days running is
visible to a human reviewing the month. Promising fraud-proof attendance would be
overselling it.

### Existing plumbing

| Need | What exists |
|---|---|
| Location | `navigator.geolocation` already used in 4 places — onboarding, delivery area, PWA cart |
| Photo storage | `storage.service.js` + `config/spaces.js` (DigitalOcean Spaces) |
| Photo capture | **Nothing.** No `getUserMedia` anywhere in the codebase |

On capture: `<input type="file" accept="image/*" capture="user">` is dramatically simpler
than `getUserMedia`, works on every mobile browser, and opens the front camera directly.
**[PROPOSED]** start there.

### Open questions

- **[OPEN] Which device?** This is the central question and it changes everything else.
  - *Personal phones* — needs a staff-facing surface that does not exist, and assumes every
    kitchen hand has a smartphone, which is often false.
  - *Shared counter tablet* — one device, staff tap their name and take a selfie. No
    per-person phone assumption. Note that on a fixed device **location becomes
    meaningless** (it is always correct) and the selfie does all the work.
  - Realistically both, per restaurant.
- **[OPEN] What is the staff-facing surface?** A new lightweight staff PWA, or the owner
  dashboard made mobile-first (spec'd, not built)? A new PWA is a fourth frontend to
  maintain; the dashboard is heavy for a screen that does one thing.
- **[OPEN] Geofence radius**, and behaviour outside it — block, or allow-and-flag?
  **[PROPOSED]** allow and flag. Blocking means a GPS glitch stops someone being paid.
- **[OPEN] Failure paths.** No camera permission, no GPS fix, no network. Attendance
  cannot simply fail — the person did turn up. **[PROPOSED]** fall back to marking without
  proof, flagged for the manager.
- **[OPEN] Retention and consent.** Staff selfies plus location are personal data under
  the DPDP Act 2023. Needs a consent step at enrolment and a retention limit — a photo
  per person per day is roughly 600 images a month for a 20-person store, kept forever by
  default. **[PROPOSED]** retain 90 days, then delete the image and keep the metadata.
- **[OPEN] Does leave application ride here?** Staff need a surface to request leave from,
  and B is the first time they have one.

---

## 6. Cross-cutting

### Two traps found in the codebase

Both shaped the design and both are easy to re-introduce.

**Salary leaks through `staff.list`.** `staff.controller.js:list` projects with a
*blacklist* — `.select('-passwordHash')` — and returns everything else to any caller
passing `requireOwnerOrManager`. Adding a wage field to `Staff` would expose every
salary to every manager silently, with no change to that endpoint and nothing in review
to catch it. Hence `StaffEmployment` as a separate collection, plus a permanent test
asserting salary never appears in that endpoint's output.

**Drawer close is plan-gated.** `shift.routes.js` puts it behind
`requirePlanFeature('shiftReports')`, `false` on the base tier. Locking attendance only
on drawer close would leave base-tier stores editable forever. The business-day-boundary
cron is therefore primary, and drawer close is an accelerator.

### Permissions

One new `hr` module in `server/src/config/modules.js` with a **single segment, `hr`** —
same key as the module, matching `ops` and `inventory`. That layer **restricts, never
grants**; the role gate on each route still runs beneath it.

The single segment is load-bearing. `moduleForPath` keys off the first path segment after
the restaurant id, which for every `/hr/*` route is `hr`. The `ops` module carries a
comment recording this exact bug — it once declared `processes` and `today` as segments,
which "could never be looked up, so the permission lookup missed every time and the
tick-box enforced nothing." Sub-path names must be `actions`, never segments.

**Wage visibility is a role gate, not a tick-box**, because the permission model cannot
express it: `hr:view` grants every GET in the module, so a tick cannot hide one column.
Wage-bearing endpoints are `requireOwner`, and the people list projects wage fields out
for non-owners. Compensation is protected by role and structurally by living in its own
collection — deliberately not by a tick that could not enforce it.

### Plan gating

New feature key `hr`, Growth and above. **[DECIDED]**

### Chain

Branch scope throughout. **[DECIDED]** A group-level people view — and whether the C-suite
role set (`ceo`, `cfo`, `cmo`, `coo`, `rnd`) gains a CHRO — is a later decision. There is
no people module in `groupModules.js` today.

---

## 7. Glossary

Plain meanings for terms used across these documents.

| Term | Means |
|---|---|
| **Register** | The attendance register — the muster roll, the book where you mark who turned up. Nothing to do with the cash register. |
| **Record / document** | A row in the database. Not a file, and not something a person opens. |
| **Draft / locked** | Whether a day's attendance can still be edited. Invisible to the manager, who just marks and saves. |
| **Prefill** | The register arriving already filled in from each person's duty timing and weekly off, so the manager edits exceptions instead of typing names. |
| **Standing pattern** | A person's usual timing and weekly off, held on their record. What the register is measured against. |
| **Roster** | A schedule planned in advance — who works which shift next week. Not built. |
| **Advance / udhaar** | Money drawn against future wages, recovered at payroll. |
| **Duty timing** | A person's scheduled start and end time. |
| **BOM** | Bill of materials — a dish's recipe. Belongs to inventory; **has nothing to do with HRMS.** Referenced early in design only as a structural analogy and since dropped. |
| **Shift** | Ambiguous in this codebase — `ShiftReport` and `openShift` mean the **cash drawer session**, not a staff work shift. HR documents avoid the bare word. |
| **Punch** | In this codebase, entering an order into the POS (`punchIn`). **Never** used for attendance. |

---

## 8. Decision log

| # | Decision | Where |
|---|---|---|
| 1 | Three projects, build order A → C → B | §2 |
| 2 | All four wage bases, per person | A |
| 3 | In-time and out-time, not typed hours | A |
| 4 | In-time for everyone, prefilled from duty timing | A |
| 5 | Standing pattern now; rostering its own project | A |
| 6 | Leave recorded in A, entitlement owned by C | A / C |
| 7 | Automatic locking at day close | A |
| 8 | Growth+ tier | §6 |
| 9 | Branch scope; chain later | §6 |
| 10 | No statutory computation; bank sheet is the output | §1 / C |
| 11 | Advances in scope | C |
| 12 | Configurable deduction rules | C |
| 13 | Selfie + location for self-marking | B |
| 14 | `Staff` untouched; employment data in its own collection | §6 |

## 9. Next steps

1. Owner reviews `2026-08-18-hrms-attendance-design.md`.
2. Implementation plan for A via the writing-plans skill.
3. Build A.
4. Design C — starting with the open questions in §4, of which **how advances are
   modelled** and **which bank formats** are the two that need answers from real
   customers rather than from the codebase.
