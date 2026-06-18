# Cafe & QSR — Spot-Map-First Order Taking (Design)

**Date:** 2026-06-19
**Status:** Approved design (mockups validated), pending implementation plan
**Branch/worktree:** `repairtree`
**Segments:** cafe + qsr only. **restro (full-service) is untouched.** cloud_kitchen out of scope.
**Mockups:** `.superpowers/brainstorm/` (spotmap-home, running-order, punch-screen, bill-settle, counter-mode, pickup-board-v2).

## 1. Goal & North Star

Make cafe/QSR order-taking so simple an illiterate operator can run it after seeing it once, in **fewer taps than Petpooja**. Everything centers on a **spot map**: colour + icons + tokens over text. Order taking is a strict **two-step** flow, and the screen always returns to the spot map after a punch.

Today's flow is ~6–8 taps with a table-number selector inside Fast POS. The target is ~2 taps with the spot map as the single hub.

## 2. Rollout & Flag

- New per-restaurant flag **`Restaurant.flags.spotMapOrdering`** (boolean).
- **New restaurants:** default **on** at creation (cafe/qsr segments).
- **Existing restaurants:** default **off**; a **superadmin toggle** (per brand/restaurant, on the superadmin restaurant-detail page) flips it on. No self-serve owner toggle in v1.
- The client renders the new spot-map experience when the flag is on, else the current QsrPosPage / TableMapPage / Pickup board unchanged. The current screens are **not modified** — the new experience is additive and reversible.

## 3. The Spot Map (home screen)

The home screen for cafe/qsr when the flag is on. One screen, with a **mode toggle** at top:

- **Spot / Fast-order mode** — a grid of colour-coded spot tiles (physical spots). Both cafe and qsr can use spots.
- **Counter mode** — rapid token punching (no spot needed); see §6.

**Spot tile** shows, at a glance:
- Spot number (large), a **status colour** (top border + tint), and for occupied spots: item count · ₹ running total · customer name (if captured) · elapsed time.

**Status colour language** (a fixed, always-visible legend bar sits on the screen so staff learn it):
- **Green** = Free/empty · **Amber** = Making (preparing) · **Blue** = Ready · **Grey** = Bill asked · **Orange** = Takeaway/token.

**Takeaway / Tokens lane** — a distinct orange-bordered strip below the grid for orders not tied to a physical spot (takeaway/counter), each a token tile colour-coded by status, plus a big **＋ NEW** to start a takeaway order.

**Tap behaviour:**
- Tap a **free** tile → item grid (step 2) for a new order on that spot.
- Tap an **occupied** tile → the **running-order view** (§4).
- Tap **＋ NEW** in the lane → item grid for a new takeaway/token order.

## 4. Running-Order View (tap an occupied spot)

A sheet that slides up over the map showing the live order:
- Header: spot/token + status chip + customer + elapsed.
- **Item lines** with qty + price and a **per-item state dot** (blue = made/served, amber = still cooking).
- Running total.
- Three big actions (real icons): **Add items** (re-opens the item grid for this spot — same 2-tap punch), **Bill** (compact settle sheet, §8), **Ready** (mark order ready).
- Closing the sheet returns to the map.

## 5. Step 2 — Item Grid + Live Cart (the punch screen)

Reached by tapping a free spot / ＋ NEW / Add items. One screen:
- **Favorites-first**: the shop's most-ordered items as image+price tiles on landing (no category drilling). Category chips + search for the long tail.
- **Image + big price, small name** tiles. **Tap = add; tap again = +1.** A qty badge appears on added tiles.
- **Live cart** always visible (side on tablet/desktop, sticky on mobile): line items with **− / qty / +** steppers, then totals: **Item total**, optional **extra charges** (§9), **round-off**, **Grand total**.
- One big **PUNCH** button. On punch:
  - Order is created (existing `createOrder` path), **KOT auto-prints** (already wired in `createOrder` → `printOrderKOT`).
  - **Returns to the spot map** (spot mode) or **clears the cart for the next customer** (counter mode).
- **Real inline-SVG icons only — never emoji** (standing project rule).

## 6. Counter Mode

The toggle's other side, for rapid back-to-back token orders:
- No spot selection — lands straight on the item grid.
- A **live-token strip** across the top: in-progress tokens, colour-coded (Making/Ready), plus **Parked** orders. Tap a token to reopen / add / settle it.
- **Park/hold**: hold a half-built order and start the next; each holds its place.
- **Punch → next token assigned → KOT prints → cart auto-clears** for the next customer. Token appears in the strip and on the map's token lane.

## 7. Pickup / Token Board (cafe "Pickup Board", qsr "Token Board")

Two lanes only: **MAKING** (amber) and **READY · CALL** (blue). Big colour-coded cards, token/spot in huge type.

- **Per-item serve (single-item delivery):** each item line is tappable → that item is marked **served** (struck-through, green) while the rest keep cooking. Card shows progress (e.g. 1/3 served).
- **DONE ALL** serves every remaining item in one tap.
- **Auto-serve:** when the **last** item is served the order auto-closes (status → served) — no separate "mark served" step.
- Card lifecycle: Punch → MAKING → (DONE) → READY · CALL → (PICKED UP) → closed + auto-served, card disappears. **Two taps** across the whole kitchen lifecycle.
- Dine-in spots use the same board; **Settle** (§8) also auto-serves anything still open as a safety net.

## 8. Bill / Settle (compact + customizable)

A compact sheet over the map:
- **Grand total hero** + a compact breakdown (item total · charges · round-off) — **which lines show is owner-customizable** (§8.1).
- **Big payment buttons**: Cash / UPI / Card / Split·Other (real icons), exact-amount default.
- One **SETTLE & SAVE** that: records payment → **auto-serves** any not-yet-served items → closes the session (**spot turns green/free**) → prints the bill (KOT already printed at punch).

### 8.1 Customizable bill
Owner toggles (in Settings) what prints on the bill: logo · GSTIN · customer name/phone · charges line · round-off · footer note · token/spot label · paper width 58/80mm. Stored under `Restaurant.settings.billLayout`.

## 9. Extra Charges (container / packaging / delivery)

- **Preset charge types**, owner-configured: `{ name, type: 'fixed'|'percent', value, autoApplyTo: ['takeaway'|'counter'|'dine_in'|...] }`. Stored on `Restaurant.settings.charges[]`.
- At order time, staff can **toggle preset charges** on/off and **add a one-off ad-hoc charge** (name + amount). Charges are **editable per order** (like Petpooja's container line).
- **Auto-apply**: configured charges with a matching `autoApplyTo` are added automatically (e.g. container charge on every takeaway), still removable per order.
- Charges add to the bill after item total; **round-off** then yields grand total. GST treatment follows the restaurant's food GST rate by default (configurable later; not a v1 blocker).
- Persisted on the order as `Order.charges[]` `{ name, amount }` so the bill, GST report, and P&L see them. Charges flow through the existing bill math (`sessionBill.service` / `billingMath`).

## 10. Customer Capture

- **Off by default** in fast/counter flow (fewer taps); a small **add-customer** affordance is present when wanted. Owner can flip the default via the existing `Restaurant.settings.fastPos.captureCustomer`.

## 11. Data Model Changes

- `Restaurant.flags.spotMapOrdering` (boolean) — the rollout flag.
- `Order.items[].served` (boolean, default false) + `Order.items[].servedAt` (Date) — per-item serve state; order flips to `served` when all non-voided items are served.
- `Order.charges[]` `{ name: String, amount: Number, source: 'preset'|'adhoc', chargeId? }` — extra charges on the order.
- `Restaurant.settings.charges[]` `{ name, type: 'fixed'|'percent', value, autoApplyTo: [String] }` — preset charge types.
- `Restaurant.settings.billLayout` `{ logo, gstin, customer, chargesLine, roundOff, footerNote, tokenLabel, paperWidth }` — bill customization toggles.
- No change to the order `status` enum or `tokenNumber`/`tableType` semantics. Spot orders = `tableType:'dine_in'` with `tableId`; takeaway/counter = `tableType:'counter'` with `tokenNumber` (existing `getNextToken`).

## 12. Backend Touchpoints

- **Order creation** stays `POST /api/v1/orders` → `createOrder` (already auto-prints KOT + emits `order:new`). Add charges handling to the payload + bill math.
- **Per-item serve**: new endpoint `PATCH /restaurants/:rid/orders/:orderId/items/:itemId/serve` (and a `serve-all`), gated `requireKitchen`. Sets item served + flips order to served when all served; emits an `order:updated` so board + map refresh.
- **Settle**: extend the existing bill-done/settle path to auto-serve any unserved items before closing.
- **Charges config**: owner CRUD under `Restaurant.settings.charges` (settings controller); bill customization under `Restaurant.settings.billLayout`.
- Inventory/stock: unchanged — orders still flow through the existing `deductRecipeStock`/`stockMutator` path.

## 13. UX Principles (cross-cutting)

- **Real inline-SVG icons, never emoji.**
- **Colour + token/number + icon over text**; always-visible colour legend.
- **Fewest taps**: favorites-first grid, tap-to-add/increment, auto-return after punch, one-tap per kitchen transition, one-tap settle.
- **One layout to learn** — Spot and Counter modes share the same item grid; only the home differs.

## 14. Phasing

- **Phase 1 — Core flow (flagged):** spot-map home (colour states, legend, takeaway lane, mode toggle), 2-tap punch (item grid + live cart, favorites-first, tap-to-add), running-order view, counter mode (live tokens, park, auto-reset), Fast POS table-number removal. Customer capture off by default.
- **Phase 2 — Board + serve:** Pickup/Token board redesign with per-item serve + DONE ALL + auto-serve on last item; settle auto-serves. Adds `Order.items[].served/servedAt` + the serve endpoints.
- **Phase 3 — Charges + bill:** preset/ad-hoc extra charges (auto-apply takeaway), round-off, compact Settle sheet, customizable bill layout.

Each phase ships independently behind `spotMapOrdering`.

## 15. Testing

- **Backend:** per-item serve endpoint (item flips, order auto-serves when last item served, voided items ignored); charges math (fixed + percent, auto-apply by order type, ad-hoc); settle auto-serve; flag gating.
- **Frontend:** spot-map renders colour states + legend; tap free → punch → returns to map; tap occupied → running order; counter punch → token + cart clears; board per-item serve + DONE ALL; bill shows configured lines only; no emoji (assert inline SVG).
- **Tap-count check:** landing → punched ≤ 3 taps for a favorites item.

## 16. Non-Goals (v1)

- restro (full-service) flow unchanged.
- No menu-management redesign; favorites are derived from order history.
- No self-serve owner toggle for the rollout flag (superadmin only).
- GST treatment of charges beyond "follow food rate" is deferred.
- Custom RBAC is unrelated and remains deferred.
