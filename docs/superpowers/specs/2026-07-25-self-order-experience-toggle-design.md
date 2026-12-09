# Self-Order Experience Toggle — Design Spec

**Date:** 2026-07-25
**Status:** Draft (design approved in conversation)
**Depends on:** the shipped self-order QR + wallet feature (`settings.selfOrderQr`), the kiosk feature (`KioskApp`), the counter route (`CustomerSessionLayout counterOnly`).

## Problem

Scanning the printed self-order QR opens the **standard PWA menu** (`/r/:id/counter/:token`
→ `CustomerSessionLayout`). The **branded kiosk UI** (`KioskApp` — attract → bento → cart →
token) is a *separate* front-end reachable only at `/r/:id/kiosk` on a dedicated tablet the
owner launches. So the polished self-service experience is tablet-only; customers who scan the
QR get the plain menu.

Owners want to choose which experience the self-order QR opens — the standard PWA menu, or the
branded kiosk-style UI on the customer's own phone. This spec adds a **store-wide toggle** for
that.

## Scope (approved)

- **Store-wide** toggle (not per-spot). The store's single universal self-order QR opens either
  experience for everyone. Per-spot QRs remain a future slice (they don't exist yet).
- **Default `standard`** — no behavior change for existing stores until the owner flips it.
- A **phone-adapted kiosk mode**: reuse `KioskApp` with a `mode` prop; `mode="phone"` strips the
  tablet-only pieces (exit-PIN long-press, idle-reset wipe, attract auto-loop) rather than
  building a separate component.

## What already exists (reused)

- `Restaurant.settings.selfOrderQr` (`paymentMode`) — add `experience` beside it.
- `patchMe` whitelists `selfOrderQr` sub-fields (`restaurant.controller.js`).
- Public config: `getKioskConfig` returns `selfOrderPaymentMode`; the public menu payload
  (`getPublicMenu`) returns `settings.selfOrderPaymentMode`. Add `experience` the same way.
- `useKioskConfig(restaurantId)` hook (`customer-pwa/src/kiosk/useKioskConfig.js`) reads
  `getKioskConfig`.
- `KioskApp` (`customer-pwa/src/kiosk/KioskApp.jsx`): stage machine starting at `'attract'`;
  `useIdleReset({ enabled: stage !== 'attract', ... })`; exit-PIN long-press hotspot
  (`startExitLongPress`/`cancelExitLongPress`, pointer handlers ~line 557); resolves its own
  counter token via the counter-resolution effect; reads `restaurantId` from `useParams`.
- `SessionRoutesCounter` (`customer-pwa/src/SessionRoutes.jsx`) renders
  `<CustomerSessionLayout counterOnly />` as the catch-all route.
- Owner **Self-order QR card** (`client/src/components/owner/SelfOrderQrCard.jsx`) on the Tables
  page, gated to `counter_token`/`hybrid`.

## Components

### 1. Setting (`Restaurant.settings.selfOrderQr.experience`)
```js
experience: { type: String, enum: ['standard', 'kiosk'], default: 'standard' }
```
- `patchMe`: extend the existing `selfOrderQr` whitelist to accept `experience`
  (`['standard','kiosk'].includes(...)`).
- `getKioskConfig`: add `selfOrderExperience: settings?.selfOrderQr?.experience ?? 'standard'`
  to BOTH return branches (enabled + disabled), mirroring `selfOrderPaymentMode`.
- `getPublicMenu`: add `selfOrderExperience` to the returned `settings` object.

### 2. `KioskApp` gains `mode` prop (`'tablet'` default | `'phone'`)
- `mode="phone"` changes:
  - **Start stage**: begin at `'orderType'` (or `'menu'` when only one order type) instead of
    `'attract'` — a phone user doesn't need a "tap to start" attract screen.
  - **Idle-reset OFF**: `useIdleReset({ enabled: mode === 'tablet' && stage !== 'attract', ... })`
    — a personal phone owns its own session; never auto-wipe.
  - **No exit-PIN hotspot**: the long-press pointer handlers + `ExitPinOverlay` render only when
    `mode === 'tablet'`.
  - **Token stage**: no auto-loop back to attract; show "Order more / Done" (the existing token
    screen already offers "order more" — in phone mode "Done" simply stays, no attract reset).
- `mode="tablet"` (default) = today's behavior, unchanged. `KioskApp` still reads `restaurantId`
  from `useParams` and resolves its own counter token — works identically on the `/counter/` route.

### 3. Counter route branches on experience
`SessionRoutesCounter` renders a small gate:
- Fetch the store's config via `useKioskConfig(restaurantId)` (now carrying `selfOrderExperience`).
- While loading → the existing `SessionFallback`.
- `resolveCounterExperience(config) === 'kiosk'` → `<KioskApp mode="phone" />`.
- else → the current `<CustomerSessionLayout counterOnly />` route tree (unchanged).
- Pure helper `resolveCounterExperience(config)` → `'kiosk' | 'standard'` (defaults `'standard'`
  when config missing) — the unit-tested seam.

### 4. Owner toggle (Tables page, by the Self-order QR card)
- A segmented control near `SelfOrderQrCard`: **"Scan opens: [ Standard menu ] [ Kiosk-style ]"**.
- Reads current value from `useRestaurant()` (`settings.selfOrderQr.experience`), writes via
  `patchMe` (`{ settings: { selfOrderQr: { experience } } }`), refetches.
- Icons inline SVG. This gives `selfOrderQr` its first real owner UI home.

## Data flow

```
Owner: Tables page → toggle "Kiosk-style" → patchMe settings.selfOrderQr.experience='kiosk'
Customer scans QR → /r/:id/counter/:token
  SessionRoutesCounter → useKioskConfig → selfOrderExperience
    'kiosk'   → <KioskApp mode="phone">  (branded attract-less bento flow on the phone)
    'standard'→ <CustomerSessionLayout counterOnly>  (today's PWA menu)
  Either way → places a counter order → tokenNumber → wallet + token board (unchanged)
```

## Error handling

- Config fetch fails / missing → `resolveCounterExperience` defaults to `'standard'` (the safe,
  known-good path). Never blank-screen on a config error.
- Invalid `experience` value in `patchMe` body → ignored (whitelist), setting unchanged.
- `KioskApp mode="phone"` with the store's kiosk plan feature off → still works; the kiosk-config
  `enabled:false` branch still returns `selfOrderExperience`, and phone-kiosk is a presentation
  choice, not the gated tablet-kiosk feature. (If we want it plan-gated, gate the *toggle* in the
  owner UI — out of scope here; default `standard` means nothing changes unless explicitly set.)

## Testing

- **Server (vitest + supertest):** `patchMe` accepts `selfOrderQr.experience` (valid) and ignores
  invalid; `getKioskConfig` + `getPublicMenu` expose `selfOrderExperience` (default `standard`).
- **Customer-pwa (vitest, node 22):**
  - `resolveCounterExperience({selfOrderExperience:'kiosk'})==='kiosk'`; missing → `'standard'`.
  - `KioskApp mode="phone"` renders without the exit-PIN hotspot and does not start on an attract
    screen (assert it lands on order-type/menu); `mode="tablet"` still shows attract (existing
    behavior preserved — guard with the existing kiosk tests).
- **Client (vitest):** the toggle renders the current value and calls `patchMe` with the chosen
  `experience`.

## Out of scope (future)

- **Per-spot** experience (needs per-spot QR identity first).
- **Customer-chooses** chooser screen.
- **Plan-gating** the kiosk-style phone experience behind the `kioskMode` feature.
- Any change to the dedicated tablet kiosk (`/kiosk`) launch flow.
