# Dashboard — Today's Report (segment- and role-aware)

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax. Ship Phase 1 before starting Phase 2.

**Goal:** Replace the single "Today's stats" row on `/dashboard` with a rich, segment-aware **Today's Report** section that owners and managers can trust for an at-a-glance read of sales, orders, and channel mix — without opening Analytics.

**Why now:**
- Today's stats tile is hidden for managers because `analytics.controller.assertOwnerAccess` locks them out, while the nav shows them `/dashboard`. That is a silent gap.
- Pulse and shift reports already exist but are secondary surfaces; owners currently open Analytics or Shift Reports for a simple "how are we doing today" check.
- Segments (`cafe`, `qsr`, `cloud_kitchen`, `restro*`, `bar_restro*`) surface different KPIs. The current dashboard is dine-in-centric.

**Non-goals:**
- No COGS / margin / profitability (that stays in Analytics + Menu Doctor).
- No historical comparison charts (Analytics).
- No change to Daily Pulse or Ask Your Restaurant — this sits **above** them as operational truth.
- No changes to kitchen / supervisor / cashier views in this plan (`/dashboard` is owner + manager only today).

**Tech Stack:** Node.js / Express / Mongoose | React 18 + Vite + Tailwind + Zustand

---

## File structure

### Server — new files
| Path | Responsibility |
|---|---|
| `server/src/controllers/todayReport.controller.js` | `GET /orders/today-summary` — one aggregation per restaurant, role + segment aware |
| `server/src/routes/todayReport.routes.js` | Mount under `/api/v1/restaurants` |
| `server/src/controllers/todayReport.controller.test.js` | Integration tests for aggregation shape & role gating |

### Server — modified
| Path | Change |
|---|---|
| `server/src/app.js` | Mount `todayReport.routes.js` |

### Client — new files
| Path | Responsibility |
|---|---|
| `client/src/components/owner/TodayReportCard.jsx` | The section host — fetches, refreshes on socket, picks the segment layout |
| `client/src/components/owner/todayReport/KpiStrip.jsx` | 4-5 big-number tiles (revenue, orders, AOV, cancelled) |
| `client/src/components/owner/todayReport/ChannelBreakdown.jsx` | Channel mix (dine-in / delivery / counter / room-service) — horizontal stacked bar + legend |
| `client/src/components/owner/todayReport/PaymentBreakdown.jsx` | Cash / UPI / card / online split |
| `client/src/components/owner/todayReport/TopItemsList.jsx` | Top 5 items by qty & revenue |
| `client/src/components/owner/todayReport/HourlySparkline.jsx` | 24-hour orders line (mini) — **Phase 2** |
| `client/src/api/todayReport.js` | `getTodaySummary(restaurantId)` |

### Client — modified
| Path | Change |
|---|---|
| `client/src/pages/owner/Dashboard.jsx` | Remove old inline `todayStats` state + `/analytics/revenue` call; mount `<TodayReportCard />` |

---

## Segment-specific layouts

One endpoint powers all segments; the **layout adapts to what is meaningful** for the restaurant type. Segment detection uses `restaurant.segment` and `getLabels(segment)` (already in `client/src/utils/labels.js`).

### `cafe`
Counter + small dine-in / takeaway. Tokens matter, spot-level revenue is marginal.

**KPI strip** (4 tiles):
- Revenue today
- Tickets served
- Avg. spend (`labels.aov`)
- Open tickets (pipeline `received + preparing`)

**Row 2 — Channel mix:** Dine-in (Spot) vs Counter vs Delivery (hide if restaurant has no delivery tables / fleet). Labels: `Spot` per `CAFE_LABELS.table`.

**Row 3 — Payment split** + **Top 5 items** (side by side on ≥md).

**Hourly sparkline** defaults off for cafes (usually low-volume). Show a "Morning rush / Afternoon / Evening" bar instead (re-uses `bySlot` bucketing from `analytics.controller.getOverview`).

### `qsr`
Counter + tokens only. No dine-in tables, no room service.

**KPI strip** (4):
- Revenue
- Tokens served
- Avg. ticket (`labels.aov`)
- Active tokens (pipeline received+preparing)

**Row 2 — Time-slot throughput:** Morning / Afternoon / Evening / Late-night (labels from `QSR_LABELS.breakfast/...`). Sparkline shows tokens per hour — QSR needs this more than any segment.

**Row 3 — Top 5 items** + **Payment split**. Hide channel breakdown (single channel = counter).

### `cloud_kitchen`
Delivery only. No dine-in, no counter.

**KPI strip** (4):
- Revenue
- Orders delivered
- AOV
- On-the-way (pipeline preparing+ready)

**Row 2 — Platform source** (if aggregator integration exists — currently single source, so show "Direct" only; placeholder for post-Dyno). **Delivery time** (avg minutes from `received` → `delivered`).

**Row 3 — Top 5 items** + **Payment split** (online/UPI dominant).

**Hourly sparkline:** on (delivery demand curves matter).

### `restro` (default — traditional dine-in restaurant)
Full mix: dine-in + delivery (optional) + takeaway + maybe room service.

**KPI strip** (5):
- Revenue
- Orders
- AOV
- Covers (guest headcount from `TableSession.guestCount` when present, else —)
- Cancelled

**Row 2 — Channel mix:** Dine-in / Delivery / Counter / Room service (hide room service if `roomService` feature off).

**Row 3 — Payment split** + **Top 5 items**.

**Hourly sparkline:** on.

### `restro_hotel`, `bar_restro`, `bar_restro_hotel`
Same as `restro` layout **plus** when `roomService` feature is on, room-service revenue is a first-class chip in the KPI strip (replaces "Cancelled").

**Bar segments** (`bar_restro`, `bar_restro_hotel`): add a "Beverage ratio" chip under Top items — `beverages.revenue / totalRevenue` — since bars live on drinks mix.

---

## Backend shape

Single endpoint: `GET /api/v1/restaurants/:restaurantId/orders/today-summary`

**Auth:** `requireOwnerOrManager` (no plan gate — this is operational, not analytics).

**Query params:**
- `date=YYYY-MM-DD` (optional, default = today in restaurant timezone)
- `tz=Asia/Kolkata` (optional — default from `restaurant.timezone` or `Asia/Kolkata`)

**Timezone handling:** reuse the `dateRangeInTZ` helper pattern already in `inventory.controller.js`. A single day boundary = `[startOfDay, endOfDay)` in restaurant timezone, converted to UTC Date objects for the Mongo query.

**Aggregation:** one `Order.aggregate` pipeline returns:

```js
{
  date: '2026-04-19',
  timezone: 'Asia/Kolkata',
  totals: {
    orders: 42,               // non-cancelled
    revenue: 18340,           // sum(total) of non-cancelled
    aov: 436.67,              // revenue / orders
    cancelled: 3,             // count, status=cancelled
    cancelledAmount: 820,
    coversEstimate: 58,       // sum TableSession.guestCount for dine-in sessions today
  },
  pipeline: { received: 4, preparing: 5, ready: 2 },   // live — also emitted on socket
  byChannel: {
    dine_in:  { orders: 28, revenue: 13400 },
    delivery: { orders:  8, revenue:  3220 },
    counter:  { orders:  6, revenue:  1720 },
    room:     { orders:  0, revenue:     0 },          // from tableType when present
  },
  byPayment: {
    cash:   { orders: 19, revenue: 7400 },
    upi:    { orders: 14, revenue: 6200 },
    card:   { orders:  6, revenue: 3100 },
    online: { orders:  3, revenue: 1640 },
    unpaid: { orders:  0, revenue:    0 },             // paymentMethod null on non-cancelled
  },
  byTimeSlot: {
    breakfast: 2300, lunch: 7100, dinner: 8600, late_night: 340,
  },
  hourly: [                                            // 24 entries for today
    { hour: 0, orders: 0, revenue: 0 }, ...
    { hour: 13, orders: 12, revenue: 4800 }, ...
  ],
  topItems: [
    { menuItemId: '...', name: 'Masala Dosa', qty: 14, revenue: 1680 },
    ...5 max
  ],
  beverageRatio: 0.34,                                 // only if segment ∈ bar_*
  deliveryAvgMinutes: 28,                              // only if segment === 'cloud_kitchen' or has delivery
  segment: 'restro',                                   // echoed for the client
  roleView: 'owner' | 'manager',                       // echoed — drives client feature toggles
}
```

**Status filter:** `status ∈ { served, delivered, ready, preparing, received }` for totals; `cancelled` separately. We include in-flight orders (not yet served) in `revenue` so owners see "money made today so far" honestly. This matches how owners read daily numbers — `status ∈ served/delivered` only is stale until end of day. Document this clearly in the UI tooltip.

**Cancelled** is always excluded from `totals.revenue`. Placeholder / test orders (`isPlaceholder`, `isDummy`) are excluded (reuse existing Order filters from `analytics.controller`).

**Role gating** inside the controller:
- `owner` + `manager` → full payload.
- Manager sees the same fields today (explicit decision for this phase). Future: a `plan.roleScopes` map can strip `byPayment.cash` if an owner wants to hide cash totals from a manager.
- Supervisor / cashier / kitchen → 403 (they don't reach `/dashboard`; if they hit the endpoint directly, deny).

**Socket refresh:** emit `today-summary:bumped` on each `order:new`, `order:updated`, and `order:cancelled` (debounced 1s per restaurant). Client subscribes and refetches. Alternatively, reuse the existing `fetchPipeline` 30s interval and just refetch summary alongside it. Pick the simpler one in Phase 1 = interval; upgrade to socket bump in Phase 2.

---

## Phases

### Phase 1 — Backend + vertical MVP (3–4h)
Goal: `restro` segment owner sees the new card end-to-end.

- [ ] Create `todayReport.controller.js` with timezone helper (lift from `inventory.controller.js`).
- [ ] Build the aggregation pipeline (one `$match` by date range + restaurant; `$facet` for totals / channel / payment / hourly / topItems).
- [ ] Unit test the pipeline against a seeded restaurant (reuse `seed-stock-logs.js` pattern — add orders).
- [ ] Wire `todayReport.routes.js` in `app.js`.
- [ ] Create `client/src/api/todayReport.js`.
- [ ] Create `TodayReportCard.jsx` with `restro` layout only (KPI strip + channel bar + payment strip + top items).
- [ ] Mount in `Dashboard.jsx`, remove the old `todayStats` block.
- [ ] 30-second refresh interval (reuse `fetchPipeline` cadence).
- [ ] Manual verify on Sip & Kush test store (has seeded stock but likely no orders — seed a few).

**Acceptance:** Owner logs in → sees accurate today's revenue / orders / AOV that match what Analytics shows for the same date. Manager logs in → same card renders (no silent empty state).

### Phase 2 — Segment variants (2–3h)
- [ ] Extract `CAFE`, `QSR`, `CLOUD_KITCHEN`, `DEFAULT` layout components.
- [ ] Add `HourlySparkline.jsx` (pure SVG, no chart library — 60 lines).
- [ ] QSR layout: time-slot throughput + sparkline.
- [ ] Cloud kitchen: delivery avg-minutes chip (`deliveryAvgMinutes` from new aggregation — diff between `createdAt` and `deliveredAt`).
- [ ] Cafe: slot chips instead of sparkline.
- [ ] Bar segments: beverage ratio (group by `MenuItem.category === 'beverages'`).
- [ ] Room service chip for `restro_hotel` + `bar_restro_hotel` when `hasPlanFeature(restaurant, 'roomService')`.

**Acceptance:** Switch a test restaurant's segment, reload dashboard → layout adapts without errors. Labels match `getLabels(segment)`.

### Phase 3 — Socket-driven live updates (1–2h)
- [ ] Debounced `today-summary:bumped` emit from `src/sockets/order.socket.js` on new / updated / cancelled.
- [ ] Subscribe in `TodayReportCard`; refetch on event.
- [ ] Visual "live" dot next to the card title.

**Acceptance:** Place a test order from PWA → Dashboard updates within 2s without manual refresh.

### Phase 4 — Polish & share (1h)
- [ ] Export-as-PNG button (html-to-image) for the KPI strip — owners share daily snapshot on WhatsApp.
- [ ] Copy-as-text ("Today: ₹18,340 / 42 orders / ₹437 AOV").
- [ ] Empty state when 0 orders today (friendly, not scary).
- [ ] Manager role does not see the "Export" button (owner-only action).

---

## Data-access decisions (called out so nothing slips)

| Decision | Why |
|---|---|
| Revenue includes in-flight orders (not just `served/delivered`) | Owners read "today" = money booked so far. A kitchen-side order at ₹1,200 that's still `preparing` is real revenue. Document in tooltip. |
| Cancelled excluded from revenue, shown as a separate chip | Keeps the headline number clean. |
| `coversEstimate` uses `TableSession.partySize` when set | Field confirmed in `TableSession.js:43` (not `guestCount`). Falls back to `—` to avoid a fake number. |
| Payment method `null` bucketed as `unpaid` | Honest: covers tabs-still-open. Not an error. |
| Top items uses `Order.items[]` not a separate collection | One aggregation, no joins needed. |
| Segment switch is pure frontend | One backend shape. Server doesn't need to know what the UI draws. |
| No plan gate | Today's numbers are operational, not AI — must work for Starter. |

---

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| Aggregation slow on large daily order counts (>2k) | Single indexed `createdAt` query + `$facet`. Benchmark on a test restaurant with 5k orders before ship. Fallback: cache per-restaurant for 10s in-memory. |
| Manager sees numbers they shouldn't | Phase 1 shows everything to owner+manager deliberately. A future `roleScopes` map can hide payment or top-item revenue from managers. Not built yet — document the hook. |
| Timezone bugs | Reuse the `dateRangeInTZ` helper already proven in `inventory.controller.js`. Test with a non-IST restaurant. |
| "Live" numbers confuse owners during a dinner shift | The card title shows `As of 7:42pm • Live` so it is clear numbers are rolling. |
| Delivery avg-minutes missing `deliveredAt` timestamp | Fall back to `updatedAt` when `status === 'delivered'`. Verify on real delivery orders. |

---

## Open questions (answer before starting Phase 1)

1. **Covers estimate** — does `TableSession.guestCount` exist and get populated reliably? If not, drop the Covers chip from `restro` layout for Phase 1.
2. **Delivery vs takeaway** — `orderType: 'delivery'` covers both? Need to confirm. Takeaway currently lives under `counter` or `dine_in` with no rider.
3. **Room-service detection** — is `Order.tableType === 'room'` reliably set, or do we need to join `TableSession.room`? Check `room-orders.controller.js`.
4. **Export-as-PNG** — priority or nice-to-have? If owners don't ask for it, defer Phase 4.

---

## Rollout

- Ship Phase 1 + 2 behind no flag — additive UI, existing stats tile is removed only in Phase 1's PR.
- Announce on the test store first (`69a9a9afd8c7faa0e4f76bf3`).
- If any aggregation perf issue surfaces, gate the endpoint behind `flags.todayReportV2 = false` per restaurant and fall back to the old `/analytics/revenue` path.
