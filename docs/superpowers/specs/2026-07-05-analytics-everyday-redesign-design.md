# Analytics Page — "Everyday" Redesign — Design Spec

**Date:** 2026-07-05
**Status:** Approved (brainstorming) — pending implementation plan
**Scope:** Redesign the owner Analytics page (`client/src/pages/owner/AnalyticsPage.jsx`) from a wall of tables into a plain-language, chart-first, glanceable dashboard an owner can understand in ~10 seconds — while keeping **every existing section except the Menu Engineering Matrix**.

## 1. Concept

Two layers on one page:
1. **Everyday summary (top):** a day/period switch, a plain-language headline ("You earned ₹4.2 lakh this month — ₹45,000 more than last month"), 3 big KPIs with ▲/▼ vs the previous period, and "Selling well / Needs a look" movers.
2. **All the detail (below), grouped:** every current section, chart-ified where useful, organized into **Sales & orders · Menu · Customers · Operations**.

Whatever period is selected, the whole page follows it. Language is plain and action-oriented; charts replace tables where a trend matters (daily revenue becomes a line, not a table).

## 2. Period model (the day/period switch)

A segmented control at the top: **Today · Yesterday · This week · This month · Pick a date (custom range)**. **Default = This month** (matches today's last-30-days default; owner can flip to Today).

Each preset resolves to a `{ from, to }` range (existing backend already accepts `from`/`to`):
- Today = today 00:00→now; Yesterday = the full previous day; This week = Mon→today; This month = 1st→today; Custom = user-picked.

**Comparison ("vs" delta) rules:**
- **Single day (Today / Yesterday / a picked single date):** compare to the **same weekday last week** (fairer than "yesterday").
- **Multi-day range (week / month / custom range):** compare to the **immediately preceding period of the same length**.

**Single-day vs multi-day rendering differences:**
- **Trend chart:** single day → **hour-by-hour**; multi-day → **day-by-day**. On a single day, the chart may show a dashed "usual by this hour" projection past "now" (nice-to-have, not required for v1).
- **Movers:** multi-day → "Selling well / Needs a look" by **% change vs the comparison period**; single day → "Selling well / Quiet today" by **count sold** (percentages are noisy intraday).
- **Busiest:** multi-day → busiest **time slot / day**; single day → busiest **hour**.

## 3. Sections (top → bottom) and their data source

| Section | Source endpoint | Notes |
|---|---|---|
| Headline + 3 KPIs (Sales, Orders, Avg bill) with ▲▼ | `overview` (+ prev-period) | deltas are new (see §4) |
| Selling well / Needs a look (movers) | `dishes` (+ prev-period) or overview | new movers computation (see §4) |
| **Sales & orders** — Revenue day/hour (line), Orders by day (bar), Busiest time (bar), Revenue by table | `overview` | daily revenue becomes a chart; hourly added for single-day |
| **Menu** — Money-makers (ranked), All dishes (qty·rev·margin·labels), Size/variant mix (cafe) | `profitability`, `dishes`, `size-breakdown` | "money-makers" = profitability sorted by profit; matrix REMOVED |
| **Customers** — Who's coming in (total/new/returning/repeat + top), Upsell performance | `customer-segments`, `upsell` | mostly as-is, restyled |
| **Operations** — Do this today · reorder (qty + cost) | `purchase-suggestions` | restyled as an action card |

**Removed:** the Menu Engineering Matrix section AND its `menu-matrix` endpoint call (the controller endpoint may stay for now; the page stops calling it).

## 4. Backend changes (`analytics.controller.js`)

1. **Period-over-period deltas.** `getOverview` returns, alongside today's numbers, the **previous comparable period's** totals so the client can show ▲▼. Add a `comparison: { totalRevenue, orderCount, aov }` computed over the prior range per §2 (same-weekday-last-week for single day; preceding same-length range for multi-day). The client renders the delta % and direction. All queries keep the existing `internal.isInternal: { $ne: true }` sales exclusion.
2. **Hourly breakdown for single-day ranges.** When the requested range is a single day, `getOverview` returns `hourly: [{ hour, revenue, orders }]` (0–23) so the trend renders hour-by-hour. Multi-day keeps `daily`. (Cheap: one extra `$group` by hour when `from`/`to` are the same day.)
3. **Movers.** Provide "top gainers / top losers" for the period vs its comparison range: extend `getDishes` (or a small addition to `getOverview`) to return each dish's prior-period quantity so the client can compute % change, OR return a ready `movers: { up: [{name, pct}], down: [{name, pct}] }`. Prefer computing it server-side and returning `movers` to keep the client simple. For single-day, `movers` is by count (top sellers / quietest), not %.

All three are additive; existing response fields stay for backward compatibility. Internal/bogus orders remain excluded everywhere (already true post the check-number/bogus-punch work).

## 5. Frontend structure

The current 566-line single file is rebuilt into focused components under `client/src/pages/owner/analytics/`:
- `AnalyticsPage.jsx` — shell: period switch state, fetch orchestration, error/loading, layout of the sections. Thin.
- `PeriodSwitch.jsx` — the Today/Yesterday/week/month/date segmented control; resolves presets → `{from,to}` + a `granularity` (`day`|`range`) hint.
- `HeroSummary.jsx` — the plain-language headline + tag (green/amber/red) computed from the delta.
- `KpiRow.jsx` + `DeltaChip.jsx` — the 3 big numbers with ▲▼ vs the comparison.
- `Movers.jsx` — "Selling well / Needs a look" (or "Quiet today" on single day).
- `TrendChart.jsx` — recharts area/line; day-by-day or hour-by-hour by granularity.
- `SectionGroup.jsx` — the labeled group header + children.
- Section blocks: `SalesOrders.jsx`, `MenuSection.jsx`, `CustomersSection.jsx`, `OperationsSection.jsx` (each renders the existing data, restyled). Reuse `Card`, `Badge`, `StatCard`.

**Styling:** plain-language copy, tabular-nums for figures, status colours (green up / red down / amber watch) always paired with an ▲▼ glyph + text (never colour alone). Real inline SVG / recharts — no emoji. Mobile: KPIs and two-up blocks collapse to a single column; charts are responsive; tables scroll inside their card.

**Keep:** the PDF export button (regenerate from the new data), the `analytics` plan-feature gate, and owner-only access (unchanged).

## 6. Copy rules (plain language)

- Headline states the number + the comparison in words: "You earned ₹X this {period} — ₹Y more/less than {comparison}."
- KPI deltas: "▲ 12%" with a muted "vs last month" / "vs last Sat".
- Section captions are one plain sentence with the takeaway ("Best day: Sat 21st · ₹22,400"; "7–9 PM brings a third of your orders").
- No analytics jargon: "money-makers" not "menu engineering"; "Needs a look" not "declining SKUs".

## 7. Testing

- **Server:** `getOverview` returns a `comparison` block over the correct prior range (single-day → same weekday last week; multi-day → preceding same-length range); returns `hourly` for a single-day range and `daily` otherwise; `movers` reflects up/down vs comparison (multi-day) and top/quiet by count (single-day); internal orders stay excluded from all of it.
- **Client:** period switch resolves each preset to the right `{from,to}` + granularity; delta chips show ▲/▼ and the correct "vs" label per period; single-day renders hour-by-hour and count-based movers; the menu-matrix section is gone; PDF export still works.

## 8. Out of scope

Menu engineering matrix (removed); manager/staff access (stays owner-only); real-time live updates; the dashed "usual-by-this-hour" projection is optional/deferred; new metrics beyond what the 7 kept endpoints already provide.
