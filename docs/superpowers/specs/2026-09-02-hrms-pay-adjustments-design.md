# HRMS C1 — Pay Adjustments (Advances, Repayments, Incentives) — Design

**Date:** 2026-09-02
**Status:** Implemented and reviewed. Ships dark behind `flags.hrms`.
**Branch:** `hrms+payroll`
**Project:** C1 of project C — **C1: recorded adjustments** → C2: rules engine → C3: the pay run

**Companions:** `2026-08-18-hrms-payroll-overview.md` (programme), `2026-08-18-hrms-attendance-design.md` (project A, built)

---

## Why

Project A knows who worked. It does not know that Ramesh drew ₹5,000 against this month's
wages on the 8th, or that the owner promised Sunita ₹1,500 for a good week. In most small
Indian restaurants the advance — *udhaar* — is the real payroll pain, bigger than the
arithmetic: staff draw against wages repeatedly through the month and nobody tracks the
running balance. When payday arrives it is settled from memory and argument.

This is the half of payroll a person **types**. It needs no rules, no period, no bank
format, and no decisions we do not already have — which is why it ships before the pay run
that will consume it.

## Scope

Project C splits along a line that matters:

- **Recorded adjustments (C1, this spec)** — advances, repayments, one-off incentives. A
  human enters them; they are facts.
- **Computed adjustments (C2)** — late cuts, absence deductions, leave exhaustion, and
  target-based incentive schemes. Derived from attendance and performance by rules.

That line is not cosmetic. `3 lates = 1 day cut` and `0 lates = ₹200 bonus` are **the same
computation with opposite signs** — same inputs, same evaluation moment, same machinery.
Building incentive schemes in C1 and deduction rules in C2 would build one engine twice.
So C1 carries only the one-off incentive an owner decides by hand; every scheme with a
target belongs to C2.

### What C1 is not

**Not a pay run.** Nothing here calculates net pay. C1 records what will adjust it.

**Not a repayment schedule.** Recovery is decided per pay run, not agreed up front — no
instalment plans, no missed-payment handling, no early settlement. **[DECIDED]**

**Not connected to the cash register.** A cash advance really does take money out of the
till, and C1 does not tell the drawer. **[DECIDED]** — see *Known gap* below.

**No statutory anything.** Unchanged from the programme spec.

---

## The model

### `StaffAdjustment` — an append-only ledger

One row per movement. **The balance is derived, never stored.**

| Field | Notes |
|---|---|
| `restaurantId` | required |
| `staffId` | ref `Staff` |
| `kind` | `advance` \| `repayment` \| `incentive` |
| `amount` | Number, **> 0 always** — `kind` carries the sign, not the value |
| `occurredAt` | Date |
| `paymentMode` | `cash` \| `upi` \| `bank` \| `payroll` (C3's, see below) |
| `note` | free text |
| `approval` | `{ status: 'pending' \| 'approved' \| 'rejected', by, byName, at, note }` |
| `paidAt` | Date, `incentive` only — null until settled |
| `recordedBy` | `{ userId, name, role }` |
| `voided` | `{ isVoided, by, byName, at, reason }` |
| `payRunId` | ObjectId, **C3's, unused in C1** — see below |

Indexed on `(restaurantId, staffId, occurredAt desc)` for one person's ledger and
`(restaurantId, occurredAt desc)` for the whole-restaurant list — the same pair `Expense`
carries for the same two shapes. No single-field index on `restaurantId` or `staffId`:
every read here is tenancy-scoped, so neither is ever queried alone, and a standalone
index would cost a write on every insert for no read.

**Append-only, balance derived.** This is the shape `StockLog` already uses and this
codebase already trusts. A stored balance is a number that can drift from its own history,
and the first time it disagrees nobody can tell which is right. Rows per person are few;
summing costs nothing.

**Amounts are always positive.** A signed amount plus a `kind` is two sources of truth for
direction, and eventually a `-500` advance appears and nobody knows what it meant.

**Nothing is deleted.** A wrong row is rejected (if pending) or voided (if approved), with
a reason and an attribution. This is money owed between an employer and someone who works
for them; a row that can vanish is exactly the wrong property.

### C1 is the schema C3 has to live in

Two fields exist here for the pay run and nothing writes them today. They are two schema
lines while this collection is empty and a backfill once it holds real rows, so they go in
now:

- **`payRunId`** — the idempotency key a pay run stamps on the rows it consumed.
  `advanceOutstanding` is derived from the whole history, so a pay run that recovers ₹3,000
  in October **without leaving an approved `repayment` row behind in the same transaction**
  sees the same ₹3,000 outstanding in November and recovers it twice. Indexed with a
  partial filter rather than `sparse: true`, because the field defaults to `null` and is
  therefore present on every row — the same trap `migrate-order-external-index.js` exists
  to undo on `Order.externalOrderId`.
- **`paymentMode: 'payroll'`** — a recovery inside a pay run moves money through none of
  cash, upi or bank, and `paymentMode` is `required`. Without this entry C3 must record one
  of the other three as a falsehood. The record drawer does not offer it.

**`recordedBy` comes from `req.user`.** C3's writes are server-side and have no request
user, so they land unattributed unless the pay run passes a synthetic actor of its own.

### Three balances, not one

An advance is money the person **owes**. An incentive is money they **are owed**. These are
different facts and the screen shows them separately; netting them into one signed number
is how a balance becomes unreadable, and it is precisely the moment a dispute starts.

```
advanceOutstanding = max(0, Σ approved advances − Σ approved repayments)
incentiveOwed      = Σ approved incentives where paidAt is null
overRecovered      = max(0, Σ approved repayments − Σ approved advances)
```

All three **ignore three kinds of row**: pending, rejected, and voided. Three independent
exclusions in one calculation is exactly where a bug hides, and this one is money someone
is owed — so the function that computes it is pure and tested hardest (see *Testing*).

**`overRecovered` is the other half of that clamp, and it is not optional.** Over-recovery
is refused where it can be refused (recording and approving both check), but **voiding an
approved advance leaves its approved repayments standing** — and void is deliberately not
gated on the balance, because refusing to void an advance that never happened would be the
wrong answer. With only the clamp, that person's two balances both read zero, they drop out
of the balances table into the settled list, and the money they genuinely repaid is owed to
them with nothing on any screen saying so. So the excess is carried as its own figure.

It is **never netted into `incentiveOwed`**, even though both are money owed to the person:
they are owed for different reasons, and a summed figure cannot be explained back to the
person disputing it. The screen shows both, each labelled, in the one "owed by the
business" column.

**Only `approved` rows count.** A pending advance is a request, not a debt. It must not
appear in a balance, and C3 must never recover against it.

---

## Permissions and lifecycle

| Action | Who |
|---|---|
| Record an advance, repayment or incentive | Owner **or manager** |
| Approve / reject | **Owner only** |
| Void an approved row | **Owner only** |
| Mark an incentive paid | **Owner only** |
| View rows and balances | Owner or manager |

**An owner's own row is approved on arrival** — there is no sense queueing a request to the
only person who can grant it. Mirrors `Expense.approval.status` defaulting to `approved`.
A manager's lands `pending` and counts toward nothing until the owner acts.

**Reject and void are different transitions, deliberately.** A *pending* row that was a
mistake is **rejected** — that is what the queue is for. **Void** applies only to an
already-approved row that turns out wrong, and leaves it in place with a reason. A rejected
row can never later be approved.

**Void is owner-only, diverging from `Expense`,** which permits `requireOwnerOrManager`.
Voiding an expense retracts a record of spending. Voiding an advance **erases a debt someone
owes the business** — and the manager doing it is often on the same shift as the person who
owes it. That is not a temptation to design in.

---

## Endpoints

Mounted in the existing `server/src/routes/hr.routes.js`, so they inherit the whole chain
for free — `requireOutletMatch`, `requireHrFlag`, `requireActivePlan`,
`requirePlanFeature('hr')` — and `moduleForPath` resolves `/hr/adjustments` to the `hr`
module with no config change, so `routeCoverage.test.js` passes unaltered.

| Method | Path | Gate |
|---|---|---|
| `GET` | `/:rid/hr/adjustments` | owner or manager |
| `POST` | `/:rid/hr/adjustments` | owner or manager |
| `POST` | `/:rid/hr/adjustments/:id/approve` | **owner** |
| `POST` | `/:rid/hr/adjustments/:id/reject` | **owner** |
| `POST` | `/:rid/hr/adjustments/:id/void` | **owner** |
| `POST` | `/:rid/hr/adjustments/:id/mark-paid` | **owner** (incentives only) |

Route shape follows `expenses.routes.js` — `POST /:id/approve|reject|void` with
`validateObjectId('id')`.

`GET` returns rows plus a per-person balance summary computed in **one query across
all staff**, never a query per person.

### Correctness rules

- **A repayment may not exceed the outstanding balance.** Refused with 400.
- **Approval re-reads the balance** rather than trusting what the client last saw. That
  **narrows the race window; it does not close it** — the read and the write are not one
  atomic operation, so two approvals issued concurrently can still both land. The invariant
  that actually holds is the one that matters: **no money is lost.** An over-recovery, from
  a race or from a voided advance, surfaces as `overRecovered` instead of vanishing into
  the clamp, so the sum of approved repayments always equals the debt cleared plus the
  money owed back.
- **A rejected or voided row is terminal.** No transition leads back out.
- **`mark-paid` applies only to an approved incentive**, and only once.

---

## Screen

A third HR page: **Attendance · People · Adjustments**, inheriting the same nav gates
(`feature: 'hr'`, `flag: 'hrms'`).

**Pending approvals first**, shown to an owner only when the queue is non-empty. It is the
thing that blocks: a manager's advance is not a debt until approved, so an unattended queue
means the ledger is quietly wrong.

**Then balances** — only people with something outstanding, not fifteen rows of zeros. Name,
what they owe, what they are owed, when they last drew. The "owed by the business" column
carries `incentiveOwed` and `overRecovered` as two labelled lines, never one sum. A
**Record** action opens a drawer:
pick a person, pick advance / repayment / incentive, amount, payment mode, note.

**Click a person for their ledger** — every row, including rejected and voided ones, greyed
with their reason. The history is the product: a balance nobody can explain is worth very
little the moment it is disputed.

**Anyone with rows but no balance still needs a way in**, and they fall into two groups that
must not share a label: **"Awaiting approval"** for someone whose only rows are pending, and
**"Settled"** for someone with no live rows at all. Calling both "settled" is a false
headline — a pending advance has settled nothing — and it lands hardest on a **manager**,
who never sees the approval queue above and would otherwise be told only that the advance
they just recorded belongs to someone with nothing outstanding.

No emoji; inline `<svg>` from the shared icon module. Follows `OpsPage.jsx` conventions like
the other HR pages.

---

## Testing

**The balance function is pure and gets tested hardest** — entries in, three numbers out, no
database. It must ignore pending, rejected and voided rows independently, and must keep
advances, incentives and over-recovery separate.

Beyond that:

- A manager's row lands `pending` and is **absent from the balance**; the same row after
  approval **is** in it.
- An owner's own row is approved on arrival.
- Approve, reject, void and mark-paid each move the row and the balances correctly.
- A rejected row cannot later be approved; a voided row cannot be un-voided.
- A repayment exceeding the outstanding balance is refused, and nothing is written.
- Two approvals racing are asserted on their RESULTING STATE, not on which call won:
  whatever lands, the sum of approved unvoided repayments equals
  `advanceOutstanding` before − after + `overRecovered`. Money is never lost.
- Voiding an approved advance with approved repayments against it leaves the person in the
  balances table with a non-zero `overRecovered`, never filed as settled.
- `mark-paid` refuses a pending incentive, and refuses a second time on the same row.
- **Route gates pinned** as the HR ones are: approve, reject, void and mark-paid are
  owner-only, proven by asserting a manager is refused rather than assuming the middleware
  holds.
- Client: the queue renders for an owner and not a manager; all three balances render; recording
  sends the right payload.

## Migration

None. One new collection, nothing existing is modified, and rollback is dropping it.

---

## Known gap, accepted deliberately

**A cash advance does not move the cash register.** The drawer already counts `withdrawal`
rows separately from expenses, so the integration is available — an advance would write a
withdrawal under a seeded "Staff Advance" category with `pnlGroup: 'excluded'`, moving the
till without touching P&L. It was scoped out of C1. **[DECIDED]**

The consequence is real and should be understood rather than discovered: every cash advance
leaves an unexplained shortfall at drawer close, and the person questioned about it is the
cashier. `paymentMode` is recorded on every row precisely so this becomes a small addition
later rather than a migration.

**A related pre-existing bug, found while designing this and NOT fixed here:**
`computePnlCosts` in `pnl.service.js` does not filter by `Expense.type`. It sums every
non-voided approved row and defaults a missing category to `operating`. The
`ExpenseCategory` convention exists — `kind: 'expense' | 'withdrawal'`, with "Owner
Withdrawal / Drawings" marked `excluded` — but nothing enforces it, and the test database
currently holds **3 withdrawal rows and 2 deposits with no category at all**. Those are
counted as business operating cost in P&L today. This is why C1 does not ride on `Expense`:
correctness would depend on a convention this codebase already fails to hold, and the number
it would corrupt is Labour % — the figure project A exists to make honest.

## Deferred to C2

- Deduction rules — late grace, late-to-absence conversion, absence deduction, half-day
  threshold, overtime rate.
- Leave entitlement, accrual, carry-forward.
- **Target-based incentive schemes** — recurring amounts, per-role rules, performance
  targets. Same engine as the deductions above, opposite sign.

## Deferred to C3

- The pay run itself: reading locked attendance, applying wage basis and rules, consuming
  these adjustments, producing net pay.
- Payslip document and delivery.
- Bank payment sheet.
- Posting the payout to `Expense` under `Salary / Wages` so Labour % becomes real.

## Known and deliberate

`computeBalances` THROWS on a non-finite amount rather than skipping the row or
coercing it to zero. Skipping is itself a silent wrong answer — it understates a
debt, so someone is overpaid and nobody notices. The realistic source of a
malformed row is not a person (the controller checks `Number.isFinite`, the
schema enforces required + min 0.01) but a future writer inserting rows
directly, and a loud failure at exactly that moment is what we want.

The cost is worth stating plainly: the throw lands in `listAdjustments`, which
loops over every person, so one corrupt row takes down the adjustments page for
the whole restaurant — and that row then cannot be voided through the product,
because the only screen that could do it is the one that just died. Recovery
needs database access.

The refinement, when someone is next in this code: keep the throw where money is
DECIDED (the repayment guard in `recordAdjustment`, the re-check in
`approveAdjustment`, and whatever C3 calls) and catch per-person in the list
path, degrading one row to "balance unavailable" instead of the whole page.
Loudness where it matters, without the collateral.

## Preconditions C3 must satisfy before it disburses

Two things about C1 are true, deliberate, and dangerous if a pay run assumes
otherwise. They are written here rather than left in a review report because C3
will read this file and will not read that one.

**1. Approving a repayment is not atomic.** The handler reads the balance, then
writes. Two approvals of the same person's repayments issued concurrently both
pass the read before either writes, so both land — this reproduces every time
within a single Node process, not occasionally under load. The consequence is
bounded, not silent: money is conserved, and repayments exceeding the advance
surface as `overRecovered` rather than vanishing. But a pay run that recovers
against `advanceOutstanding` while a human approves a repayment in the same
moment can recover money already repaid. **Before C3 disburses, this write needs
to be atomic** — a `findOneAndUpdate` guarded on the balance, or a transaction.

**2. There is no way to settle an over-recovery.** `overRecovered` is money the
business owes back to a person who repaid more than they ended up owing. Nothing
in C1 records paying it back: the only available row that reduces it is a fresh
`advance`, which files a refund as a new debt and leaves a permanently
misleading entry in a ledger whose entire justification is being explainable in
a dispute. C3 either adds a `refund` kind, or nets the amount into that period's
pay and says so on the payslip. It must not reuse `advance`.

**3. `recordedBy` comes from `req.user`.** C3's server-side writes will land with
it empty unless the pay run passes a synthetic actor. An append-only ledger row
with no author is a row nobody can defend later.
