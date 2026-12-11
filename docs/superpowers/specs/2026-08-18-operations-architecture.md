# Operations — architecture, for a solo outlet and for a chain

**Date:** 2026-08-18
**Status:** Reference. Describes what is shipped, what is designed, and what is not written.
**Branch:** `main` (all "shipped" items are on `origin/main` as of `5a11a684`)

---

## The decision everything else follows from

**The outlet is the unit. The chain is additive.**

Almost every RestroBomb customer is a single restaurant — Sip & Kush, Benne Podi, Luscious,
Bestie Toastie, Radhe, Affocarto. One customer is a chain. So operations was built
**per-outlet first**, and the chain layer reads it and pushes into it. It never becomes the
place the work lives.

Two consequences worth stating plainly:

- A solo outlet gets the **whole** operations feature with no chain involved, and nothing
  about it is degraded for having one branch.
- The chain console holds **no operations data of its own.** It aggregates what outlets
  produced, and it writes by creating things *in* outlets. Delete the group and every
  outlet is untouched.

---

## Part 1 — A solo outlet

### The daily loop, as shipped

```
Owner builds a process          Staff open Today            System watches
─────────────────────           ──────────────────          ──────────────
OpsProcess                 →    OpsRun (one per day)   ←    five signals
  categories[]                    entries[]                   stock submitted
  tasks[]                           snapshot of              waste logged
    label                            label, category,        expense recorded
    category  ────────────┐          assignee, proof         day closed
    assignee (role|person)│        status: pending/done      aggregator resumed
    proof (none|note|photo)        doneBy, doneByName
    recurrence ───────────┼──→    doneAt, note, photoUrl
    autoSource ───────────┘        auto, autoSource
```

**`OpsProcess` is the template.** A named process ("Daily operations") holding its own
ordered `categories[]` — the sections of the day, seeded as Opening / During / Closing but
fully editable — and its `tasks[]` inline. Category keys are generated once, so renaming a
section keeps every task pointing at it.

**`OpsRun` is one day's instance**, materialised lazily on first touch — whoever opens the
tab, or the first signal to fire, whichever comes first — and upserted so those two paths
can race without producing two runs. Its entries **snapshot** the task label and the
category label, so renaming or deleting a task cannot rewrite what last month's records say
happened.

**`recurrence` decides which days a task appears** (daily / weekly on chosen days / monthly
on chosen dates / every N days). **`category` decides where in the day it sits.** Keeping
them as separate axes is what makes "deep clean every Sunday at closing" two ordinary
fields rather than a special case.

### Auto-satisfy — the thing competitors structurally cannot copy

Five signals the product already sees mark their own tasks done:

| Signal | Fires from |
|---|---|
| `stock_submitted` | daily stock submit |
| `waste_logged` | waste entry |
| `expense_recorded` | an approved expense |
| `day_closed` | the operator's drawer close |
| `aggregator_live` | resuming a paused Swiggy/Zomato |

**A task with an `autoSource` can never be hand-ticked** — the server refuses it. If a
person could tick it anyway the signal would be decoration and the record would stop
meaning anything.

The hook **never throws**: an ops-marking failure cannot roll back the stock submit it
hangs off.

*This is the competitive line.* Petpooja Tasks is sold to manufacturing and healthcare too,
so it cannot know a stock submit happened — every task there needs a human plus AI photo
review. Ours knows, because we are the POS.

### Surfaces

- **Build** — processes, sections, tasks, templates to start from, a live preview of the
  staff phone view
- **Today** — the day's checklist grouped by section, ticked on a phone, with note or photo
  proof
- **Permissions** — an `ops` module, grantable per staff. That layer *restricts, never
  grants*: a staff member with no ticks keeps their role's access, so it is an off-switch,
  not a key.
- **Flag-gated** on `flags.ops`, currently Sip & Kush only.

---

## Part 2 — A chain

The chain console is a **separate login and a separate console** at `/group`, for chain
executives who are not staff of any one outlet.

```
                    RestaurantGroup
                          │
        ┌─────────────────┼─────────────────┐
        │                 │                 │
   GroupMember       branches[]        chain modules
   (CEO/CFO/COO       ↓  ↓  ↓          overview · reports · finance
    /CMO/R&D)      outlet outlet …     marketing · offers · branches
        │                                        │
   per-member ticks ─────────────────────────────┘
   (fails CLOSED — unmapped path is refused)
```

**Two permission layers, opposite defaults.** The per-staff module layer inside an outlet
**restricts, never grants**. The chain layer **fails closed** — an unmapped path is refused
outright. They are different lists and both apply when an executive enters a branch.

**Entering a branch** issues a branch token carrying the member's per-branch role, module
ticks and access. That is how a chain executive reaches outlet screens at all — and why
their branch permissions decide what they can touch there.

**The chain reads across branches through `forEachBranch`** — one fan-out that carries each
branch's access and catches a per-branch failure, so one broken outlet cannot take a report
down.

### What the chain has today

Overview · Reports (sales, expenses, discounts, offers, leaderboard, payments, export) ·
Finance (P&L, GST, cash, expense approvals, targets) · Marketing (reviews, leads, branch
status) · Chain-wide offers · Enter a branch. Team management, audit history and target
*decisions* are owner-only and ungrantable by construction.

**Operations is now a chain module** (`operations`, segments `tasks` / `compliance` /
`awards`) — assign a job into a branch, rank branches by completion, record a recognition.
Built on `chain-product`, not yet merged.

---

## Part 3 — Where the two meet

The chain layer touches operations in exactly three ways, none of which moves where the
data lives:

| Direction | Mechanism |
|---|---|
| **Read** | Aggregate `OpsRun` entries across branches → the COO's compliance view |
| **Push down** | Apply an `OpsTemplate` into each branch as its own `OpsProcess` |
| **Assign in** | Create an `OpsTask` *in* an outlet, targeted at a person or role there |

Push-down is cheap **because ops tasks carry no cross-branch ids** — categories and tasks
are pure content. That is unlike chain-wide offers, where dishes had to travel as *names*
because `MenuItem` ids are scoped per restaurant and copying one would attach the offer to a
different dish.

---

## Part 4 — Status

### Shipped — on `origin/main`

| | |
|---|---|
| `OpsProcess` / `OpsRun`, lazy materialisation, snapshotting | ✅ |
| Custom sections per process, stable keys, migration off the old enum | ✅ |
| Recurrence engine (daily / weekly / monthly / every N days) | ✅ |
| Five auto-satisfy signals, never-throws, hand-tick refused | ✅ |
| Build + Today surfaces, templates, hints, live staff preview | ✅ |
| `ops` permission module, `flags.ops` gating | ✅ |
| Chain console: C-suite roles, finance targets, chain-wide offers, audit history | ✅ |

### Designed, not built

| | Spec |
|---|---|
| Reminders — push to staff, WhatsApp digest to owner, section due times | `2026-08-15-ops-reminders-compliance-templates` |
| Compliance report + COO cross-branch view, with the `never_fired` third state | `2026-08-18-ops-compliance-and-coo-view` |
| Templates: segment set + save-as-template (`OpsTemplate`) | `2026-08-15-…` |

### Designed, not built (continued)

| | Spec |
|---|---|
| Assigned tasks — **ALL THREE STAGES BUILT** on `chain-product`. Stage 1: one-off and recurring, assign, notify, photo, review, flag, per-task history, chain screen. Stage 2: compliance over both sources, outlet Report tab, chain ranking. Stage 3: the silent recorded award. Unmerged; `flags.ops` on for Sip & Kush only | `2026-08-18-ops-assigned-tasks` |

That spec **supersedes the ordering below**: what were items 1, 2 and 4 collapse into its
three stages, because an award cannot rank people on work that lives in three shapes. The
daily checklist deliberately stays a checklist — see its "the daily checklist stays what it
is" section.

### Not started, no design

Chain catalog control (price and availability by dish name) · chain stock and staff
roll-ups · central purchasing and stock transfers · multi-owner · ops targets and the live
board.

---

## Part 5 — The order to build in, and why

1. **One-off assigned tasks.** Delivers the loop end to end — create, assign, notify, photo,
   flag. It also adds **person-targeted** notification, which is the one piece the existing
   push path lacks. (An earlier draft of this doc said the send path did not exist at all.
   It does — `createNotification` → `sendPushToStaffByRole` is live behind eight notification
   types, and staff already subscribe from the dashboard. What is missing is sending to *a
   person* rather than *a role*, plus a nullable `userId` on `Notification` so one person's
   job does not ping twelve. See `2026-08-18-ops-assigned-tasks-design.md`.) Every later
   notification reuses both.
2. **Compliance + the COO view.** One aggregation, two groupings — the per-outlet Report tab
   and the chain ranking come from the same code, so building them apart means building them
   twice.
3. **Reminders.** What makes the daily checklist stick. Without it adoption dies in week
   three, and a compliance number then measures nothing real.
4. **Template push-down.** Cheapest of the four, and it is what turns the COO from an
   observer into someone who can set a standard.

Then the non-operations chain work: catalog control, roll-ups, multi-owner, purchasing.

---

## Open questions carried

- **`never_fired` needs the third state before a COO sees percentages**, or every branch
  that lets the cron close its drawer sits at a permanent artificial ceiling, and a branch
  with `flags.ops` off ranks as catastrophically non-compliant rather than simply not using
  the feature.
- **A flag records who and when, but nothing distinguishes "approved" from "nobody looked."**
  Accepted deliberately; worth revisiting once a COO has used it.
- ~~A COO cannot currently reach a branch's Ops at all~~ — **FIXED** in `bb9ac61a`. `ops` is
  now in the COO preset's `branchPermissions`. Note the rollout consequence: presets are
  **seeds copied at member creation, not links**, so any COO created before that commit needs
  the tick added by hand. 9 Teas' group has zero members, so nothing is stranded.
- Two further pre-existing bugs surfaced while fixing it, both also fixed in `bb9ac61a`:
  `deriveRoleMatrix` could not read `ops.routes.js`'s `function buildGate()` form of a guard
  alias, so **Operations was absent from the role matrix entirely** and the Access panel
  would have narrowed anyone saved through it; and `ops:tick` ("Complete tasks") matched only
  checklist entries, so a narrowed staff member could tick the list but not hand in their own
  assigned job.
