# Chotu B4.1 Scheduler Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decide, per store, when the morning / monday / night / sweep slots are due, and fire each exactly once (restart-safe) through injectable handlers.

**Architecture:** A pure `scheduler.js` turns a store + clock + shift/bill signals into due slots. A thin `schedulerRun.js` loads stores and signals, claims each slot by inserting a `ChotuSlotRun` row (unique index = the once-only guarantee), batches claims per slot and calls the handler. `cron.service.js` ticks it every 5 min on the cron worker.

**Tech Stack:** Node ES modules, Mongoose, node-cron, `node:test` + `mongodb-memory-server`.

**Spec:** `docs/superpowers/specs/2026-10-28-chotu-b4-1-scheduler-design.md` (read it; section numbers below refer to it).

Worktree: `~/Desktop/restrobomb.worktrees/chotu-b4-1`, branch `feature/chotu-b4-1-scheduler`. All paths below are relative to `server/`.
Run tests with `node --test --test-force-exit <files>` (full suite hangs without `--test-force-exit`).

## Global Constraints

- All slot times are store-local: `settings.timezone` (default `Asia/Kolkata`), business day via `businessDayKey(instant, tz, businessDayOffsetMinutes(restaurant))`.
- `SCHEDULE` constants (export from `scheduler.js`, frozen): `morning: '09:00'`, `morningCatchUpUntil: '12:00'`, `nightDelayMin: 30`, `lunchFloorMin: 90`, `forgotShiftMin: 180`, `noHoursFloor: '21:00'`, `noHoursNominalClose: '23:00'`, `billQuietMin: 60`, `nightCatchUpMin: 360`, `sweepEveryMin: 15`, `staleClaimMin: 15`, `maxAttempts: 3`.
- Slots: `morning | monday | night | sweep`. Monday (local calendar) emits `monday`, never `morning`.
- Keys: morning/monday = local calendar date `YYYY-MM-DD`; night = the business day being closed; sweep = `YYYY-MM-DDTHH:MM` (local calendar date + quarter-hour).
- Shifts with `autoClosed: true` are treated as still open (case 3), never as a case-1 close.
- B4.1 handlers are log-only no-ops. Do NOT call `planEscalations` from the sweep (spec §3.4).
- `ChotuSlotRun` index must be built by `ensureChotuIndexes` (prod has `autoIndex: false`).
- Track B owns only `services/chotu/**`, its models, and the cron/server registration lines (contract C8).

## Review Focus

1. **DST / non-IST timezone**: a store in `Europe/London` must get 09:00 local across the October DST change, not 09:00 IST. Test added in Task 1.
2. **Overnight operating hours** (`opens 18:00, closes 02:00`): scheduled close lands on the next calendar day; night at 02:30 keyed to the opening day. Test in Task 2.
3. **Clock jumps past several slots at once** (process down 08:00→11:30): morning still fires once (inside catch-up), missed sweeps are not replayed. Test in Task 4.
4. **Flag turned off between ticks**: store with `flags.chotuNotes: false` gets nothing, even with a stale `claimed` row. Test in Task 4.
5. **Two outlets, different timezones, same group**: each fires on its own clock; batching never delays one to wait for the other. Test in Task 4.

---

### Task 1: Pure clock helpers + morning, monday, sweep slots

**Files:**
- Create: `src/services/chotu/clock.js`
- Create: `src/services/chotu/scheduler.js`
- Test: `src/services/chotu/__tests__/scheduler.test.js`

**Interfaces:**
- Produces:
  - `clock.js`: `localParts(instant: Date, tz: string) → { ymd: string, minute: number, dow: 0..6 }`; `zonedInstant(ymd: string, hhmm: string|number /* minutes */, tz: string) → Date` (the UTC instant of that local wall time; resolve DST gaps forward).
  - `scheduler.js`: `SCHEDULE` (Global Constraints), `dueSlots({ restaurant, now, signals }) → Array<{ slot, key, businessDay, fireAt: Date }>`. In this task it returns morning/monday/sweep only; Task 2 adds night. `signals` = `{ shifts: Array<{ shiftDate: Date, openedAt?: Date, closedAt?: Date, status: 'open'|'closed', autoClosed?: boolean }>, lastBillAt: Date|null, openNow: boolean }`.
  - "Due" = `fireAt <= now` and `now < catch-up end`. Sweep due when `signals.openNow || isRestaurantOpen(restaurant, now)`; `fireAt` = start of the current quarter-hour, catch-up end = `fireAt + 15 min`.

- [ ] **Step 1: Write failing tests** (`describe('dueSlots: morning, monday, sweep')`), IST store `{ settings: { timezone: 'Asia/Kolkata', businessDayStart: '00:00' } }`, `signals = { shifts: [], lastBillAt: null, openNow: true }`:
  - Tue 2026-10-27 08:55 IST → no morning; 09:00 → `{ slot: 'morning', key: '2026-10-27' }`; 11:59 → still morning; 12:00 → none.
  - Mon 2026-10-26 09:05 IST → exactly one `{ slot: 'monday', key: '2026-10-26' }` and no `morning`.
  - `businessDayStart: '17:00'`, Tue 09:00 → key `'2026-10-27'`, `businessDay: '2026-10-26'`.
  - `Europe/London`, Sun 2026-10-25 (DST ends) 09:00 local = 09:00Z → morning due at 09:00Z, not at 08:00Z.
  - Sweep: 19:07 IST, open → `{ slot: 'sweep', key: '2026-10-27T19:00' }`; with `openNow: false` and hours `12:00–23:00` at 23:30 → no sweep; no hours configured → sweep due.

- [ ] **Step 2:** `node --test --test-force-exit src/services/chotu/__tests__/scheduler.test.js` → FAIL (module not found).
- [ ] **Step 3:** Implement `clock.js` with cached `Intl.DateTimeFormat` per tz (same pattern as `rules.js` `localClock`). `zonedInstant`: guess UTC = wall time − offset, correct once by re-reading offset. Implement `dueSlots` for these three slots using `businessDayKey` / `businessDayOffsetMinutes` / `isRestaurantOpen`.
- [ ] **Step 4:** Run tests → PASS.
- [ ] **Step 5:** Commit `feat(chotu): scheduler morning, monday and sweep slots (B4.1, #207)`.

### Task 2: Night check-in resolution (spec §3.3, cases 1–5 + gaps)

**Files:**
- Modify: `src/services/chotu/scheduler.js`
- Test: `src/services/chotu/__tests__/scheduler.test.js`

**Interfaces:**
- Consumes: `clock.js`, `SCHEDULE`.
- Produces: `nightFireAt({ restaurant, businessDay: string, shifts, lastBillAt, now }) → { fireAt: Date, case: 1|2|3|4|5|'gap' } | null` (exported for tests; `null` = not yet decidable or no night). `dueSlots` now also evaluates night for `businessDayKey(now)` **and** the previous business day; due when `fireAt <= now < fireAt + nightCatchUpMin`. `shifts` passed to `nightFireAt` are those with `shiftDate` in that business day.

Decision order inside `nightFireAt` (hours = the `operatingHours` entry for the business day's weekday; scheduled close = `zonedInstant` of `closes`, +1 day when `closes < opens`):
1. Hours entry `closed: true`, no shifts, no bill → `null`.
2. Any shift `status: 'open'` or `autoClosed` → case 3: `scheduledClose + forgotShiftMin` (no hours → nominal close `noHoursNominalClose` on the business day's date, i.e. 02:00 next day).
3. Latest real close `C` (closed, not autoClosed) with `C >= floor` where floor = `scheduledClose − lunchFloorMin` (no hours → `noHoursFloor` on the business day's date) → case 1/5: `C + nightDelayMin`. (No shift open at `C + 30` is already guaranteed by step 2 once `now >= C + 30`; before that, return the fire time anyway — it is not due yet. If a shift opens before it fires, step 2 takes over on the next tick.)
4. Shifts exist, all closes below floor → hours: gap rule `scheduledClose + nightDelayMin`; no hours: case-4 bill rule.
5. No shifts → hours: case 2 `scheduledClose + nightDelayMin`; no hours: case 4 `lastBillAt + billQuietMin`, capped at the business day end (`businessWindow(...).end`), `null` when no bill.

- [ ] **Step 1: Write failing tests** (`describe('nightFireAt')`), IST, business day `'2026-10-27'` (Tue), hours Tue `12:00–23:00` unless stated:
  - Case 1: shift closed 2026-10-28 00:40 IST → fires 01:10 IST; `dueSlots` at 01:12 IST returns `{ slot: 'night', key: '2026-10-27' }` (previous business day, 00:00 cut).
  - Lunch: only close 15:30, nothing open → case `'gap'` at 23:30 (not 16:00). Lunch 15:30 + dinner close 23:20 → 23:50.
  - Reopened: close 22:00 then a shift open → case 3, 02:00 next day.
  - Gap: only close 20:00 → 23:30.
  - Case 2: no shifts → 23:30. Overnight hours `18:00–02:00` → 02:30 on 2026-10-28.
  - Case 3: shift open → `fireAt` 02:00 on 2026-10-28; `dueSlots` at 23:35 returns no night.
  - Auto-closed shift → same as case 3.
  - Case 4 (no `operatingHours`): last bill 22:10 → 23:10; bill 22:50 → 23:50; no bill → `null`.
  - Case 5 (no hours, shifts): close 15:30 only → bill rule; close 22:40 → 23:10; close 00:40 → 01:10; shift open → 02:00.
  - Closed day (`closed: true`), no activity → `null`.
  - Catch-up: case-1 01:10 fire, `now` 07:09 → due; 07:11 → not due.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `nightFireAt` per the decision order; wire into `dueSlots`.
- [ ] **Step 4:** Run → PASS (Task 1 tests still pass).
- [ ] **Step 5:** Commit `feat(chotu): night check-in follows the real close (B4.1, #207)`.

### Task 3: `ChotuSlotRun` ledger model + boot index

**Files:**
- Create: `src/models/ChotuSlotRun.js`
- Modify: `src/services/chotu/ensureChotuIndexes.js` (add `ChotuSlotRun` param + `createIndexes()`; extend header comment with one bullet on why), `src/config/db.js:~115` (pass `ChotuSlotRun`)
- Test: `src/services/chotu/__tests__/ensureChotuIndexes.mongo.test.js` (extend)

**Interfaces:**
- Produces: model `ChotuSlotRun` with fields per spec §4 (`restaurantId`, `slot` enum `['morning','monday','night','sweep']`, `key`, `status` enum `['claimed','done','failed']` default `'claimed'`, `claimedAt`, `finishedAt`, `attempts` default 1, `error`, `expiresAt: Date`); indexes: unique `{ restaurantId: 1, slot: 1, key: 1 }`, TTL `{ expiresAt: 1 }, { expireAfterSeconds: 0 }`. Export `SLOT_RUN_TTL_DAYS = { sweep: 7, default: 90 }`.
- `ensureChotuIndexes({ ChotuNote, ChotuDay, ChotuPrefs, ChotuGoal, ChotuSlotRun })`.

- [ ] **Step 1:** Extend the mongo test: with `autoIndex: false`, after `ensureChotuIndexes(models)` the slot-run unique index exists and inserting the same `(restaurantId, slot, key)` twice throws code `11000`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement model + wire.
- [ ] **Step 4:** Run `ensureChotuIndexes.mongo.test.js` + `src/models/chotuNote.test.js` → PASS.
- [ ] **Step 5:** Commit `feat(chotu): slot ledger so a slot fires once (B4.1, #207)`.

### Task 4: Runner — load, claim, batch, retry

**Files:**
- Create: `src/services/chotu/schedulerRun.js`
- Test: `src/services/chotu/__tests__/schedulerRun.mongo.test.js`

**Interfaces:**
- Consumes: `dueSlots`, `SCHEDULE`, `ChotuSlotRun`, `chotuTier` (`tier.js`), `Restaurant`, `ShiftReport`, `Order` + `settledMatch`, `businessWindow`.
- Produces:
  - `defaultHandlers` — `{ morning, monday, night, sweep }`, each `async ({ runs, now }) => ({})` that logs `[chotu-scheduler] <slot> <n> run(s)`.
  - `loadSignals(restaurant, now) → signals` — shifts with `shiftDate` in the previous..current business day window; `openNow` = any shift `status: 'open'`; `lastBillAt` = max settled bill time in that window.
  - `runChotuTick({ now = new Date(), handlers = defaultHandlers, loadStores?, loadSignals? } = {}) → { fired: Array<{ restaurantId, slot, key, status }> }`. Store load: `Restaurant.find({ 'flags.chotuNotes': true }).lean()` selecting `_id`, `groupId`, `flags`, `settings.timezone|businessDayStart|operatingHours|smartFeatures`, plus whatever `isSubscriptionActive` / `getPlanFeatures` read (check `config/plans.js`)` then drop `chotuTier(r, now) === 'off'`.
  - Handler call shape: `handlers[slot]({ runs: [{ restaurant, key, businessDay }], now })`, return `{ failed?: [{ restaurantId, error }] }`.

Claim algorithm per due slot:
- `insertOne({ restaurantId, slot, key, status: 'claimed', claimedAt: now, attempts: 1, expiresAt })` → claimed.
- On `11000`: `findOneAndUpdate({ restaurantId, slot, key, attempts: { $lt: maxAttempts }, $or: [{ status: 'failed' }, { status: 'claimed', claimedAt: { $lt: now − staleClaimMin } }] }, { $set: { status: 'claimed', claimedAt: now }, $inc: { attempts: 1 } })` → claimed if a doc came back, else skip.
- Group claimed runs by slot, one handler call per slot; mark `done` / `failed` (`error` message, `finishedAt`). A throw marks the whole batch `failed`.

- [ ] **Step 1: Write failing tests** (MongoMemoryServer, same setup as `chotuNote.test.js`; inject `loadSignals` stub to keep shift fixtures out of most tests; record handler calls):
  - `once per slot`: tick every 5 min from Tue 2026-10-27 00:00 to Wed 03:00 IST with a case-2 store → handler calls: `morning` ×1, `night` ×1, `sweep` ×1 per open quarter-hour, no `monday`.
  - `racing runners`: two `runChotuTick` calls with the same `now` in `Promise.all` → one handler call.
  - `restart after done`: tick 09:00, then new tick 09:05 → morning not re-fired.
  - `stale claim retried`: pre-insert `claimed` at 09:00; tick 09:10 → skipped; tick 09:16 → fired, `attempts: 2`; after 3 attempts never again.
  - `per-run failure`: handler returns `{ failed: [{ restaurantId: A }] }` for two stores → A `failed`, B `done`; next tick re-fires A only.
  - `group batch`: two outlets same `groupId`, both IST → one `morning` call with 2 runs.
  - Review Focus 3: first tick at 11:30 IST → morning fires once; only the 11:30 sweep, none of the earlier ones.
  - Review Focus 4: store with flag off + stale `claimed` row → nothing fired.
  - Review Focus 5: outlets in IST and `Europe/London`, same group → IST morning fires at 09:00 IST alone; London fires at 09:00 London.
  - `loadSignals` (real Mongo): one `ShiftReport` closed 00:40 next day with `shiftDate` = business day → returned in `shifts`; a settled order → `lastBillAt` set.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `schedulerRun.mongo.test.js` + `scheduler.test.js` → PASS.
- [ ] **Step 5:** Commit `feat(chotu): scheduler runner claims each slot once (B4.1, #207)`.

### Task 5: Cron wiring

**Files:**
- Modify: `src/services/cron.service.js` (add `startChotuSchedulerCron` after `startVoiceDialogTick`), `server.js` (import + call inside the existing `runCrons` block)
- Test: none new (wiring only); verify by boot.

**Interfaces:**
- Consumes: `runChotuTick` from Task 4.
- Produces: `export function startChotuSchedulerCron()` — `cron.schedule('*/5 * * * *', …)` with a module-level `running` guard so a slow tick never overlaps the next; errors logged `[chotu-scheduler] tick failed: <message>`, never thrown; startup log `[cron] Chotu scheduler started (every 5 min)`.

- [ ] **Step 1:** Implement + register.
- [ ] **Step 2:** `node -e "import('./src/services/cron.service.js').then(m => console.log(typeof m.startChotuSchedulerCron))"` → `function`.
- [ ] **Step 3:** Full Chotu suite: `node --test --test-force-exit src/services/chotu/__tests__/*.test.js src/models/chotu*.test.js src/routes/chotu*.test.js` → all pass (baseline 404 + new).
- [ ] **Step 4:** Commit `feat(chotu): run the scheduler every 5 minutes on the cron worker (B4.1, #207)`.
