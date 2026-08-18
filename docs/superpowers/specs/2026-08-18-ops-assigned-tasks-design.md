# Assigned tasks — one-off and recurring, with history, review and an award

**Date:** 2026-08-18 (revised same day, scope widened)
**Status:** Draft for approval, not implemented
**Branch:** `chain-product`
**Follows:** `2026-08-18-operations-architecture.md`
**Supersedes the ordering in that doc:** what were items 1, 2 and 4 collapse into the three
stages below, because an award cannot rank people on work that lives in three shapes.

---

## Why

Operations today covers **recurring checklist ticks**. A run entry goes `pending → done` and
that is the whole lifecycle: nobody is asked, nobody reviews it, nothing can be sent back.

What was actually asked for is a **job**: *"the signage at Bhayandar is broken — Ramesh, fix
it by Friday, send me a photo"* — and the same thing on a repeat: *"deep clean the fryer
every Sunday, photo, and I want to see it."* Then a report that lets a COO audit who is
actually reliable, and a record of having awarded the good ones.

Three stages, in this order, each usable on its own:

| Stage | What lands |
|---|---|
| **1 — Tasks** | one-off **and recurring** tasks, assigned, notified, proved with a photo, reviewed, flagged, with a per-task history |
| **2 — Report** | audit across people and branches, reading tasks **and** checklist together |
| **3 — Award** | a recorded award on an employee's history — **silent, no notification** |

---

## Stage 1 — the task

### The loop

```
create ──▶ assign ──▶ notify ──▶ do it ──▶ submit (+note/photo) ──▶ review
   ▲                                                                  │
   └──────────────────── flag (with a reason) ◀───────────────────────┘
```

### Recurring works exactly like one-off — because it *is* a task

A recurring standard is a **template that materialises real tasks**, one per due date. Each
instance carries the full lifecycle: it is assigned to a person, that person is notified, they
submit with a photo, the COO reviews or flags it. There is no second, lesser kind of
recurring work.

```
OpsTaskTemplate                          OpsTask
  restaurantId                             restaurantId
  title, details                           title, details          ◀── snapshotted
  assignee { kind, role, staffId }         assignee                ◀── snapshotted
  proof: none | note | photo               proof                   ◀── snapshotted
  recurrence { kind, daysOfWeek, … }  ──▶  dueAt / dueYmd
  dueTime  (e.g. "18:00")                  templateId              (null for a one-off)
  isActive                                 status, history[], …
```

**Two collections, not one flag on one collection.** Every read of `OpsTask` is then "real
work" with no filtering — a report cannot accidentally count templates as outstanding jobs,
and a staff screen cannot show someone a definition as if it were today's job. This is the
same split as `OpsProcess → OpsRun`, which is already proven in this feature.

**Materialisation reuses what exists.** `appliesOn(recurrence, ymd)` in
`opsRecurrence.service.js` is already a pure predicate over the four recurrence kinds, and
`materialiseAll` already demonstrates the lazy, race-safe pattern: `$setOnInsert` on an
upsert keyed by `{ templateId, dueYmd }`, so the screen-open path and the reminder path can
race without producing two copies of Sunday's fryer clean.

**Fields are snapshotted at materialisation** — title, assignee, proof — the same rule
`OpsRun` entries follow. Editing the template must not rewrite what last month says
happened.

### The daily checklist stays what it is, and here is why

`OpsProcess`/`OpsRun` is **not** being folded into this. A twenty-item opening checklist is
high-volume, low-ceremony work: tick, move on. Push it through a review queue and a COO
opens their screen to six hundred trivial submissions a month per outlet and stops looking —
which destroys the review loop for the twelve jobs that genuinely needed it.

So: **checklist ticks stay ticks; jobs are tasks.** Both feed stage 2's report, because an
award has to count both kinds of work. That is the integration point, and the only one.

`OpsRun` entries already snapshot `assignee` — currently written and never read. Stage 2 is
what finally uses it.

### `OpsTask`

```
OpsTask
  restaurantId       always an outlet. Never a group. (indexed)
  templateId         null for a one-off
  title, details, assignee { kind: 'role'|'staff', role, staffId }, proof
  dueAt, dueYmd
  status: open → submitted → accepted
                     ▲          │
                     └── flagged ┘
  createdBy   { kind: 'staff'|'group', userId, name }
  submittedBy { userId, name }, submittedAt, note, photoUrls[]
  reviewedBy  { userId, name }, reviewedAt, flagReason
  history[]          ← the timeline, below
  source: 'outlet' | 'chain'
  groupId            set only when source === 'chain'
```

`assignee` reuses `OpsProcess.tasks[].assignee` verbatim — same `{kind, role, staffId}`, same
`STAFF_ROLES` enum — so one component renders a checklist entry and a task.

Every name is snapshotted. A staff member who leaves must not erase who did the work.

### The status machine

The decision taken was **flag only what is wrong**:

- `submitted` **is** the done state. A COO who never opens the list has not left twelve
  outlets in limbo.
- `accepted` is an explicit thumbs-up, available and never required.
- `flagged` carries a reason and returns the task to actionable — a **transition, not a
  terminal state**.

Illegal transitions refused server-side, each individually: `open → accepted` without a
submission, `flagged` on an `open` task, submitting a task that is not yours, re-submitting
an `accepted` one.

Carried forward and accepted again: **a flag records who and when, but nothing distinguishes
"approved" from "nobody looked."**

### `history[]` — the per-task timeline

Append-only, on the task itself:

```
{ at, actor: { kind: 'staff'|'group'|'system', userId, name }, action, detail }

action ∈ created · assigned · reassigned · submitted · flagged · accepted · reopened
```

Written **inside the same update as the state change**, never as a follow-up write — a
history that can be one step behind the status is worse than none, because it is the thing
being trusted in a dispute.

`actor.name` snapshotted, same rule as everywhere else. `system` is the actor for
materialisation, so a recurring instance's history opens with "created by the schedule"
rather than an empty list or a misleading person.

An append-only array on the doc, not a separate collection: it is read only with its task,
it is bounded (a task with forty events is already pathological), and it must be written
atomically with the status.

---

## Notifications — four traps in existing code

`createNotification` is the single entry point that creates the doc, emits
`notification:new`, and fires web push. Reuse it. But:

**Trap 1 — `Notification.type` is a hard enum** of ten values, none of them ops.
`Notification.create` with an unlisted type throws, and `createNotification` **rethrows
everything except duplicate-key** — so a missed enum entry does not degrade, it **500s the
assign request**. Add `ops_task_assigned`, `ops_task_submitted`, `ops_task_flagged`.

**Trap 2 — `refType` is a hard enum too**, `['order','session','ingredient','table',null]`.
Add `ops_task`. Same failure mode, same 500.

**Trap 3 — the dedupe index** `{restaurantId, type, refId}` is **unique**, partial on
unresolved docs. One open notification per task per type is right, but a re-assignment then
produces no second bell while the first is unread. Resolve the previous on each transition —
`resolveByRef` already exists and does exactly this.

**Trap 4 — `Notification` has no user field.** The bell is restaurant-wide: every staff
member sees every notification. Ship as-is and one person's job pings twelve people, who
learn to ignore the bell — quietly degrading the **existing** order and low-stock alerts
that share it.

**The fix:** a **nullable** `userId` on `Notification`, and `listNotifications` filtered
`{ $or: [{ userId: null }, { userId: me }] }`. Nullable is what makes it free — every
existing notification keeps `null`, stays restaurant-wide, and needs no migration. A
role-assigned task also writes `null` and reaches the whole role.

### Push — correcting the record

An earlier draft of the architecture doc said this slice must build the push send path. **It
does not exist as a gap.** Live today: `OwnerPushSubscription` carrying **`userId` and
`role`**, `POST /:rid/staff/push-subscribe`, `client/src/utils/ownerPush.js`,
`sendPushToStaffByRole` with 404/410 dead-endpoint cleanup, and `fireStaffPush` behind eight
notification types.

**The one real gap is person-targeting.** `fireStaffPush` derives its audience from
`PUSH_ROLES[doc.type]` — a static map keyed by type, with no way to say "one person." Two
small additions:

1. `sendPushToStaffUser(restaurantId, userId, {...})` — sibling of the role sender against
   the same model, filtering on `userId`, same 404/410 cleanup. ~15 lines.
2. `fireStaffPush` honours an explicit audience on the doc (`userId`, else
   `PUSH_ROLES[type]`).

Reminders and the stage-2 digest reuse both.

---

## Photo proof — reuse, do not rebuild

`POST /:rid/ops/photo` already does the whole job: multer memory storage, 5 MB cap, mime
allow-list, DO Spaces via `putPublicObject`, `503` when storage is unconfigured, returns
`{ url }`, gated by `requireOpsAccess`. `OpsTask.photoUrls[]` stores what it returns.

**No new upload code.** One client note, because this exact bug appeared in the last slice
and was copied from a brief: when posting `FormData`, do **not** set `Content-Type` by hand —
the browser must set it so the multipart boundary is included.

`proof: 'photo'` submitted with an empty `photoUrls` is refused, mirroring `tickEntry`.

---

## Permissions

### Inside an outlet

Routes hang off `ops.routes.js` and reuse its two gate builders unchanged:

| Route | Gate | Who |
|---|---|---|
| create / edit template / review / flag | `buildGate` (`requireOwnerOrManager`) | owner, manager |
| list mine, submit | `buildAccessGate` (`requireOpsAccess`) | all seven task-doing roles |

Both inherit `validateObjectId` → `requireOutletMatch` → `requireOpsFlag` in that order, so
a route added later cannot forget tenancy or the flag.

`moduleForPath` keys off the first path segment after the restaurant id, which for every
`/ops/*` route is literally `ops` — that is why the module has one segment named after
itself. Task routes therefore need **no new module**. To separate "can assign" from "can do",
add an **action** beside the existing `tick`:

```js
{ key: 'assign', label: 'Create and review tasks', match: [
  ['POST',  /^\/[^/]+\/ops\/tasks$/],
  ['PATCH', /^\/[^/]+\/ops\/tasks\/[^/]+$/],
] }
```

### From the chain

A new chain module `operations`, segment `tasks`. **Declare it in the same commit as its
routes** — the governance guard computes the hollow set from the live router and fails the
build in both directions.

**And the one-line blocker:** the COO preset is `branchRole: 'custom'` with
`branchPermissions: ['orders','inventory','team','reports','aggregator']`. A custom role is a
**strict allow-list**, so a COO gets 403 on every `/ops/*` route inside a branch today and
cannot assign anything. **`ops` must be added.** Two rollout consequences:

- Presets are **seeds copied at member creation, not links.** Changing the preset does not
  move existing members — any COO already created needs the tick added by hand.
- 9 Teas' group has four branches and **zero members**, so nothing is stranded yet.

### Where a chain task lives

An `OpsTask` **in the outlet**, with `source: 'chain'` and `groupId` set. Nothing lives at
group level; deleting the group leaves every outlet intact. The COO's list is
`forEachBranch` over `OpsTask` — per-branch access carried, per-branch failure caught.

**Cross-branch person assignment is out of scope**, and not from timidity: `Staff` is scoped
per restaurant, so a person only exists inside one outlet. The COO picks a branch, then a
person in it.

---

## Stage 2 — the report

Extends `2026-08-18-ops-compliance-and-coo-view-design.md` rather than replacing it. That
spec's aggregation, its three states (`done` / `pending` / `never_fired`), its
`not_enabled` branch handling and its 90-day cap all stand. Two amendments:

**It reads both sources.** Checklist entries **and** tasks, through one projection, because a
person's reliability is not divisible by which screen the work came from.

**Task-only columns**, which the checklist cannot produce: on-time rate against `dueAt`,
flag rate, and resubmission count.

### Ranking people honestly

A raw completion percentage is the wrong number to award on, and it is worth being explicit
about why:

- **Denominators differ wildly.** Three easy daily ticks at 100% must not outrank forty
  photo-proof jobs at 88%.
- **It is gameable.** Anyone can tick their own no-proof task.
- Auto-satisfied entries and `never_fired` distort it — already handled in the sibling spec.

So the report shows **rate, volume, on-time and flags as four separate columns**, always with
the denominator visible, and never collapses them into one invented score. Ranking is a sort
the COO chooses. A single magic number would be the fastest way to award the wrong person.

---

## Stage 3 — the award

**Recorded, and silent.** No notification to the employee — it goes on their record, and the
COO decides how and whether to tell them.

```
OpsAward
  restaurantId, groupId?
  staffId, staffName          ← snapshotted, so it survives the person leaving
  periodFrom, periodTo
  reason
  awardedBy { userId, name }, awardedAt
```

Silent is a real constraint on the build, not a detail: it means this stage adds **no**
notification type, **no** push, and no staff-facing surface. It is a write and a history
list. Whether the employee sees it is a later, separate decision — and one worth making
deliberately once a COO has used it, since a recognition nobody is told about has a short
half-life.

Awards appear on the person's row in the report and on their staff record.

---

## Testing

- **The enum traps, explicitly.** One test per new `type` and for `refType` asserting
  `createNotification` resolves. Bite-test each by removing the enum value and watching the
  request 500 — this is the failure that would otherwise reach a shop.
- **Dedupe:** two transitions on one task both produce a bell, because the first resolves.
- **Per-user filter:** staff A sees theirs, not staff B's; a `userId: null` doc is visible to
  both; a pre-change notification is still visible to everyone.
- **Recurrence:** a template materialises on its due days and not on others; materialising
  twice for one date produces **one** task (the upsert race); editing a template does not
  alter an already-materialised instance.
- **History:** every transition appends exactly one event; the event and the status change
  are one write — bite-test by reverting to a follow-up write and asserting the window.
- **Status machine:** each illegal transition refused, individually.
- **Proof:** `proof: 'photo'` submitted with no photo refused; with one, accepted.
- **Permissions:** a COO **without** `ops` in `branchPermissions` gets 403, **with** it gets
  through. Assert both sides — the passing half alone goes green against the bug.
- **Chain:** one branch throwing does not take the list down; `flags.ops` off reports
  `not_enabled`, not an error; a `view`-access branch still appears.

**Fixture discipline.** Twenty-one tests across the two earlier operations slices asserted
nothing, and the recurring shape was a fixture where two different quantities coincidentally
produced the same number. Here the traps are counts and dates: make the task count, person
count, status count and branch count **four different numbers**, and never let a template's
recurrence make every day in a fixture a due day.

---

## Rollout

`flags.ops`, Sip & Kush first, as with every ops slice so far. 9 Teas is the chain this is
being built for, and goes on **after** stage 1 has held up at Sip & Kush — not alongside it.

---

## Out of scope

Folding the daily checklist into tasks (argued above). WhatsApp for tasks — the reminders
spec. Cross-branch person assignment. Task comments or threads. Attachments other than
photos. Telling the employee about their award.
