# Customer PWA Unification (Retire QsrStage) — Design Spec

**Date:** 2026-06-21 · **Slice 2** of the repairtree backlog.
**Goal:** Every customer scans into the **same standard PWA** (`MenuTab` / `OrdersPage` / `CartPage`). Retire the separate **`QsrStage`** counter experience so cafe/QSR stores stop landing customers on a different UI. Behavior (dine-in session vs counter/takeaway) is driven by the **`Restaurant.settings.fastOrderMode`** setting (built in Slice 1) instead of the URL/`tableType`.

**Trigger:** Kebabji (`kebabji`) + 9 Teas (`9teas`) are cafe-segment stores with **counter-type spots**, so their QR codes route to `/counter/:token` → `QsrStage` (the QSR PWA). Both use the same `/orders` endpoint already; only the customer UI differs.

## 1. Scope & principle

- The **standard PWA** (`MenuTab`/`OrdersPage`/`CartPage` under `SessionRoutesDineIn`) becomes the **single** customer experience. `restro` already uses it — unchanged. cafe/qsr that currently hit `QsrStage` switch to it.
- **`restro` is not touched.** No new restro behavior.
- **Backward-compatible URLs:** printed QR codes already contain `/r/:rid/counter/:token`. Keep that route working — it must render the standard PWA (alias), not 404.

## 2. Architecture changes

### 2.1 Routing (`customer-pwa/src/SessionRoutes.jsx` + `App.jsx`)
- `SessionRoutesCounter` currently renders `QsrStage` for `menu`/`orders`/`cart`. Change it to render the **same components as `SessionRoutesDineIn`** (`MenuTab`/`OrdersPage`/`CartPage`) inside `CustomerSessionLayout` with the existing `counterOnly` flag preserved (it already gates session-skip + upsell behavior). The `/counter/:token` URL is kept purely as an alias so existing printed QRs work.
- Net: both `/t/:token` and `/counter/:token` render the standard PWA. The **route no longer determines the UI** — only order *behavior* differs (§3).

### 2.2 Retire the QSR-only components (`customer-pwa/src/components/qsr/`)
- **Move first, then delete:** `OrderStatusPanel.jsx` (shows the token/order number + ready-to-collect status) — relocate its logic into `OrdersPage` (§4), gated to show prominently for counter/takeaway orders.
- **Delete** (after confirming no remaining imports): `QsrStage.jsx`, `QsrTopBar.jsx`, `CravingGrid.jsx`, `CravingItemList.jsx`, `QsrFullMenu.jsx`, `CartPill.jsx`, `CartSheet.jsx`, `QsrItemCard.jsx`, `UsualCard.jsx`, `WaterNudgePill.jsx`.
- **Drop the QSR-only extras** these provided (not ported): the guided "cravings" decision-tree flow, the QSR upsell prompt, the water nudge. The standard `MenuTab` is a flat menu — that is "the same as cafe/restaurant."
- Remove the now-dead `isCounterRoute`/QSR branches in `CustomerSessionLayout.jsx` that only fed `QsrStage` (the guided-flow phase machine, `qsrUpsellPrompt`, `counterQsrPhase`, the QSR pickup-token UI gate) — keep the session-skip + no-session-order behavior for counter.

## 3. Behavior driven by `fastOrderMode` (not `tableType:'counter'`)

The customer's order *behavior* (running dine-in session vs standalone counter/takeaway) is decided by `Restaurant.settings.fastOrderMode` (Slice 1), surfaced to the PWA via the public menu/resolve payload:
- **`table`** → scanning a spot starts/continues a **dine-in `TableSession`** (running tab), settle at the end.
- **`takeaway`** → each order is **standalone** (no session), shows an **order number / token**, pay-and-collect.
- **`both`** → spots are dine-in sessions; a takeaway is a standalone order. (For the PWA, a scanned spot = dine-in; pure-takeaway counters set `takeaway`.)

The server already branches session-vs-counter on order type at `/orders`; this change makes the PWA *display* + *placement* follow `fastOrderMode` instead of the `counterOnly` route flag. `tableType:'counter'` is no longer the behavior switch (it only affects which QR alias was printed).

**Public payload:** add `fastOrderMode` to the public menu/resolve response (`public.controller.js`) so the PWA can read it (mirror how `segment`/`takeawayEnabled` are already returned).

## 4. Backfill into the standard PWA

- **Token / order-number status:** port `OrderStatusPanel`'s prominent token/order-number + "Ready — collect at the counter" display into **`OrdersPage`**, shown when the order is counter/takeaway (no session). Dine-in keeps its existing "ready at your table" treatment.
- **No-session takeaway placement:** when `fastOrderMode === 'takeaway'`, the PWA places a standalone order (orderType counter, no session) — the same `/orders` payload the counter flow already used. Customer identified by name/phone in localStorage (existing).
- Everything else (cart, menu, order tracking via `order:updated` socket) is the standard PWA's existing behavior.

## 5. Files touched (summary)

| File | Change |
|---|---|
| `customer-pwa/src/SessionRoutes.jsx` | `SessionRoutesCounter` renders MenuTab/OrdersPage/CartPage (not QsrStage) |
| `customer-pwa/src/layouts/CustomerSessionLayout.jsx` | remove QsrStage-only branches; keep counter session-skip behavior |
| `customer-pwa/src/pages/customer/OrdersPage.jsx` | absorb OrderStatusPanel token/collect display for counter/takeaway |
| `customer-pwa/src/pages/customer/MenuPage.jsx`/`MenuTab.jsx` | read `fastOrderMode` for behavior; no UI fork |
| `customer-pwa/src/components/qsr/*` | delete (after moving OrderStatusPanel) |
| `customer-pwa/src/utils/labels.js` | keep segment labels; counter/token wording moves with OrderStatusPanel |
| `server/src/controllers/public.controller.js` | add `fastOrderMode` to the public menu/resolve payload |

## 6. Migration / interim

- **Interim flip: SKIPPED (decided).** Prod check found each cafe has 22 `dine_in` scan-spots (already → standard PWA) + 1 special `counter` table (`tableNumber:0`, "Counter"/"Counter Pickup") that is **dual-purpose**: the `/counter/` menu link AND the server anchor for POS counter orders (`createManualOrder` does `Table.findOne({tableType:'counter'})`). Flipping it to `dine_in` would fix the link but make the next counter POS punch auto-create a new counter table — a messy side effect. Since real scan-spots already serve the standard PWA, the build is the clean fix; no interim data change.
- After this slice ships, counter-type spots are harmless (the alias renders the standard PWA), so **no data migration is required**.

## 7. Testing

- **customer-pwa (vitest under node 22 x64):** `SessionRoutesCounter` renders MenuTab (not QsrStage); a counter token resolves + the menu loads; `OrdersPage` shows the token/order-number + collect status for a counter/takeaway order; placing a takeaway order posts the no-session `/orders` payload; no import of any deleted `qsr/*` file remains; build passes.
- **No-regression:** the dine-in `/t/` flow is unchanged; delivery/kiosk routes untouched.
- NO emoji (the PWA has its own components; keep its existing icon conventions, add no emoji).

## 8. Decisions (resolved 2026-06-21)
- **Scanned spot = dine-in session** under `fastOrderMode:'both'`; pure grab-and-go counters set `fastOrderMode:'takeaway'` for standalone orders. `tableType:'counter'` is no longer the behavior switch.
- **Drop the QSR-only extras** (guided cravings, `UsualCard` "your usual", water-nudge). Keep the standard cafe/dine-in `MenuTab` everywhere. No repeat-order port (YAGNI).
- **Interim spot-flip SKIPPED** (see §6) — build is the clean fix.

## 9. Out of scope
Loyalty/CRM, the guided cravings flow (intentionally dropped), and any restro change.
