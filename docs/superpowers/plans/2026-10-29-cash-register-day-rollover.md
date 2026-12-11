# Cash register day rollover — implementation plan

Branch: `feat/fix-cash-register-reports` (worktree `~/Desktop/restrobomb.worktrees/fix-cash-register-reports`).
Spec: none written — root cause established in session 2026-10-29 (client complaint via sales team). Decisions below were confirmed by the user.

## Problem

1. A drawer (ShiftReport, status `open`) left open overnight is never closed: `autoCloseOverdueDrawers` (`server/src/services/drawerClose.service.js`) exists and is tested but NOTHING schedules it. Next morning, `openShift` (`server/src/controllers/shift.controller.js` ~line 199) returns 409 "A drawer is already open. Close it before opening a new one." and the full-screen `CashDrawerReminderModal` nags — staff experience this as "new day blocked until yesterday's register is closed". (No server path refuses orders.)
2. Because the drawer then spans two business days, reports split: the master register buckets sales by each order's business day but buckets the drawer by `shiftDate` (= drawer start, day D); the drawer's report window is `[windowFrom, closedAt]`; the next drawer's `windowFrom` = the late close (e.g. 15:50 D+1). So D+1's morning orders sit in D's drawer report and are missing from D+1's.

Fix at the source: a drawer never spans a business-day boundary.

## Global Constraints

- Server is ES modules; tests are `node:test` + `mongodb-memory-server` (see `server/src/services/drawerClose.service.test.js`, `server/src/controllers/lateOpenWindow.test.js`). Client tests are vitest + Testing Library.
- Test-first: write the failing test, see it fail for the right reason, then implement.
- The drawer is closed AT the business-day boundary (`businessDayStartFor(now, businessDayOffsetMinutes(restaurant))`), never at cron/tap time — the existing `autoCloseOverdueDrawers` contract. Keep its existing tests passing unchanged.
- Auto-close FIRES no earlier than `DRAWER_AUTOCLOSE_FLOOR_MIN = 300` (05:00) on the business day it closes into: trigger instant = `boundary + max(0, 300 - offsetMin)` minutes. Outlets whose `businessDayStart` is ≥ 05:00 fire at the boundary itself. This keeps a cashier at a midnight-day outlet free to close manually at 1am.
- Do not change `businessDayStart` defaults, order numbering, master-register or daily-report queries, or status filters.
- Match surrounding code: comment density, naming, `{ error }` response shape.
- No subagents from implementers. Commit per task with a conventional message ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.

## Task 1: Schedule the auto day-close with a 05:00 floor

Files: `server/src/services/drawerClose.service.js`, `server/src/services/drawerClose.service.test.js`, `server/src/services/cron.service.js`, `server/server.js`.

1. In `drawerClose.service.js`:
   - Export `DRAWER_AUTOCLOSE_FLOOR_MIN = 300`.
   - Extract the per-drawer close body of `autoCloseOverdueDrawers` into an exported `async function autoCloseDrawer(drawer, boundary)` that builds the fields with `buildCloseReportFields` (shiftStart = drawer window start `drawer.windowFrom || drawer.openedAt || drawer.createdAt`, shiftEnd = `boundary`, openingFloat, actualCash null, same notes), sets `autoClosed: true`, `closedBy: null`, `closedByName: 'Auto day-close'`, preserves openedBy/openedByName, saves, and returns the saved drawer. `autoCloseOverdueDrawers` calls it (behaviour unchanged except step below).
   - In `autoCloseOverdueDrawers`, after computing `boundary`, skip the drawer (leave open) when `now < boundary + max(0, DRAWER_AUTOCLOSE_FLOOR_MIN - offsetMin) * 60000`.
2. Tests (add to the `autoCloseOverdueDrawers` describe, using the file's existing `at()` / `seedRestaurant()` helpers):
   - Midnight outlet (`seedRestaurant('00:00')`), drawer opened `at(-1, 20)`: `autoCloseOverdueDrawers(at(0, 3))` closes nothing; `autoCloseOverdueDrawers(at(0, 5, 5))` closes it with `closedAt === at(0, 0)` and an order at `at(0, 1)` excluded from `totalRevenue` while one at `at(-1, 21)` is included.
   - Outlet with `businessDayStart` `'06:00'` fires at the boundary (existing tests already cover; no new test needed beyond them still passing).
   - `autoCloseDrawer` exported and directly closes a given drawer at a given boundary (one test).
3. In `cron.service.js`: add exported `startDrawerAutoCloseCron()` — `cron.schedule('*/5 * * * *', …, { timezone: 'Asia/Kolkata' })`, calls `autoCloseOverdueDrawers(new Date())`, logs `[drawer-autoclose] closed N drawer(s)` only when N > 0, catches and logs errors like `startAttendanceLockCron` does, then `console.log('[cron] Drawer auto day-close cron started (every 5 min)')`. Import `autoCloseOverdueDrawers` from `./drawerClose.service.js`.
4. In `server/server.js`: add `startDrawerAutoCloseCron` to the cron import list and call it next to `startAttendanceLockCron()`.

## Task 2: Opening a new day's drawer auto-closes yesterday's instead of 409

Files: `server/src/controllers/shift.controller.js`, new test `server/src/controllers/openShiftRollover.test.js`.

1. In `openShift`, when an open drawer exists: compute `dayStart = businessDayStartFor(now, businessDayOffsetMinutes(rest))` (load `rest` before the check — it is already loaded later in the function; move that read up, do not read twice). If the existing drawer's window start (`windowFrom || openedAt || createdAt`) is `< dayStart`, call `autoCloseDrawer(existingDoc, dayStart)` (needs a hydrated document, not `.lean()`), then continue to open the new drawer (its `windowFrom` then resolves to `dayStart` via the existing `lastClose` logic). No 05:00 floor here — the user explicitly asked to start a new drawer. Otherwise (drawer from the current business day) keep the existing 409 unchanged.
2. Response on success after an auto-close: `201 { shift, autoClosedPrevious: { id, closedAt } }`. Without auto-close the response stays `201 { shift }`.
3. Tests (style of `lateOpenWindow.test.js`; use a Restaurant with `settings.businessDayStart: '00:00'` and times built relative to local midnight like `drawerClose.service.test.js`'s `at()`):
   - Drawer opened yesterday 10:00 still open, order at yesterday 13:00 (cash 500) and today at the earliest-possible safe time after midnight (e.g. today 00:30, cash 300): `openShift` returns 201 with `autoClosedPrevious`; old drawer is `closed`, `autoClosed: true`, `closedAt` = today 00:00, `totalRevenue` 500; new drawer `windowFrom` = today 00:00, and `getCurrentShift` for it counts the 300 order.
   - Drawer opened today still open → 409 with the existing message, nothing closed.
   - If computing the test times would be ambiguous because the test runs within the first hour after local midnight, build "now" explicitly instead of relying on `Date.now()` (openShift uses `new Date()`; if needed, use node:test `mock.timers.enable({ apis: ['Date'], now })`).

## Task 3: Reminder popup — dismissible backdrop and correct copy

Files: `client/src/components/CashDrawerReminderModal.jsx`, `client/src/components/__tests__/CashDrawerReminderModal.test.jsx`.

1. Backdrop dismiss is dead: the `z-[102]` full-screen dialog container sits over the `z-[101]` backdrop. Make clicking outside the card dismiss (e.g. put `onClick={dismiss}` on the container and stop propagation on the card, or `pointer-events-none` on the container + `pointer-events-auto` on the card). Clicking inside the card must NOT dismiss.
2. Copy: track WHY the close reminder fired. When `rolledOver` (drawer opened on an earlier business day), title `"Yesterday's register is still open"` and body `"The drawer opened on a previous day was never closed. Close it to reconcile that day's cash before today's sales start mixing in."`. When only `!openNow` (outlet closed tonight, same business day), keep the existing title/body. OPEN reminder unchanged.
3. Tests (extend the existing file, follow its mocking style): backdrop/outside click dismisses; click inside the card does not; rolled-over case shows the new title; closed-for-the-night (same day, outlet closed) case still shows "Close your cash register" + existing body.

## Out of scope (user declined)

Aligning status filters between drawer/report and master register; repairing historical two-day drawers.
