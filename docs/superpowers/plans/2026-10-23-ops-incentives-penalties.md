# Ops Incentives and Penalties Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Judge every Ops item per person per day, let the COO write penalty/incentive rules on those outcomes (auto or escalated for a decision), land the money in HR pay records, and show it all in a staff-wise report across outlets.

**Architecture:** A nightly close-the-day job materialises a past business date, judges it into append-only `OpsOutcome` rows (pure `judgeDay`), then evaluates `OpsRule`s (pure `evaluateRule`) into `OpsCase`s. Applied cases write `StaffAdjustment` rows (new `penalty` kind; existing `incentive`). Payroll deducts penalties after advance recovery. Chain and outlet UIs read outcomes/cases through new endpoints.

**Tech Stack:** Node ESM + Express + Mongoose (server, `node --test` + mongodb-memory-server), React + Vite + Tailwind (client, vitest + Testing Library), node-cron.

**Spec:** `docs/superpowers/specs/2026-10-23-ops-incentives-penalties-design.md` (approved 2026-10-23). Read it before any task.

## Global Constraints

- Everything behind `Restaurant.flags.opsIncentives` (default `false`). Off ⇒ no judging, no rules, no UI.
- `Restaurant.settings.opsIncentives.judgeFrom` (`'YYYY-MM-DD'`): nothing before it is ever judged. Set when the flag is turned on.
- Judge lag: the job on night N judges business date **N−2**. Catch-up at most **7** unjudged dates back, never before `judgeFrom`.
- Cron: **00:45 Asia/Kolkata**. Business dates via `todayYmd(tz)` from `services/opsRecurrence.service.js`.
- Outcomes: `done | late | missed | sent_back`; plus `unowned: true` rows with `staffId: null` ("no one to charge"). Never charged.
- Role item not done ⇒ every staff with that role at the outlet on that date is `missed`, **except** those marked weekly off / leave / absent in `DailyAttendance`. No attendance record ⇒ on duty.
- Streak = consecutive **occurrences** for that person (skip not-due / off / unowned days). Fires at N then resets.
- Completion % = done ÷ owed; `late` counts done; `missed`, `sent_back` not done; owner-login work excluded.
- An outcome feeds a given rule at most once (waived included). A pending case blocks that rule for that person.
- Case about an outlet manager ⇒ COO only. First decision wins (conditional update). Pending never auto-applies.
- `StaffAdjustment.kind = 'penalty'` is **system-only**: `recordAdjustment` refuses it.
- Payroll: penalties deducted **after** advance recovery, oldest first, whole rows only, never taking net pay below 0; rows that don't fit stay unsettled for the next run.
- "Mark settled" (cash collected) for penalties, like `markIncentivePaid` for incentives.
- No emoji in UI; inline `<svg>` only. Copy is plain English.

## Review Focus

1. **A day nobody opened** — materialise must run before judging; a test must show an unopened day's checklist judged `missed` (Task 4).
2. **Re-running the job for the same date** — must write nothing new (unique indexes + idempotent close) (Task 5).
3. **Role with nobody in it / everybody off** — `unowned`, never charged; report shows "no one to charge" (Tasks 3, 11).
4. **Owner login doing the work** — `doneBy` is the restaurant id, not a Staff id; must not crash or charge (Task 3).
5. **Penalty bigger than pay** — net pay never negative; unsettled row survives to next run (Task 10).

---

## File Structure

Server (`server/src/`):
- `models/OpsOutcome.js` — one row per (restaurant, ymd, itemKey, staffId|null, flagNo).
- `models/OpsRule.js` — rule definition (chain or outlet).
- `models/OpsCase.js` — a rule firing: evidence, amount, status, decision.
- `models/OpsDayClose.js` — which (restaurant, ymd) are judged.
- `services/opsJudge.service.js` — pure `judgeDay`.
- `services/opsJudgeInputs.service.js` — materialise + load items/roster/attendance for a date.
- `services/opsCloseDay.service.js` — `closeDay`, `closePendingDays`, `closeAllRestaurants`.
- `services/opsRules.service.js` — pure `evaluateRule`; `fireRules` (DB).
- `services/opsCases.service.js` — `applyCase`, `decideCase`, `reverseCase`.
- `services/opsPeopleReport.service.js` — staff-wise report + CSV rows.
- `controllers/opsIncentives.controller.js` — outlet endpoints.
- `controllers/groupOpsIncentives.controller.js` — chain endpoints.
- Modify: `models/StaffAdjustment.js`, `services/adjustmentBalance.service.js`, `controllers/staffAdjustment.controller.js`, `services/payrollRun.service.js`, `services/payrollLedger.service.js`, `models/Restaurant.js`, `services/cron.service.js`, `server.js` (start cron), `routes/ops.routes.js`, `routes/group.routes.js`, `config/groupModules.js` (segments), `services/notification.service.js` (types).

Client (`client/src/`):
- `api/opsIncentives.js`, `components/ops/PeopleReport.jsx`, `components/ops/RuleBuilder.jsx`, `components/ops/CaseList.jsx`.
- Modify: `pages/group/GroupOperations.jsx` (tabs People / Rules / Decisions + picker fix), `pages/owner/OpsPage.jsx` (People + Decisions tabs).

---

### Task 1: `penalty` adjustment kind (system-only) + balances + mark settled

**Files:**
- Modify: `server/src/models/StaffAdjustment.js`, `server/src/services/adjustmentBalance.service.js`, `server/src/controllers/staffAdjustment.controller.js`, `server/src/routes/hr.routes.js`
- Test: `server/src/models/staffAdjustment.test.js`, `server/src/services/adjustmentBalance.test.js` (create if absent), `server/src/controllers/staffAdjustmentPenalty.test.js`

**Interfaces:**
- Produces: `ADJUSTMENT_KINDS` includes `'penalty'`; `StaffAdjustment` gains `opsCaseId: ObjectId|null` and `settledAt: Date|null`; `computeBalances(rows)` returns `{ ..., penaltyOwed }` (approved, un-voided, `settledAt == null`, `payRunId == null`); `POST /:restaurantId/hr/adjustments/:id/mark-settled` (owner) sets `settledAt` on a penalty.

- [ ] **Step 1: Failing tests**
  - `computeBalances includes unsettled approved penalties in penaltyOwed` — rows `[{kind:'penalty',amount:50,approval:{status:'approved'}}, {kind:'penalty',amount:20,approval:{status:'approved'},settledAt:new Date()}]` ⇒ `penaltyOwed === 50`.
  - `recordAdjustment refuses kind penalty` — POST `{kind:'penalty', amount:50, paymentMode:'cash', staffId}` ⇒ 400 `{error:/system/i}`.
  - `mark-settled sets settledAt on an approved penalty, 409 on an incentive or already-settled row`.
- [ ] **Step 2:** `cd server && node --test src/services/adjustmentBalance.test.js src/controllers/staffAdjustmentPenalty.test.js` → FAIL.
- [ ] **Step 3:** Implement. `penalty` must not touch `advanceOutstanding` math. Mark-settled is a conditional `findOneAndUpdate({_id, restaurantId, kind:'penalty', settledAt:null, 'voided.isVoided':{$ne:true}})`.
- [ ] **Step 4:** Re-run + `node --test src/models/staffAdjustment.test.js` → PASS (existing tests unchanged).
- [ ] **Step 5:** Commit `feat(hr): system-only penalty adjustment kind, penaltyOwed, mark settled`.

### Task 2: Flag, settings and the four models

**Files:**
- Modify: `server/src/models/Restaurant.js` (`flags.opsIncentives: Boolean=false`; `settings.opsIncentives.judgeFrom: String /^\d{4}-\d{2}-\d{2}$/`)
- Create: `models/OpsOutcome.js`, `models/OpsRule.js`, `models/OpsCase.js`, `models/OpsDayClose.js`
- Test: `server/src/models/opsIncentives.models.test.js`

**Interfaces (Produces):**
- `OpsOutcome { restaurantId, ymd, itemKey, source:'checklist'|'task', label, category, templateId|null, processId|null, staffId|null, staffName, role|null, outcome:'done'|'late'|'missed'|'sent_back', unowned:Boolean, flagNo:Number=0, photoUrls:[String], doneAt|null }` — unique `{restaurantId, ymd, itemKey, staffId, flagNo}`.
- `OpsRule { groupId|null, restaurantId|null, restaurantIds:[ObjectId] (empty = all branches of the group), name, effect:'penalty'|'incentive', amount:Number>0, mode:'auto'|'escalate', condition:{kind:'missed_streak'|'late_streak'|'missed_count'|'done_streak'|'rate_below'|'rate_at_least', n:Number, days:Number, rate:Number}, items:{kind:'any'|'checklist_line'|'task_standard'|'category', processId, lineKey, templateId, category}, roles:[String] (empty = all), isActive:Boolean=true, createdBy:{kind, userId, name} }`. Exactly one of `groupId` / `restaurantId` set.
- `OpsCase { restaurantId, groupId|null, ruleId, ruleName, effect, staffId, staffName, staffRole, proposedAmount, amount|null, evidence:[{outcomeId, ymd, label, outcome}], windowEnd:'YYYY-MM-DD', status:'pending'|'applied'|'waived'|'reversed', cooOnly:Boolean, decision:{by:{kind,userId,name}, at, reason}, adjustmentId|null }` — unique `{ruleId, staffId, windowEnd}`.
- `OpsDayClose { restaurantId, ymd, closedAt, counts:{outcomes, cases} }` — unique `{restaurantId, ymd}`.

- [ ] **Step 1: Failing tests** — create one valid doc of each; a second `OpsOutcome` with the same key ⇒ duplicate-key error; `OpsRule` with both `groupId` and `restaurantId` ⇒ validation error; `amount: 0` ⇒ validation error.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement models + indexes. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(ops): incentives flag and outcome/rule/case/day-close models`.

### Task 3: Pure `judgeDay`

**Files:** Create `server/src/services/opsJudge.service.js`; Test `server/src/services/opsJudge.service.test.js`

**Interfaces:**
- Consumes: item shape from `opsCompliance.service.js` `workItem` (`{source, ymd, key, label, category, assignee, state, doerId, doerName, photoUrls, onTime, flagHistory:[{at}], submittedAt, dueYmd, dueTime, templateId, processId}`) — Task 4 adds `flagHistory`, `submittedAt`.
- Produces: `judgeDay({ ymd, items, roster, attendance, restaurantId }) -> OutcomeInput[]` where `roster = [{staffId, name, role}]` (already filtered to employed-on-ymd, active), `attendance = Map<staffIdString, 'present'|'weekly_off'|'leave'|'absent'>`, `OutcomeInput` = OpsOutcome fields minus `_id`.

- [ ] **Step 1: Failing tests** (one `it` each, exact expectations):
  1. person-assigned checklist line ticked ⇒ one `done` for that person.
  2. person-assigned task submitted after `dueYmd`+`dueTime` ⇒ `late`.
  3. person-assigned item not done ⇒ `missed` with that person's **name from roster** (not blank).
  4. role `manager` item not done, roster has 2 managers + 1 kitchen ⇒ 2 `missed`, none for kitchen.
  5. same, one manager `weekly_off` ⇒ 1 `missed`.
  6. same, both managers off ⇒ one `unowned` row, `staffId: null`, `outcome:'missed'`.
  7. role item done by a staff member ⇒ one `done` for the doer only.
  8. role item done by owner login (`doerId === restaurantId`) ⇒ no row.
  9. item with no role (`assignee.kind==='role'`, `role` undefined) not done ⇒ one `unowned`.
  10. `state:'never_fired'` ⇒ no row.
  11. task flagged twice ⇒ two `sent_back` rows for the submitter, `flagNo` 1 and 2, `ymd` = flag date.
  12. no attendance entry for a manager ⇒ treated as on duty (charged).
- [ ] **Step 2:** `node --test src/services/opsJudge.service.test.js` → FAIL.
- [ ] **Step 3:** Implement `judgeDay` (pure; no imports from models).
- [ ] **Step 4:** PASS. **Step 5:** Commit `feat(ops): judgeDay — per-person outcomes for a business date`.

### Task 4: Judge inputs for a past date

**Files:** Create `server/src/services/opsJudgeInputs.service.js`; Modify `server/src/services/opsCompliance.service.js` (expose `flagHistory`, `submittedAt`, `dueYmd`, `dueTime`, `templateId`, `processId`, `category` on items — additive); Test `server/src/services/opsJudgeInputs.test.js` (mongodb-memory-server)

**Interfaces:**
- Produces: `loadJudgeInputs(restaurantId, ymd) -> Promise<{ items, roster, attendance }>`. Calls `materialiseAll(restaurantId, ymd)` and `materialiseTasks(restaurantId, ymd)` first. Roster = `Staff` active on ymd (not deactivated before; `StaffEmployment` joined ≤ ymd ≤ exited when a record exists). Attendance from `DailyAttendance` for ymd.

- [ ] **Step 1: Failing tests**
  - `a day nobody opened still yields that day's checklist items` — process with 2 daily lines, no OpsRun ⇒ `items.length === 2`, both `state:'pending'`.
  - `a staff member who joined after ymd is not on the roster`.
  - `weekly off from DailyAttendance appears in the attendance map`.
  - `materialising a past date twice creates one run` (idempotent).
- [ ] **Step 2:** FAIL. **Step 3:** Implement; confirm `materialiseAll`/`materialiseTasks` accept a past `ymd` (spec Open item 5) — if either hard-codes today, add a `ymd` parameter, keeping current callers' behaviour. **Step 4:** PASS + existing `opsCompliance` tests PASS.
- [ ] **Step 5:** Commit `feat(ops): load judge inputs for a past business date`.

### Task 5: Close the day (idempotent) + catch-up + cron

**Files:** Create `server/src/services/opsCloseDay.service.js`; Modify `server/src/services/cron.service.js` (`startOpsCloseDayCron`), `server/server.js` (start it); Test `server/src/services/opsCloseDay.test.js`

**Interfaces:**
- Consumes: `loadJudgeInputs`, `judgeDay`, `fireRules` (Task 7 — call through an injectable `{ fireRules }` option so this task tests without it).
- Produces: `closeDay(restaurantId, ymd, { fireRules } = {}) -> {outcomes, cases, skipped?}`; `datesToClose(restaurant, now) -> string[]` (lag 2, cap 7, ≥ `judgeFrom`, minus already-closed); `closeAllRestaurants(now)` (all `flags.opsIncentives`); `startOpsCloseDayCron()` at `'45 0 * * *'` Asia/Kolkata.

- [ ] **Step 1: Failing tests**
  - `closeDay writes outcomes and an OpsDayClose`.
  - `closeDay twice for the same date writes nothing new` (counts equal, no throw).
  - `datesToClose on 2026-10-25 with judgeFrom 2026-10-20 and nothing closed returns 2026-10-20..2026-10-23`.
  - `datesToClose never returns more than 7 dates`.
  - `datesToClose skips a store without flags.opsIncentives` (via `closeAllRestaurants`).
- [ ] **Step 2:** FAIL. **Step 3:** Implement (outcome insert via `insertMany(..., {ordered:false})` swallowing duplicate-key; `OpsDayClose` upsert last). **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(ops): nightly close-the-day job`.

### Task 6: Pure `evaluateRule`

**Files:** Create `server/src/services/opsRules.service.js` (pure part); Test `server/src/services/opsRules.eval.test.js`

**Interfaces:**
- Produces: `evaluateRule({ rule, outcomes, usedOutcomeIds:Set<string>, pendingStaffIds:Set<string>, asOfYmd }) -> Firing[]`, `Firing = { staffId, staffName, staffRole, restaurantId, evidence:[outcome], windowEnd }`. `outcomes` = that outlet's non-unowned rows within the look-back (≤ 60 days), pre-filtered to the rule's items/roles.

- [ ] **Step 1: Failing tests**
  1. `missed_streak n=3` fires on the 3rd consecutive occurrence; not on days 4–5; fires again on day 6.
  2. a not-due day between misses does not break the streak (occurrences, not calendar days).
  3. `done → missed → missed → missed` fires once with exactly the 3 missed outcomes as evidence.
  4. outcomes already in `usedOutcomeIds` (e.g. a waived case) never re-fire.
  5. a person in `pendingStaffIds` gets no firing.
  6. `missed_count n=2 days=7` fires once per non-overlapping 7-day window.
  7. `rate_below 50 days=7`: 2 done (one `late`) of 5 owed = 40% ⇒ fires; `late` counts as done.
  8. `done_streak n=5` ⇒ incentive firing on the 5th on-time done.
  9. rule with `roles:['kitchen']` ignores manager outcomes.
- [ ] **Step 2:** FAIL. **Step 3:** Implement (group outcomes per staff per item key for streaks; per staff for counts/rates). **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(ops): evaluateRule — streaks, counts and rates`.

### Task 7: Fire rules into cases; apply / decide / reverse

**Files:** Modify `server/src/services/opsRules.service.js` (`fireRules`); Create `server/src/services/opsCases.service.js`; Modify `server/src/services/notification.service.js` (type `ops_case_pending` → owner, manager); Test `server/src/services/opsCases.test.js`

**Interfaces:**
- Produces: `fireRules(restaurantId, asOfYmd) -> {created}` (loads active rules covering the outlet — outlet rules + group rules whose `restaurantIds` is empty or contains it); `applyCase(caseId, {amount, actor, reason}) -> OpsCase` (writes `StaffAdjustment` `{kind: effect, amount, approval:{status:'approved', by, byName, at}, paymentMode:'cash', note, opsCaseId}`); `decideCase(caseId, {action:'apply'|'waive', amount?, reason, actor, actorIsManagerOf?:staffId}) -> OpsCase` (conditional on `status:'pending'`; 409 if already decided; 403 if `cooOnly` and actor is outlet-side); `reverseCase(caseId, {actor, reason})` (applied only; refuses when the adjustment has `payRunId` or `settledAt`; voids the adjustment).

- [ ] **Step 1: Failing tests**
  - `auto rule: firing creates an applied case and an approved penalty adjustment`.
  - `escalate rule: firing creates a pending case and an ops_case_pending notification`.
  - `fireRules twice on the same date creates no second case` (unique `{ruleId, staffId, windowEnd}`).
  - `case about a manager is cooOnly; outlet manager decide ⇒ 403`.
  - `two decisions race: second gets 409`.
  - `apply with a changed amount stores amount and proposedAmount separately`.
  - `waive records the reason and its outcomes stay used`.
  - `reverse refuses once the penalty is in a pay run`.
  - `chain rule and outlet rule matching the same outcomes both fire` (independent).
- [ ] **Step 2:** FAIL. **Step 3:** Implement; wire `fireRules` into `closeDay` default. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(ops): rule firings become cases; apply, decide, reverse`.

### Task 8: Endpoints (outlet + chain) and permissions

**Files:** Create `controllers/opsIncentives.controller.js`, `controllers/groupOpsIncentives.controller.js`; Modify `routes/ops.routes.js`, `routes/group.routes.js`, `config/groupModules.js` (add segments `rules`, `cases`, `people` to `operations`); Test `controllers/opsIncentives.routes.test.js`

**Interfaces (Produces):**
- Outlet (all behind existing ops gate + `requireOpsIncentivesFlag` → 404 when off): `GET /:rid/ops/cases?status=`, `POST /:rid/ops/cases/:caseId/decide` (owner/manager), `POST /:rid/ops/cases/:caseId/reverse` (owner), `GET|POST /:rid/ops/rules`, `PATCH /:rid/ops/rules/:ruleId` (owner), `GET /:rid/ops/people?from&to&staffId&outcome`, `GET /:rid/ops/people.csv`.
- Chain (`chainGate`): `GET|POST /group/operations/rules`, `PATCH /group/operations/rules/:ruleId`, `GET /group/operations/cases`, `POST /group/operations/cases/:caseId/decide`, `POST /group/operations/cases/:caseId/reverse`, `GET /group/operations/people`, `GET /group/operations/people.csv`. Writes need full `operations`; reads accept segments.

- [ ] **Step 1: Failing tests** — flag off ⇒ 404; manager cannot create rules (403); COO preset can create a chain rule; cross-tenant `caseId` ⇒ 404; chain decide on a branch outside the group ⇒ 404; `people.csv` returns `text/csv` with a header row.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS + `node --test src/routes/ops.routes.test.js src/routes/groupRoutesObjectIdGuard.test.js` PASS.
- [ ] **Step 5:** Commit `feat(ops): incentives endpoints for outlets and the chain`.

### Task 9: People report service

**Files:** Create `server/src/services/opsPeopleReport.service.js`; Test `server/src/services/opsPeopleReport.test.js`

**Interfaces:**
- Produces: `buildPeopleReport({ outcomes, cases, adjustments }) -> { people:[{staffId, name, role, restaurantId, done, late, missed, sentBack, owed, rate, penalties, incentives, unsettled, items:[{ymd, label, outcome, doneAt, photoUrls, caseIds}]}], noOneToCharge:[{ymd, label, role, restaurantId}] }`; `peopleCsvRows(report) -> string[][]` (header: `Date,Branch,Person,Role,Item,Outcome,Done at,Penalty ₹,Incentive ₹`).

- [ ] **Step 1: Failing tests** — rate uses late-as-done; unowned rows land in `noOneToCharge` only; `unsettled` = applied, unsettled penalty ₹; people sorted worst rate first; CSV escapes a comma in an item label.
- [ ] **Step 2–4:** FAIL → implement → PASS. Wire into Task 8 `people` endpoints.
- [ ] **Step 5:** Commit `feat(ops): staff-wise people report and CSV`.

### Task 10: Payroll deducts penalties

**Files:** Modify `server/src/services/payrollRun.service.js` (line assembly ~275–330), `server/src/services/payrollLedger.service.js` (stamp settled penalties); Test `server/src/services/payrollPenalty.test.js`

**Interfaces:**
- Produces: `penaltiesThatFit(rows, availablePaise) -> { ids, totalPaise }` (approved, un-voided, unsettled, no `payRunId`; oldest `occurredAt` first; whole rows while they fit). Line gains `penaltyDeducted` and `penaltyAdjustmentIds`; `netPay` reduced by it; ledger stamps `payRunId` + `settledAt` on those rows at approval.

- [ ] **Step 1: Failing tests**
  - `penalty deducted after advance recovery`: gross 1000, advance 300, penalty 100 ⇒ net 600.
  - `penalty larger than what is left is not taken`: gross 1000, advance 950, penalties [100] ⇒ net 50, penalty unsettled.
  - `two penalties, only the older fits` ⇒ older settled, newer left.
  - `net pay never below zero`.
  - `approving the run stamps exactly the deducted penalties` (replay-safe like incentives).
- [ ] **Step 2–4:** FAIL → implement → PASS + existing payroll tests PASS (`node --test src/services/payroll*.test.js`).
- [ ] **Step 5:** Commit `feat(payroll): deduct Ops penalties after advance recovery`.

### Task 11: Client — People report (chain + outlet)

**Files:** Create `client/src/api/opsIncentives.js`, `client/src/components/ops/PeopleReport.jsx`; Modify `client/src/pages/group/GroupOperations.jsx` (tab "People"), `client/src/pages/owner/OpsPage.jsx` (tab "People", flag-gated); Test `client/src/components/ops/__tests__/PeopleReport.test.jsx`

**Interfaces:** Consumes Task 8 `people` endpoints and Task 9 shape.

- [ ] **Step 1: Failing tests** — renders people worst-first with done/late/missed/sent back and ₹; expanding a person lists items by date with outcome labels "Done", "Late", "Missed", "Sent back"; "No one to charge" section lists unowned items; "Download CSV" links to `people.csv` with the current filters.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(ops): People report in chain console and outlet Ops`.

### Task 12: Client — Rule builder + Decisions

**Files:** Create `client/src/components/ops/RuleBuilder.jsx`, `client/src/components/ops/CaseList.jsx`; Modify `GroupOperations.jsx` (tabs "Rules", "Decisions"), `OpsPage.jsx` (tab "Decisions" for owner/manager); Test `client/src/components/ops/__tests__/RuleBuilder.test.jsx`, `CaseList.test.jsx`

- [ ] **Step 1: Failing tests**
  - RuleBuilder: choosing "Not done N days in a row" shows an N field; saving posts `{condition:{kind:'missed_streak', n:3}, effect:'penalty', amount:50, mode:'escalate', items:{kind:'any'}, roles:[]}`; amount 0 blocks save with an inline error.
  - Rule list shows a one-line plain summary: "Not done 3 days in a row → ₹50 penalty · goes to manager and COO".
  - CaseList: pending case shows evidence dates and Apply / Waive; Waive requires a reason; Apply allows editing the amount; a decided case shows "Applied by <name> · ₹<amount>" and no buttons; a 409 shows "Already decided by someone else" and refreshes.
  - CaseList: a pending case older than 7 days is marked "Waiting 8 days" in amber.
  - The chain "Decisions" tab shows a count badge of pending cases (the COO's alert — the notification service is per outlet; outlet managers get `ops_case_pending` notifications from Task 7).
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(ops): rule builder and decisions inbox`.

### Task 13: Picker UX fix in the chain "New task" form

**Files:** Modify `client/src/pages/group/GroupOperations.jsx` (Composer); Test `client/src/pages/group/__tests__/groupOperationsComposer.test.jsx`

- [ ] **Step 1: Failing tests** — with one branch chosen, "Who?" starts on "Choose a person or role" (empty value) and lists the **People** group before **Roles**; submitting without a choice shows "Choose who this is for."; with "All outlets" a hint reads "To name a person, choose one branch."
- [ ] **Step 2–4:** FAIL → implement → PASS (existing `GroupOperations` tests still PASS).
- [ ] **Step 5:** Commit `fix(chain): make naming a person obvious when assigning an Ops task`.

### Task 14: Rollout tooling + docs

**Files:** Create `server/src/scripts/set-ops-incentives.js` (`<store substring|_id> on|off [--judge-from YYYY-MM-DD] [--apply]`, dry-run default, sets flag + `judgeFrom` = today when turning on); Modify `CLAUDE.md` (Ops incentives section: lag, catch-up, outcomes, system-only penalty, payroll order); Test `server/src/scripts/setOpsIncentives.test.js`

- [ ] **Step 1: Failing test** — dry run writes nothing; `--apply on` sets `flags.opsIncentives` and `judgeFrom` to today IST when absent and keeps an existing `judgeFrom`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `chore(ops): rollout script and CLAUDE.md notes for incentives`.
