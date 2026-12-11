# Operating Hours + Business-Day Cutover Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owner-configurable operating hours (overnight-aware) that show a "closed" banner + block customer ordering on the PWA, and an opt-in "business day starts at" cutover that keeps a past-midnight night in one day for financial reports.

**Architecture:** Two small server utils (`operatingHours.js` is-open/next-open + business-day offset; an offset param on the shared `dateRangeInTZ`), new `Restaurant.settings` fields, the cutover threaded into the financial report controllers, an `isOpen`/`opensAt` field on the public menu payload + a 403 gate on the customer order endpoint, an owner settings editor, and a PWA closed banner. Everything is **default-preserving**: no hours ⇒ always open; `00:00` cutover ⇒ today's exact report output.

**Tech Stack:** Node ESM + Mongoose + `node --test` (+ mongodb-memory-server where DB needed) on the server; React + Vite + Tailwind + Vitest (node 22 x64) on client + customer-pwa.

## Global Constraints

- **Opt-in / default-preserving:** `operatingHours` absent/empty ⇒ `isRestaurantOpen` returns `true`; `businessDayStart` `'00:00'`/unset ⇒ `startOffsetMinutes = 0` ⇒ `dateRangeInTZ` output byte-identical to today. Existing restaurants unchanged.
- **Reuse** `parseTimeToMinutes` from `server/src/utils/serviceSlots.js` (don't duplicate time parsing).
- **Only the customer order path is gated** (`POST /api/v1/orders` → `orderController.createOrder`). Owner `/orders/manual` (Fast POS / take-order) is NEVER blocked.
- Cutover applies to **todayReport, P&L, GST, expensesSummary** only. Inventory stock-report stays on calendar days.
- NO emoji — inline SVG / existing conventions. Server DB tests prefixed `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`. Client tests node 22 x64; client tasks end with `npm run build`.
- Do NOT commit `sdd/` scratch files.

---

## File Structure

- `server/src/utils/operatingHours.js` — NEW: `isRestaurantOpen`, `nextOpenTime`, `businessDayOffsetMinutes` (Task 1).
- `server/src/utils/dateRange.js` — add `startOffsetMinutes` param (Task 2).
- `server/src/models/Restaurant.js` — `settings.operatingHours[]` + `settings.businessDayStart` (Task 3).
- `server/src/controllers/todayReport.controller.js`, `pnlReport.controller.js`, `services/pnl.service.js`, `services/gstReport.service.js` — thread the offset (Task 4).
- `server/src/controllers/expenses.controller.js` — `expensesSummary` cutover + tz fix (Task 5).
- `server/src/controllers/public.controller.js` (menu payload) + `order.controller.js` (`createOrder` gate) (Task 6).
- `client/src/components/owner/OperatingHoursSettings.jsx` (NEW) + `client/src/pages/owner/SettingsPage.jsx` (Task 7).
- `customer-pwa/src/pages/customer/MenuTab.jsx` + `CartPage.jsx` (or `MenuPage.jsx`) (Task 8).

---

### Task 1: `operatingHours.js` util (is-open / next-open / cutover offset)

**Files:**
- Create: `server/src/utils/operatingHours.js`
- Test: `server/src/utils/operatingHours.test.js`

**Interfaces:**
- Produces: `isRestaurantOpen(restaurant, now = new Date()) → boolean`; `nextOpenTime(restaurant, now = new Date()) → "HH:mm" | null`; `businessDayOffsetMinutes(restaurant) → number` (0 when `businessDayStart` is unset/`'00:00'`/invalid). `operatingHours` entry shape: `{ dayOfWeek: 0..6, opens: "HH:mm", closes: "HH:mm", closed?: boolean }`.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/utils/operatingHours.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRestaurantOpen, nextOpenTime, businessDayOffsetMinutes } from './operatingHours.js';

// Use tz 'UTC' so the now-Date's UTC h:m/day-of-week are what the util sees.
function r(hours) { return { settings: { timezone: 'UTC', operatingHours: hours } }; }

test('no hours configured ⇒ always open', () => {
  assert.equal(isRestaurantOpen({ settings: {} }), true);
  assert.equal(isRestaurantOpen({ settings: { operatingHours: [] } }), true);
});

test('overnight window 17:00–02:00 (open during evening + into next morning)', () => {
  const mon = new Date('2026-06-22T18:00:00Z');           // some weekday @ 18:00 UTC
  const dow = mon.getUTCDay();
  const shop = r([{ dayOfWeek: dow, opens: '17:00', closes: '02:00' }]);
  assert.equal(isRestaurantOpen(shop, mon), true);                                  // 18:00 → open
  assert.equal(isRestaurantOpen(shop, new Date('2026-06-22T16:00:00Z')), false);    // 16:00 → before open
  assert.equal(isRestaurantOpen(shop, new Date('2026-06-23T01:00:00Z')), true);     // next day 01:00 → yesterday's tail
  assert.equal(isRestaurantOpen(shop, new Date('2026-06-23T03:00:00Z')), false);    // next day 03:00 → closed
});

test('closed:true day is never open', () => {
  const d = new Date('2026-06-22T12:00:00Z');
  const shop = r([{ dayOfWeek: d.getUTCDay(), opens: '09:00', closes: '23:00', closed: true }]);
  assert.equal(isRestaurantOpen(shop, d), false);
});

test('nextOpenTime returns the upcoming opens time', () => {
  const d = new Date('2026-06-22T08:00:00Z');             // before a 09:00 open
  const shop = r([{ dayOfWeek: d.getUTCDay(), opens: '09:00', closes: '23:00' }]);
  assert.equal(nextOpenTime(shop, d), '09:00');
  assert.equal(nextOpenTime({ settings: {} }, d), null);
});

test('businessDayOffsetMinutes parses businessDayStart', () => {
  assert.equal(businessDayOffsetMinutes({ settings: {} }), 0);
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '00:00' } }), 0);
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '05:00' } }), 300);
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '05:30' } }), 330);
});
```

- [ ] **Step 2: Run** `cd server && node --test src/utils/operatingHours.test.js` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `operatingHours.js`:

```javascript
// server/src/utils/operatingHours.js
import { parseTimeToMinutes } from './serviceSlots.js';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function tzNow(now, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return { dow: DOW.indexOf(get('weekday')), minutes: parseInt(get('hour'), 10) * 60 + parseInt(get('minute'), 10) };
}

function entryFor(hours, dow) {
  return hours.find((h) => Number(h.dayOfWeek) === dow) || null;
}

export function isRestaurantOpen(restaurant, now = new Date()) {
  const hours = restaurant?.settings?.operatingHours;
  if (!Array.isArray(hours) || hours.length === 0) return true; // no hours = always open
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const { dow, minutes } = tzNow(now, tz);

  const today = entryFor(hours, dow);
  if (today && !today.closed) {
    const o = parseTimeToMinutes(today.opens);
    const c = parseTimeToMinutes(today.closes);
    if (o != null && c != null) {
      const open = o <= c ? (minutes >= o && minutes < c) : (minutes >= o); // overnight tail is tomorrow
      if (open) return true;
    }
  }
  // yesterday's overnight tail (e.g. yesterday 17:00–02:00, now 01:00)
  const y = entryFor(hours, (dow + 6) % 7);
  if (y && !y.closed) {
    const o = parseTimeToMinutes(y.opens);
    const c = parseTimeToMinutes(y.closes);
    if (o != null && c != null && o > c && minutes < c) return true;
  }
  return false;
}

export function nextOpenTime(restaurant, now = new Date()) {
  const hours = restaurant?.settings?.operatingHours;
  if (!Array.isArray(hours) || hours.length === 0) return null;
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const { dow, minutes } = tzNow(now, tz);
  for (let i = 0; i < 8; i++) {
    const e = entryFor(hours, (dow + i) % 7);
    if (!e || e.closed) continue;
    const o = parseTimeToMinutes(e.opens);
    if (o == null) continue;
    if (i === 0 && minutes >= o) continue; // today's open already passed
    return e.opens;
  }
  return null;
}

export function businessDayOffsetMinutes(restaurant) {
  const m = parseTimeToMinutes(restaurant?.settings?.businessDayStart);
  return m == null ? 0 : m;
}
```

- [ ] **Step 4: Run the test — Expected: all pass.**
- [ ] **Step 5: Commit** — `feat(hours): operatingHours util (is-open, next-open, business-day offset)`

---

### Task 2: `dateRangeInTZ` offset param

**Files:**
- Modify: `server/src/utils/dateRange.js`
- Test: `server/src/utils/dateRange.offset.test.js`

**Interfaces:**
- Produces: `dateRangeInTZ(raw, timeZone, period, startOffsetMinutes = 0)` — shifts the returned `{start, end}` forward by `startOffsetMinutes` minutes. `0` ⇒ identical to the 3-arg call.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/utils/dateRange.offset.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateRangeInTZ } from './dateRange.js';

const tz = 'Asia/Kolkata';

test('offset 0 (or omitted) is identical', () => {
  const a = dateRangeInTZ('2026-06-22', tz);
  const b = dateRangeInTZ('2026-06-22', tz, undefined, 0);
  assert.equal(b.start.getTime(), a.start.getTime());
  assert.equal(b.end.getTime(), a.end.getTime());
});

test('daily offset shifts both bounds forward', () => {
  const base = dateRangeInTZ('2026-06-22', tz);
  const off = dateRangeInTZ('2026-06-22', tz, undefined, 300); // +5h
  assert.equal(off.start.getTime() - base.start.getTime(), 300 * 60000);
  assert.equal(off.end.getTime() - base.end.getTime(), 300 * 60000);
});

test('monthly + yearly offsets shift too', () => {
  const mb = dateRangeInTZ('2026-06', tz, 'monthly');
  const mo = dateRangeInTZ('2026-06', tz, 'monthly', 300);
  assert.equal(mo.start.getTime() - mb.start.getTime(), 300 * 60000);
  const yb = dateRangeInTZ('2026', tz, 'yearly');
  const yo = dateRangeInTZ('2026', tz, 'yearly', 330);
  assert.equal(yo.start.getTime() - yb.start.getTime(), 330 * 60000);
});
```

- [ ] **Step 2: Run** `cd server && node --test src/utils/dateRange.offset.test.js` — Expected: FAIL (4th arg ignored → offset tests fail).

- [ ] **Step 3: Implement** — refactor `dateRangeInTZ` so each branch assigns `start`/`end` to locals, then a single tail applies the offset and returns. Add `startOffsetMinutes = 0` param. Keep `ymdToUtc` + the 26h daily logic unchanged. The tail:

```javascript
  // ... existing branches now assign `start` and `end` (no early returns) ...
  if (startOffsetMinutes) {
    const off = startOffsetMinutes * 60000;
    return { start: new Date(start.getTime() + off), end: new Date(end.getTime() + off) };
  }
  return { start, end };
```

(Read the current 3-branch implementation and convert the `return {…}` in each branch to `start = …; end = …;` then fall through to the shared tail.)

- [ ] **Step 4: Run the test — pass.** Then run the existing report tests that import dateRange to confirm no regression: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/gstReport.service.test.js` (if present) — pass.
- [ ] **Step 5: Commit** — `feat(reports): dateRangeInTZ accepts a startOffsetMinutes cutover (default 0)`

---

### Task 3: Schema — `operatingHours[]` + `businessDayStart`

**Files:**
- Modify: `server/src/models/Restaurant.js` (the `settings` sub-schema, near `serviceSlots`/`timezone`)
- Test: `server/src/models/restaurant.operatingHours.test.js`

**Interfaces:**
- Produces: `restaurant.settings.operatingHours[]` (`{ dayOfWeek, opens, closes, closed }`) + `restaurant.settings.businessDayStart` (default `'00:00'`).

- [ ] **Step 1: Write the failing test** — create + save a Restaurant with `settings.operatingHours: [{ dayOfWeek: 1, opens: '17:00', closes: '02:00', closed: false }]` and `settings.businessDayStart: '05:00'`; reload and assert the values round-trip; assert a restaurant without them has `businessDayStart === '00:00'` and `operatingHours` undefined. (Read `Restaurant.js` for the REAL required top-level fields — name/segment/etc. — to construct a valid doc.)

- [ ] **Step 2: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/models/restaurant.operatingHours.test.js` — Expected: FAIL.

- [ ] **Step 3: Implement** — add to the `settings` sub-schema:

```javascript
operatingHours: {
  type: [{
    dayOfWeek: { type: Number, min: 0, max: 6, required: true },
    opens: { type: String, required: true },
    closes: { type: String, required: true },
    closed: { type: Boolean, default: false },
  }],
  default: undefined,
},
businessDayStart: { type: String, default: '00:00' },
```

- [ ] **Step 4: Run the test — pass.**
- [ ] **Step 5: Commit** — `feat(hours): Restaurant.settings operatingHours + businessDayStart`

---

### Task 4: Apply the cutover to Today's Report / P&L / GST

**Files:**
- Modify: `server/src/controllers/todayReport.controller.js`, `server/src/controllers/pnlReport.controller.js`, `server/src/services/pnl.service.js`, `server/src/services/gstReport.service.js`
- Test: `server/src/controllers/todayReport.cutover.test.js`

**Interfaces:**
- Consumes: `dateRangeInTZ(raw, tz, period, offset)` (Task 2), `businessDayOffsetMinutes(restaurant)` (Task 1).

- [ ] **Step 1: Read** each file's `dateRangeInTZ(...)` call sites (todayReport ~116, pnlReport ~81, pnl.service ~116, gstReport.service ~88). Each already has the `restaurant` (or its `settings.timezone`) in scope. Confirm where to get `businessDayStart`.

- [ ] **Step 2: Write the failing test** — exercise `todayReport`'s range resolution with a restaurant that has `settings.businessDayStart: '05:00'` and assert the returned window starts/ends 5h later than with `'00:00'`. (If the controller is heavy to invoke, test the smallest exported range-resolver it uses; otherwise seed a restaurant + 2 orders — one at 01:00 local that should fall in the *previous* business day — and assert the report's totals attribute it correctly. Read an existing todayReport test for the harness.)

- [ ] **Step 3: Implement** — in each file, import `businessDayOffsetMinutes` from `../utils/operatingHours.js` (controllers) / `../../utils/operatingHours.js` (services), compute `const offset = businessDayOffsetMinutes(restaurant);` once, and pass `offset` as the 4th arg to every `dateRangeInTZ(...)` call in that file. Where a file resolves the restaurant only as `settings.timezone`, also read `settings.businessDayStart` (load it in the same query/select).

- [ ] **Step 4: Run the test — pass.** Then run any existing P&L/GST/today tests for no-regression: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=120000 src/controllers/todayReport*.test.js src/services/gstReport.service.test.js` (whichever exist).
- [ ] **Step 5: Commit** — `feat(reports): financial reports honour businessDayStart cutover`

---

### Task 5: Expenses summary — cutover + timezone fix

**Files:**
- Modify: `server/src/controllers/expenses.controller.js` (`expensesSummary`)
- Test: `server/src/controllers/expensesSummary.cutover.test.js`

**Interfaces:**
- Consumes: `dateRangeInTZ`, `businessDayOffsetMinutes`.

- [ ] **Step 1: Read** `expensesSummary` — find how it builds the `occurredAt` range from `from`/`to` (it currently uses naive `new Date('${from}T00:00:00.000Z')`-style parsing). Note the restaurant timezone source (load `settings.timezone` + `settings.businessDayStart`).

- [ ] **Step 2: Write the failing test** — seed a Restaurant (`settings.timezone: 'Asia/Kolkata'`, `settings.businessDayStart: '05:00'`) + ExpenseCategory + Expenses: one at `2026-06-10T20:00:00+05:30` (business day Jun 10), one at `2026-06-11T01:00:00+05:30` (still business day Jun 10, before the 05:00 cutover), one at `2026-06-11T06:00:00+05:30` (business day Jun 11). Call `expensesSummary` with `from=to=2026-06-10`; assert the **first two** are counted (the 01:00 next-calendar-day one belongs to Jun 10) and the 06:00 one is excluded. Then with `businessDayStart` `'00:00'` assert the 01:00 one is excluded (calendar behaviour preserved).

- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/expensesSummary.cutover.test.js` — Expected: FAIL (naive UTC range).

- [ ] **Step 4: Implement** — replace the naive range with `dateRangeInTZ(from, tz, undefined, offset)` for the lower bound (`.start`) and `dateRangeInTZ(to, tz, undefined, offset)` for the upper bound (`.end`), where `offset = businessDayOffsetMinutes(restaurant)` and `tz = restaurant.settings?.timezone || 'Asia/Kolkata'`. Load the restaurant's settings in the controller (it may already have `req.restaurant` or fetch by id — read first). Keep the voided/approved filters unchanged.

- [ ] **Step 5: Run the test — pass.** Re-run the Slice-5 guard test for no-regression: `node --test src/controllers/expensesSummary.test.js` (cutover defaults to 0 there, so it must still pass).
- [ ] **Step 6: Commit** — `fix(expenses): summary range is tz-aware + honours businessDayStart`

---

### Task 6: Public API — `isOpen`/`opensAt` payload + closed-order 403

**Files:**
- Modify: `server/src/controllers/public.controller.js` (menu/resolve payload), `server/src/controllers/order.controller.js` (`createOrder`)
- Test: `server/src/controllers/createOrder.closed.test.js`

**Interfaces:**
- Consumes: `isRestaurantOpen`, `nextOpenTime` from `../utils/operatingHours.js`.

- [ ] **Step 1: Read** the public menu payload `res.json({ … })` in `public.controller.js` (the menu resolve, ~line 790) and `orderController.createOrder` (`order.controller.js`, ~line 159) — find where `restaurant` is loaded and whether `settings.operatingHours`/`settings.timezone` are selected (add them to the `.select(...)` if a projection limits fields).

- [ ] **Step 2: Write the failing test** — invoke `createOrder` (mock req/res; seed a restaurant + a menu item + table/session as the existing order tests do — read one) with the restaurant **closed** (`operatingHours` set so now is outside) → assert `res.statusCode === 403` and no Order created. Then **open** (no `operatingHours`) → assert it proceeds (not 403). (If `createOrder` is large, focus the test on the gate: closed ⇒ 403 before order creation.)

- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/createOrder.closed.test.js` — Expected: FAIL.

- [ ] **Step 4: Implement** —
  - In `createOrder`: after the restaurant is loaded (ensure `settings.operatingHours` + `settings.timezone` are selected), add near the top of the order-build (after existing delivery/validity checks): `if (!isRestaurantOpen(restaurant)) return res.status(403).json({ error: 'Restaurant is currently closed' });`
  - In the public menu payload: add `isOpen: isRestaurantOpen(restaurant), opensAt: nextOpenTime(restaurant),` to the `res.json({ … })` object (ensure the restaurant loaded there has `settings.operatingHours`/`timezone`).

- [ ] **Step 5: Run the test — pass.** Re-run an existing createOrder/order test for no-regression (read which exists).
- [ ] **Step 6: Commit** — `feat(public): expose isOpen/opensAt + block customer orders when closed`

---

### Task 7: Owner settings UI — Operating Hours + business-day start

**Files:**
- Create: `client/src/components/owner/OperatingHoursSettings.jsx`
- Modify: `client/src/pages/owner/SettingsPage.jsx`
- Test: `client/src/components/owner/__tests__/operatingHoursSettings.test.jsx`

**Interfaces:**
- Produces: a settings section that edits `settings.operatingHours[]` + `settings.businessDayStart` and saves via `PATCH /restaurants/:id/settings`.

- [ ] **Step 1: Read** `SettingsPage.jsx` for the section pattern + the `axios.patch('/restaurants/:id/settings', …)` + `refetch()` save flow (mirror the KOT/FastPOS section).

- [ ] **Step 2: Write the failing test** — render `OperatingHoursSettings` with a mocked `onSave`/axios; assert **7 day rows** (Sun–Sat) each with open + close inputs and a "Closed" toggle; assert a **"Copy Monday to all days"** button and a **"Business day starts at"** time input are present; toggling a day's "Closed" + clicking save calls the save with a `settings` object containing `operatingHours` (array of `{dayOfWeek,opens,closes,closed}`) and `businessDayStart`. (Read an existing settings-component test, e.g. `fastposSettings.test.jsx`, for the mount/mock pattern.)

- [ ] **Step 3: Run** `cd client && npx vitest run src/components/owner/__tests__/operatingHoursSettings.test.jsx` — Expected: FAIL.

- [ ] **Step 4: Implement** (invoke **ui-ux-pro-max** for the layout) — `OperatingHoursSettings.jsx`: local state seeded from `settings.operatingHours` (default a row per day Mon–Sun with sensible 09:00–22:00 + `closed:false`, or empty = "Always open" with an "Add hours" affordance — implementer's call, but the saved shape must be the 7-entry array when configured) + `businessDayStart` (default `'00:00'`). Per-day row: open `<input type="time">`, close `<input type="time">`, "Closed" checkbox. "Copy Monday to all days" button. A "Business day starts at" `<input type="time">` with the spec's help text. Save button → `onSave({ operatingHours, businessDayStart })`. Wire it into `SettingsPage.jsx` as a new section. NO emoji.

- [ ] **Step 5: Run the test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(settings): operating-hours + business-day-start editor`

---

### Task 8: Customer PWA — closed banner + disabled ordering

**Files:**
- Modify: `customer-pwa/src/pages/customer/MenuTab.jsx` (banner) + the place-order action (`CartPage.jsx` / `MenuPage.jsx`)
- Test: `customer-pwa/src/pages/customer/__tests__/closedBanner.test.jsx` (or nearest existing pattern)

**Interfaces:**
- Consumes: `isOpen` / `opensAt` from the menu payload (via the customer-session context).

- [ ] **Step 1: Read** how the customer-pwa exposes the menu payload (the session/context hook) and where the place-order button lives + how it's enabled/disabled. Find how an existing banner (e.g. group-order banner) renders in `MenuTab.jsx`.

- [ ] **Step 2: Write the failing test** — render the menu (or the smallest component that reads `isOpen`) with a context/payload where `isOpen === false, opensAt === '09:00'`; assert a "We're closed" / "opens at 09:00" banner renders and the place-order control is disabled. With `isOpen === true` (or undefined) assert no banner + order enabled. (Mirror an existing customer-pwa test.)

- [ ] **Step 3: Run** `cd customer-pwa && npx vitest run src/pages/customer/__tests__/closedBanner.test.jsx` — Expected: FAIL.

- [ ] **Step 4: Implement** — when `isOpen === false`: render a banner near the top of `MenuTab` (`We're closed${opensAt ? ' — opens at ' + opensAt : ''}`) and disable the place-order action (with the closed reason). `isOpen !== false` ⇒ unchanged. Read the flag from the existing menu payload/context; no new fetch. NO emoji.

- [ ] **Step 5: Run the test + `cd customer-pwa && npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(pwa): closed banner + disabled ordering when restaurant is closed`

---

### Task 9: Verification

- [ ] Server: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=120000 src/utils/operatingHours.test.js src/utils/dateRange.offset.test.js src/models/restaurant.operatingHours.test.js src/controllers/todayReport.cutover.test.js src/controllers/expensesSummary.cutover.test.js src/controllers/expensesSummary.test.js src/controllers/createOrder.closed.test.js` — all pass.
- [ ] Client: `cd client && npx vitest run src/components/owner/__tests__/operatingHoursSettings.test.jsx && npm run build` — pass + clean.
- [ ] PWA: `cd customer-pwa && npx vitest run src/pages/customer/__tests__/closedBanner.test.jsx && npm run build` — pass + clean.
- [ ] Manual smoke (dev, Sip & Kush): Settings → set hours (e.g. one day 17:00–02:00, one "Closed") + business-day-start 05:00 → save; customer PWA for a closed day shows the banner + disabled order; an open window allows ordering; reports (Today/P&L/Expenses) for a date with the 05:00 cutover attribute a post-midnight order to the prior day; with cutover back to 00:00 everything matches calendar days.
- [ ] Commit any fixes: `test(hours): verification`.

---

## Self-Review notes (author)

- **Spec coverage:** A schema (T3), B is-open util (T1), C cutover util+apply (T2/T4/T5), D public API+block (T6), E owner UI (T7), F PWA (T8), testing (T9). All covered.
- **Default-preserving** is asserted directly: T2 (offset 0 identical), T5 (00:00 = calendar), T1 (no hours = open), T6 (open/no-hours proceeds).
- **Type consistency:** `operatingHours` entry `{ dayOfWeek, opens, closes, closed }` and `businessDayStart` "HH:mm" used identically in T1, T3, T7; `dateRangeInTZ(raw, tz, period, startOffsetMinutes)` used in T2/T4/T5; `isRestaurantOpen`/`nextOpenTime`/`businessDayOffsetMinutes` signatures consistent across T1/T4/T5/T6.
- **Risk:** T4 touches 4 financial-report files — the cutover defaults to 0 so omitting it anywhere is safe; each file's edit is mechanical (thread one arg). T6's `createOrder` gate must sit only on the public path (not `/orders/manual`).
