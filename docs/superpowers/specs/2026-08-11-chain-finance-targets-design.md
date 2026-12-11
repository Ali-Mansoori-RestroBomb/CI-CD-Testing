# Chain Finance Targets — Design

**Date:** 2026-08-11
**Status:** Approved (design), not implemented
**Branch:** `chain-product`
**Slice:** 1 of 3 — targets → custom metrics → custom P&L groupings

---

## Why

The chain Finance screen answers "what happened". It does not answer "was that
good". A CFO looking at 33.2% food cost has to know from memory that the chain
runs a 30% target, and has to do the comparison for every branch, every time.

Today that comparison lives in a Google Sheet the CFO maintains by hand, next to
the numbers they copy out of our P&L. This slice moves the target into the
product so the P&L states the verdict, not just the figure.

The wider goal the owner set: **the executives should manage their own work
inside RestroBomb so they stop switching to spreadsheets.** Targets is the
smallest piece of that with real daily value.

## What this is not

Not budgets (per-category monthly allocations), not forecasting, not alerts or
notifications. A target here is one number attached to one P&L metric, and the
only thing it does is annotate the P&L. Everything else is a later slice.

---

## The model

### One target = one metric, one scope

A target is a number attached to one of the P&L metrics that
`buildPnlData` already computes (`groupFinance.controller.js:19`):

| Metric | Kind | Direction |
|---|---|---|
| `revenue` | money | min (higher is better) |
| `grossProfit` | money | min |
| `netProfit` | money | min |
| `cogs` | money | max (lower is better) |
| `labour` | money | max |
| `operating` | money | max |
| `grossMarginPct` | ratio | min |
| `netMarginPct` | ratio | min |
| `foodCostPct` | ratio | max |

**Three of these have no per-branch actual today.** `buildPnlData` accumulates
`labour` and `operating` into `combined` (line 33) but omits them from the branch
row it builds (line 34), and computes `grossMarginPct` only on `combined`
(line 37). A target on any of the three would render against a blank.

The first task of the plan is therefore to widen the branch projection with
`labour`, `operating`, and `grossMarginPct`. All three are already in hand —
`labour` and `operating` come straight off the same `current` object the line
above reads, and `grossMarginPct` is the existing `marginPct(grossProfit,
revenue)` helper. This is additive: no existing key changes meaning, so the
current Finance screen keeps working untouched.

**Direction is a property of the metric, not a user choice.** A 40% food cost is
never the good outcome. Making direction configurable would only let someone
mis-configure a target into being permanently green. It lives in a shared config
(below), not in the document.

### Money targets are stored per-day. Ratio targets are absolute.

The P&L screen takes an arbitrary `from`/`to` range. A stored target of
"₹5,00,000 revenue" is meaningless against a 7-day view.

- **Money:** store per-day. Compare against `perDay × days-in-range`.
- **Ratio:** store the percentage. Compare directly — 30% is 30% over any range.

The editor offers a monthly helper — type ₹7,50,000/month, it divides by 30 and
shows you the ₹25,000/day it is about to save. **The stored number is always
per-day**, so there is exactly one interpretation of the value in the database.
Do not store a period unit alongside the value; that is the shape that produces
"is this row a monthly or a daily figure" bugs two years later.

`days` is the inclusive count of IST dates between `from` and `to`. The existing
default (`t = to || from || today`) always resolves to at least one day.

### Chain target with per-branch override

```
scope: 'chain'   restaurantId: null   → the default for every branch
scope: 'branch'  restaurantId: <id>   → overrides the chain default for that branch
```

Resolution per branch: **branch override, else chain default, else no target.**

A chain target is a **per-branch default, not a chain aggregate.** "Every branch
keeps food cost under 30%" and "every branch does ₹25k/day" are the statements a
chain owner actually makes. This also survives growth: opening a sixth branch
leaves a per-branch default correct, where a chain-aggregate target would
silently become wrong the day the branch opens.

**A new branch therefore inherits the chain target with no write at all** —
resolution simply falls through. This was an explicit requirement.

### The chain-total row

`buildPnlData` returns a `combined` block alongside the branches. Its target is
derived, and the two kinds derive differently:

- **A verdict at all only when every live branch has a target for that metric.**
  Otherwise return `partial: true` with the covered/total counts and no
  comparison. The chain total sums *every* live branch, so measuring it against
  a target that covers only some of them flatters the chain by exactly the
  branches nobody set a target for — a chain "beating" a revenue target using
  revenue from two outlets that were never in it.
- **Money, full coverage:** sum each branch's resolved per-day target × days.
- **Ratio, full coverage:** a target only if **every live branch resolves to the
  same value**. Otherwise `mixed: true` and no comparison.

Never average percentages across branches. The arithmetic mean of branch food-cost
targets is not the chain's food-cost target — a revenue-weighted blend would be,
and we do not have a target-weighted revenue to blend with. Showing "mixed" is
honest; showing an average is a number nobody can act on.

---

## Approval: CFO proposes, owner approves

The CFO holds the `finance` module permission, which is what lets them see and
work the chain P&L. It also includes expense approval. **Target approval must
not reuse `finance:approve`** — the CFO holds it, so they would approve their own
target changes and the gate would be decorative.

Target approval is **owner-only and non-delegable**: the same tier as member
management, enforced by `requireChainOwner`, listed in `OWNER_ONLY` in
`server/src/config/groupModules.js`.

| Actor | Sets a target | Result |
|---|---|---|
| Chain owner | direct | active immediately |
| Executive with `finance` | proposal | `pending`, awaiting the owner |
| Anyone else | — | 403 |

**One document per (groupId, metric, scope, restaurantId)**, with the proposal
held on the same row:

```js
{
  value: 30,            // the ACTIVE target; null if never approved
  pending: {            // null when there is no open proposal
    value: 28,
    proposedBy, proposedByName, proposedAt, note,
  },
}
```

One row, not a row per proposal. There is never a question of which of three
pending rows is the real one, and a second proposal simply replaces the first
(the audit trail keeps the history — that is what it is for).

- Owner approves → `value = pending.value`, `pending = null`
- Owner rejects → `pending = null`, `value` untouched

**Only the owner can delete a target.** An executive can propose new values but
not removal; clearing a target is rare and is the owner's call. This avoids
encoding a "propose a clear" operation whose `pending.value: null` would be
indistinguishable from "no pending proposal".

### The cost of this, stated plainly

The chain owner account *is* the CEO seat, and today there is exactly one of
them. **Until multiple owners exist, the owner is the single person who can
unblock any target change.** If they are unreachable, the CFO's proposal waits.

That is accepted for this slice. It is mitigated later by
`project_chain_multi_owner` (superadmin creates owners; owners cannot create or
deactivate other owners). Targets deliberately does **not** wait on that work:
the gate here is the abstract owner tier (`requireChainOwner`), so widening who
sits in that tier later requires no change to anything built in this slice.
Building it the other way round stalls finance behind an auth refactor.

---

## Data

### `ChainTarget` (new collection)

| Field | Notes |
|---|---|
| `groupId` | ref RestaurantGroup, required, indexed |
| `metric` | enum, the 9 keys above |
| `scope` | `'chain' \| 'branch'` |
| `restaurantId` | required when `scope: 'branch'`, `null` when `'chain'` |
| `value` | Number, nullable — per-day rupees, or a percentage |
| `pending` | subdoc or null (shape above) |
| `updatedBy` / `updatedByName` / timestamps | who last moved `value` |

Unique compound index on `(groupId, metric, scope, restaurantId)`. Mongo treats
distinct `null`s as equal in a unique index, which is what we want: exactly one
chain-scope row per metric.

`restaurantId` must be validated as a branch **of this group** on write.
`actGroupApproval` already carries the pattern (`group.branches.find(...)`, plus
the `access !== 'full'` rejection); reuse it rather than trusting the body.

### Shared metric config

`server/src/config/financeMetrics.js` — key, label, kind (`money`/`ratio`),
direction (`min`/`max`). `client/src/config/financeMetrics.js` mirrors it.

**Ship the mirror with a drift guard test from day one.** The
`groupModules.js` client mirror silently lost the `marketing` module on this same
branch and shipped a broken nav; the guard that would have caught it was written
after the fact. Assert the two files export identical key sets.

### Audit

Every target action records to `ChainAuditLog` via the existing service.

Add to the `action` enum (`ChainAuditLog.js:41`):
`target.proposed`, `target.approved`, `target.rejected`, `target.set`,
`target.cleared`.

Add `'target'` to the `target.type` enum (line 50).

The audit document's own field is called `target`, so a row reads
`{ action: 'target.approved', target: { type: 'target', ... } }`. That is
repetitive but not ambiguous — noted here so it does not read as a copy-paste
mistake during review. Use `amount` for the value and `restaurantId` for
branch-scope rows, both of which the schema already carries.

---

## API

All under the existing `chainGate`; the `finance` module permission gates reads
and proposals, `requireChainOwner` gates approval and deletion.

| Route | Gate | Purpose |
|---|---|---|
| `GET /group/finance/targets` | `finance` | Every target for the group, chain + overrides, including `pending` |
| `PUT /group/finance/targets` | `finance` | Upsert one. Owner → active; executive → `pending` |
| `POST /group/finance/targets/:id/decision` | owner | Body `{ action: 'approve' \| 'reject', note? }` |
| `DELETE /group/finance/targets/:id` | owner | Remove the target entirely |

`PUT` upserts on the natural key, so the client sets a target without first
knowing whether a row exists. `POST`/`DELETE` take the id, which `GET` supplies.

The decision endpoint must be a **conditional update filtered on an open
proposal** (`pending: { $ne: null }`), matching the first-to-ack pattern
`actGroupApproval` uses for expenses. Read-then-save loses a race between two
tabs and writes an audit row for a decision that no longer holds.

### P&L annotation

`buildPnlData` gains a targets join. Each branch row and `combined` gain a
`targets` block, carrying only the metrics that actually resolve to a target:

```js
targets: {
  foodCostPct: { target: 30, actual: 33.2, met: false, direction: 'max', source: 'chain'  },
  revenue:     { target: 750000, perDay: 25000, actual: 690000, met: false,
                 direction: 'min', source: 'branch' },
}
```

`source` (`'chain' | 'branch'`) is load-bearing for the UI: "why is this branch's
target different from the others" is the first question anyone asks, and the
answer has to be on the row rather than requiring a trip to the editor.

Branches that failed to compute (`live: false`) get no targets block — a variance
against a missing number is worse than a blank.

**One query, not a fan-out.** Load the group's targets with a single
`ChainTarget.find({ groupId })` and resolve in memory. `forEachBranch` is for
per-branch work against each restaurant's own data; targets all live on one
collection keyed by group.

---

## UI

A **Targets** section on `client/src/pages/group/GroupFinance.jsx`, plus the
annotation on the P&L table itself.

- **On the P&L:** each metric with a target shows the actual, the target, and a
  met/missed state. State is carried by an icon **and** a label, never by colour
  alone. Show the variance as the number, not only a percentage — "₹60,000 under"
  is actionable in a way "8% below target" is not.
- **The editor:** one row per metric, chain default with an "override per branch"
  disclosure. Money metrics offer the per-month helper and display the resulting
  per-day figure before saving.
- **Pending state:** an executive sees their own proposal inline on the row
  ("28% proposed, waiting for the owner"), so they do not re-submit it. The
  owner sees approve/reject on the same row.
- **An executive never sees an approve control.** Same rule as the
  `BranchStatusBoard` Google-connect button: a primary action that will 403 reads
  as broken software rather than as a boundary. They get told who can do it.
- **Light only.** `client/tailwind.config.js` sets no `darkMode` key, so `dark:`
  variants fire from the visitor's OS while both console shells are hard light.
  No `dark:` classes in any new chain UI.
- Real inline `<svg>` icons, never emoji. `gray-*` surfaces, `primary-*` accent,
  matching `GroupLayout`.

---

## Rollout

No new feature flag. The chain console is reachable only by chain accounts, the
screen already sits behind the `finance` group module, and the preceding chain
slices (marketing, audit history, team self-serve) all shipped on that gating
alone. Adding a flag here would be inconsistent without reducing blast radius —
which is why the standing "new features off everywhere" rule is being met by the
module gate rather than by a flag.

No migration. Absent targets resolve to "no target", which is exactly the
current behaviour of the P&L screen.

---

## Testing

- **Projection:** branch rows carry `labour`, `operating` and `grossMarginPct`,
  and every key the current screen already reads still holds its old value.
- **Resolution:** branch override beats chain; chain applies where no override
  exists; a branch added after the target inherits it with no write.
- **Scaling:** a per-day money target over a 30-day range compares against
  `perDay × 30`; a ratio target compares unscaled over any range.
- **Combined:** money sums under full coverage; `partial` with no verdict when
  any live branch lacks the target; ratio returns `mixed` when branches disagree
  and never averages them.
- **Authorisation — bite-test each gate by reverting it:**
  - an executive with `finance` gets `pending`, not `active`
  - an executive holding `finance:approve` is still **403** on the decision route
    (this is the whole point of not reusing that permission)
  - an executive is 403 on delete
  - an executive with no `finance` permission is 403 on every route
- **Race:** two concurrent decisions on one proposal — exactly one wins, the
  loser is told it is no longer pending, and exactly one audit row is written.
- **Tenancy:** a target `PUT` naming another group's `restaurantId` is rejected.
- **Mirror:** the drift guard over the two `financeMetrics.js` files.

Every new guard gets bite-tested — revert the guard, watch a test go red. Five
guards on this branch turned out to assert nothing; that is why this is a
standing step rather than a suggestion.

---

## Next slices

2. **Custom metrics** — a CFO defines a metric we do not ship (e.g. prime cost,
   revenue per seat) from existing P&L components, and targets it like any other.
3. **Custom P&L groupings** — the CFO decides which expense categories roll into
   which line, instead of the fixed `ExpenseCategory.pnlGroup` enum
   (`cogs | labour | operating | excluded`).

Both build on this slice's metric registry, which is why targets goes first.
