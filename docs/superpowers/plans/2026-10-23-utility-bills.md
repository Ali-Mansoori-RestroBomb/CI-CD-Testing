# Utility Bills Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Recurring outlet bills (rent, electricity, …) on a calendar, with reminders and a dashboard popup for owner/manager/chain COO, where Mark paid auto-records one Expense.

**Architecture:** Two new collections — `UtilityBill` (the recurring template) and `BillOccurrence` (one per bill per period, created lazily and idempotently) — plus a de-dup log for reminders. A pure schedule module decides due dates, states and reminder slots; a pay service claims an occurrence with a conditional update and creates the Expense through a helper extracted from today's `createExpense`, so approval / drawer / cash-position behaviour is unchanged. Outlet routes live under `/:restaurantId/bills/*` (own #28 module), chain routes under `/group/bills/*` (own chain module); a 15-minute cron sends reminders via the existing Notification + web push, and new chain-member push subscriptions reach the COO.

**Tech Stack:** Node ESM, Express, Mongoose, node-cron, web-push; `node --test` + mongodb-memory-server; React + Vite + Tailwind + Zustand, vitest.

**Spec:** `docs/superpowers/specs/2026-10-23-utility-bills-design.md`

## Global Constraints

- Flag `Restaurant.flags.utilityBills`, `Boolean`, default `false`. Not plan-gated. A request to an outlet bills route with the flag off → **404** `{ error: 'Not found' }`, and the outlet-match check runs before it (same order as `requireHrFlag` in `server/src/routes/hr.routes.js`).
- Bill `kind` enum exactly: `rent | electricity | water | gas | internet | phone | maintenance | other`.
- `cycle` enum exactly: `monthly | quarterly | yearly` (default `monthly`). `dueDay` integer 1–31; a shorter month uses its last day.
- Occurrence `status` enum exactly: `open | paid | skipped`. Displayed state (computed): `paid | skipped | overdue | due_soon | upcoming`; `due_soon` = due date within the next 3 days inclusive of today.
- Reminder slots: `before_3d` (due − 3 days), `due_day`, `overdue:<YYYY-MM-DD>` (each day after due) — each sent at/after **09:00** outlet-local, never before.
- Outlet mark-paid modes: `cash | upi | card | bank` (cash takes `cashSource: drawer | reserve`). **`credit` is refused (400).** Chain mark-paid modes: `upi | card | bank` only; **`cash` refused (400)**.
- Expense approval: outlet path = today's rule unchanged (owner approved; non-owner ≥ `settings.expenses.approvalThreshold`, default 2000, pending). Chain path: member holding `bills:manage` (or a chain owner) → **approved**, `recordedBy.role = 'chain'`; member with only `bills` → threshold rule.
- Default expense category by kind: `rent` → global category named `Rent`; every other kind → `Utilities`.
- Dates: calendar dates in the outlet's timezone (`settings.timezone`, default `'Asia/Kolkata'`), as `YYYY-MM-DD` strings. Period key `YYYY-MM`.
- UI: no emoji; inline SVG icons only. Mobile-first.
- Tests on server: `cd server && node --test --test-concurrency=1 --test-force-exit --test-timeout=120000 <files>` (macOS has no `timeout`). Client: `cd client && npx vitest run <files>`.
- Never `git stash`; stage files explicitly. Commit per task.

## Review Focus

1. **Two people tap Mark paid at once / double tap** → exactly one Expense, the loser gets 409 naming who paid. (Task 5 test `concurrent markPaid creates one expense`.)
2. **Expense creation fails after the claim** (e.g. category archived/invalid) → occurrence back to `open`, no orphan `paid` without `expenseId`. (Task 5 test `rolls back claim when expense creation throws`.)
3. **dueDay 31 in February / 30-day months, and the 3-days-before slot crossing a month boundary** (due 1 Nov → before_3d on 29 Oct) → correct dates, reminder fires in the previous month. (Task 2 tests.)
4. **Cron runs twice in the same slot or on two workers** → one push per slot per recipient. (Task 9 test `second sweep in same slot sends nothing`.)
5. **Expense rejected from the CHAIN approvals screen** (not the outlet reject route) → bill reopens too. (Task 5 test `chain reject reopens occurrence`.)

---

### Task 1: Models, flag, notification types

**Files:**
- Create: `server/src/models/UtilityBill.js`, `server/src/models/BillOccurrence.js`, `server/src/models/BillReminderLog.js`
- Modify: `server/src/models/Restaurant.js` (flags block near `staffApp: { type: Boolean, default: false }`), `server/src/models/Expense.js`, `server/src/models/Notification.js`, `server/src/services/notification.service.js`, `server/src/config/db.js` (index build list, non-fatal like other new models)
- Test: `server/src/models/utilityBills.models.test.js`

**Interfaces:**
- Produces:
  - `UtilityBill { restaurantId, name (≤80, required), kind, cycle, startMonth (1–12, required unless monthly), dueDay, usualAmount (Number|null, >0), expenseCategoryId (ObjectId, required), paidTo, accountRef, archived (default false), createdBy {userId,name,role}, updatedBy }`, index `{ restaurantId: 1, archived: 1 }`.
  - `BillOccurrence { restaurantId, billId, periodKey 'YYYY-MM', dueDate 'YYYY-MM-DD', amount (Number|null), editedDueDate (Bool), editedAmount (Bool), status, paid { at, byName, byRole, amount, mode, cashSource, expenseId, via: 'outlet'|'chain' }, skipped { at, byName }, history [{ at, byName, action, from, to }] }`; **unique** index `{ billId: 1, periodKey: 1 }`; index `{ restaurantId: 1, status: 1, dueDate: 1 }`.
  - `BillReminderLog { occurrenceId, recipientKey (String), slot (String) }` unique `{ occurrenceId, recipientKey, slot }`, TTL 60 days on `createdAt`.
  - `Expense.billOccurrenceId` ObjectId default null, sparse index.
  - Notification types `bill_due`, `bill_overdue`; `refType` enum gains `'bill'`; `PUSH_ROLES.bill_due = PUSH_ROLES.bill_overdue = ['owner','manager']`; `AUDIENCE_ROLES` same for both.

- [ ] **Step 1: Write failing tests** — `utilityBills.models.test.js`: (a) `UtilityBill` rejects kind `'tax'` and dueDay 0/32; (b) second `BillOccurrence` with same `{billId, periodKey}` throws code 11000; (c) `BillReminderLog` duplicate throws 11000; (d) `new Restaurant({...}).flags.utilityBills === false`; (e) `Notification.create({type:'bill_due', refType:'bill', ...})` succeeds.
- [ ] **Step 2: Run** `node --test ... src/models/utilityBills.models.test.js` — Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the three models and the edits above. Leave a comment on `audienceRoles` reasoning only if extending an existing comment block.
- [ ] **Step 4: Run** the test plus `src/models/Notification.test.js src/services/notificationAudience.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(bills): models, flag, notification types`.

### Task 2: Pure schedule module

**Files:**
- Create: `server/src/services/bills/billSchedule.js`
- Test: `server/src/services/bills/billSchedule.test.js`

**Interfaces:**
- Produces (all pure, no I/O):
  - `fallsInPeriod(bill, periodKey) -> boolean` (monthly always; quarterly when `(month − startMonth) mod 3 === 0`; yearly when month === startMonth)
  - `dueDateFor(dueDay, periodKey) -> 'YYYY-MM-DD'` (clamped to month length)
  - `periodsAround(todayYmd) -> [currentKey, nextKey]`
  - `addDaysYmd(ymd, n) -> ymd`
  - `displayState(occ, todayYmd) -> 'paid'|'skipped'|'overdue'|'due_soon'|'upcoming'`
  - `reminderSlot(dueYmd, todayYmd, localHHmm) -> null | 'before_3d' | 'due_day' | 'overdue:<todayYmd>'` (null before '09:00')
  - `localNow(timeZone, now) -> { ymd, hhmm }`

- [ ] **Step 1: Write failing tests** with these exact cases:
  - `dueDateFor(31,'2026-02') === '2026-02-28'`, `dueDateFor(31,'2028-02') === '2028-02-29'`, `dueDateFor(31,'2026-04') === '2026-04-30'`, `dueDateFor(5,'2026-10') === '2026-10-05'`.
  - quarterly startMonth 1: falls in `2026-01, 2026-04, 2026-07, 2026-10`, not `2026-02`; yearly startMonth 3: only `-03`.
  - `periodsAround('2026-12-15')` → `['2026-12','2027-01']`.
  - `displayState({status:'open',dueDate:'2026-10-26'}, '2026-10-23') === 'due_soon'`; due `'2026-10-27'` → `'upcoming'`; due `'2026-10-22'` → `'overdue'`; due today → `'due_soon'`; `status:'paid'` with past due → `'paid'`.
  - `reminderSlot('2026-11-01','2026-10-29','09:00') === 'before_3d'`; same at `'08:59'` → `null`; `reminderSlot('2026-11-01','2026-11-01','10:00') === 'due_day'`; `reminderSlot('2026-11-01','2026-11-03','09:15') === 'overdue:2026-11-03'`; `reminderSlot('2026-11-01','2026-10-30','12:00') === null`.
  - `localNow('Asia/Kolkata', new Date('2026-10-23T03:31:00Z'))` → `{ ymd:'2026-10-23', hhmm:'09:01' }`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** with `Intl.DateTimeFormat` (`en-CA` for ymd, `hourCycle:'h23'` for hhmm); date arithmetic on UTC midnights of the ymd.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(bills): pure schedule rules`.

### Task 3: Occurrence materialisation and template edits

**Files:**
- Create: `server/src/services/bills/billOccurrence.service.js`
- Test: `server/src/services/bills/billOccurrence.test.js`

**Interfaces:**
- Consumes: Task 1 models, Task 2 `fallsInPeriod`, `dueDateFor`, `periodsAround`, `localNow`.
- Produces:
  - `ensureOccurrences(restaurantId, todayYmd) -> Promise<number>` — for every non-archived bill, upsert (`$setOnInsert`) an occurrence for each of the two periods it falls in; returns inserted count. Duplicate-key races are swallowed.
  - `applyTemplateChange(bill) -> Promise<void>` — for that bill's `open` occurrences: set `dueDate` where `editedDueDate` false, `amount` where `editedAmount` false.
  - `editOccurrence(occId, restaurantId, { amount?, dueDate? }, actor) -> Promise<occ>` — only `open`; sets the `edited*` flag; `dueDate` must stay inside its `periodKey` month (400 otherwise); appends `history`.
  - `listCalendar(restaurantIds[], fromPeriod, toPeriod, todayYmd) -> Promise<[{...occ, billName, kind, paidTo, accountRef, restaurantId, state}]>` sorted by `dueDate`, with the linked Expense's current `amount`/`paymentMode` read through for paid rows (spec: show live expense figures).
  - `attentionList(restaurantIds[], todayYmd) -> rows with state in {'overdue','due_soon'}`, overdue first then by dueDate.

- [ ] **Step 1: Write failing tests**: `ensureOccurrences` twice → second returns 0, total rows 2 for a monthly bill; archived bill → 0; quarterly bill in a non-matching pair → only matching period; `applyTemplateChange` updates unedited open occ but not one with `editedAmount: true` nor a `paid` one; `editOccurrence` with dueDate in another month → throws `{status:400}`; on `paid` → `{status:409}`; `listCalendar` paid row shows expense's current amount after the Expense was edited from 4200 to 4300; `attentionList` order overdue before due_soon.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Errors thrown as `Object.assign(new Error(msg), { status })`, matching how sibling services surface HTTP errors.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(bills): occurrences, template edits, calendar reads`.

### Task 4: Extract shared expense creation

**Files:**
- Modify: `server/src/controllers/expenses.controller.js` (`createExpense`, ~L60–300)
- Create: `server/src/services/expenseCreate.service.js`
- Test: `server/src/services/expenseCreate.test.js`; existing `src/models/expense.test.js`, `src/controllers/expenses*.test.js` must stay green

**Interfaces:**
- Produces: `createExpenseRecord({ restaurantId, actor: { id, name, role }, body, approvalOverride = null }) -> Promise<ExpenseDoc>` — everything `createExpense` does after it has resolved `restaurantId` (validation, credit handling, approval rule, `Expense.create`, advances, `markAutoSatisfied`, inventory). Validation failures throw `{ status: 400, message }`. `approvalOverride: 'approved'` forces an approved row with `approval.by = actor.id`, `byName = actor.name`. `body.billOccurrenceId` is copied onto the doc **only** when passed by a server caller (the controller strips it from `req.body`).
- `createExpense` becomes: resolve restaurantId → `createExpenseRecord({ ..., body: {...req.body, billOccurrenceId: undefined} })` → same response shape and status codes as today.

- [ ] **Step 1: Write failing tests**: owner actor → `approved`; manager actor amount 2500 → `pending`; manager amount 1500 → `approved`; `approvalOverride:'approved'` with role `'chain'` amount 9000 → `approved`, `recordedBy.role === 'chain'`; invalid paymentMode → rejects with status 400; `billOccurrenceId` persisted.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Move the body** out of the controller without changing behaviour; keep comments with the code they describe.
- [ ] **Step 4: Run** new test + every existing `expense*` test under `src/` (`ls src/**/*expense*.test.js`) — PASS, unchanged counts.
- [ ] **Step 5: Commit** `refactor(expenses): extract createExpenseRecord for server callers`.

### Task 5: Pay, unpay, skip, and the reopen hook

**Files:**
- Create: `server/src/services/bills/billPay.service.js`
- Modify: `server/src/controllers/expenses.controller.js` (`voidExpense` after a successful void; `decide` after a successful `rejected`), `server/src/controllers/groupFinance.controller.js` (`actGroupApproval` after reject)
- Test: `server/src/services/bills/billPay.test.js`

**Interfaces:**
- Consumes: `createExpenseRecord` (Task 4), `resolveByRef` from `notification.service.js`.
- Produces:
  - `markPaid({ occId, restaurantId, actor:{id,name,role}, via:'outlet'|'chain', canManage:boolean, input:{ amount, paidOn ymd, mode, cashSource?, receiptUrl?, note? }, todayYmd, io }) -> Promise<{ occurrence, expense }>`
    - validate: amount >0 ≤ 10,000,000; `paidOn` ≤ `todayYmd`; mode in outlet/chain list (Global Constraints); 400 otherwise.
    - claim: `findOneAndUpdate({_id, restaurantId, status:'open'}, {$set:{status:'paid', paid:{…, expenseId:null}}})`; null → 409 `Already marked paid by <paid.byName>` (or `This bill was skipped`).
    - create Expense: `type:'expense'`, category = bill.expenseCategoryId, `paidTo`, `occurredAt` = paidOn at 12:00 IST, `notes` = `"<bill name> — <Mon YYYY> (bill reminder)"` + user note, `billOccurrenceId`. `approvalOverride: via==='chain' && canManage ? 'approved' : null`; `actor.role` = `'chain'` when via chain.
    - on throw: revert to `open` (`$unset paid`) with filter `{_id, status:'paid', 'paid.expenseId': null}` and rethrow.
    - success: set `paid.expenseId`; `resolveByRef` for `bill_due` and `bill_overdue` with refId occId.
  - `markUnpaid({ occId, restaurantId, actor }) -> occ` — void the linked Expense via the same void helper `voidExpense` uses (extract if needed: `voidExpenseRecord(restaurantId, expenseId, actor, reason)`), then reopen. Reason `'Bill marked unpaid'`.
  - `skipOccurrence({ occId, restaurantId, actor }) -> occ` — `open` → `skipped`; resolves notifications.
  - `reopenForExpense(expenseId) -> Promise<void>` — if an occurrence has `paid.expenseId === expenseId`, set it `open`, `$unset paid`, push history `{action:'reopened'}`. Called from void, outlet reject, chain reject. Never throws into the caller (log and continue).

- [ ] **Step 1: Write failing tests**:
  - `concurrent markPaid creates one expense` — `Promise.allSettled` two calls → one fulfilled, one rejected status 409; `Expense.countDocuments({billOccurrenceId})===1`.
  - `rolls back claim when expense creation throws` — archived/missing category id → rejects; occurrence `status==='open'`, no `paid`.
  - outlet `credit` → 400; chain `cash` → 400; future `paidOn` → 400.
  - manager amount 4200 → expense `pending`, occurrence `paid`.
  - chain + canManage amount 9000 → expense `approved`, `recordedBy.role==='chain'`; chain without manage amount 9000 → `pending`.
  - cash drawer payment → expense `paymentMode:'cash', cashSource:'drawer'`.
  - `markUnpaid` → expense `voided.isVoided===true`, occurrence `open`.
  - `void reopens occurrence` via `voidExpense` controller; `outlet reject reopens occurrence` via `rejectExpense`; `chain reject reopens occurrence` via `actGroupApproval`.
  - editing the expense back to `pending` (`editExpense` as a manager) leaves occurrence `paid`.
  - open `bill_due` notification is `resolved` after markPaid.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** + the three one-line hook calls.
- [ ] **Step 4: Run** this test + existing expense and groupFinance tests — PASS.
- [ ] **Step 5: Commit** `feat(bills): mark paid / unpaid / skip with exactly-once expense`.

### Task 6: Outlet routes, controller, #28 module, flag gate

**Files:**
- Create: `server/src/routes/bills.routes.js`, `server/src/controllers/bills.controller.js`
- Modify: `server/src/app.js` (mount beside other `/restaurants` routers), `server/src/config/modules.js` (new module), `server/src/middleware/auth.middleware.js` (new guard)
- Test: `server/src/controllers/bills.routes.test.js`

**Interfaces:**
- Produces routes (all `/api/v1/restaurants/:restaurantId/bills...`, each: guard → `requireOutletMatch` (from `routes/ops.routes.js`) → `requireBillsFlag`):
  - `GET /bills?from=YYYY-MM&to=YYYY-MM` (default current+next) → `{ occurrences, bills, todayYmd }`; runs `ensureOccurrences` first. Guard: `requireBillsAccess`.
  - `GET /bills/attention` → `{ rows }`. `requireBillsAccess`.
  - `POST /bills/templates`, `PATCH /bills/templates/:id`, `POST /bills/templates/:id/archive` → `requireRestaurantOwner`. PATCH calls `applyTemplateChange`.
  - `PATCH /bills/occurrences/:id` (amount/dueDate) → `requireBillsAccess`.
  - `POST /bills/occurrences/:id/pay` → `requireBillsAccess`, `via:'outlet'`, `canManage:false`.
  - `POST /bills/occurrences/:id/unpay`, `POST /bills/occurrences/:id/skip` → `requireRestaurantOwner`.
  - `requireBillsAccess = [authenticate, requireRestaurantRole('owner','manager'), enforceModulePermissions]` exported from auth.middleware.js (custom role passes to the allow-list, per existing `requireRestaurantRole`).
  - `requireBillsFlag` exported from `bills.routes.js`, 404 shape identical to `requireHrFlag`.
  - modules.js: `{ key:'bills', label:'Bills & reminders', hint:'Rent, electricity and other recurring bills', segments:[{ key:'bills', label:'Bills' }], actions:[] }` (single segment — see the hr module comment).
  - Template create: default `expenseCategoryId` by kind (Global Constraints) when not supplied; supplied id must be an `ExpenseCategory` that is global or this outlet's, `kind:'expense'`, not archived (400 otherwise).

- [ ] **Step 1: Write failing tests**: flag off → 404 for owner; other outlet's owner → 403 (not 404) with flag on there; manager GET 200, manager POST template 403, manager pay 200; cashier → 403; custom role with `bills` tick → GET 200 and pay 200, unpay 403; custom role without tick → 403; template create with no category for kind `rent` stores the global `Rent` id; `GET /bills` creates occurrences once (call twice, count stable); the route-coverage test (`src/config/routeCoverage.test.js`) still passes.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** `todayYmd` from `localNow(restaurant.settings?.timezone || 'Asia/Kolkata')`.
- [ ] **Step 4: Run** this test + `src/config/*.test.js` — PASS.
- [ ] **Step 5: Commit** `feat(bills): outlet routes behind flags.utilityBills`.

### Task 7: Chain console routes and permissions

**Files:**
- Create: `server/src/controllers/groupBills.controller.js`
- Modify: `server/src/routes/group.routes.js`, `server/src/config/groupModules.js`, `server/src/config/groupRoles.js` (COO + CEO presets)
- Test: `server/src/controllers/groupBills.test.js`

**Interfaces:**
- Consumes: Tasks 3 & 5 services.
- Produces (all `...chainGate`):
  - `GET /group/bills?from&to&rid?` → occurrences across `group.branches` whose restaurant has `flags.utilityBills` (and `rid` filter), each row with `restaurantId`, `branchName`.
  - `GET /group/bills/attention` → same rows as outlet attention, across branches.
  - `POST /group/bills/:rid/occurrences/:id/pay` — branch link must exist and `access === 'full'` (copy the checks from `actGroupApproval`), flag on (404 otherwise); `via:'chain'`, `canManage` = `isChainOwner(req.user)` OR the member's ticks allow `POST /group/bills/<rid>/templates` per `canAccessGroupPath` (the helper `enforceGroupPermissions` uses) — never re-parse ticks by hand.
  - `PATCH /group/bills/:rid/occurrences/:id`, `POST /group/bills/:rid/templates`, `PATCH /group/bills/:rid/templates/:tid`, `POST /group/bills/:rid/templates/:tid/archive`, `POST /group/bills/:rid/occurrences/:id/skip`, `POST /group/bills/:rid/occurrences/:id/unpay`.
  - groupModules.js: `{ key:'bills', label:'Bills', hint:'Rent, electricity and other recurring bills across branches', segments:[{key:'bills',label:'Bills calendar'}], actions:[{ key:'manage', label:'Add or change bills, skip a month, undo a payment', match:[ ['POST', /^\/group\/bills\/[^/]+\/templates(\/[^/]+\/archive)?$/], ['PATCH', /^\/group\/bills\/[^/]+\/templates\/[^/]+$/], ['POST', /^\/group\/bills\/[^/]+\/occurrences\/[^/]+\/(skip|unpay)$/] ] }] }`. Verify segment parsing against `groupFeatureForPath` (segment = path part after `/group/`).
  - Presets: `coo.permissions` += `'bills','bills:manage'`; `coo.branchPermissions` += `'bills'`; `ceo.permissions` += `'bills','bills:manage'`.
  - Each write records a chain audit row via `record(req, { action: 'bills.<verb>', … })`.

- [ ] **Step 1: Write failing tests**: member with `bills` only → GET 200, template POST 403, pay 200 with expense pending (amount 9000); member with `bills`+`bills:manage` → pay → approved, `recordedBy.role==='chain'`; pay with `mode:'cash'` → 400; branch not in group → 403; view-only branch → 403; branch with flag off excluded from GET and pay → 404; member without `bills` → 403; chain owner → everything 200; governance tests in `src/config/groupModules*.test.js` and `opsAssignPermission.test.js` still pass; preset test asserts COO has `bills` and `bills:manage`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** this + `src/config/group*.test.js` + `src/routes/groupRoutesObjectIdGuard.test.js` — PASS.
- [ ] **Step 5: Commit** `feat(bills): chain console bills with auto-approved head-office payments`.

### Task 8: Chain-member web push

**Files:**
- Create: `server/src/models/GroupMemberPushSubscription.js`
- Modify: `server/src/services/push.service.js`, `server/src/routes/group.routes.js`, `server/src/controllers/groupTeam.controller.js` (deactivate path), `server/src/config/groupModules.js` only if the new `/group/me/push*` paths need mapping (follow how `/group/me` is treated)
- Test: `server/src/services/groupMemberPush.test.js`

**Interfaces:**
- Produces:
  - Model `{ groupId, memberId (GroupMember _id; for a chain owner token use its groupMemberId), subscription{endpoint,keys}, pushFailure }`, unique `{ 'subscription.endpoint': 1, memberId: 1 }`.
  - `saveGroupMemberPushSubscription(groupId, memberId, subscription)`, `sendPushToGroupMember(memberId, { title, body, url, tag })` (same failure handling as `sendPushToStaffUser`), `removeGroupMemberPushSubscriptions(memberId)`.
  - Routes `POST /group/me/push-subscribe`, `POST /group/me/push-unsubscribe` (`...chainGate`), body `{ subscription }`.
  - Deactivating a member removes their subscriptions.

- [ ] **Step 1: Write failing tests**: subscribe twice same endpoint → one row; send with push unconfigured → no throw; deactivate removes rows; a member of group A cannot subscribe with a body naming group B (memberId/groupId come from the token only).
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** + `src/controllers/groupTeam*.test.js` — PASS.
- [ ] **Step 5: Commit** `feat(push): web push for chain members`.

### Task 9: Reminder cron

**Files:**
- Create: `server/src/services/bills/billReminder.service.js`
- Modify: `server/src/services/cron.service.js` (`startBillReminderCron`), `server/server.js` (import + start beside `startOpsReminderCron()` on the cron worker)
- Test: `server/src/services/bills/billReminder.test.js`

**Interfaces:**
- Consumes: Task 2 `reminderSlot`, `localNow`; Task 3 `ensureOccurrences`; Task 8 `sendPushToGroupMember`; `createNotification`, `resolveByRef`, `sendPushToStaffByRole`.
- Produces:
  - `planBillReminders({ occurrences, todayYmd, hhmm }) -> [{ occ, slot, type: 'bill_due'|'bill_overdue' }]` — pure; only `open`; type `bill_overdue` for `overdue:*` slots.
  - `runBillReminders(now, io=null) -> Promise<{ sent }>` — for every restaurant with `flags.utilityBills: true`: `ensureOccurrences`, plan, and for each item:
    - outlet: insert `BillReminderLog{ occurrenceId, recipientKey:'outlet', slot }`; on win → `resolveByRef` both types for this occ, then `createNotification({ type, refId: occ._id, refType:'bill', title, body, deepLink: '/bills?period=<periodKey>', severity: overdue?'high':'warning' })` (which pushes to owner+manager).
    - chain: the outlet's group (`RestaurantGroup` whose `branches.restaurantId` includes it); recipients = active `GroupMember`s of that group that are `isOwner` or hold `bills` (use the same permission helper as Task 7); per member insert log `recipientKey:'member:<id>'`, on win `sendPushToGroupMember` with url `/group/bills`.
  - Copy (exact): before_3d `"<name> due in 3 days — ₹<amount>, <outlet>"`; due_day `"<name> is due today — ₹<amount>, <outlet>"`; overdue `"<name> is overdue by <n> day(s) — <outlet>"`. When amount is null omit `— ₹<amount>,` and keep `— <outlet>`. Title: `"Bill reminder"` / `"Bill overdue"`. Amount formatted `en-IN`.
  - Cron: `'*/15 * * * *'`, timezone `Asia/Kolkata`, log like the ops reminder cron.

- [ ] **Step 1: Write failing tests**: plan at 08:59 → []; at 09:00 three days before → one `before_3d`; `second sweep in same slot sends nothing` (spy on push fns: called once total across two `runBillReminders`); next day overdue → new notification, previous one resolved; paid occurrence → nothing; flag-off restaurant → nothing; chain member without `bills` gets nothing, with `bills` gets one push; copy strings exact for amount 4200 → `"MSEB due in 3 days — ₹4,200, Vasai"`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** + `src/services/cron.service.test.js` — PASS.
- [ ] **Step 5: Commit** `feat(bills): reminder cron to owner, manager and chain`.

### Task 10: Outlet Bills page

**Files:**
- Create: `client/src/api/bills.js`, `client/src/pages/owner/bills/BillsPage.jsx`, `client/src/pages/owner/bills/BillCalendar.jsx`, `client/src/pages/owner/bills/BillTemplateForm.jsx`, `client/src/pages/owner/bills/OccurrenceSheet.jsx`, `client/src/pages/owner/bills/billState.js`
- Modify: `client/src/App.jsx` (route `bills`), `client/src/layouts/OwnerLayout.jsx` (nav `{ to:'/bills', label:'Bills', flag:'utilityBills', roles:['owner','manager'] }` — match the shape used by `/hr/requests`), `client/src/components/ui/AppLayout.jsx` (icon map)
- Test: `client/src/pages/owner/bills/__tests__/BillsPage.test.jsx`

**Interfaces:**
- Consumes: Task 6 routes.
- Produces: `api/bills.js` exports `listBills(rid,{from,to})`, `billsAttention(rid)`, `createBillTemplate`, `updateBillTemplate`, `archiveBillTemplate`, `editOccurrence`, `payOccurrence`, `unpayOccurrence`, `skipOccurrence`. `OccurrenceSheet` props `{ occurrence, role, onDone, api }` reused by Task 11's modal. `billState.js` exports `STATE_LABEL = { overdue:'Overdue', due_soon:'Due soon', upcoming:'Upcoming', paid:'Paid', skipped:'Skipped' }` and a `dueText(occ, todayYmd)` ("Due today", "Due in 2 days", "3 days overdue").
- UI: month grid (Mon-first) for the selected month with a dot per occurrence coloured by state, month switcher limited to current and next, list under the grid; owner sees "Add bill" and per-bill edit/archive; sheet has Edit this month, Mark paid (amount prefilled, date default today, mode chips Cash/UPI/Card/Bank, Drawer/Reserve when Cash, optional receipt via existing `uploadReceipt` in `api/expenses.js`, note), Skip and Mark unpaid (owner only). 409 shows the server message. Show `accountRef` and `paidTo` in the sheet.

- [ ] **Step 1: Write failing tests**: renders overdue row with "Overdue"; manager does not see "Add bill" nor "Skip"; mark paid posts `{ amount, paidOn, mode:'cash', cashSource:'drawer' }`; Cash hides when switching to UPI the drawer/reserve choice; no "Credit" option exists.
- [ ] **Step 2: Run** `npx vitest run src/pages/owner/bills` — FAIL. **Step 3: Implement.** **Step 4: Run** + `src/layouts/__tests__` — PASS.
- [ ] **Step 5: Commit** `feat(bills): outlet bills calendar page`.

### Task 11: Dashboard popup

**Files:**
- Create: `client/src/components/bills/BillsAttentionModal.jsx`
- Modify: `client/src/pages/owner/Dashboard.jsx`
- Test: `client/src/components/bills/__tests__/BillsAttentionModal.test.jsx`

**Interfaces:**
- Consumes: `billsAttention`, `OccurrenceSheet`, `STATE_LABEL`, `dueText`.
- Behaviour: on Dashboard mount, when `restaurant.flags.utilityBills` and role is owner/manager (or custom with `bills`), fetch attention; if rows → modal titled "Bills need attention" listing name, amount, due text, state; each row "Mark paid" opens `OccurrenceSheet`; on success the row disappears; "Remind me later" closes it, kept closed via `sessionStorage` key `rb-bills-popup-snoozed` (try/catch) for this tab only. Not mounted on POS screens (Dashboard only).

- [ ] **Step 1: Failing tests**: no rows → nothing rendered; two rows → overdue listed first; "Remind me later" closes and sets sessionStorage; flag off → no fetch.
- [ ] **Step 2–4:** run, implement, run — PASS.
- [ ] **Step 5: Commit** `feat(bills): dashboard popup for due and overdue bills`.

### Task 12: Chain console Bills tab, popup, push opt-in

**Files:**
- Create: `client/src/pages/group/GroupBills.jsx`, `client/src/components/bills/GroupBillsAttentionModal.jsx`
- Modify: `client/src/api/group.js` (bills + push calls), `client/src/App.jsx` (`/group/bills`), `client/src/layouts/GroupLayout.jsx` (nav item `permission:'bills'`, mount popup), `client/src/utils/ownerPush.js` only to reuse `createPushSubscriptionJson`
- Test: `client/src/pages/group/__tests__/GroupBills.test.jsx`

**Interfaces:**
- Consumes: Task 7 and Task 8 routes; `BillCalendar`, `OccurrenceSheet` (pass a `mode` prop `'chain'` so the sheet hides Cash and Drawer/Reserve).
- UI: branch filter (All + each branch), calendar + list with the branch name on every row; manage actions shown only with `bills:manage` (or owner); "Turn on phone alerts" button calling `createPushSubscriptionJson` then `POST /group/me/push-subscribe`, hidden once subscribed on this device (localStorage key `rb-group-push-ok`, try/catch).

- [ ] **Step 1: Failing tests**: chain sheet has no Cash option; branch filter narrows rows; member without manage sees no Add bill; popup lists rows with branch names.
- [ ] **Step 2–4:** run, implement, run with `src/layouts/GroupLayout.test.jsx` — PASS.
- [ ] **Step 5: Commit** `feat(bills): chain console bills calendar, popup and phone alerts`.

### Task 13: Docs and rollout notes

**Files:**
- Modify: `CLAUDE.md` (new `### Utility bills` section under Architecture)
- Create: `docs/RUNBOOK-utility-bills.md`

- [ ] **Step 1:** CLAUDE.md section, ≤25 lines: the two collections and the unique `(billId, periodKey)`; occurrence claim is the exactly-once guarantee and Expense is created only via `createExpenseRecord`; the three reopen hooks (void, outlet reject, chain reject) — a new path that voids/rejects an expense must call `reopenForExpense`; chain payments approved only with `bills:manage`, never cash; the 404 flag gate; reminder de-dup via `BillReminderLog`; `credit` refused.
- [ ] **Step 2:** Runbook: deploy (server restart picks up cron and indexes; client build), flip `node src/scripts/set-store-flag.js utilityBills on "<store>" --apply` (exact `_id` on similar names), grant the existing 9 Teas COO `bills`, `bills:manage` and branch `bills` in Chain → Team (presets don't move existing members), COO taps "Turn on phone alerts", owner adds bills per outlet. Smoke test on Sip & Kush.
- [ ] **Step 3: Run** full new server test files and client bills tests once more — PASS.
- [ ] **Step 4: Commit** `docs(bills): CLAUDE.md notes and runbook`.
