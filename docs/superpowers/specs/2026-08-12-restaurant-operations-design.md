# Restaurant Operations — Design

**Date:** 2026-08-12
**Status:** Approved (design), not implemented
**Branch:** `chain-product`
**Slice:** 1 of 3 — outlet builder + ticking → chain roll-up → ops targets / live board

---

## Why

9 Teas runs daily operations off a 14-row spreadsheet: opening photo, cleaning check,
stock check, kitchen prep with photo, equipment check, uniform check, apps switched on,
social posted, inbox checked, wastage entry, night prep, closing clean, expenses sent,
day tally. Rows 15 and 16 are blank because they expect to add their own.

Every restaurant has a version of that sheet. Nothing in RestroBomb holds it, so the
work happens in Google Sheets, on paper, or not at all — and nobody can tell afterwards
whether the closing clean actually happened on the night a customer complained.

**This is deliberately not a chain feature.** Almost every RestroBomb customer is a
single outlet — Sip & Kush, Benne Podi, Luscious, Bestie Toastie, Radhe, Affocarto — and
they have exactly the same problem. Building it under `/group/*` would ship it to one
customer. It is a restaurant feature; the chain console rolls it up in slice 2, which is
where the COO's view comes from.

## What it is not

Not a 14-row template we ship. The outlet builds its own processes — the sheet above is
the first thing 9 Teas would type in, not something we hard-code. A fixed checklist
would be obsolete the first time an outlet did something slightly different.

---

## The model

### `OpsProcess` — the template

One per restaurant per named process ("Daily operations", "Weekly deep clean"). Holds
its tasks **inline**: tasks have no meaningful identity outside their process, and
embedding keeps a process readable in one query and one screen.

| Field | Notes |
|---|---|
| `restaurantId` | required, indexed |
| `name` | "Daily operations" |
| `isActive` | soft off-switch; an inactive process materialises no runs |
| `tasks[]` | embedded, ordered |

### Task — inside a process

| Field | Notes |
|---|---|
| `label` | "Closing cleaning with photo" |
| `phase` | `opening \| during \| closing` |
| `order` | position within its phase |
| `assignee` | `{ kind: 'role' \| 'staff', role?, staffId? }` |
| `proof` | `none \| note \| photo` |
| `recurrence` | object, below |
| `autoSource` | `null` or one of the five signals, below |

**Assignment takes a role or a person, and defaults to role.** Anyone holding that role
can tick it, and the run records who actually did. A role survives staff turnover with
no edits to the template; a named person is available for the few tasks that genuinely
belong to one individual. When HRMS arrives with rosters it can narrow "supervisor" to
"the supervisor rostered today" **without the task definition changing at all** — which
is the whole reason assignment rides on the existing `Staff` role enum
(`manager | supervisor | kitchen | cashier | captain | accountant | custom`) rather than
inventing a people concept HRMS would then collide with.

### Recurrence — free-form engine, progressive UI

Recurrence answers **which days a task appears**. Phase answers **when in the day**.
Keeping them as separate axes is what makes "deep clean every Sunday at closing" two
ordinary fields rather than a special case.

```js
recurrence: {
  kind: 'daily' | 'weekly' | 'monthly' | 'interval',
  daysOfWeek: [0..6],     // weekly — 0 = Sunday
  daysOfMonth: [1..31],   // monthly
  everyNDays: Number,     // interval
  startDate: 'YYYY-MM-DD' // optional anchor; interval counts from here
}
```

The engine is free-form. **The UI is not a cron box** — it offers Daily / Weekly on these
days / Monthly on these dates / Every N days, the way calendar apps present recurrence.
Full power without a builder nobody finishes configuring.

`appliesOn(recurrence, date)` is a **pure function**, so every rule — including the
awkward ones like the 31st in February — is a unit test with no database.

### `OpsRun` — one day's instance

One per `(restaurantId, processId, date)`, with a **unique compound index** on exactly
that. `date` is a `YYYY-MM-DD` string in IST, matching how the rest of the product
handles business dates.

Materialised **lazily**: the first time anyone opens the tab that day, or the first time
an auto-event fires, whichever happens first, **upserted** so the two paths can race
without producing two runs.

```js
entries: [{
  taskId, label,          // label SNAPSHOTTED — see below
  phase, assignee, proof,
  status: 'pending' | 'done',
  doneBy, doneByName, doneAt,
  note, photoUrl,
  auto: Boolean,
}]
```

**Each entry snapshots the task's label at materialisation.** Otherwise renaming a task,
or deleting one, silently rewrites what last month's records say happened — an
operations log that changes retroactively is worse than none, because it is trusted.

---

## Auto-satisfy

Roughly half of 9 Teas' sheet is work RestroBomb already watched happen. Asking staff to
re-declare it is exactly the friction that kills checklist adoption in week three.

Five signals, each at a site that already fires:

| `autoSource` | Fires from |
|---|---|
| `stock_submitted` | daily stock submit — `dailyStock.controller.js` |
| `waste_logged` | waste entry — `inventory.controller.js` |
| `expense_recorded` | expense created — `expenses.controller.js` |
| `day_closed` | shift/day close — the `ShiftReport` write path |
| `aggregator_live` | Swiggy/Zomato not paused — `aggregator.controller.js` (`pausedUntil`) |

Marking is idempotent and always sets `auto: true`, so the UI can say the system did it
rather than a person.

**A task with an `autoSource` is never hand-tickable.** If a human can tick it anyway,
the signal is decoration and the record stops meaning anything.

Deliberately excluded: "social posted", "inbox checked", "purchase order raised". Each is
a weak proxy — *the WhatsApp module had activity* is not *someone checked the inbox* —
and a task that ticks itself wrongly is worse than one that never ticks. Those stay
human.

The hook must **never fail its caller**: an ops-marking error cannot roll back a stock
submit. Same contract as `chainAudit.service.js`'s `record`, which never throws.

---

## Surfaces

### The Ops tab

New tab in the existing dashboard — not a new app. Staff already have logins and roles,
and HRMS is coming, so a separate staff PWA would be a second place to manage people.

Built **mobile-first**, because a kitchen hand photographing the opening is not at a
desktop. Today's run grouped by phase, filtered to what is assigned to you with a toggle
for everything. Photo capture goes through `services/storage.service.js` to DO Spaces
like every other upload.

### The builder

Processes, their tasks, and each task's phase / assignee / proof / recurrence /
auto-source. `DecisionTreeBuilder.jsx` is the existing in-house builder pattern to follow
rather than invent a new one.

### Compliance

Today's state per process, plus history by date. The chain roll-up — every branch's
compliance in one view, which is the COO's actual screen — is **slice 2**.

---

## Permissions and rollout

A new `ops` module in `server/src/config/modules.js`, grantable per staff exactly like
`orders` or `inventory`. Note that layer **restricts, never grants**: a staff member with
no ticks keeps their role's access, so the module is an off-switch, not a key.

- `ops` — full: build processes and tick
- `ops:view` — read the day's state
- `ops:tasks` — tick, without the builder

Owner and manager build; everyone else ticks. The client mirror in
`client/src/config/modules.js` must gain the same entry — it has a drift guard, and the
chain mirror has silently lost a module before.

**Flag-gated off everywhere, Sip & Kush first.**

No migration: a restaurant with no processes sees an empty Ops tab.

---

## Nothing blocks

An incomplete checklist does **not** prevent day close, settling a bill, or anything
else. Blocking is easy to add later and very hard to undo at 1am when an outlet cannot
shut because someone forgot a photo. Compliance is reported, not enforced.

---

## Testing

- **`appliesOn` (pure, no DB):** daily; weekly on chosen days; monthly on the 1st and
  31st across a 30-day month and February; every-N-days from a `startDate`; a date before
  `startDate`; an empty `daysOfWeek`.
- **Materialisation:** a run is created once for a date; two concurrent
  first-touches produce exactly one run (unique index + upsert); a task whose recurrence
  excludes today produces no entry.
- **Snapshotting:** renaming a task after a run exists leaves yesterday's entry reading
  the old label; deleting a task leaves history intact.
- **Auto-satisfy:** each of the five marks its entry with `auto: true`; marking twice is
  idempotent; **a hook that throws does not fail the stock submit / expense / day close
  it hangs off** — bite-test this by making the hook throw.
- **Hand-ticking an auto task is refused.**
- **Proof:** a `photo` task cannot be completed without one; `none` completes with a bare
  tick.
- **Permissions:** `ops:tasks` can tick but not reach the builder; `ops:view` can do
  neither; no ticks at all leaves role access unchanged (the restrict-never-grant rule).
- **Tenancy:** every query scoped by `restaurantId` in the filter.

Every new guard gets bite-tested — revert it, watch a test go red, restore. Five guards
on this branch turned out to assert nothing, which is why this is standing procedure.

---

## Slices

1. **This spec** — the builder, the Ops tab, ticking, the five auto-hooks, per-outlet
   compliance. Ships to every customer.
2. **Chain roll-up** — a chain `operations` module and a COO screen showing every
   branch's compliance; a chain-level template pushed down to branches.
3. **Ops targets and the live board** — targets reuse the finance-targets engine
   (registry, per-branch override, owner approval) already built; the live board is
   right-now state rather than daily discipline.
