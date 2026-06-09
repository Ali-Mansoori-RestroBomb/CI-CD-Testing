# Dashboard Date Picker — Today's Report → Any Day / Any Range

**Date:** 2026-06-08
**Status:** Design (approved in brainstorming, pending written-spec review)
**Branch:** `enhancement-v2`

## Problem

The dashboard's "Today's report" card is hardcoded to the current day and resets at
midnight (restaurant timezone). An owner who wants yesterday's sale, or this month's
total, has to leave the dashboard and open the **Analytics** page (which is also
Growth+ gated). The dashboard should be the one place an owner manages this — they
should be able to pick a **single past day** or a **range** (this week / this month /
last 7 / last 30 / custom) right on the card.

## Goals

- Add a compact date control to the Today's report card header.
- Support: **single day** (Today, Yesterday, any specific date) **and ranges**
  (This week, This month, Last 7 days, Last 30 days, custom From–To).
- Keep it **un-gated** — available on all plans (matches the card's operational nature).
- Reuse the existing KPI / channel / payment / top-items sub-components unchanged.
- Keep all date math in the **restaurant's timezone**, server-side, to avoid
  browser-timezone bugs on "today" / "this month".

## Non-Goals

- No new Analytics features, charts, or PDF export on the dashboard (that stays in Analytics).
- No socket live-updates (the card already polls; we only refine *when* it polls).
- No per-segment layout variants (still the Phase-1 restro layout for all segments).
- No new date-picker library — use native `<input type="date">` + a hand-built popover.

## Decisions (locked during brainstorming)

| Decision | Choice |
|----------|--------|
| Date scope | Single day **+** range presets |
| Plan gating | **Un-gated** — all plans, no plan-feature check |
| Picker UI | Compact control: label + `‹ ›` arrows + popover (preset list, pick-a-day, custom range) |
| Week start | **Monday**, current week up to today |
| Max custom range | **92 days** (bounds cost on the un-gated endpoint) |
| Card title (non-today) | `"{period} report"` (e.g. "Yesterday report", "This month report") |
| Date library | **None** — native inputs only |

## Architecture Overview

```
ReportDatePicker.jsx  ──selection──▶  TodayReportCard.jsx
   (compact control)                     │  builds query params
                                         ▼
                          api/todayReport.js getTodaySummary()
                                         │  ?preset= | ?from=&to= | ?date=
                                         ▼
        GET /restaurants/:rid/orders/today-summary  (un-gated, requireOwnerOrManager)
                                         │  resolveWindow() in restaurant TZ
                                         ▼
                   todayReport.controller.js  — same $facet, window-driven
                                         │
                                         ▼  { ...existing fields, meta }
```

Single endpoint, single aggregation. The only new server logic is **window
resolution** (turning a preset / range / day into a `[start, end)` UTC pair) and a
small additive `meta` block on the response.

---

## Backend

### Endpoint (unchanged route)

`GET /api/v1/restaurants/:restaurantId/orders/today-summary`
Route + middleware unchanged: `validateObjectId('restaurantId')` →
`requireOwnerOrManager` → `getTodaySummary`. **No plan gate added.**

### Query forms (priority order)

The controller resolves exactly one window from the first matching form:

1. `?preset=<name>` where name ∈
   `today | yesterday | this_week | this_month | last_7 | last_30`
   — resolved against **now in the restaurant timezone**.
2. `?from=YYYY-MM-DD&to=YYYY-MM-DD` — custom inclusive range.
3. `?date=YYYY-MM-DD` — single day (**existing behavior, unchanged**).
4. none → today (**existing default, unchanged**).

`?tz=` continues to override the restaurant timezone (existing behavior, used by tests).

### Window resolution (`resolveWindow`)

A new helper in `todayReport.controller.js`, built on the existing `dateRangeInTZ`
(single day → `[start, end)`) and `todayInTZ` (today as `YYYY-MM-DD` in TZ):

- **Single day** (`date` / `preset=today` / `preset=yesterday`):
  `dateRangeInTZ(dayStr, tz)`.
- **Range** (`from`/`to` or week/month/last_N presets):
  `start = dateRangeInTZ(fromStr, tz).start`, `end = dateRangeInTZ(toStr, tz).end`
  (i.e. through the end of the `to` day).
- **Preset day strings** are computed by calendar arithmetic on `todayInTZ(tz)`:
  - `today` → today
  - `yesterday` → today − 1 day
  - `this_week` → Monday of current week … today
  - `this_month` → 1st of current month … today
  - `last_7` → today − 6 … today (7 days inclusive)
  - `last_30` → today − 29 … today (30 days inclusive)

  Calendar arithmetic on `YYYY-MM-DD` strings is timezone-safe (it's pure date math;
  the TZ only matters for resolving "what is today", which `todayInTZ` already handles).

### Validation

- Each supplied date must match `^\d{4}-\d{2}-\d{2}$` → else `400 { error: 'Invalid date — expected YYYY-MM-DD' }`.
- `preset` must be one of the allowed names → else `400 { error: 'Invalid preset' }`.
- For ranges: `from ≤ to` → else `400 { error: 'from must be on or before to' }`.
- Range span (`end - start`) must be **≤ 92 days** → else
  `400 { error: 'Range too large — max 92 days' }`.
- Resolved `start` must be a valid Date (existing guard retained).

### Response (additive — nothing removed or renamed)

All current fields stay exactly as today (`date`, `timezone`, `segment`, `roleView`,
`totals`, `pipeline`, `byChannel`, `byPayment`, `byTimeSlot`, `hourly`, `topItems`,
`deliveryAvgMinutes`). For back-compat, `date` keeps holding the single-day string when
the request is a single day; for a range it holds the `from` date (callers that read
`date` still get a valid `YYYY-MM-DD`).

A new `meta` object is added:

```jsonc
{
  "meta": {
    "mode": "day" | "range",
    "preset": "this_month" | null,   // the preset name if one was used
    "from": "2026-06-01",            // resolved window start day (YYYY-MM-DD, TZ)
    "to": "2026-06-08",              // resolved window end day (inclusive, YYYY-MM-DD, TZ)
    "days": 8,                        // inclusive day count
    "label": "This month",          // human label for the header
    "isLive": true                   // window includes the current moment → client may poll
  }
}
```

`isLive` is `true` when `start <= now < end` (i.e. the window includes today). The
client uses it to decide whether to poll.

### Aggregation semantics over a window

The `$facet` pipeline is unchanged — it already matches on
`createdAt: { $gte: start, $lt: end }`, so it works for any window. Notes:

- `hourly[24]` over a multi-day window = **hour-of-day totals** across the window
  (a peak-hours pattern). This is intentional and useful; documented in the controller.
- `coversEstimate` sums `TableSession.partySize` for sessions started in the window.
- `deliveryAvgMinutes` averages over deliveries completed in the window.
- `pipeline` (received/preparing/ready live chips) is only operationally meaningful for
  "today"; for past windows it will naturally be ~0 (those orders have moved on). The
  client hides the live pipeline framing for non-live windows (see Frontend).

---

## API Client (`client/src/api/todayReport.js`)

Extend the existing helper to forward the new params (purely additive):

```js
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

---

## Frontend

### `ReportDatePicker.jsx` (new — `components/owner/todayReport/`)

A self-contained, controlled component.

**Props:** `{ value, onChange, timezone }`
**`value` / `onChange` selection shape:**
```js
{ kind: 'preset' | 'day' | 'range',
  preset?: 'today'|'yesterday'|'this_week'|'this_month'|'last_7'|'last_30',
  date?: 'YYYY-MM-DD',          // when kind==='day'
  from?: 'YYYY-MM-DD', to?: 'YYYY-MM-DD',  // when kind==='range'
  label: string }
```

**Layout:** label button in the middle, `‹` / `›` arrow buttons either side, and a `▾`
that toggles a popover. Default selection = `{ kind:'preset', preset:'today', label:'Today' }`.

**Popover** (plain absolute-positioned `div`, closed on outside-click / Esc):
- Radio list of the six presets.
- "Pick a day": native `<input type="date">` (max = today) → emits `kind:'day'`.
- "Custom range": From + To native `<input type="date">` (max = today) + **Go** →
  emits `kind:'range'`. Client-side guard: `from ≤ to` and span ≤ 92 days (mirrors server).

**`‹ ›` stepping** (pure `YYYY-MM-DD` calendar math; no library):
- day / today / yesterday → ± 1 day (emits `kind:'day'`).
- this_week / this_month → ± 1 week / ± 1 month. **A past period is the *complete*
  period** (full Mon–Sun week, full 1st–last-day month); the *current* period is
  to-date (Mon–today, 1st–today). So stepping back from "This month" (Jun 1–8) gives
  full **May 1–31**; stepping forward again returns to "This month" (Jun 1–today).
  Emits `kind:'range'` with label like "May 2026" / "26 May–1 Jun".
- last_7 / last_30 → ± 7 / ± 30 days — a sliding window (label like "26 May–1 Jun").
- **Forward arrow disabled** when the window already reaches today (no future dates).

The picker only produces selection objects; it performs **no fetching**. It does not
need the server to resolve presets for *stepping* (it steps resolved date strings), but
the **initial** preset selections (`today`, `this_week`, etc.) are sent to the server as
`?preset=` so "now" is resolved in the restaurant TZ. (`timezone` prop is used only for
display niceties / computing the initial "today" label if needed.)

### `TodayReportCard.jsx` (modified)

- Hold `const [selection, setSelection] = useState(defaultTodaySelection)`.
- `fetchSummary` builds params from `selection`:
  `kind==='preset'` → `{ preset }`; `kind==='day'` → `{ date }`; `kind==='range'` → `{ from, to }`.
  (Plus existing `tz` if/when passed.)
- **Polling:** keep the 30s interval **only when `data?.meta?.isLive`**. For past
  windows, fetch once and clear the interval.
- **Header:**
  - Title: `data?.meta?.isLive ? "Today's report" : "{meta.label} report"`.
  - Status line: live → existing "As of {asOf} · refreshes every 30s" with the pulse dot;
    non-live → "Showing {meta.label}" (no dot, no "refreshes").
  - Render `<ReportDatePicker value={selection} onChange={setSelection} timezone={...} />`
    in the header row.
- **Empty state:** copy adapts — live → "No orders booked yet today…"; non-live →
  "No orders on {meta.label}."
- **KPI note:** the "Incl. in-flight orders" sub-label under REVENUE only shows when live.
- `ChannelBreakdown` / `PaymentBreakdown` / `TopItemsList` reused **unchanged**.

`Dashboard.jsx` passes `timezone={restaurant?.settings?.timezone}` to the card (it
already loads `restaurant` via `/restaurants/me` and passes `segment`).

---

## Testing

### Backend (`node:test`, mocked Mongoose — extend existing files)

Extend `server/src/controllers/todayReport.controller.test.js` and/or
`__tests__/todayReport.timezone.test.js`:
- Preset resolution for all six presets → correct `meta.{from,to,days,label,mode}` and
  correct `start/end` passed into the (mocked) `Order.aggregate` match.
- Custom `from`/`to` → correct window; `meta.mode==='range'`.
- `date=` single day still works (back-compat) and `meta.mode==='day'`.
- No params → today, `meta.isLive===true` (back-compat).
- `isLive` is `false` for a fully-past window, `true` for windows including today.
- Validation: `from > to` → 400; span > 92 days → 400; bad date format → 400;
  unknown `preset` → 400.
- Timezone correctness: a known TZ produces the expected UTC `start/end` (reuse the
  timezone test's approach).

### Frontend (vitest + Testing Library — new `__tests__/*.test.jsx`)

- `ReportDatePicker`: selecting each preset emits the right selection; `‹ ›` steps the
  day/period correctly; forward arrow disabled at today; custom range rejects `from>to`
  and >92-day spans; popover opens/closes on outside-click/Esc.
- `TodayReportCard`: polls only when `meta.isLive`; renders "{label} report" + "Showing
  {label}" for a past window; empty-state copy switches on live-vs-past. (Mock
  `getTodaySummary`.)

### Development discipline

Follow the repo's TDD skill — write the failing test for each unit before the
implementation.

---

## Files Touched

**Modify**
- `server/src/controllers/todayReport.controller.js` — `resolveWindow` + validation + `meta`.
- `client/src/api/todayReport.js` — forward `from`/`to`/`preset`.
- `client/src/components/owner/TodayReportCard.jsx` — selection state, conditional polling, header/empty-state.
- `client/src/pages/owner/Dashboard.jsx` — pass `timezone` prop.
- `server/src/controllers/todayReport.controller.test.js` (+ timezone test) — extend.

**Create**
- `client/src/components/owner/todayReport/ReportDatePicker.jsx`
- `client/src/components/owner/todayReport/__tests__/ReportDatePicker.test.jsx`
- `client/src/components/owner/__tests__/TodayReportCard.test.jsx` (if not present)

## Risks / Mitigations

- **Cost on the un-gated endpoint** → 92-day cap + presets bound the scan; the heaviest
  preset is Last 30 / This month. (Analytics, which is unbounded-ish, stays gated.)
- **Timezone correctness** → all "now"/"today"/"this month" math is server-side in
  restaurant TZ; client only does calendar arithmetic on already-resolved date strings.
- **Back-compat** → response is strictly additive; `date` param and the no-param default
  are untouched, so any other caller of `today-summary` is unaffected.
- **Pipeline chips for past windows** → semantically meaningless; the card drops the
  "live" framing when `meta.isLive` is false.
