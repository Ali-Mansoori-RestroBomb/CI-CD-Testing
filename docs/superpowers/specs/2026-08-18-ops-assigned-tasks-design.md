# One-off assigned tasks — create, assign, notify, prove, flag

**Date:** 2026-08-18
**Status:** Draft for approval, not implemented
**Branch:** `chain-product`
**Follows:** `2026-08-18-operations-architecture.md` (build order item 1)
**Sibling:** `2026-08-18-ops-compliance-and-coo-view-design.md` (item 2)

---

## Why

Operations today covers **recurring** work: a checklist that regenerates every day and is
ticked. Nothing covers *"the signage at Bhayandar is broken — Ramesh, fix it by Friday and
send me a photo."*

That is the loop the COO screen was actually asked for. A chain executive needs to hand a
specific job to a specific person, be told when it comes back, look at the proof, and push
it back if it is wrong. An outlet manager needs exactly the same thing for their own floor —
which is why this is **not** a chain feature with an outlet spillover. It is an outlet
feature the chain can reach into.

---

## The loop

```
create ──▶ assign ──▶ notify ──▶ do it ──▶ submit (+note/photo) ──▶ review
   ▲                                                                  │
   └──────────────────── flag (with a reason) ◀───────────────────────┘
```

Six steps. Five of them have working machinery already; the spec below is mostly about
**not rebuilding it**, and about the four places where reusing it bites.

---

## `OpsTask` — a new model, deliberately not a new field on `OpsRun`

```
OpsTask
  restaurantId       always an outlet. Never a group. (indexed)
  title, details
  assignee { kind: 'role' | 'staff', role, staffId }      ← same shape as OpsProcess
  dueAt
  proof: none | note | photo
  status: open → submitted → accepted
                     ▲          │
                     └── flagged ┘
  createdBy   { kind: 'staff' | 'group', userId, name }
  submittedBy { userId, name }, submittedAt, note, photoUrls[]
  reviewedBy  { userId, name }, reviewedAt, flagReason
  source: 'outlet' | 'chain'
  groupId     set only when source === 'chain'
```

**Why a separate collection.** A one-off has a due date, a review lifecycle and a reviewer.
A checklist entry has a day and a tick. Folding them together makes every field on both
optional and every read branch on `kind`. `OpsRun` also carries a 1-per-day materialisation
rule and a snapshot contract that a one-off task has no use for.

**Assignee reuses `OpsProcess.tasks[].assignee` verbatim** — same `{kind, role, staffId}`
shape, same `STAFF_ROLES` enum. That is what lets the staff phone screen render a checklist
entry and a one-off task through one component instead of two.

**Names are snapshotted**, same rule as `OpsRun` entries: `createdBy.name`,
`submittedBy.name`, `reviewedBy.name`. A staff member who leaves must not erase who did the
work.

### The status machine, and why `accepted` is optional

The decision taken was **flag only what is wrong**. So:

- `submitted` **is** the done state. A COO who never opens the list has not thereby left
  twelve outlets in limbo.
- `accepted` is an explicit thumbs-up, available and never required.
- `flagged` carries a reason and returns the task to actionable. It is a **transition, not a
  terminal state** — a flagged task re-submits.

Carried forward from the compliance spec and accepted again here: **a flag records who and
when, but nothing distinguishes "approved" from "nobody looked."** Worth revisiting once a
COO has used it for a month.

Illegal transitions are refused server-side: `open → accepted` without a submission,
`flagged` on an `open` task, submitting someone else's task, re-submitting an `accepted`
one.

---

## Notifications — four traps in existing code

`notification.service.js:createNotification` is the single entry point that creates the doc,
emits `notification:new`, and fires web push. Reuse it. But:

**Trap 1 — `Notification.type` is a hard enum.** `NOTIF_TYPES` has ten values, none of them
ops. `Notification.create` with an unlisted type throws a ValidationError, and
`createNotification` **rethrows everything except duplicate-key** — so a missed enum entry
does not degrade, it **500s the assign request**. Add `ops_task_assigned`,
`ops_task_submitted`, `ops_task_flagged`.

**Trap 2 — `refType` is a hard enum too**, `['order','session','ingredient','table',null]`.
Add `ops_task`. Same failure mode, same 500.

**Trap 3 — the dedupe index.** `{restaurantId, type, refId}` is **unique**, partial on
unresolved docs. One open notification per task per type is correct here, but it means a
re-assignment produces no second bell while the first is unread. Resolve the previous one on
each transition — `resolveByRef` already exists and does exactly this.

**Trap 4 — `Notification` has no user field.** The bell is restaurant-wide: every staff
member sees every notification. Ship as-is and one person's job pings twelve people, who
then learn to ignore the bell — which quietly degrades the **existing** order and low-stock
alerts that share it.

### The fix for trap 4

Add a nullable `userId` to `Notification`, and filter `listNotifications` with
`{ $or: [{ userId: null }, { userId: me }] }`.

Nullable is what makes this free: every existing notification keeps `userId: null` and stays
restaurant-wide, so there is no migration and no behaviour change for anything already
shipped. A role-assigned task also writes `null` and reaches the whole role.

---

## Push — correcting the record

The architecture doc claims the push send path "does not exist" and that this slice has to
build it. **That is wrong, and it mis-sizes the work.** What is actually live:

| Piece | State |
|---|---|
| `OwnerPushSubscription` — carries **`userId` and `role`** | ✅ live |
| `POST /:rid/staff/push-subscribe` | ✅ live |
| `client/src/utils/ownerPush.js` — staff subscribe from the dashboard | ✅ live |
| `sendPushToStaffByRole(rid, roles, {...})` — dead-endpoint cleanup on 404/410 | ✅ live |
| `createNotification` → `fireStaffPush` → push | ✅ live, used by 8 notification types |

**The one real gap is person-targeting.** `sendPushToStaffByRole` sends by role, and
`fireStaffPush` derives its audience from `PUSH_ROLES[doc.type]` — a static map keyed by
type, with no way to say "this doc goes to one person."

Two small additions, not a connector:

1. `sendPushToStaffUser(restaurantId, userId, {...})` — a sibling of the role sender against
   the same model, filtering on `userId`. Roughly fifteen lines, including the same 404/410
   subscription cleanup.
2. `fireStaffPush` honours an **explicit audience on the doc** (`userId`, else
   `PUSH_ROLES[type]`) instead of type alone.

Everything after this slice — reminders, compliance digests — reuses both.

---

## Photo proof — reuse, do not rebuild

`POST /:rid/ops/photo` already exists and does the whole job: multer memory storage, 5 MB
cap, mime allow-list, DO Spaces via `putPublicObject`, `503` when storage is unconfigured,
returns `{ url }`, gated by `requireOpsAccess`. `OpsTask.photoUrls[]` stores what it returns.

**No new upload code.** One note for the client, because this exact bug appeared in the last
slice and was copied from a brief: when posting `FormData`, do **not** set `Content-Type` by
hand — the browser must set it so the multipart boundary is included.

`proof: 'photo'` with an empty `photoUrls` is refused at submit, mirroring `tickEntry`.

---

## Permissions

### Inside an outlet

Routes hang off `ops.routes.js` and reuse its two gate builders unchanged:

| Route | Gate | Who |
|---|---|---|
| create / update / review / flag | `buildGate` (`requireOwnerOrManager`) | owner, manager |
| list mine, submit | `buildAccessGate` (`requireOpsAccess`) | all seven task-doing roles |

Both inherit `validateObjectId` → `requireOutletMatch` → `requireOpsFlag`, in that order, so
a new route cannot forget tenancy or the flag.

**Module keys.** `moduleForPath` keys off the first path segment after the restaurant id,
which for every `/ops/*` route is literally `ops` — that is why the module has exactly one
segment named after itself. So task routes need **no new module**; to separate "can assign"
from "can do", add an **action** beside the existing `tick`:

```js
{ key: 'assign', label: 'Create and review tasks', match: [
  ['POST',  /^\/[^/]+\/ops\/tasks$/],
  ['PATCH', /^\/[^/]+\/ops\/tasks\/[^/]+$/],
] }
```

### From the chain

A new chain module `operations`, segment `tasks`. **Declare it in the same commit as its
routes** — the governance guard added in the cleanups computes the hollow set from the live
router and fails the build in both directions.

**And the one-line blocker:** the COO preset is
`branchRole: 'custom'` with `branchPermissions: ['orders','inventory','team','reports','aggregator']`.
A custom role is a **strict allow-list**, so a COO gets 403 on every `/ops/*` route inside a
branch today. **`ops` must be added.** Two rollout notes that follow from it:

- Presets are **seeds copied at member creation, not links.** Changing the preset does not
  move existing members — any COO already created needs the tick added by hand.
- 9 Teas has a group with four branches and **zero members**, so nothing is stranded yet.

---

## Where a chain task lives

A chain-created task is an **`OpsTask` in the outlet**, with `source: 'chain'` and `groupId`
set. Nothing about it lives at group level, and deleting the group leaves every outlet
intact — the same rule the rest of the chain layer follows.

The COO's list is `forEachBranch` over `OpsTask`: one fan-out, per-branch access carried,
per-branch failure caught.

**Cross-branch person assignment is out of scope**, and not from timidity: `Staff` is scoped
per restaurant, so a "person" only exists inside one outlet. The COO picks a branch, then a
person in that branch.

---

## Surfaces

**Outlet** — a **Tasks** section on the Ops page beside Today and Build. Staff see only what
is assigned to them or their role; owner and manager see all, filtered by status. Existing
palette: `gray-*` / `primary-*` / `surface-*`. Inline `<svg>` icons, never emoji.

**Chain** — `/group/operations/tasks`: create (branch → assignee → due date → proof
required), list across branches by status, review with the photo inline and a flag box.

---

## Testing

- **The enum traps, explicitly.** One test per new `type` and for `refType` asserting
  `createNotification` resolves. Bite-test each by removing the enum value and watching the
  request 500 — this is the failure that would otherwise reach a shop.
- **Dedupe:** two transitions on one task both produce a bell, because the first resolves.
- **Per-user filter:** staff A sees their task, not staff B's; a `userId: null` doc is
  visible to both; an existing pre-change notification is still visible to everyone.
- **Status machine:** each illegal transition refused, individually.
- **Proof:** `proof: 'photo'` submitted with no photo is refused; with one, accepted.
- **Permissions:** a COO **without** `ops` in `branchPermissions` gets 403, **with** it gets
  through. Assert both sides — the passing half alone would go green against the bug.
- **Chain:** one branch throwing does not take the list down; `flags.ops` off reports
  `not_enabled` rather than an error; a `view`-access branch still appears.

**Fixture discipline.** Twenty-one tests across the two earlier operations slices turned out
to assert nothing, and the recurring shape was a fixture where two different quantities
coincidentally produced the same number. Here the trap is counts: make the task count, the
person count, the status count and the branch count **four different numbers**.

---

## Out of scope

**Recurring standards pushed down from the chain.** The scoping answer was "both one-off and
recurring standards", and both are wanted — but they share no code. Push-down writes an
`OpsProcess` through an existing model with no new lifecycle; this slice writes a new model,
a new state machine and a new notification path. Shipping them together doubles the surface
for nothing. It stays item 4 in the architecture doc's order.

Also out: compliance percentages (sibling spec), WhatsApp for tasks (reminders spec),
cross-branch person assignment, task comments or threads, attachments other than photos.
