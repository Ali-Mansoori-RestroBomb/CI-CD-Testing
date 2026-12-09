# Self-Order QR — Design Spec

**Date:** 2026-07-12
**Status:** Draft (design approved in conversation; single-universal-QR MVP)
**Depends on:** service model (`counter_token` / `hybrid`), the existing counter route + counter token.

## Problem

A `counter_token` store wants to print QR codes and stick them "everywhere" (tables,
walls, counter) so customers order from their own phones, sit anywhere, and pick up by
token — phones acting as extra kiosks. The runtime already supports this: the customer PWA
has a counter route (`/r/:id/counter/:tableToken`) that produces sessionless `counter` +
`tokenNumber` orders, and `qr.service.js` already builds that URL and renders QR images.
What's missing is a **dashboard affordance** for the owner to generate, preview, and print
that self-order QR. This spec adds only that.

## What already exists (reused, not rebuilt)

- **Counter token:** `resolveCounter` (public.controller.js) find-or-creates one
  `tableType:'counter'` "Counter Pickup" table per store, with a `qrToken`.
- **Customer flow:** `/r/:id/counter/:tableToken/*` → `CustomerSessionLayout counterOnly`
  (`SessionRoutes.jsx`). Each scan is an independent, sessionless order; `order.controller`
  creates NO `TableSession` for counter orders (only dine-in gets `upsertOpenSession`).
- **URL builder:** `getQrUrlForToken(restaurantId, token, slug, 'counter')` returns the
  `/counter/` URL.
- **QR rendering:** `qr.service.js` uses `qrcode` (`QRCode.toBuffer`) and has PDF builders
  (`generateSingleTableQRPdf`, `generateQRPdf`) to model the new one on.
- **Unified token queue:** `tokenNumber` comes from `getNextToken(restaurantId, tz)` — per
  restaurant, per business day. Kiosk, counter QR, and Fast POS orders share one sequential
  daily token series (context, not something this feature changes).

## Scope (MVP)

**One universal "Scan to order" QR per store**, encoding the counter self-order URL. The
owner previews it in the dashboard, downloads a printable PDF, or prints it. No new
customer-facing screens — scanning opens the existing counter flow.

## Components

1. **`qr.service.js` → `generateSelfOrderQRPdf(restaurant)`**
   - Resolves the store's counter token (reuse the find-or-create used by `resolveCounter`;
     factor that logic into a small shared helper `getOrCreateCounterTable(restaurantId)`
     that both `resolveCounter` and this call, to avoid duplicating the create).
   - Builds the URL via `getQrUrlForToken(restaurantId, token, restaurant.slug, 'counter')`.
   - Renders a single-page PDF (PDFKit, same as `generateSingleTableQRPdf`): store name,
     the QR, and the fixed tagline **"Scan to order · pay at counter · sit anywhere"**.
     Optional accent: the kiosk brand color (`settings.kiosk.brandColor`) if set.
   - Returns a PDF `Buffer`.
   - Also export `getSelfOrderQrPayload(restaurant)` returning `{ url, pngDataUrl }`
     (`QRCode.toDataURL(url)`) for the on-screen preview.

2. **Owner endpoints** (auth `requireOwnerOrManager`), on the restaurant/me router:
   - `GET /restaurants/me/self-order-qr` → `{ url, pngDataUrl }` (preview; creates the
     counter table if missing).
   - `GET /restaurants/me/self-order-qr.pdf` → `application/pdf` download (the printable).
   - Controller: add to an existing owner controller (e.g. `restaurant.controller.js` or a
     small `selfOrderQr.controller.js`), calling the service functions above.

3. **Dashboard UI — "Self-order QR" card**
   - Shown only when `restaurant.settings.serviceModel.mode ∈ {counter_token, hybrid}`
     (read via `useRestaurant()`).
   - Renders the `pngDataUrl` preview + the URL + **Download PDF** and **Print** buttons
     (Print opens the PDF/print dialog). Place on the Counter/Tables page (the nav item
     already relabels to "Counter" for qsr) or the Kiosk settings section — pick one home;
     Tables/Counter page is preferred since it's where physical-ordering assets live.
   - Icons inline SVG, never emoji.

## Data flow

```
Owner dashboard (counter_token store)
  GET /restaurants/me/self-order-qr ──▶ getOrCreateCounterTable → getSelfOrderQrPayload
       ◀── { url: /r/:id/counter/:token, pngDataUrl }         (preview render)
  Download PDF: GET /restaurants/me/self-order-qr.pdf ──▶ generateSelfOrderQRPdf → PDF buffer
Customer scans printed QR
  → /r/:id/counter/:token  (existing counter PWA flow)
  → places order: orderType 'counter', sessionless, own tokenNumber
  → order:new → KDS → order:ready → token board
```

## Error handling

- No counter table yet → create it (find-or-create helper); never 404 for a valid store.
- Store not found / suspended → 404 / 403 (mirror existing public/owner guards).
- QR/PDF generation failure → 500 `{ error: 'Could not generate QR' }`.
- The card is simply hidden for non-`counter_token`/`hybrid` stores (no error surface).

## Testing

- **Server (node:test):**
  - `generateSelfOrderQRPdf(restaurant)` returns a non-empty `Buffer` whose first bytes are
    the PDF magic (`%PDF`).
  - `getSelfOrderQrPayload` returns a `url` matching `/r/<id>/counter/<token>` and a
    `pngDataUrl` starting `data:image/png;base64,`.
  - Controller `GET /self-order-qr` creates the counter table when absent and returns
    `{ url, pngDataUrl }` (mongodb-memory-server; `MONGOMS_ARCH=arm64`).
- **Client (vitest, nvm node 22):** the Self-order QR card renders (preview + download link)
  for a `counter_token` restaurant and is absent for a `table_service` restaurant.

## Out of scope (future slices)

- **Per-spot labeled QRs** (Spot 1…N) for wayfinding.
- **Spot analytics** (encode a spot tag on the order, report by spot).
- **Intake-channel attribution** (distinguish kiosk vs counter-QR vs Fast-POS in reports —
  today all tag `source:'manual'`; would need a new order tag). Called out here because it
  came up in design, but it is NOT part of this feature.
- **Custom tagline / full print designer** — MVP uses a fixed tagline.
