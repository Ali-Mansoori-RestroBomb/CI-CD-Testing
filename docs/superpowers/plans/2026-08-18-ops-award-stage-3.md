# Assigned Tasks — Stage 3 (the silent award) Implementation Plan

**Goal:** A COO or an outlet owner can record that they awarded someone for a period, and see it on that person's row afterwards. **Silent by decision** — the employee is not notified.

**Architecture:** One collection, `OpsAward`, and four routes. Silence is a real constraint on the build, not a detail: it means this stage adds **no notification type, no push, and no staff-facing surface**. It is a write and a read.

**Spec:** `docs/superpowers/specs/2026-08-18-ops-assigned-tasks-design.md`, Stage 3.

## Global Constraints

- `flags.ops` gates everything. Sip & Kush only.
- Inline `<svg>` icons, never emoji. Palette `gray-*` / `primary-*` / `surface-*`. No `dark:` variants.
- Server tests `node:test`; client `npx vitest run` from `client/` (no `npm test` script there).
- Names are **snapshotted** — an award must survive the person leaving.
- Bite-test every guard.
- Fixture discipline: award count, person count and period count all different numbers.

---

### Task 1: The model

**Files:** create `server/src/models/OpsAward.js`, test `server/src/models/opsAward.model.test.js`

```
OpsAward
  restaurantId (required, indexed)
  staffId, staffName        ← snapshotted
  periodFrom, periodTo      ← the range that was on screen when it was given
  reason
  awardedBy { kind: 'staff'|'group', userId, name }, awardedAt
  groupId                   ← set when a chain executive gave it
```

**Unique on `{restaurantId, staffId, periodFrom, periodTo}`.** A double-click must not record two awards for the same person for the same month; the controller returns the existing row rather than erroring.

**The period is snapshotted, not derived.** "Awarded for July" has to stay true when the report's date inputs move.

- [ ] Step 1: failing test — requires restaurantId/staffId/period; defaults `awardedAt`; rejects a backwards period; the unique index exists.
- [ ] Step 2: run, see it fail
- [ ] Step 3: implement
- [ ] Step 4: run, see it pass
- [ ] Step 5: bite-test the unique index against a real Mongo (duplicate insert must be refused — the concurrency-serialises trap from stage 1 applies here too, so assert the CONSTRAINT, not a race)
- [ ] Step 6: commit

---

### Task 2: Outlet routes

**Files:** create `server/src/controllers/opsAward.controller.js`, modify `server/src/routes/ops.routes.js`, test `server/src/controllers/opsAward.controller.test.js`

```
GET    /:restaurantId/ops/awards?from&to     buildGate
POST   /:restaurantId/ops/awards             buildGate
DELETE /:restaurantId/ops/awards/:awardId    buildGate
```

All three `buildGate` — giving and revoking recognition is owner/manager work, and the list names colleagues.

**Nothing here calls `createNotification`.** That absence is the feature. A test asserts it.

`staffName` resolved from `Staff` at write time and stored. `awardedBy.name` via the existing `staffActor`.

- [ ] Step 1: failing tests — `awardProblem()` refuses a missing staffId, a missing/backwards period, a reason over 500 chars; a repeat for the same person+period returns the first rather than a duplicate.
- [ ] Steps 2-4: implement, route, pass
- [ ] Step 5: bite-test the idempotency (remove the existing-row lookup, watch the duplicate test go red)
- [ ] Step 6: commit

---

### Task 3: Chain route

**Files:** modify `server/src/controllers/groupOperations.controller.js`, `server/src/routes/group.routes.js`, `server/src/config/groupModules.js` + client mirror, test `server/src/controllers/groupAward.controller.test.js`

```
POST /group/operations/awards      chainGate
GET  /group/operations/awards      chainGate
```

New segment `awards` on the `operations` module — **declared in the same commit as the routes**, or the governance guard fails the build.

Same branch-ownership check `createGroupTask` uses: the branch id comes from the body and is attacker-controlled, so it is matched against the group's own branch list, and a `view`-access branch is refused.

- [ ] Steps 1-5 as above, plus the governance guard run
- [ ] Commit

---

### Task 4: The award control on the report

**Files:** modify `client/src/api/ops.js`, `client/src/api/group.js`, `client/src/components/ops/ComplianceReport.jsx`, `client/src/pages/owner/OpsPage.jsx`, `client/src/pages/group/GroupOperations.jsx`, tests

`ComplianceReport` takes two optional new props, `awards` and `onAward`. When `onAward` is absent the component renders exactly as it does today — that is what keeps it safe to share between the two callers.

- Each person row gets an **Award** button, and a marker when they already hold one for this period.
- A short reason box.
- **No "they were notified" copy anywhere** — the whole point is that they were not.

- [ ] Step 1: failing tests — the button appears only when `onAward` is given; a person already awarded shows the marker and no second button; clicking sends `{staffId, reason}`; the report renders unchanged with no `onAward`.
- [ ] Steps 2-4: implement, wire both callers, pass
- [ ] Step 5: `npx vitest run src/components/ops src/pages/owner/__tests__/OpsPage.test.jsx src/pages/group` and `npx vite build`
- [ ] Step 6: commit

---

## Done when

- An award is recorded, survives the person leaving (name snapshotted), and cannot be double-recorded for the same period.
- Nothing about it reaches the employee: no notification type, no push, no staff screen.
- The report renders identically for a caller that passes no `onAward`.
- No new failures against the known pre-existing baseline.
