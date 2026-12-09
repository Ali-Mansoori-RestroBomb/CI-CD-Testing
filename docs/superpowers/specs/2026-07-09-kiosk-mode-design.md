# Kiosk Mode — Dedicated Self-Service Experience (Design)

**Date:** 2026-07-09
**Status:** Design — pending review
**Scope:** Customer PWA only. Kiosk mode is built as a **distinct, self-contained experience** kept separate from the QR-scan flow. A future, separate spec covers refreshing the QR-scan PWA.

## 1. Goal

The customer PWA already supports two ways to order that must stay **separate**:

- **QR-scan mode** — a customer scans a table/counter QR on their **own phone** (`/r/:id/t/:token`, `/r/:id/counter/:token`). Unchanged by this work.
- **Kiosk mode** — a **shared, locked tablet** at the store that anyone walks up to, orders on, and which resets for the next customer.

Today kiosk mode (`/r/:id/kiosk`) is a thin redirect that reuses the counter flow. This spec replaces it with a **purpose-built, big-touch, self-service kiosk experience** with new functionality (attract screen, dine-in/takeaway, configurable payment incl. self-pay, auto-reset + privacy wipe, owner launch + exit-PIN lock).

**Non-goals:** redesigning the QR-scan PWA; new payment processor (reuse the store's existing gateway); table-number entry for kiosk dine-in (dine-in is token-only in v1).

## 2. Architecture — Approach A (approved)

A **dedicated kiosk route tree** with its own screen components, reusing the **backend/data layer** (menu, cart, order placement, payment) — not the QR-scan UI.

- Keep `/r/:restaurantId/kiosk/*` → new `SessionRoutesKiosk` mounting a **KioskApp** state machine (not `CustomerSessionLayout`).
- **Extract shared ordering logic** out of the 2,370-line `CustomerSessionLayout` into reusable hooks consumed by **both** modes:
  - `useMenuData(restaurantId, tableToken)` — menu fetch, category/slot/stock filtering, zone pricing.
  - `useCart(restaurantId, context)` — cart state, add/update/remove, variant + modifier handling, totals.
  - `usePlaceOrder(context)` — builds and submits the order via the existing public order API.
  - `usePayment(order, mode)` — kicks off self-pay via the existing gateway and polls for confirmation.
  These hooks are the well-defined interface between the two UIs; the QR-scan layout is refactored to consume them (behavior-preserving) so kiosk isn't a fork of the ordering logic.
- Kiosk screen components live under `customer-pwa/src/kiosk/` and are **only** used by kiosk. `CustomerSessionLayout` keeps the QR-scan UI. The two never import each other's screens.

**Why:** matches "keep both separate", avoids duplicating backend logic, purpose-builds kiosk UI for touch/attract/reset, and de-tangles an overgrown file.

## 3. Kiosk flow (customer-facing)

A single-page state machine: `attract → orderType → menu → cart → details → payment → token → (reset) → attract`.

1. **Attract (idle)** — full-screen brand, looping hero image/video, rotating bestsellers. **Any tap → Order type.** Locked (no chrome, can't navigate out).
2. **Order type** — **Dine-in** or **Takeaway** (only the store's enabled types show). Dine-in is **token-only** (staff seats the guest); no table entry in v1.
3. **Menu** — sticky big **category rail** + search; item cards. Simple items → **"Add"** (one tap). Items with size/add-ons → **"Customize"** → slide-up sheet: **size (required single-select, pre-selects popular)**, **add-ons (optional toggles, +price)**, **quantity stepper**, **Add button showing live line total**. Persistent **cart bar** (live count + total). Big touch targets (≥44–56px), veg/non-veg mark on every item.
4. **Cart** — review/edit qty, remove, "add more", total → **Checkout**.
5. **Details** — **name + phone** via an **on-screen keypad** (kiosk has no OS keyboard). Both configurable as required/optional per store.
6. **Payment** — driven by the store's **kiosk payment setting**:
   - **Counter-only:** skip payment; order placed **unpaid**; token shows "Pay ₹X at counter".
   - **Self-pay-only:** show **UPI QR / online gateway** with countdown; **poll for success** → order confirmed (paid) → token. Timeout/Cancel → fall back to pay-at-counter.
   - **Both:** customer chooses "Pay now" or "Pay at counter".
   Uses the store's **existing payment gateway** (the one online orders already use). Orders reach the **KDS / counter** exactly like a scan-to-order counter order.
7. **Token** — big glanceable number, pay-at-counter amount or "Paid ✓", optional ETA / "we'll call your number".
8. **Auto-reset** — countdown (default 15s, configurable). **"Done"** resets now; **"Order more"** keeps the session for a second order. On reset, **privacy wipe**: clear cart, name, phone, payment state → Attract.
9. **Idle timeout** — no touch for ~60s mid-order → "Still there?" prompt → reset to Attract, clearing data.

## 4. Owner side

**Settings → Kiosk** panel (one place, per store):
- Kiosk mode on/off
- Payment mode: **Counter / Self / Both**
- Order types: Dine-in, Takeaway toggles
- Ask name (on/off), Ask phone (on/off)
- Auto-reset seconds (default 15)
- **Exit PIN** (4-digit, set/change)
- **Launch kiosk on this device** (opens the locked kiosk full-screen here) **and** a **kiosk URL / QR** to open on any tablet.

**Lock & exit:** in kiosk the PWA runs full-screen with no visible exit and the flow can't navigate to non-kiosk pages. A **hidden 3-second corner long-press** opens a **staff PIN pad**; correct PIN clears the kiosk flag and exits to normal; wrong PIN shakes and resets. Optional screen wake-lock so the tablet doesn't sleep.

## 5. Data model

Add `Restaurant.settings.kiosk`:
```
kiosk: {
  enabled: Boolean (default false),
  paymentMode: 'counter' | 'self' | 'both' (default 'counter'),
  orderTypes: { dineIn: Boolean, takeaway: Boolean } (default both true),
  askName: Boolean (default true),
  askPhone: Boolean (default true),
  autoResetSeconds: Number (default 15),
  exitPinHash: String (hashed 4-digit PIN),
}
```
Gated by the existing `kioskMode` plan feature (already in the 54-key set). No new collections. Kiosk orders reuse the existing `Order` shape (source counter/kiosk; carry `orderType` dine_in/counter).

## 6. Components (new, under `customer-pwa/src/kiosk/`)

`KioskApp` (state machine + lock/idle) · `AttractScreen` · `OrderTypeScreen` · `MenuScreen` + `ItemSheet` · `CartScreen` · `DetailsScreen` (keypad) · `PaymentScreen` (+ `SelfPayQr`) · `TokenScreen` · `ExitPinOverlay`. Shared hooks (§2) under `customer-pwa/src/hooks/ordering/`.

Owner: `KioskSettingsSection.jsx` (dashboard) + `LaunchKioskButton` / kiosk-QR.

Backend: `resolve-counter` public endpoint already exists; add settings read/write for `settings.kiosk` (owner-authed) and an exit-PIN verify. Order + payment reuse existing endpoints.

## 7. Error handling

- Kiosk can't resolve counter → friendly retry (exists today).
- Self-pay timeout/failure → fall back to pay-at-counter, order still placeable; never leave a customer stuck.
- Network blip mid-order → cart persists in session until reset.
- Wrong exit PIN → shake, no lockout state leaked to customer.

## 8. Testing

- Unit: hooks (`useCart` totals with variants+add-ons; `usePayment` poll states).
- Component: each kiosk screen; ItemSheet size-required + add-on totals; DetailsScreen keypad validation.
- Flow: attract→token happy paths for counter / self / both; auto-reset privacy wipe clears name/phone/cart; idle timeout resets.
- Lock: corner long-press → PIN → exit; wrong PIN rejected.
- Regression: QR-scan flow unchanged after hook extraction (existing PWA tests green).

## 9. Out of scope / later

QR-scan PWA visual refresh (separate spec, next). Kiosk dine-in table-number entry. Printed token slips. Multi-language. Per-device kiosk names/registry.
