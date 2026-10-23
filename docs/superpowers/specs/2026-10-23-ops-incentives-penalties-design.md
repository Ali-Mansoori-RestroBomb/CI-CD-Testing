# Ops incentives and penalties — design

**Status:** approved 2026-10-23 · **Date:** 2026-10-23 · **Asked by:** 9 Teas (#16)

## Why

9 Teas runs its daily operations (opening photo, cleaning, prep, closing tally…) through
the Ops module across four outlets. Over the last 30 days the chain completed **22%** of
what was due (Virar 5%, Bhayander 16%, Vasai 30%, Nalasopara 36%). The COO can see the
numbers per branch but has no lever: nothing happens to the person who keeps missing
the opening checklist, and nothing rewards the one who never misses.

They asked for three things:

1. A **staff-wise detail report** — for every task, who was supposed to do it, and what
   happened (done, done late, missed, sent back).
2. **Penalties and incentives** driven by those outcomes, with rules the COO writes
   freely ("not done 3 days in a row → ₹50").
3. Each rule either **applies automatically** or **escalates to the branch manager and
   the COO**, who decide.

## Goals

- One report, across all outlets, of every Ops item per person per day with its outcome.
- A rule builder for the COO. Penalties and incentives both.
- Per rule: auto-apply, or escalate for a decision (apply / waive / change amount + reason).
- Every money outcome lands in the person's HR pay record and is settled at salary time.
- Nobody is charged for a day the system cannot prove they owed.

## Non-goals

- Paying money out or collecting fines. This records amounts against pay; settlement is the
  existing HR / payroll flow.
- Rules outside Ops (attendance, sales targets). The rule engine is Ops-only in this version.
- Staff-facing app changes beyond what already exists (staff are not shown their penalties
  in this version — see Open item 2).

## Anti-goals (this fails even if it "works")

- **Charging someone for work they were never shown.** A day nobody opened today has no
  records; charging against it would be charging against nothing. (See "Closing the day".)
- **Charging twice for the same streak.** "3 misses in a row" must fire once per streak,
  not again on day 4, 5, 6.
- **Today counted as missed.** Today's pending work is not missed until the day is over.
- **Money appearing silently.** Every amount carries the rule, the evidence (which items,
  which days) and who decided.
- **A broken role charging nobody without anyone knowing.** If a missed role task has no
  one in that role at the branch, the report says "no one to charge" in plain words.

## How Ops records work today (constraints)

From the code (`server/src/services/opsCompliance.service.js`, `models/OpsRun.js`,
`models/OpsTask.js`):

- **"Missed" is never stored.** It is derived when a report is built: a checklist line is
  `pending`/`done`; a task is `open`/`submitted`/`accepted`/`flagged`.
- **Generation is lazy.** A day's checklist run and recurring tasks are created only when
  someone opens the Ops screen for that day. **No cron touches Ops.**
- **Role-assigned work that nobody did belongs to nobody** (`ownerOf`, `unclaimed`).
- A person has exactly **one role** (`Staff.role`).
- Checklist runs are dated by **IST business date**; tasks by `dueYmd` (+ optional `dueTime`).
- HR money: `StaffAdjustment` kinds are `advance | repayment | incentive` — **no penalty
  kind**. Payroll (C1) already sums approved, unpaid incentives into a pay run.

## Decided with the client

- Rules are created by the **COO**, freely, from building blocks (below).
- Each rule is **auto** or **escalate to manager + COO**.
- A missed task assigned to a **role** is charged to **everyone in that role** at that branch.
- Money lands in the HR pay record, settled at salary time. *(My proposal, not objected to.)*

## Design

### 1. Closing the day (new, required)

A nightly job, per outlet with `flags.opsIncentives`, scheduled 00:45 IST. It judges the
business date **two days back** (on the night of the 25th it judges the 23rd). The extra day
is a grace window: a task submitted the next morning is judged `late`, not `missed`. Once a
date is judged its outcomes are final — later activity on that date changes nothing.

1. **Materialise** yesterday's checklist runs and recurring tasks (`materialiseAll`,
   `materialiseTasks`) so a day nobody opened still has its records.
2. **Judge** each item into an **outcome** per person (section 2).
3. **Write** the outcomes (append-only, idempotent).
4. **Evaluate** every rule that covers the outlet (section 4).

The job is safe to re-run for the same date: outcomes and cases are keyed, so a second run
writes nothing new. A missed night is caught up on the next run (it closes every unclosed
date up to yesterday, capped at 7 days back).

> **Important consequence:** materialising means a checklist for a day nobody opened now
> *exists and is all missed*. That is the honest reading — the work was due — but it means
> the first night will produce a burst of misses at outlets that rarely open Ops. The
> rollout (section 9) handles this with a "start date" per outlet: nothing before it is judged.

### 2. Outcomes

One `OpsOutcome` row per **(outlet, business date, item, person)**:

| Outcome | When |
|---|---|
| `done` | checklist line ticked on its business date; task submitted by `dueYmd`+`dueTime` (by end of `dueYmd` if no due time) |
| `late` | task submitted after that, but before the date was judged (checklist lines cannot be late — they are done on the day or missed) |
| `missed` | not done when the date is judged |
| `sent_back` | a reviewer flagged the task. One row **per flag**, charged to the person who submitted it, dated by the day it was flagged (the row key includes the flag number) |

**Who an outcome belongs to:**
- Assigned to a **person** → that person, whatever happened.
- Assigned to a **role**, and **done** → whoever did it (`done`/`late`).
- Assigned to a **role**, and **not done** → **every active staff member with that role at
  the outlet on that date** gets `missed`. If there is nobody in that role, one row with
  `staffId: null, unowned: true` is written — shown in the report as "no one to charge",
  never charged.
- An item assigned to **no role at all** → one `unowned` row, "no one to charge". (No 9 Teas
  line or task is unassigned today.)
- **Attendance:** a person who was on **weekly off, leave or marked absent** that day (HRMS
  `DailyAttendance`) is not charged for a role item that day — no row is written for them.
  If a role item's whole role was off, it is `unowned`. A person with no attendance record that day is treated as on duty (Open item 0).
- People are taken as of that date: staff deactivated before it, or who joined after it
  (`StaffEmployment` joined/exited where it exists), are not charged.
- Signal-fed checklist lines that never fired (`never_fired`) produce no outcome — they are
  the system's job, not a person's.
- Work done by the owner login (whose id is the restaurant, not a Staff id) is recorded
  with `doneByOwner: true` and charged to nobody.

### 3. Staff-wise report

**Chain console → Operations → new "People" tab** (and the same view inside each outlet's
Ops → Report for the outlet manager).

- Filters: date range (default last 7 days), branch (all / one), person, outcome.
- One row per person: name, branch, role, done / late / missed / sent back, completion %,
  penalties ₹, incentives ₹ (in the range).
- Expand a person → every item, day by day: date, item, outcome, time done, photo,
  and any penalty/incentive it contributed to.
- "No one to charge" section: missed role items with nobody in that role.
- Download as CSV (one line per person per item per day).

### 4. Rules

`OpsRule`, created by the chain (`groupId`) and covering chosen outlets — or created by an
outlet for itself.

**Condition** (one per rule; building blocks):

| Kind | Meaning | Parameters |
|---|---|---|
| `missed_streak` | the same item missed N business days in a row | N |
| `late_streak` | the same item late N days in a row | N |
| `missed_count` | N misses (any matching item) within the last D days | N, D |
| `done_streak` | the same item done (on time) N days in a row | N |
| `rate_below` | completion below X% over the last D days | X, D |
| `rate_at_least` | completion at or above X% over the last D days | X, D |

**Which items:** any item · one specific checklist line · one recurring task standard · a
category (cleaning, kitchen…).

**Who:** all roles or chosen roles. **Where:** all outlets or chosen outlets.

**Effect:** `penalty` or `incentive`, fixed ₹ amount.

**Mode:** `auto` (applied at once) or `escalate` (goes to a decision).

**What a streak counts:** consecutive **occurrences** of that item for that person — the days
it was due and the person owed it. Days the item was not due, days the person was off, and
days it was `unowned` are skipped: they neither break nor extend a streak.

**Completion %** (for `rate_*`): done ÷ owed for that person over the window. `late` counts
as done; `missed` and `sent_back` as not done; role items the person owed (they were in the
role and on duty) are in the denominator; owner-login work is excluded.

**Rule edits** apply from the next judging; history is not re-judged. Switching a rule off
stops new firings; existing cases stay.

**Chain and outlet rules are independent** — if both match, both can fire. Each is visible on
the case, so a COO who sees doubling can switch one off.

**No double charging:** a streak rule fires when the streak reaches N and then **resets** —
it can fire again only after another N. A window rule (`missed_count`, `rate_*`) fires at
most once per person per non-overlapping window. Every case stores the outcome ids it was
built from, and an outcome can feed a given rule at most once — including when that case was
**waived** (a waived streak does not re-fire on the same days). While a person has a
**pending** case for a rule, that rule does not fire again for them until it is decided.

### 5. Cases and decisions

Each firing creates an `OpsCase`: rule, person, outlet, effect, proposed amount, evidence
(the outcome rows), status.

- `auto` rule → status `applied` immediately; HR adjustment written.
- `escalate` rule → status `pending`; appears in a **Decisions** list for:
  - the **outlet manager(s)** (outlet Ops → Decisions), for their outlet only;
  - the **COO** (and chain owner) (chain console → Operations → Decisions), all outlets.
- A decision is **Apply** (amount editable), or **Waive**, with a reason. First decision
  wins (conditional update); the other side sees it as decided, by whom.
- A case **about an outlet manager** goes to the COO only — a manager never decides their
  own case.
- A pending case older than 7 days stays pending and is highlighted — it never auto-applies
  by timeout.
- An applied case can be **reversed** by the COO or owner (reason required) as long as it
  has not yet been settled in a pay run. Reversing voids the HR adjustment.
- Notifications: a new escalation notifies the outlet manager and the COO (existing
  notification service).

### 6. Money

- New `StaffAdjustment` kind **`penalty`** (amount positive; kind carries direction). It is
  **system-only**: written by applied cases, never recorded by hand (like `payroll` mode). It
  appears read-only in the person's existing adjustments list and in their balances, and
  every reader of `ADJUSTMENT_KINDS` is updated for it.
- Applied cases write a `StaffAdjustment` (`penalty` or `incentive`), `approval.status:
  'approved'` (the decision is the approval), note = rule name + evidence summary, with a
  reference back to the case.
- Payroll: the pay run deducts approved, unsettled penalties as a deduction line
  ("Ops penalties"), **after** advance recovery, and marks them settled — the same way it
  already adds incentives. A penalty never takes net pay below zero: the part that does not
  fit is left unsettled and carried to the next pay run.
- **Staff with no `StaffEmployment` record are not in any pay run** (most 9 Teas staff today).
  Their penalties and incentives are recorded but cannot settle through payroll. For them —
  and for any outlet that pays outside the system — an owner or COO can **Mark settled**
  (paid in cash / collected) on the adjustment, the same way incentives can already be marked
  paid. The People report shows each person's unsettled ₹ so nothing is forgotten.

### 7. Assigning to a person (UX fix)

The chain "New task" form already supports a named person once one branch is chosen, but
"Who?" opens on "Manager" and hides names below the roles. Change it to open on
"Choose a person or role", with **people listed first**, and a hint under "All outlets":
"To name a person, choose one branch."

### 8. Permissions

- Create / edit / switch off rules: chain module `operations` (write) — the COO preset has
  it; outlet-only rules: outlet owner.
- Decide cases: COO / chain owner for any outlet; outlet owner/manager for their outlet.
- Reverse an applied case: COO, chain owner, outlet owner.
- See the People report: anyone who can see Ops compliance today.

### 9. Rollout

- Flag `flags.opsIncentives` per outlet, default off. On for Sip & Kush (test) first, then
  the four 9 Teas outlets.
- Each outlet gets an **Ops judging start date** when the flag is turned on; nothing before
  it is judged (prevents back-charging months of history and the first-night burst).
- Suggested first rules for 9 Teas, all in **escalate** mode until they trust it.

## Open items (left to the builder unless marked)

0. ~~Days with no attendance record~~ — **decided 2026-10-23: charged** (treated as on duty).
   The register is only prefilled for people with a `StaffEmployment` record, and most 9 Teas
   staff have none; skipping them would make role rules reach almost nobody. Only an explicit
   weekly off, leave or absent mark excuses a person.

1. **Staff completeness** *(client)*. 9 Teas has few staff set up (Vasai 1 active, Nalasopara 2,
   Virar 3, Bhayander 6). Role rules only reach people in the system. Not blocking the build.
2. **Telling staff** *(client, later)*. Whether staff see their own penalties/incentives.
   Out of scope for this version.
3. Exact cron time per outlet business-day start (`settings.businessDayStart`) — builder.
5. Materialising a past date uses today's checklist/standard definitions (Ops keeps no
   history of edits). Accepted: the judging start date and the 2-day judge lag keep the gap
   small. Builder to confirm `materialiseAll`/`materialiseTasks` honour a past `ymd`.
4. CSV column order — builder.
