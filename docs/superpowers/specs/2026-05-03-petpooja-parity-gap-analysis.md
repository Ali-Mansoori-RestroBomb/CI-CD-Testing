# Petpooja Parity — Gap Analysis & Shipping Plan

**Date:** 2026-05-03
**Owner:** Sahil
**Strategy ref:** `project_pricing_strategy.md` (memory) — free Petpooja-parity, paid AI moat, no upgrade buttons in free tier.

## Goal

Establish what RestroBomb is missing vs Petpooja's free/standard feature set, then sequence the work to close it. Free tier must look complete (no "Pro only" badges on Petpooja-equivalents). AI features remain the paid moat.

---

## Status legend

- ✅ shipped
- ⚠️ partial / needs polish
- ❌ missing
- 🚫 strategic skip (don't build)

**Effort:** S (≤1 wk) · M (1–3 wk) · L (>3 wk)

---

## 1. POS / Billing

| Feature | Status | Notes / Effort |
|---|---|---|
| Counter POS / Quick billing | ✅ | `/qsr-pos` FastPOS shipped |
| KOT printing | ✅ | Shipped 2026-05-02 (Phase 1) |
| GST invoice (PDF) | ✅ | `server/src/services/invoice.service.js` |
| Multiple payment modes (cash/UPI/card/online) | ✅ | `Order.payment.method` enum |
| Manager discounts (item + bill) | ✅ | `server/src/services/sessionBill.service.js` |
| Item void / bill adjustment | ✅ | `Order.items[].billAdjustment` |
| Shift open/close + cash reconciliation | ✅ | `server/src/controllers/shift.controller.js` |
| **Split bill** (split by item / split by guest) | ❌ | **M** — table-service deal-breaker |
| **Cash drawer micro-events** (open/close per txn) | ❌ | **S** — anti-theft angle |
| **Petty cash / expense logging** | ❌ | **S** — operators want "₹500 to vegetable vendor" |

## 2. Menu Management

| Feature | Status | Notes / Effort |
|---|---|---|
| Menu CRUD, categories | ✅ | |
| Modifiers / variants | ✅ | `MenuItem.modifierGroups[]`, `priceVariants[]` |
| Combo / meal builder | ✅ | `comboTemplate.controller.js` |
| Pricing zones (AC/non-AC) | ✅ | |
| Time-based menu (lunch/dinner/happy hour) | ⚠️ | Slot-based exists; UI for time-range scheduling unclear — **S** |
| **Bulk menu import (Excel/CSV)** | ⚠️ | Currently Growth+ gated — **must move to free** |

## 3. Inventory

| Feature | Status | Notes / Effort |
|---|---|---|
| Recipes / BOM | ✅ | |
| Ingredients + stock | ✅ | Unified inventory Phase A–D shipped |
| Daily stock-take + variance | ✅ | `DailyStock` model |
| Waste log | ✅ | |
| Purchase orders | ✅ | |
| Suppliers / vendors | ✅ | |
| Expiry tracking | ✅ | |
| **Recipe food-cost % display in menu editor** | ⚠️ | Data exists; UI surfacing unclear — **S** |
| **Stock variance report (period rollup)** | ⚠️ | Per-day exists; cross-period missing — **S** |

## 4. Table & Floor

| Feature | Status | Notes / Effort |
|---|---|---|
| Tables, sections, zones, QR | ✅ | |
| Visual table map | ✅ | `/table-map` |
| Waitlist | ✅ | `WaitlistEntry` model |
| **Reservations / advance bookings** | ❌ | **M** — fine-dine deal-breaker |

## 5. Aggregators / Online Ordering

| Feature | Status | Notes / Effort |
|---|---|---|
| Swiggy/Zomato sync (Dyno) | ✅ | Shipped 2026-05-02 (rewrite) |
| Unified order screen | ✅ | `/orders` |
| Item stock sync to aggregators | ✅ | `DynoStockChange` |
| Direct online ordering (PWA) | ✅ | `customer-pwa/` — *better than Petpooja* |
| **WhatsApp ordering (catalog → cart deep link)** | ❌ | **M–L** — packaged offering, not a new product |
| Delivery / fleet | ✅ | `fleet-pwa/` rider app |

## 6. Customer / CRM

| Feature | Status | Notes / Effort |
|---|---|---|
| Customer DB (phone, name, history) | ✅ | `Customer` model |
| Repeat customer detection | ✅ | |
| Reviews | ✅ | |
| **Loyalty points / wallet** | ❌ | **M** — biggest CRM gap; competitors lead with this |
| **Feedback / NPS surveys** (post-meal) | ⚠️ | Reviews exist, no structured NPS — **S** |
| **Promotional WhatsApp blasts** | ❌ | **M** — needs Meta cloud API |

## 7. Staff

| Feature | Status | Notes / Effort |
|---|---|---|
| Staff CRUD + roles | ✅ | |
| Captain (waiter) ordering | ⚠️ | Captain role exists; no dedicated waiter PWA — **S–M** to polish `/take-order` for handheld |
| **Attendance / punch-in** | ❌ | **M** — common operator ask |
| **Payroll** | 🚫 | **L** — SKIP; SMBs use Khatabook/Tally |

## 8. Reports / Analytics

| Feature | Status | Notes / Effort |
|---|---|---|
| Today's report | ✅ | `todayReport.controller.js` |
| Live analytics dashboard | ✅ | `/analytics` |
| Shift reports | ✅ | |
| **Item-wise sales report** (date range, free) | ⚠️ | MenuDoctor exists but is AI/paid — **S** to ship a dumb table in free |
| **GST report (period export for CA)** | ❌ | **S** — CA filing requirement |
| **Daily sales summary email** (auto) | ❌ | **S** — retention hook |

## 9. Multi-Location / Chain

| Feature | Status | Notes / Effort |
|---|---|---|
| Branch management | 🚫 | **L** — SKIP; defer until 100+ paying single-outlet customers |

## 10. Integrations / Hardware

| Feature | Status | Notes / Effort |
|---|---|---|
| Thermal printer (LAN/USB/Bluetooth) | ✅ | `printer.service.js` + `print-agent` |
| Payment gateways (Razorpay, Cashfree, etc.) | ✅ | Per-restaurant config |
| **Tally / accounting export** | 🚫 (for now) | **M** — defer until ₹50L+ AOV customer asks |
| **SMS notifications (fallback to WhatsApp)** | ⚠️ | WhatsApp only today — **S** |

---

## Strategic skips (don't build, don't apologize)

- **Payroll** → use Khatabook / RazorpayX
- **Multi-location / franchise** → defer until pulled by market
- **Tally export** → defer until ₹50L+ AOV restaurant asks

These are intentional gaps, not oversights. Free tier should not advertise them.

## GST v2 — deferred (build when pulled, not pre-emptively)

Items deliberately scoped out of the v1 GST report (`2026-05-03-gst-report-design.md`):

| Deferred item | Trigger to build |
|---|---|
| Save customer GSTIN to `Customer` model (cross-visit memory) | Fold into Week 7-8 (CRM/loyalty work touches Customer model anyway) |
| Email the GST report on schedule | Fold into Week 1-2 Daily Summary Email feature (same email infra) |
| GSTR-1 JSON export for direct upload to GSTN portal | Paying CA explicitly asks, OR a chain customer's CA refuses 3rd-party tools |
| HSN-wise summary + multi-rate brackets (5% food + 18% alcohol) | First hotel-restaurant or food-and-bar customer signs up |
| E-invoice (NIC IRN/QR) | A customer crosses ₹5cr/yr turnover (legal threshold). Sizable build (2-3 weeks) |
| B2B capture on take-order / delivery POS paths | Support tickets show demand (expected near-zero) |
| IGST / inter-state sales | Never — restaurants are in-state by definition |

---

## Sequenced shipping plan (8 weeks, single dev stream)

Goal: close every must-close + quick-win gap before the next sales push. Sequenced by *deal-breaker → operator-daily-life → polish*.

### Week 1–2 — Quick-win sweep (foundation for sales pitch)
Ship the items that take days but unlock the "we have everything Petpooja has, free" pitch.

1. **GST report period export** (S) — CA-friendly CSV/PDF for date range
2. **Item-wise sales report (free)** (S) — basic table, date range, sortable. Move out from under MenuDoctor/AI gating.
3. **Daily summary auto-email** (S) — opt-in, sent at shift close
4. **Bulk menu CSV import — un-gate** (S) — remove Growth+ check, polish UX
5. **Petty cash / expense log** (S) — one model + one page
6. **SMS fallback** (S) — wire MSG91 or 2Factor as alt to WhatsApp

**Outcome:** the "free tier complete" pitch becomes truthful. Sales can demo without caveats.

### Week 3–4 — Reservations + Loyalty (deal-breakers)

7. **Reservations / advance bookings** (M) — model, owner page, customer PWA flow, SMS/WA confirmation
8. **Loyalty / wallet** (M) — points-per-rupee, redeem at billing, phone-keyed, owner config

**Outcome:** fine-dine and casual-dining segments stop having a rational reason to stay on Petpooja.

### Week 5–6 — POS table-service polish

9. **Split bill** (M) — split by item, split by guest, partial payments per split
10. **Time-based menu UI polish** (S) — happy hour / lunch-only menu items
11. **Recipe food-cost % in menu editor** (S) — surface existing data
12. **Stock variance period rollup** (S) — week/month variance report

**Outcome:** table-service operators (the highest-AOV segment) have nothing left on their wishlist.

### Week 7–8 — CRM + Staff loop

13. **NPS / structured feedback** (S) — post-meal one-tap survey
14. **Promotional WhatsApp blasts** (M) — segment-based campaign sender via Meta cloud API
15. **Attendance / punch-in** (M) — punch-in PWA for staff, owner dashboard

**Outcome:** CRM and HR loops match Petpooja; AI features now visibly outclass them on top.

### Deferred (track but don't schedule)

- WhatsApp catalog ordering (depends on Meta partnership maturity)
- Captain handheld PWA polish (only if waiter-led tablet pitch wins deals)
- Tally export (only if a real prospect requires it)

---

## Estimated effort

- **Quick-win sweep (Week 1–2):** ~2 dev-weeks
- **Reservations + Loyalty (Week 3–4):** ~3 dev-weeks
- **POS polish (Week 5–6):** ~2.5 dev-weeks
- **CRM + Staff (Week 7–8):** ~3 dev-weeks

**Total: ~10–11 dev-weeks**, fitting an 8-week calendar with light parallelization (frontend + backend in the same week).

---

## Next step (separate work)

After Week 1–2 ships, do the **gating audit**: walk `server/src/config/plans.js` + every `requirePlanFeature(...)` call and decide which existing Growth+/Pro features must move to free (Petpooja-parity) vs stay paid (AI moat). Track in a separate spec.

## Open strategic questions (not blocking the plan)

- Free-tier soft-cap (e.g., 500 orders/month) to force conversion?
- "AI taste" mechanic in free (e.g., 1 Ask query/day) for addiction loop?
- Hardware play: BYOD vs at-cost vs rental, to neutralize Petpooja's ~50k upfront?

These are pricing/positioning calls; revisit after the gap is closed.
