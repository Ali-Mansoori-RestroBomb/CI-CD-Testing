# Operating Hours + Business-Day Report Cutover — Design Spec

**Date:** 2026-06-22 · the deferred half of **Slice 5**.

Two related, owner-configurable time features:
1. **Operating hours** — per-day open/close (overnight-aware). When closed, the **customer PWA** shows a "We're closed — opens at HH:mm" banner and **blocks ordering**. Staff/owner POS is unaffected.
2. **Business-day report cutover** — a single configurable "business day starts at" time so a night that runs past midnight (e.g. 5 PM → 2 AM) stays in **one** business day for reports. **Opt-in: default `00:00` = today's exact calendar-day behavior, nothing changes unless set.**

Both store on `Restaurant.settings`; both reuse the existing overnight-wrap + timezone helpers in `server/src/utils/serviceSlots.js`.

---

## A. Schema (`server/src/models/Restaurant.js`, `settings` sub-schema)

Add two fields next to the existing `serviceSlots` / `timezone`:

```js
operatingHours: {
  type: [{
    dayOfWeek: { type: Number, min: 0, max: 6, required: true }, // 0=Sunday … 6=Saturday
    opens:  { type: String, required: true },  // "HH:mm" restaurant-local
    closes: { type: String, required: true },  // "HH:mm"; closes <= opens ⇒ runs past midnight
    closed: { type: Boolean, default: false }, // day off (open never)
  }],
  default: undefined,
},
businessDayStart: { type: String, default: '00:00' }, // "HH:mm"; the report day boundary
```

- `operatingHours` absent/empty ⇒ **always open** (no gating — preserves today's behavior for every existing restaurant).
- `businessDayStart` defaults `'00:00'` ⇒ calendar-day reports (today's behavior).

---

## B. Is-open computation (`server/src/utils/operatingHours.js` — NEW)

Reuse `parseTimeToMinutes` + `getCurrentMinutesInTz` from `serviceSlots.js`. Export:

- **`isRestaurantOpen(restaurant, now = new Date())` → boolean.**
  - If no `operatingHours` (absent/empty) ⇒ `true` (always open).
  - tz = `restaurant.settings?.timezone || 'Asia/Kolkata'`. Compute current day-of-week + minutes-of-day in tz.
  - For **today's** entry: if not `closed`, open when `opens <= closes ? (cur >= opens && cur < closes) : (cur >= opens)` (the second case = an overnight window whose tail is tomorrow).
  - For **yesterday's** entry (the overnight tail): if yesterday is `opens > closes` (wraps) and `cur < closes` ⇒ open. (At 1 AM you're open because *yesterday* opened 5 PM and closes 2 AM.)
  - Open if either matches.
- **`nextOpenTime(restaurant, now)` → `"HH:mm"` | null** — the next `opens` time the restaurant will be open (today if still upcoming, else scan forward up to 7 days; returns the time string for the banner; null if no hours configured or perpetually closed).

Unit-tested in isolation (this is the subtle bit): a Mon 17:00–02:00 window → open at Mon 18:00, open at Tue 01:00, **closed** at Tue 03:00, **closed** at Mon 16:00; a `closed:true` day → never open; no hours → always open.

---

## C. Business-day cutover (`server/src/utils/dateRange.js`)

`dateRangeInTZ(raw, timeZone, period)` currently returns the calendar `[start, end)` in `timeZone`. Add an optional **4th param**:

```js
export function dateRangeInTZ(raw, timeZone, period, startOffsetMinutes = 0) { … }
```

- After computing `start` and `end` as today, shift BOTH by `startOffsetMinutes * 60000` ms. `startOffsetMinutes = 0` ⇒ **byte-identical to today's output** (opt-in safety; all existing callers that omit the param are unchanged).
- The offset is the restaurant-local cutover (`businessDayStart` parsed to minutes). India has no DST and cutovers sit at ~4–6 AM, far from any transition, so adding local minutes to the tz-anchored boundary is correct.
- Effect: business day `D` = `[D 00:00 + cutover, D+1 00:00 + cutover)`. A 1 AM sale (after a 5 PM–2 AM night, cutover 05:00) falls in day `D-1`. Reports stop flipping at midnight.

**Apply the cutover to the financial reports only** (per scope): `todayReport.controller`, `pnlReport.controller` + `pnl.service`, `gstReport.service`, and **`expenses.controller` (`expensesSummary`)**. Each reads `businessDayStart` from the restaurant, converts to minutes (helper `parseTimeToMinutes`, treat missing/`'00:00'` as 0), and passes it as `startOffsetMinutes`.

- **Expenses bonus fix:** `expensesSummary` currently builds the range *naively* (`new Date('${from}T00:00:00.000Z')` — UTC, not tz-aware). Refactor it to use `dateRangeInTZ(from, tz)` / `dateRangeInTZ(to, tz)` with the cutover offset — fixing both the tz bug and adding cutover support in one move.
- **Out of scope:** the inventory stock-report period (`inventory.controller` has its own local range copy) stays on calendar days — it's a stock-period concept, not business-day revenue. Note left in code.

No data migration. With `businessDayStart` unset/`'00:00'`, every report is identical to today.

---

## D. Public API (`server/src/controllers/public.controller.js` + the public order path)

- **Menu/resolve payload:** add `isOpen: boolean` and `opensAt: "HH:mm" | null` (from `isRestaurantOpen` / `nextOpenTime`) to the public menu response (the `res.json({ … })` around the menu resolve).
- **Block ordering when closed:** in the **public/customer order-create path** (the endpoint the PWA calls), if `!isRestaurantOpen(restaurant)` → `403 { error: 'Restaurant is currently closed' }`. Load `settings.operatingHours` + `settings.timezone` in that controller's restaurant fetch.
  - **Only the customer path is gated.** Owner/staff manual orders (Fast POS / take-order via `/orders/manual`) are **NOT** blocked — staff can ring up anytime.

---

## E. Owner settings UI (`client/src/`)

New **`OperatingHoursSettings.jsx`** component, surfaced as a section on `SettingsPage.jsx` (mirror the existing KOT/FastPOS section pattern; saves via `PATCH /restaurants/:id/settings`).

- **Hours editor:** a row per day of the week (Sun–Sat) with **open** + **close** time inputs and a **"Closed"** toggle. A **"Copy Monday to all days"** convenience button. Help text: *"Close before open means the shift runs past midnight (e.g. 5:00 PM → 2:00 AM)."* Empty/unset ⇒ "Always open" shown.
- **Business-day start:** a single time input — *"Business day starts at"* — with help: *"Reports group a night that runs past midnight into one day. Leave 00:00 for normal calendar days. Set to just after you close (e.g. 05:00) for late-night venues."*
- NO emoji — inline SVG / existing client conventions.

---

## F. Customer PWA (`customer-pwa/src/`)

- Read `isOpen` / `opensAt` from the menu payload (via the customer-session context).
- When `isOpen === false`: show a **"We're closed — opens at HH:mm"** banner at the top of the menu (`MenuTab.jsx`, near the existing banners) and **disable the place-order action** (`CartPage.jsx` order button → disabled with the closed reason). Browsing the menu stays allowed.
- When `isOpen !== false` (open, or no hours configured) ⇒ unchanged.

---

## Testing

- **Server (node --test + mongomemory where DB needed):**
  - `operatingHours.js` unit tests (the overnight/yesterday-tail/closed-day/no-hours matrix above) — no DB.
  - `dateRangeInTZ` with `startOffsetMinutes`: `0` ⇒ identical to no-arg (regression); `300` (05:00) ⇒ start/end shifted +5h; monthly/yearly shifted too.
  - `expensesSummary`: with a cutover, an expense at 01:00 on the day after the range end is **excluded**, and one at 01:00 on the first day is attributed to the prior business day (seed + assert).
  - Public order-create: closed ⇒ 403; open / no-hours ⇒ proceeds. Owner `/orders/manual` ⇒ not blocked.
- **Client (vitest, node 22 x64):** OperatingHoursSettings renders 7 day rows + closed toggle + copy-to-all + the business-day-start input, and saves the right `settings` shape. PWA: closed payload ⇒ banner shows + order button disabled.
- Build passes; no-regression on existing report/settings/PWA suites.

## Global constraints
- **Opt-in / default-preserving:** no `operatingHours` ⇒ always open; `businessDayStart` `'00:00'`/unset ⇒ calendar-day reports. Existing restaurants behave exactly as today.
- NO emoji. Server ES modules. Reuse `serviceSlots.js` helpers (don't duplicate the wrap math).
- cafe/qsr/restro all share this (it's a global owner setting), not segment-gated.

## Open decisions (resolve in planning)
- The exact public order-create endpoint/controller to gate (confirm it's the customer path, not `/orders/manual`).
- Whether the closed-block also applies to **delivery** orders (default: yes — same `isRestaurantOpen` gate for all customer-initiated orders).
