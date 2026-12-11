# Dashboard Date Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let owners view the dashboard's "Today's report" for any single past day or any range (this week / this month / last 7 / last 30 / custom) via a compact date control, instead of going to Analytics.

**Architecture:** Extend the existing un-gated `today-summary` endpoint to resolve a date *window* (preset / range / day) entirely server-side in the restaurant timezone, returning an additive `meta` block. The frontend adds a `ReportDatePicker` (label + `‹ ›` arrows + popover) wired into `TodayReportCard`, which builds the query from a selection object and polls (30s) only when the window includes today.

**Tech Stack:** Node/Express + Mongoose aggregation (server), `node:test` + vitest/supertest (server tests), React + Tailwind + Zustand (client), vitest + Testing Library + happy-dom (client tests). **No date library** — native `<input type="date">` + pure `YYYY-MM-DD` calendar math.

**Spec:** `docs/superpowers/specs/2026-06-08-dashboard-date-picker-design.md`

---

## File Structure

**Server**
- `server/src/controllers/todayReport.controller.js` — add date-window helpers + `resolveWindow`; wire into `getTodaySummary`; add `meta` to the response. (modify)
- `server/src/controllers/todayReport.controller.test.js` — add `node:test` cases for `meta` + validation. (modify)
- `server/src/controllers/__tests__/todayReport.timezone.test.js` — add vitest/supertest integration cases for preset/range/validation. (modify)

**Client**
- `client/src/utils/reportDates.js` — pure date helpers + `presetToSelection` + `stepSelection` + `labelForRange` + `DEFAULT_SELECTION`. (create)
- `client/src/utils/__tests__/reportDates.test.js` — vitest unit tests. (create)
- `client/src/api/todayReport.js` — forward `from`/`to`/`preset`. (modify)
- `client/src/components/owner/todayReport/ReportDatePicker.jsx` — the control. (create)
- `client/src/components/owner/todayReport/__tests__/ReportDatePicker.test.jsx` — vitest component test. (create)
- `client/src/components/owner/todayReport/KpiStrip.jsx` — `isLive` prop gates the "Incl. in-flight" / "None today" copy. (modify)
- `client/src/components/owner/TodayReportCard.jsx` — selection state, conditional polling, adaptive header/empty-state. (modify)
- `client/src/components/owner/__tests__/TodayReportCard.test.jsx` — vitest component test. (create)
- `client/src/pages/owner/Dashboard.jsx` — pass `timezone` prop. (modify, line 260)

**Selection object** (shared contract between picker and card):
```js
{ kind: 'preset' | 'day' | 'range',
  preset?: 'today'|'yesterday'|'this_week'|'this_month'|'last_7'|'last_30', // when kind==='preset'
  date?: 'YYYY-MM-DD',                       // when kind==='day'
  from?: 'YYYY-MM-DD', to?: 'YYYY-MM-DD',    // when kind==='range'
  unit: 'day'|'week'|'month'|'rolling7'|'rolling30'|'custom', // how ‹ › steps
  label: string }
```

**`meta` response block** (added by the controller):
```js
{ mode:'day'|'range', preset:string|null, from:'YYYY-MM-DD', to:'YYYY-MM-DD',
  days:number, label:string, isLive:boolean, today:'YYYY-MM-DD' }
```

---

## Task 1: Server — date-window resolution + controller wiring

**Files:**
- Modify: `server/src/controllers/todayReport.controller.js`
- Test: `server/src/controllers/todayReport.controller.test.js`

- [ ] **Step 1: Write the failing tests**

In `server/src/controllers/todayReport.controller.test.js`, add these `it(...)` blocks **immediately before** the closing `});` of `describe('todayReport.controller getTodaySummary', ...)` (after the last existing test):

```js
  it('default (no query) → meta day/today/live, single-day window', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    const aggSpy = mock.method(Order, 'aggregate', async () => [{ totals:[],pipeline:[],byChannel:[],byPayment:[],hourly:[],byTimeSlot:[],topItems:[],deliveryStats:[] }]);
    const sessSpy = mock.method(TableSession, 'find', () => findSelectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    try {
      const res = mockRes();
      await getTodaySummary(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      const m = res.body.meta;
      assert.equal(m.mode, 'day');
      assert.equal(m.preset, 'today');
      assert.equal(m.isLive, true);
      assert.equal(m.from, m.to);
      assert.equal(m.days, 1);
      assert.equal(m.label, 'Today');
      assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(m.today));
      assert.equal(res.body.date, m.from);
    } finally { aggSpy.mock.restore(); sessSpy.mock.restore(); restSpy.mock.restore(); }
  });

  it('?preset=yesterday → past single day, isLive=false', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    const aggSpy = mock.method(Order, 'aggregate', async () => [{ totals:[],pipeline:[],byChannel:[],byPayment:[],hourly:[],byTimeSlot:[],topItems:[],deliveryStats:[] }]);
    const sessSpy = mock.method(TableSession, 'find', () => findSelectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    try {
      const res = mockRes();
      await getTodaySummary(mockReq({ query: { preset: 'yesterday' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      const m = res.body.meta;
      assert.equal(m.mode, 'day');
      assert.equal(m.preset, 'yesterday');
      assert.equal(m.isLive, false);
      assert.equal(m.days, 1);
      assert.equal(m.label, 'Yesterday');
      assert.ok(m.from < m.today);
    } finally { aggSpy.mock.restore(); sessSpy.mock.restore(); restSpy.mock.restore(); }
  });

  it('?preset=this_month → range to-date, from=1st, to=today, live', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    const aggSpy = mock.method(Order, 'aggregate', async () => [{ totals:[],pipeline:[],byChannel:[],byPayment:[],hourly:[],byTimeSlot:[],topItems:[],deliveryStats:[] }]);
    const sessSpy = mock.method(TableSession, 'find', () => findSelectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    try {
      const res = mockRes();
      await getTodaySummary(mockReq({ query: { preset: 'this_month' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      const m = res.body.meta;
      assert.equal(m.mode, 'range');
      assert.equal(m.preset, 'this_month');
      assert.equal(m.label, 'This month');
      assert.ok(m.from.endsWith('-01'));
      assert.equal(m.to, m.today);
      assert.equal(m.isLive, true);
    } finally { aggSpy.mock.restore(); sessSpy.mock.restore(); restSpy.mock.restore(); }
  });

  it('custom ?from&to → range, inclusive days', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    const aggSpy = mock.method(Order, 'aggregate', async () => [{ totals:[],pipeline:[],byChannel:[],byPayment:[],hourly:[],byTimeSlot:[],topItems:[],deliveryStats:[] }]);
    const sessSpy = mock.method(TableSession, 'find', () => findSelectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    try {
      const res = mockRes();
      await getTodaySummary(mockReq({ query: { from: '2020-01-01', to: '2020-01-10' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      const m = res.body.meta;
      assert.equal(m.mode, 'range');
      assert.equal(m.from, '2020-01-01');
      assert.equal(m.to, '2020-01-10');
      assert.equal(m.days, 10);
      assert.equal(m.preset, null);
      assert.equal(m.isLive, false);
    } finally { aggSpy.mock.restore(); sessSpy.mock.restore(); restSpy.mock.restore(); }
  });

  it('rejects from>to, >92-day range, and unknown preset with 400', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    try {
      let res = mockRes();
      await getTodaySummary(mockReq({ query: { from: '2020-02-01', to: '2020-01-01' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400);
      assert.match(res.body.error, /on or before/i);

      res = mockRes();
      await getTodaySummary(mockReq({ query: { from: '2020-01-01', to: '2020-12-31' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400);
      assert.match(res.body.error, /max 92 days/i);

      res = mockRes();
      await getTodaySummary(mockReq({ query: { preset: 'this_decade' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400);
      assert.match(res.body.error, /preset/i);
    } finally { restSpy.mock.restore(); }
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd server && node --test src/controllers/todayReport.controller.test.js`
Expected: FAIL — `res.body.meta` is `undefined` (so `m.mode` throws / asserts fail); the validation cases return 200 instead of 400.

- [ ] **Step 3: Add the date-window helpers**

In `server/src/controllers/todayReport.controller.js`, insert this block **after** the `todayInTZ` function (ends at line 58) and **before** the `/** Operational live statuses ... */` comment (line 60):

```js
const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Add n calendar days to a 'YYYY-MM-DD' string (pure date math, TZ-agnostic). */
function addDaysStr(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
/** Monday of the week containing ymd. */
function startOfWeekStr(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const back = (dt.getUTCDay() + 6) % 7; // days since Monday (Mon=0 … Sun=6)
  dt.setUTCDate(dt.getUTCDate() - back);
  return dt.toISOString().slice(0, 10);
}
function startOfMonthStr(ymd) {
  return `${ymd.slice(0, 8)}01`;
}
function endOfMonthStr(ymd) {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); // day 0 of next month
}
function diffDaysInclusive(fromYmd, toYmd) {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  return Math.round((b - a) / 86400000) + 1;
}

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
/** Human label for a window. Full calendar month → "May 2026". */
function rangeLabel(fromYmd, toYmd) {
  const [fy, fm, fd] = fromYmd.split('-').map(Number);
  const [ty, tm, td] = toYmd.split('-').map(Number);
  if (fromYmd === toYmd) return `${fd} ${MONTHS[fm - 1]} ${fy}`;
  if (fd === 1 && toYmd === endOfMonthStr(fromYmd) && fy === ty && fm === tm) return `${MONTHS[fm - 1]} ${fy}`;
  if (fy === ty && fm === tm) return `${fd}–${td} ${MONTHS[fm - 1]} ${fy}`;
  if (fy === ty) return `${fd} ${MONTHS[fm - 1]} – ${td} ${MONTHS[tm - 1]} ${fy}`;
  return `${fd} ${MONTHS[fm - 1]} ${fy} – ${td} ${MONTHS[tm - 1]} ${ty}`;
}

const PRESET_LABELS = {
  today: 'Today', yesterday: 'Yesterday', this_week: 'This week',
  this_month: 'This month', last_7: 'Last 7 days', last_30: 'Last 30 days',
};
const PRESETS = new Set(Object.keys(PRESET_LABELS));
const MAX_RANGE_DAYS = 92;

/** Compute UTC [start,end), validate span, derive days/isLive. Returns { error } on bad input. */
function finalizeWindow({ fromYmd, toYmd, mode, preset, label }, timezone, today) {
  const { start } = dateRangeInTZ(fromYmd, timezone);
  const { end } = dateRangeInTZ(toYmd, timezone);
  if (!(start instanceof Date) || Number.isNaN(start.getTime()) ||
      !(end instanceof Date) || Number.isNaN(end.getTime())) {
    return { error: 'Invalid date' };
  }
  const days = diffDaysInclusive(fromYmd, toYmd);
  if (days > MAX_RANGE_DAYS) return { error: `Range too large — max ${MAX_RANGE_DAYS} days` };
  const now = Date.now();
  const isLive = start.getTime() <= now && now < end.getTime();
  return { start, end, fromYmd, toYmd, mode, preset: preset || null, label, days, isLive, today };
}

/**
 * Resolve the report window from query params.
 * Priority: preset > from/to > date > default(today). All "now" math is in restaurant TZ.
 * Returns { error } on bad input, else { start, end, fromYmd, toYmd, mode, preset, label, days, isLive, today }.
 */
function resolveWindow(query, timezone) {
  const today = todayInTZ(timezone);

  if (query.preset != null && String(query.preset).trim() !== '') {
    const preset = String(query.preset).trim();
    if (!PRESETS.has(preset)) return { error: 'Invalid preset' };
    let fromYmd, toYmd, mode = 'range';
    switch (preset) {
      case 'today':      fromYmd = today;                 toYmd = today;   mode = 'day'; break;
      case 'yesterday':  fromYmd = addDaysStr(today, -1); toYmd = fromYmd; mode = 'day'; break;
      case 'this_week':  fromYmd = startOfWeekStr(today);  toYmd = today; break;
      case 'this_month': fromYmd = startOfMonthStr(today); toYmd = today; break;
      case 'last_7':     fromYmd = addDaysStr(today, -6);  toYmd = today; break;
      case 'last_30':    fromYmd = addDaysStr(today, -29); toYmd = today; break;
    }
    return finalizeWindow({ fromYmd, toYmd, mode, preset, label: PRESET_LABELS[preset] }, timezone, today);
  }

  if (query.from != null || query.to != null) {
    const fromYmd = String(query.from || '').trim();
    const toYmd = String(query.to || '').trim();
    if (!isYmd(fromYmd) || !isYmd(toYmd)) return { error: 'Invalid date — expected YYYY-MM-DD' };
    if (fromYmd > toYmd) return { error: 'from must be on or before to' };
    const mode = fromYmd === toYmd ? 'day' : 'range';
    return finalizeWindow({ fromYmd, toYmd, mode, preset: null, label: rangeLabel(fromYmd, toYmd) }, timezone, today);
  }

  if (query.date != null && String(query.date).trim() !== '') {
    const d = String(query.date).trim();
    if (!isYmd(d)) return { error: 'Invalid date — expected YYYY-MM-DD' };
    return finalizeWindow({ fromYmd: d, toYmd: d, mode: 'day', preset: null, label: rangeLabel(d, d) }, timezone, today);
  }

  return finalizeWindow({ fromYmd: today, toYmd: today, mode: 'day', preset: 'today', label: 'Today' }, timezone, today);
}
```

- [ ] **Step 4: Wire `resolveWindow` into the controller**

In `getTodaySummary`, replace the current timezone/date block (lines 89–100, from `const timezone = ...` through the `if (!(start instanceof Date) ...)` guard) with:

```js
    const timezone = (req.query.tz && String(req.query.tz).trim()) || restaurant.settings?.timezone || 'Asia/Kolkata';
    const win = resolveWindow(req.query, timezone);
    if (win.error) {
      return res.status(400).json({ error: win.error });
    }
    const { start, end, fromYmd, toYmd, mode, preset, label, days, isLive, today } = win;
```

(The aggregation pipeline and the `TableSession.find({ ... startedAt: { $gte: start, $lt: end } })` query below are unchanged — they already use `start`/`end`.)

- [ ] **Step 5: Add `meta` to the response**

In the `res.json({ ... })` at the end of `getTodaySummary`, change `date: dateRaw,` to `date: fromYmd,` and add a `meta` field as the last property:

```js
    res.json({
      date: fromYmd,
      timezone,
      segment: restaurant.segment || null,
      roleView: req.user?.role || null,
      totals,
      pipeline: pipelineCounts,
      byChannel: channelTemplate,
      byPayment: paymentTemplate,
      byTimeSlot,
      hourly,
      topItems,
      deliveryAvgMinutes,
      meta: { mode, preset, from: fromYmd, to: toYmd, days, label, isLive, today },
    });
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd server && node --test src/controllers/todayReport.controller.test.js`
Expected: PASS — all existing tests (the `date` regex, malformed-date 400, 404, role views, channel `$cond`) plus the 5 new `meta`/validation tests.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/todayReport.controller.js server/src/controllers/todayReport.controller.test.js
git commit -m "feat(dashboard): resolve report window (preset/range/day) in today-summary

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Server — integration tests (real DB, supertest)

**Files:**
- Test: `server/src/controllers/__tests__/todayReport.timezone.test.js`

- [ ] **Step 1: Write the failing tests**

Append to `server/src/controllers/__tests__/todayReport.timezone.test.js` (after the existing `?tz query param` test):

```js
test('?preset=this_month returns range meta to-date', async () => {
  const r = await makeRestaurant('Asia/Kolkata');
  const res = await request(app(r._id)).get(`/r/${r._id}/today?preset=this_month`);
  expect(res.status).toBe(200);
  expect(res.body.meta.mode).toBe('range');
  expect(res.body.meta.preset).toBe('this_month');
  expect(res.body.meta.from.endsWith('-01')).toBe(true);
  expect(res.body.meta.to).toBe(res.body.meta.today);
  expect(res.body.meta.isLive).toBe(true);
});

test('custom ?from&to computes inclusive days, not live', async () => {
  const r = await makeRestaurant('Asia/Kolkata');
  const res = await request(app(r._id)).get(`/r/${r._id}/today?from=2020-01-01&to=2020-01-10`);
  expect(res.status).toBe(200);
  expect(res.body.meta.days).toBe(10);
  expect(res.body.meta.isLive).toBe(false);
});

test('rejects from>to and >92-day ranges with 400', async () => {
  const r = await makeRestaurant('Asia/Kolkata');
  expect((await request(app(r._id)).get(`/r/${r._id}/today?from=2020-02-01&to=2020-01-01`)).status).toBe(400);
  expect((await request(app(r._id)).get(`/r/${r._id}/today?from=2020-01-01&to=2020-12-31`)).status).toBe(400);
});
```

- [ ] **Step 2: Run to verify they fail (then pass after Task 1 is in place)**

Run: `cd server && npx vitest run src/controllers/__tests__/todayReport.timezone.test.js`
Expected: With Task 1 already committed, these PASS. (If run before Task 1, they FAIL — `res.body.meta` undefined / 200 instead of 400.) The 3 existing timezone tests must still PASS.

- [ ] **Step 3: Commit**

```bash
git add server/src/controllers/__tests__/todayReport.timezone.test.js
git commit -m "test(dashboard): integration coverage for report-window meta + validation

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: Client — `reportDates` util (pure date math)

**Files:**
- Create: `client/src/utils/reportDates.js`
- Test: `client/src/utils/__tests__/reportDates.test.js`

- [ ] **Step 1: Write the failing tests**

Create `client/src/utils/__tests__/reportDates.test.js`:

```js
import { describe, it, expect } from 'vitest';
import {
  addDaysStr, startOfWeekStr, startOfMonthStr, endOfMonthStr, diffDaysInclusive,
  labelForRange, presetToSelection, stepSelection, DEFAULT_SELECTION,
} from '../reportDates.js';

describe('date math', () => {
  it('addDaysStr crosses months and leap days', () => {
    expect(addDaysStr('2026-06-08', -1)).toBe('2026-06-07');
    expect(addDaysStr('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDaysStr('2024-03-01', -1)).toBe('2024-02-29');
  });
  it('startOfWeekStr returns Monday', () => {
    expect(startOfWeekStr('2024-01-03')).toBe('2024-01-01'); // Wed → Mon
    expect(startOfWeekStr('2024-01-07')).toBe('2024-01-01'); // Sun → Mon
    expect(startOfWeekStr('2024-01-08')).toBe('2024-01-08'); // Mon → Mon
  });
  it('startOfMonthStr / endOfMonthStr', () => {
    expect(startOfMonthStr('2026-06-08')).toBe('2026-06-01');
    expect(endOfMonthStr('2026-06-08')).toBe('2026-06-30');
    expect(endOfMonthStr('2024-02-10')).toBe('2024-02-29');
    expect(endOfMonthStr('2026-02-10')).toBe('2026-02-28');
  });
  it('diffDaysInclusive', () => {
    expect(diffDaysInclusive('2026-06-01', '2026-06-08')).toBe(8);
    expect(diffDaysInclusive('2026-06-08', '2026-06-08')).toBe(1);
  });
});

describe('labels + presets', () => {
  it('labelForRange', () => {
    expect(labelForRange('2026-06-08', '2026-06-08')).toBe('8 Jun 2026');
    expect(labelForRange('2026-05-01', '2026-05-31')).toBe('May 2026');
    expect(labelForRange('2026-06-01', '2026-06-08')).toBe('1–8 Jun 2026');
  });
  it('presetToSelection carries unit', () => {
    expect(presetToSelection('this_month')).toMatchObject({ kind: 'preset', preset: 'this_month', unit: 'month', label: 'This month' });
    expect(presetToSelection('last_7')).toMatchObject({ unit: 'rolling7' });
    expect(DEFAULT_SELECTION).toMatchObject({ kind: 'preset', preset: 'today' });
  });
});

describe('stepSelection', () => {
  const TODAY = '2026-06-08';
  it('steps a day backward', () => {
    expect(stepSelection({ kind: 'day', unit: 'day' }, { from: '2026-06-07', to: '2026-06-07' }, TODAY, -1))
      .toMatchObject({ kind: 'day', date: '2026-06-06', unit: 'day' });
  });
  it('refuses to step into the future', () => {
    expect(stepSelection({ kind: 'day', unit: 'day' }, { from: TODAY, to: TODAY }, TODAY, 1)).toBeNull();
  });
  it('month back from current to-date yields the full previous month', () => {
    expect(stepSelection({ unit: 'month' }, { from: '2026-06-01', to: '2026-06-08' }, TODAY, -1))
      .toMatchObject({ kind: 'range', from: '2026-05-01', to: '2026-05-31', unit: 'month' });
  });
  it('month forward into current month clamps to today', () => {
    expect(stepSelection({ unit: 'month' }, { from: '2026-05-01', to: '2026-05-31' }, TODAY, 1))
      .toMatchObject({ kind: 'range', from: '2026-06-01', to: '2026-06-08', unit: 'month' });
  });
  it('week back yields a full Mon–Sun week', () => {
    expect(stepSelection({ unit: 'week' }, { from: '2024-01-08', to: '2024-01-14' }, '2024-02-01', -1))
      .toMatchObject({ kind: 'range', from: '2024-01-01', to: '2024-01-07' });
  });
  it('rolling7 shifts the window by 7 days', () => {
    expect(stepSelection({ unit: 'rolling7' }, { from: '2024-01-08', to: '2024-01-14' }, '2024-03-01', -1))
      .toMatchObject({ kind: 'range', from: '2024-01-01', to: '2024-01-07' });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/utils/__tests__/reportDates.test.js`
Expected: FAIL — `Failed to resolve import "../reportDates.js"`.

- [ ] **Step 3: Implement the util**

Create `client/src/utils/reportDates.js`:

```js
/**
 * Pure date helpers for the dashboard report date picker.
 * All inputs/outputs are 'YYYY-MM-DD' strings — calendar math only, no timezone.
 * "today" is always supplied by the caller (server-resolved in restaurant TZ).
 */

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

export function addDaysStr(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
export function startOfWeekStr(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const back = (dt.getUTCDay() + 6) % 7; // days since Monday (Mon=0 … Sun=6)
  dt.setUTCDate(dt.getUTCDate() - back);
  return dt.toISOString().slice(0, 10);
}
export function startOfMonthStr(ymd) {
  return `${ymd.slice(0, 8)}01`;
}
export function endOfMonthStr(ymd) {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
export function diffDaysInclusive(fromYmd, toYmd) {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  return Math.round((b - a) / 86400000) + 1;
}

export function labelForRange(from, to) {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  if (from === to) return `${fd} ${MONTHS[fm - 1]} ${fy}`;
  if (fd === 1 && to === endOfMonthStr(from) && fy === ty && fm === tm) return `${MONTHS[fm - 1]} ${fy}`;
  if (fy === ty && fm === tm) return `${fd}–${td} ${MONTHS[fm - 1]} ${fy}`;
  if (fy === ty) return `${fd} ${MONTHS[fm - 1]} – ${td} ${MONTHS[tm - 1]} ${fy}`;
  return `${fd} ${MONTHS[fm - 1]} ${fy} – ${td} ${MONTHS[tm - 1]} ${ty}`;
}

const PRESET_META = {
  today:      { unit: 'day',       label: 'Today' },
  yesterday:  { unit: 'day',       label: 'Yesterday' },
  this_week:  { unit: 'week',      label: 'This week' },
  this_month: { unit: 'month',     label: 'This month' },
  last_7:     { unit: 'rolling7',  label: 'Last 7 days' },
  last_30:    { unit: 'rolling30', label: 'Last 30 days' },
};
export const PRESETS = Object.keys(PRESET_META);

export function presetToSelection(preset) {
  const m = PRESET_META[preset];
  return { kind: 'preset', preset, unit: m.unit, label: m.label };
}
export const DEFAULT_SELECTION = presetToSelection('today');

/**
 * Step the current selection by one unit. Anchored on the server-resolved window
 * (`resolved.from`/`resolved.to`). Never returns a window past `today` (clamps `to`,
 * or returns null for a pure-future single-day step).
 */
export function stepSelection(sel, resolved, today, dir) {
  const unit = sel?.unit || 'day';
  const { from, to } = resolved;
  let nf, nt;

  switch (unit) {
    case 'week': {
      nf = startOfWeekStr(addDaysStr(from, 7 * dir));
      nt = addDaysStr(nf, 6);
      break;
    }
    case 'month': {
      const pivot = dir < 0 ? addDaysStr(startOfMonthStr(from), -1) : addDaysStr(endOfMonthStr(from), 1);
      nf = startOfMonthStr(pivot);
      nt = endOfMonthStr(pivot);
      break;
    }
    case 'rolling7':  { nf = addDaysStr(from, 7 * dir);  nt = addDaysStr(to, 7 * dir);  break; }
    case 'rolling30': { nf = addDaysStr(from, 30 * dir); nt = addDaysStr(to, 30 * dir); break; }
    case 'custom': {
      const span = diffDaysInclusive(from, to);
      nf = addDaysStr(from, span * dir);
      nt = addDaysStr(to, span * dir);
      break;
    }
    case 'day':
    default: {
      nf = addDaysStr(from, dir);
      nt = nf;
      break;
    }
  }

  if (nf > today) return null;          // whole window is in the future
  if (nt > today) nt = today;           // clamp the tail to today
  if (nf === nt) return { kind: 'day', date: nf, unit, label: labelForRange(nf, nf) };
  return { kind: 'range', from: nf, to: nt, unit, label: labelForRange(nf, nt) };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/utils/__tests__/reportDates.test.js`
Expected: PASS (all cases).

- [ ] **Step 5: Commit**

```bash
git add client/src/utils/reportDates.js client/src/utils/__tests__/reportDates.test.js
git commit -m "feat(dashboard): reportDates util (presets, stepping, labels)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: Client — API client passthrough

**Files:**
- Modify: `client/src/api/todayReport.js`

- [ ] **Step 1: Update the helper**

Replace the contents of `client/src/api/todayReport.js` with:

```js
import axios from './axiosInstance.js';

/**
 * Fetch the dashboard operational report for a window.
 * One of: preset | (from & to) | date | none(=today).
 * @param {string} restaurantId
 * @param {{ date?: string, from?: string, to?: string, preset?: string, tz?: string }} [opts]
 */
export function getTodaySummary(restaurantId, { date, from, to, preset, tz } = {}) {
  const params = {};
  if (preset) params.preset = preset;
  if (from) params.from = from;
  if (to) params.to = to;
  if (date) params.date = date;
  if (tz) params.tz = tz;
  return axios.get(`/restaurants/${restaurantId}/orders/today-summary`, { params });
}
```

- [ ] **Step 2: No standalone test**

This helper is exercised by the Vite build in Task 7 and the manual smoke in Task 8. (The Task 6 card test mocks this module via `vi.mock`, so it does not load the real file.) Just visually confirm the param passthrough matches the server's accepted params (`preset` / `from` / `to` / `date` / `tz`).

- [ ] **Step 3: Commit**

```bash
git add client/src/api/todayReport.js
git commit -m "feat(dashboard): forward from/to/preset in getTodaySummary

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Client — `ReportDatePicker` component

**Files:**
- Create: `client/src/components/owner/todayReport/ReportDatePicker.jsx`
- Test: `client/src/components/owner/todayReport/__tests__/ReportDatePicker.test.jsx`

- [ ] **Step 1: Write the failing test**

Create `client/src/components/owner/todayReport/__tests__/ReportDatePicker.test.jsx`:

```jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { vi, describe, it, expect } from 'vitest';
import ReportDatePicker from '../ReportDatePicker.jsx';
import { presetToSelection } from '../../../../utils/reportDates.js';

const TODAY = '2026-06-08';

function setup(props = {}) {
  const onChange = vi.fn();
  render(
    <ReportDatePicker
      value={props.value || presetToSelection('today')}
      resolved={props.resolved || { from: TODAY, to: TODAY, mode: 'day' }}
      today={props.today === undefined ? TODAY : props.today}
      onChange={onChange}
    />
  );
  return { onChange };
}

describe('ReportDatePicker', () => {
  it('shows the current label', () => {
    setup();
    expect(screen.getByText('Today')).toBeInTheDocument();
  });

  it('disables Next when the window reaches today', () => {
    setup();
    expect(screen.getByLabelText('Next period')).toBeDisabled();
  });

  it('enables Next for a past window', () => {
    setup({ resolved: { from: '2026-06-07', to: '2026-06-07' }, value: { kind: 'day', unit: 'day', date: '2026-06-07', label: '7 Jun 2026' } });
    expect(screen.getByLabelText('Next period')).not.toBeDisabled();
  });

  it('selecting a preset calls onChange', () => {
    const { onChange } = setup();
    fireEvent.click(screen.getByText('Today'));          // open popover
    fireEvent.click(screen.getByText('Yesterday'));      // choose preset
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ kind: 'preset', preset: 'yesterday', unit: 'day' }));
  });

  it('stepping back calls onChange with the previous day', () => {
    const { onChange } = setup({ resolved: { from: '2026-06-07', to: '2026-06-07' }, value: { kind: 'day', unit: 'day', date: '2026-06-07', label: '7 Jun 2026' } });
    fireEvent.click(screen.getByLabelText('Previous period'));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ kind: 'day', date: '2026-06-06' }));
  });

  it('rejects an invalid custom range', () => {
    const { onChange } = setup();
    fireEvent.click(screen.getByText('Today'));          // open popover
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-06-08' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-06-01' } });
    fireEvent.click(screen.getByText('Go'));
    expect(screen.getByText(/on or before/i)).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/components/owner/todayReport/__tests__/ReportDatePicker.test.jsx`
Expected: FAIL — `Failed to resolve import "../ReportDatePicker.jsx"`.

- [ ] **Step 3: Implement the component**

Create `client/src/components/owner/todayReport/ReportDatePicker.jsx`:

```jsx
import { useState, useRef, useEffect } from 'react';
import {
  presetToSelection, stepSelection, labelForRange, diffDaysInclusive, PRESETS,
} from '../../../utils/reportDates.js';

const PRESET_LABELS = {
  today: 'Today', yesterday: 'Yesterday', this_week: 'This week',
  this_month: 'This month', last_7: 'Last 7 days', last_30: 'Last 30 days',
};
const MAX_RANGE_DAYS = 92;

/**
 * Compact date control for the Today's report card.
 * `‹ ›` step the selection (anchored on the server-resolved `resolved` window);
 * the popover offers presets, a single-day pick, and a custom range.
 */
export default function ReportDatePicker({ value, resolved, today, onChange }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [rangeErr, setRangeErr] = useState('');
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false); };
    const onEsc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onEsc);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onEsc); };
  }, [open]);

  const canStep = !!resolved && !!today;
  const forwardDisabled = !canStep || resolved.to >= today;

  const step = (dir) => {
    if (!canStep) return;
    const next = stepSelection(value, resolved, today, dir);
    if (next) onChange(next);
  };

  const pickPreset = (preset) => { onChange(presetToSelection(preset)); setOpen(false); };

  const pickDay = (e) => {
    const d = e.target.value;
    if (!d) return;
    onChange({ kind: 'day', date: d, unit: 'day', label: labelForRange(d, d) });
    setOpen(false);
  };

  const applyRange = () => {
    setRangeErr('');
    if (!from || !to) { setRangeErr('Pick both dates'); return; }
    if (from > to) { setRangeErr('From must be on or before To'); return; }
    if (diffDaysInclusive(from, to) > MAX_RANGE_DAYS) { setRangeErr(`Max ${MAX_RANGE_DAYS} days`); return; }
    onChange({ kind: 'range', from, to, unit: 'custom', label: labelForRange(from, to) });
    setOpen(false);
  };

  const activePreset = value?.kind === 'preset' ? value.preset : null;

  return (
    <div ref={rootRef} className="relative inline-flex items-center gap-1">
      <button
        type="button" aria-label="Previous period" disabled={!canStep}
        onClick={() => step(-1)}
        className="rounded-lg border border-gray-200 px-2 py-1 text-gray-600 hover:bg-gray-50 disabled:opacity-40"
      >
        &lsaquo;
      </button>

      <button
        type="button" onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1 text-sm font-medium text-gray-800 hover:bg-gray-50"
      >
        <span>{value?.label || 'Today'}</span>
        <span className="text-gray-400" aria-hidden>&#9662;</span>
      </button>

      <button
        type="button" aria-label="Next period" disabled={forwardDisabled}
        onClick={() => step(1)}
        className="rounded-lg border border-gray-200 px-2 py-1 text-gray-600 hover:bg-gray-50 disabled:opacity-40"
      >
        &rsaquo;
      </button>

      {open && (
        <div role="dialog" className="absolute right-0 top-9 z-20 w-64 rounded-xl border border-gray-100 bg-white p-3 shadow-lg">
          <ul className="space-y-1">
            {PRESETS.map((p) => (
              <li key={p}>
                <button
                  type="button" onClick={() => pickPreset(p)}
                  className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-sm hover:bg-gray-50 ${activePreset === p ? 'font-semibold text-orange-600' : 'text-gray-700'}`}
                >
                  <span>{PRESET_LABELS[p]}</span>
                  {activePreset === p && <span aria-hidden>&#9679;</span>}
                </button>
              </li>
            ))}
          </ul>

          <div className="my-2 border-t border-gray-100" />

          <label className="block text-xs font-medium text-gray-500">Pick a day</label>
          <input
            type="date" max={today || undefined} onChange={pickDay}
            className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-1 text-sm"
          />

          <div className="my-2 border-t border-gray-100" />

          <label className="block text-xs font-medium text-gray-500">Custom range</label>
          <div className="mt-1 flex items-center gap-1">
            <input type="date" max={today || undefined} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" className="w-full rounded-lg border border-gray-200 px-2 py-1 text-sm" />
            <span className="text-gray-400" aria-hidden>&rarr;</span>
            <input type="date" max={today || undefined} value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" className="w-full rounded-lg border border-gray-200 px-2 py-1 text-sm" />
          </div>
          {rangeErr && <p className="mt-1 text-xs text-rose-600">{rangeErr}</p>}
          <button
            type="button" onClick={applyRange}
            className="mt-2 w-full rounded-lg bg-orange-600 px-2 py-1.5 text-sm font-medium text-white hover:bg-orange-700"
          >
            Go
          </button>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/components/owner/todayReport/__tests__/ReportDatePicker.test.jsx`
Expected: PASS (all 6 cases).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/todayReport/ReportDatePicker.jsx client/src/components/owner/todayReport/__tests__/ReportDatePicker.test.jsx
git commit -m "feat(dashboard): ReportDatePicker control (arrows + preset/range popover)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: Client — KpiStrip `isLive` + TodayReportCard wiring

**Files:**
- Modify: `client/src/components/owner/todayReport/KpiStrip.jsx`
- Modify: `client/src/components/owner/TodayReportCard.jsx`
- Test: `client/src/components/owner/__tests__/TodayReportCard.test.jsx`

- [ ] **Step 1: Write the failing test**

Create `client/src/components/owner/__tests__/TodayReportCard.test.jsx`:

```jsx
import { render, screen, act } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../api/todayReport.js', () => ({ getTodaySummary: vi.fn() }));
import { getTodaySummary } from '../../../api/todayReport.js';
import TodayReportCard from '../TodayReportCard.jsx';

function payload(meta) {
  return {
    data: {
      date: meta.from, timezone: 'Asia/Kolkata', segment: 'restro', roleView: 'owner',
      totals: { orders: 0, revenue: 0, aov: 0, cancelled: 0, cancelledAmount: 0, coversEstimate: 0 },
      pipeline: { received: 0, preparing: 0, ready: 0 },
      byChannel: { dine_in: { orders: 0, revenue: 0 }, delivery: { orders: 0, revenue: 0 }, counter: { orders: 0, revenue: 0 }, room: { orders: 0, revenue: 0 } },
      byPayment: { cash: { orders: 0, revenue: 0 }, upi: { orders: 0, revenue: 0 }, card: { orders: 0, revenue: 0 }, online: { orders: 0, revenue: 0 }, unpaid: { orders: 0, revenue: 0 } },
      byTimeSlot: { breakfast: 0, lunch: 0, dinner: 0, late_night: 0 },
      hourly: [], topItems: [], deliveryAvgMinutes: null,
      meta,
    },
  };
}
const TODAY_META = { mode: 'day', preset: 'today', from: '2026-06-08', to: '2026-06-08', days: 1, label: 'Today', isLive: true, today: '2026-06-08' };
const PAST_META = { mode: 'day', preset: 'yesterday', from: '2026-06-07', to: '2026-06-07', days: 1, label: 'Yesterday', isLive: false, today: '2026-06-08' };

describe('TodayReportCard', () => {
  beforeEach(() => { getTodaySummary.mockReset(); });

  it('shows the live header for today', async () => {
    getTodaySummary.mockResolvedValue(payload(TODAY_META));
    render(<TodayReportCard restaurantId="r1" segment="restro" />);
    expect(await screen.findByText("Today's report")).toBeInTheDocument();
    expect(screen.getByText(/refreshes every 30s/)).toBeInTheDocument();
  });

  it('shows "{label} report" + "Showing {label}" for a past window', async () => {
    getTodaySummary.mockResolvedValue(payload(PAST_META));
    render(<TodayReportCard restaurantId="r1" segment="restro" />);
    expect(await screen.findByText('Yesterday report')).toBeInTheDocument();
    expect(screen.getByText('Showing Yesterday')).toBeInTheDocument();
  });

  it('shows "No orders on {label}." for an empty past window', async () => {
    getTodaySummary.mockResolvedValue(payload(PAST_META));
    render(<TodayReportCard restaurantId="r1" segment="restro" />);
    expect(await screen.findByText('No orders on Yesterday.')).toBeInTheDocument();
  });

  it('does not poll for a past window', async () => {
    getTodaySummary.mockResolvedValue(payload(PAST_META));
    render(<TodayReportCard restaurantId="r1" segment="restro" />);
    await screen.findByText('Yesterday report'); // initial fetch resolved + rendered
    vi.useFakeTimers();
    await act(async () => { vi.advanceTimersByTime(90_000); });
    vi.useRealTimers();
    expect(getTodaySummary).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/components/owner/__tests__/TodayReportCard.test.jsx`
Expected: FAIL — current card never renders "Yesterday report"/"Showing Yesterday" (it's hardcoded to "Today's report") and ignores `meta`.

- [ ] **Step 3: Add `isLive` to KpiStrip**

In `client/src/components/owner/todayReport/KpiStrip.jsx`, change the signature and the two affected tiles:

```jsx
export default function KpiStrip({ totals, labels, isLive = true }) {
  const t = totals || {};
  const aovLabel = labels?.aov || 'AOV';
  const aov = t.orders ? t.revenue / t.orders : 0;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      <Tile label="Revenue" value={formatMoney(t.revenue || 0)} hint={isLive ? 'Incl. in-flight orders' : undefined} />
      <Tile label="Orders" value={formatInt(t.orders || 0)} />
      <Tile label={aovLabel} value={t.orders ? formatMoney(Math.round(aov)) : '—'} />
      <Tile
        label="Covers"
        value={t.coversEstimate ? formatInt(t.coversEstimate) : '—'}
        hint={t.coversEstimate ? 'Party size sum' : 'No dine-in sessions'}
      />
      <Tile
        label="Cancelled"
        value={formatInt(t.cancelled || 0)}
        hint={t.cancelledAmount ? `${formatMoney(t.cancelledAmount)} voided` : (isLive ? 'None today' : 'None')}
        tone={t.cancelled > 0 ? 'danger' : 'default'}
      />
    </div>
  );
}
```

- [ ] **Step 4: Rewrite TodayReportCard**

Replace the entire contents of `client/src/components/owner/TodayReportCard.jsx` with:

```jsx
/**
 * Today's Report card — dashboard operational truth, now date-navigable.
 *
 * Default = today (live, polls every 30s). The ReportDatePicker lets owners pick any
 * past day or range (this week / this month / last 7 / last 30 / custom). Polling runs
 * only when the selected window includes today (meta.isLive). Un-gated (all plans).
 */

import { useEffect, useState, useCallback, useRef } from 'react';
import { getTodaySummary } from '../../api/todayReport.js';
import { getLabels } from '../../utils/labels.js';
import { DEFAULT_SELECTION } from '../../utils/reportDates.js';
import KpiStrip from './todayReport/KpiStrip.jsx';
import ChannelBreakdown from './todayReport/ChannelBreakdown.jsx';
import PaymentBreakdown from './todayReport/PaymentBreakdown.jsx';
import TopItemsList from './todayReport/TopItemsList.jsx';
import ReportDatePicker from './todayReport/ReportDatePicker.jsx';

const REFRESH_MS = 30_000;

function formatAsOf(date = new Date()) {
  try {
    return date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

function selectionToParams(sel) {
  if (!sel) return {};
  if (sel.kind === 'preset') return { preset: sel.preset };
  if (sel.kind === 'day') return { date: sel.date };
  if (sel.kind === 'range') return { from: sel.from, to: sel.to };
  return {};
}

export default function TodayReportCard({ restaurantId, segment, timezone }) {
  const [selection, setSelection] = useState(DEFAULT_SELECTION);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [asOf, setAsOf] = useState(() => formatAsOf());
  const mounted = useRef(true);

  const fetchSummary = useCallback(async () => {
    if (!restaurantId) return;
    try {
      const params = selectionToParams(selection);
      if (timezone) params.tz = timezone;
      const { data: payload } = await getTodaySummary(restaurantId, params);
      if (!mounted.current) return;
      setData(payload);
      setAsOf(formatAsOf());
      setError('');
    } catch (err) {
      if (!mounted.current) return;
      const msg = err?.response?.data?.error || "Couldn't load the report";
      setError(msg);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [restaurantId, selection, timezone]);

  useEffect(() => {
    mounted.current = true;
    fetchSummary();
    return () => { mounted.current = false; };
  }, [fetchSummary]);

  // Poll only for live (today-inclusive) windows.
  useEffect(() => {
    if (!data?.meta?.isLive) return undefined;
    const id = setInterval(fetchSummary, REFRESH_MS);
    return () => clearInterval(id);
  }, [data?.meta?.isLive, fetchSummary]);

  const labels = getLabels(segment);
  const meta = data?.meta;
  const isLive = !!meta?.isLive;
  const periodLabel = meta?.label || 'Today';
  const title = isLive ? "Today's report" : `${periodLabel} report`;

  const picker = (
    <ReportDatePicker
      value={selection}
      resolved={meta ? { from: meta.from, to: meta.to, mode: meta.mode } : null}
      today={meta?.today || null}
      onChange={setSelection}
    />
  );

  if (loading && !data) {
    return (
      <section className="mb-8">
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900">Today&apos;s report</h2>
          {picker}
        </header>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-gray-100" />
          ))}
        </div>
      </section>
    );
  }

  if (error && !data) {
    return (
      <section className="mb-8">
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900">Today&apos;s report</h2>
          {picker}
        </header>
        <div className="rounded-2xl border border-rose-100 bg-rose-50 p-4 text-sm text-rose-700">{error}</div>
      </section>
    );
  }

  const totals = data?.totals || {};
  const hasActivity = (totals.orders || 0) > 0 || (totals.cancelled || 0) > 0;

  return (
    <section className="mb-8">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
        <div className="flex flex-wrap items-center gap-3">
          {isLive ? (
            <div className="flex items-center gap-2 text-xs text-gray-500">
              <span className="inline-flex h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
              <span>As of {asOf} &middot; <span className="text-gray-400">refreshes every 30s</span></span>
            </div>
          ) : (
            <span className="text-xs text-gray-500">Showing {periodLabel}</span>
          )}
          {picker}
        </div>
      </header>

      <KpiStrip totals={totals} labels={labels} isLive={isLive} />

      {!hasActivity ? (
        <div className="mt-4 rounded-xl border border-gray-100 bg-gray-50 p-6 text-center text-sm text-gray-500">
          {isLive
            ? 'No orders booked yet today. Numbers will populate as orders come in.'
            : `No orders on ${periodLabel}.`}
        </div>
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <ChannelBreakdown byChannel={data?.byChannel} />
          <PaymentBreakdown byPayment={data?.byPayment} />
          <div className="md:col-span-2">
            <TopItemsList items={data?.topItems} />
          </div>
        </div>
      )}
    </section>
  );
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `cd client && npx vitest run src/components/owner/__tests__/TodayReportCard.test.jsx`
Expected: PASS (all 4 cases). If the fake-timer "does not poll" case is flaky in your environment, confirm the assertion holds — the past window has `isLive:false`, so the polling effect early-returns and `getTodaySummary` stays at 1 call.

- [ ] **Step 6: Commit**

```bash
git add client/src/components/owner/todayReport/KpiStrip.jsx client/src/components/owner/TodayReportCard.jsx client/src/components/owner/__tests__/TodayReportCard.test.jsx
git commit -m "feat(dashboard): date-navigable Today's report card (picker + conditional polling)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: Client — pass `timezone` from Dashboard

**Files:**
- Modify: `client/src/pages/owner/Dashboard.jsx:260`

- [ ] **Step 1: Add the prop**

Change line 260 from:

```jsx
        <TodayReportCard restaurantId={restaurantId} segment={restaurant?.segment} />
```

to:

```jsx
        <TodayReportCard restaurantId={restaurantId} segment={restaurant?.segment} timezone={restaurant?.settings?.timezone} />
```

- [ ] **Step 2: Build to verify nothing broke**

Run: `cd client && npx vite build`
Expected: build succeeds (no import/JSX errors).

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/Dashboard.jsx
git commit -m "feat(dashboard): pass restaurant timezone to TodayReportCard

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 8: Full verification (run the whole suite + manual smoke)

- [ ] **Step 1: Run the server tests**

Run: `cd server && node --test src/controllers/todayReport.controller.test.js && npx vitest run src/controllers/__tests__/todayReport.timezone.test.js`
Expected: all PASS.

- [ ] **Step 2: Run the client tests**

Run: `cd client && npx vitest run src/utils/__tests__/reportDates.test.js src/components/owner/todayReport/__tests__/ReportDatePicker.test.jsx src/components/owner/__tests__/TodayReportCard.test.jsx`
Expected: all PASS.

- [ ] **Step 3: Manual smoke (dev servers)**

1. Start the server: `cd server && npm run dev` (needs `server/.env` with `MONGODB_URI`, etc.).
2. Start the client: `cd client && npm run dev`.
3. Log in as an owner and open `/dashboard`.
4. In the "Today's report" header:
   - Default shows **"Today's report"** + the live "refreshes every 30s" indicator.
   - Click `‹` → title flips to **"{date} report"**, shows **"Showing {date}"**, live indicator gone, no polling.
   - Open the popover (`▾`) → pick **This month** → KPIs/breakdowns aggregate over the month; title **"This month report"**.
   - The `›` arrow is **disabled** once the window reaches today.
   - Pick a **custom range** with To before From → inline error, no fetch. A valid range loads.
5. Confirm a free/Starter-plan owner sees the picker too (un-gated).

- [ ] **Step 4: Final commit (if any manual fixes were needed)**

```bash
git add -A
git commit -m "chore(dashboard): date-picker verification fixes

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```
(Skip if nothing changed. Note: this repo has unrelated untracked files in the root checkout — prefer adding specific paths over `git add -A` if any appear in this worktree.)

---

## Verification Summary

- **Backend:** `today-summary` resolves preset/range/day windows in restaurant TZ, returns additive `meta`, validates (`from≤to`, ≤92 days, known preset, YYYY-MM-DD), stays un-gated. Existing tests + 5 new `node:test` cases + 3 integration cases pass.
- **Frontend:** `ReportDatePicker` (arrows + popover) drives `TodayReportCard`; polling only when live; header/empty-state/KPI copy adapt to live-vs-past. `reportDates` util fully unit-tested.
- **No new dependencies.** Native date inputs + pure calendar math.

## Spec Coverage Check

- Single day + range presets (this week/month, last 7/30, custom) → Tasks 1, 3, 5.
- Un-gated → route unchanged in Task 1 (no plan gate added); manual check in Task 8.
- Server-side TZ date math → Task 1 (`resolveWindow`/`todayInTZ`); client only does calendar arithmetic on resolved strings → Task 3.
- Week starts Monday, 92-day cap, "{period} report" title → Tasks 1 (`startOfWeekStr`, `MAX_RANGE_DAYS`), 6 (title).
- Compact control + `‹ ›` + popover, forward-arrow disabled at today, past periods complete / current to-date → Tasks 3 (`stepSelection`), 5.
- Polling only when live; adaptive empty-state/labels → Task 6.
- Tests extend existing `node:test` + add vitest component tests → all tasks.
