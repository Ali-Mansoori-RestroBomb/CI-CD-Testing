# Centralized Notification System — Design Spec

**Date:** 2026-06-28 · `[server + client]` A server-backed, centralized notification system for the owner/staff dashboard: one bell in the top header (with an unread badge + dropdown feed) plus a thin urgent ticker, fed by six notification types, each with its own detection cadence, re-alert interval, and sound. Replaces the scattered, ephemeral, per-page alerts with a single persisted, cross-device feed.

---

## Why / Problem

Today the dashboard has **seven disconnected notification mechanisms** (a guest-call bell, per-page `order:ready` cards, a full-screen bill modal, the aggregator ring, fetch-on-mount banners, Web Push, scattered chimes). Nothing persists, there's no unified read/unread, no history, no central place to see "what happened", and no per-type control. We want one centralized, server-backed system.

## Goals
- One **Notification** record type, persisted server-side, with shared per-restaurant read/unread + history.
- Six notification types (below), each with: a **trigger**, a **detection cadence**, a **re-alert (nag) interval**, and a **sound**.
- A single **bell + dropdown panel** in the top header, plus a thin **urgent ticker**.
- **Per-type settings** (enable, sound on/off, volume, tone, re-alert interval) + a global mute, server-backed so they sync across screens.
- **Additive**: the existing loud attention-grabbers (full-screen bill modal, aggregator ring) stay; the center logs everything in addition.

## Non-Goals (v1)
- No new notification types beyond the six (reviews, complaints, print-failure, aggregator, delivery, plan — explicitly deferred).
- No per-user read state (read/unread is shared per-restaurant).
- No Web Push changes (existing owner/staff push is untouched; this is the in-app center).
- No mobile/PWA-side notification center (dashboard only).

---

## The Six Types

| # | `type` | Trigger (source) | Detection | Default re-alert | Default tone | Severity | Auto-resolves when |
|---|--------|------------------|-----------|------------------|--------------|----------|--------------------|
| 1 | `pwa_order` | customer places an order via the PWA (`order:new`, customer source). When PWA approval is on it deep-links to Accept/Reject. | realtime | 1 min | rising 2-note | high | order accepted / viewed |
| 2 | `order_punched` | staff punches an order at the counter/POS (`order:new`, staff source) | realtime | off | single soft | info | on read |
| 3 | `bill_asked` | customer requests the bill (PWA bill request) | realtime | 2 min | urgent triple | high | `bill:acknowledged` |
| 4 | `waiter_call` | guest taps "call waiter / need assistance" (`staff:call`) | realtime | 1 min | bright chime | high | manually cleared / 2-min TTL |
| 5 | `low_stock` | `Ingredient.currentStock ≤ minimumStock` (and `minimumStock > 0`) | poll 15 min | 30 min | low double | warning | stock recovers above min |
| 6 | `expiring_stock` | `Ingredient.expiryDate` within N days or already passed | poll hourly (N = 3 days, configurable constant) | daily (1440 min) | descending | warning | item expiry updated / item removed |

Notes:
- **`order_punched` vs `pwa_order`**: distinguished by order source at the create seam. A counter punch is informational; a PWA order is actionable (deep-links to the order / approval).
- **`waiter_call`** folds in the existing `StaffCallListener`. The standalone guest-call bell is **retired**; `staff:call` now also writes a Notification server-side and flows through the one center. The 2-min auto-expire becomes the auto-resolve for this type.
- Detection cadence (the 15-min / hourly polls) is **system-level** (fixed constants); the **re-alert interval** is **per-type configurable** (this is the "their own intervals" requirement).

---

## Architecture

Create notifications **at the existing event seams** (no separate event bus):

- **Realtime types** (`pwa_order`, `order_punched`, `bill_asked`, `waiter_call`): the server already emits a socket where each happens. At each of those points we additionally call `notificationService.create(...)`, which writes the `Notification` doc and emits `notification:new` to `restaurant:{rid}`.
- **Polled types** (`low_stock`, `expiring_stock`): a new **notification cron** scans `Ingredient` on each type's cadence and creates/de-dupes notifications, and auto-resolves ones whose condition has cleared.
- The **client** keeps a `notificationStore` (Zustand) hydrated from the REST API on mount and live-updated by the `notification:new` / `notification:updated` sockets. The bell, panel, ticker, and sound engine all read from this one store.

### Data model — `Notification` (Mongoose)
```
{
  restaurantId: ObjectId (indexed),
  type: enum(pwa_order|order_punched|bill_asked|waiter_call|low_stock|expiring_stock),
  title: String,             // "Bill requested — Table 5"
  body: String,              // short detail line
  severity: enum(info|warning|high),
  refType: enum(order|session|ingredient|table|null),
  refId: ObjectId|null,      // for dedupe + deep-link target
  deepLink: String|null,     // client route, e.g. "/orders?focus=<id>"
  status: enum(unread|read|resolved) (default unread),
  createdAt, readAt, resolvedAt, lastAlertedAt: Date,
  meta: Mixed,               // tableNumber, orderNumber, ingredientName, etc.
}
```
- Index: `{ restaurantId, status, createdAt: -1 }`.
- **Dedupe**: for polled types, key on `{restaurantId, type, refId, status≠resolved}` — don't create a second open `low_stock` for the same ingredient.
- **Retention**: prune notifications older than **7 days** (TTL index on `createdAt` with `expireAfterSeconds`, OR a daily cron) — keep the feed lean.
- **Read state is shared per-restaurant**: marking read/resolved clears it on every screen.

### Server service — `notification.service.js`
- `create({restaurantId, type, ...})` → dedupe → insert → emit `notification:new`. Returns the doc.
- `markRead(id)` / `markAllRead(restaurantId)` → update status + emit `notification:updated`.
- `resolve({restaurantId, type, refId})` → set `status:resolved`, emit `notification:updated`. Called by auto-resolve hooks (e.g. on `bill:acknowledged`, or by the cron when stock recovers).
- `list({restaurantId, status?, limit})`.

### Emit-point wiring
- **Order create** (`order.controller.js` `createOrder` + `createManualOrder`, where `order:new` is emitted): create `pwa_order` (customer source) or `order_punched` (staff source).
- **Bill request** (the PWA public controller that emits `bill:requested`): create `bill_asked`.
- **Bill acknowledged** (`table.controller.js` where `bill:acknowledged` is emitted): `resolve` the matching `bill_asked`.
- **Staff call** (PWA public controller emitting `staff:call`): create `waiter_call`.
- **Inventory cron** (new `notificationCron.service.js`, registered in `cron.service.js`): every 15 min scan low stock, hourly scan expiring; create + dedupe + auto-resolve recovered ones.

### REST API (under `/api/v1/restaurants/:rid/notifications`, `requireOwnerOrManager`-ish — see Roles)
- `GET /notifications?status=&limit=` → list (default: unread + recent read, limit 50).
- `PATCH /notifications/:id/read` → mark one read.
- `POST /notifications/read-all` → mark all read.
- `GET /notifications/settings` + `PATCH /notifications/settings` → per-type settings (below).

### Sockets
- `notification:new` → `restaurant:{rid}` (full doc) — client prepends + plays the type's tone (if enabled).
- `notification:updated` → `restaurant:{rid}` (`{id, status}`) — client updates read/resolved state + badge.

---

## Per-type Settings (server-backed)

Stored on `Restaurant.settings.notifications`:
```
{
  muteAll: Boolean (default false),
  types: {
    <type>: { enabled: Bool, sound: Bool, volume: 0..1, tone: <toneKey>, reAlertMinutes: Number|null }
  }
}
```
- Defaults are **merged on read** (so existing restaurants get sensible defaults without a migration): each type defaults per the catalog table above; `reAlertMinutes: null` means "no re-alert".
- `enabled:false` → the type is not shown/played at all; `sound:false` → shown silently.
- `tone` is one of a small preset library of synthesized tones (see Sound engine).
- API: `GET/PATCH /notifications/settings` (PATCH does a deep-merge).

### Settings UI
A **"Notifications"** section in the dashboard Settings page: one row per type with — enable toggle · sound on/off · volume slider · tone picker (preset dropdown) · re-alert interval input · a **Test ▶** button (plays the configured tone). Plus a top-level **global mute** toggle. No emoji — inline SVG icons.

---

## Client surface

- **`store/notificationStore.js`** (Zustand): `{ items, unreadCount, settings }`; actions to hydrate (GET), apply socket new/updated, optimistic markRead/markAllRead, load settings.
- **`hooks/useNotifications.js`**: hydrate on mount, wire `notification:new` / `notification:updated` via the existing socket, return store slices + actions. Drives the **client-side re-alert timers**: while the dashboard is open, an unhandled (unread) notification re-plays its tone + bumps to top every `reAlertMinutes` (per its type), respecting mute + audio-unlock. (Re-alert is best-effort while a dashboard is open; the persisted record is the source of truth.)
- **`components/notifications/NotificationBell.jsx`**: bell + unread badge in the top header → opens the panel. Single bell (replaces `StaffCallListener`'s bell).
- **`components/notifications/NotificationPanel.jsx`**: scrollable feed, grouped by type, each item with relative time ("2 min ago"), severity styling, deep-link action, per-item dismiss; a quick **mute** toggle + "Mark all read".
- **`components/notifications/NotificationTicker.jsx`**: a thin strip fixed under the header that surfaces only **urgent unread** (`high` severity: pwa_order / bill_asked / waiter_call), auto-rotating + dismissible. Hidden when none.
- **`services/notificationSounds.js`**: a preset library of **synthesized** tones (Web Audio, like the existing chimes — distinct frequency/pattern per preset), `play(type)` honoring per-type enabled/sound/volume + global mute + the audio-unlock gate (reuse `useAudioUnlock`). Swappable for mp3 assets later.
- **Mount** in `OwnerLayout` header; **retire** the `StaffCallListener` mount (its behavior is now `waiter_call`).

---

## Roles / Visibility
- The center is shown to dashboard staff who already see operational alerts: **owner, manager, cashier** see all types. **Kitchen/captain** — out of scope for v1 (they have the KDS); the bell can be hidden for them (or shown with order-only types — decide in the plan, default: hidden for kitchen).
- API auth mirrors other operational endpoints (`requireOwnerOrManager` plus cashier where the dashboard allows). Read state shared per-restaurant.

## Error handling
- `notificationService.create` failures must **never** break the underlying flow (order punch, bill request) — wrap in try/catch, log, continue.
- Socket delivery is best-effort; the REST hydrate on mount is the catch-up path.
- Cron is idempotent via dedupe; a missed run just means the next run catches it.
- Audio respects the unlock gate (no autoplay errors); mute is honored everywhere.

## Testing
- **Server**: `notification.service` (create/dedupe/markRead/markAllRead/resolve), the API routes, settings deep-merge defaults, the inventory cron (low/expiring detection + dedupe + auto-resolve recovered). Use the in-memory Mongo harness.
- **Client**: `notificationStore` reducers (new/updated/read/markAll), `useNotifications` socket wiring + re-alert timer logic (fake timers), `NotificationBell` badge count, `NotificationPanel` render + mark-read + deep-link, `NotificationTicker` urgent-only filter, `notificationSounds` honoring settings/mute (mock Web Audio), the Settings UI.
- **No-regression**: order punch / bill request / staff call still emit their existing sockets and the loud modal + aggregator ring are untouched.

---

## Build slices
1. **Server core** — `Notification` model + `notification.service.js` (create/dedupe/markRead/markAllRead/resolve/list) + REST routes + `notification:new`/`notification:updated` sockets.
2. **Emit wiring + cron** — hook order-create, bill-request, bill-ack (resolve), staff-call; new `notificationCron.service.js` for low/expiring (+ auto-resolve), registered in `cron.service.js`.
3. **Settings** — `Restaurant.settings.notifications` (defaults merged) + `GET/PATCH /notifications/settings` + the Settings-page "Notifications" section UI.
4. **Client core** — `notificationStore` + `useNotifications` (hydrate + socket live-update + re-alert timers).
5. **UI** — `NotificationBell` + `NotificationPanel` + `NotificationTicker` in `OwnerLayout`; retire the `StaffCallListener` bell.
6. **Sound engine** — `notificationSounds.js` (preset tone library, volume/mute, audio-unlock), wired to playback on `notification:new` + re-alerts, with the Test button.

## Constraints
- ES modules server-side. Orange/slate Tailwind, **no emoji** (inline SVG). node 22 x64 for client tests; `npm run build` clean each client slice. Server tests via the in-memory Mongo harness. The existing bill modal + aggregator ring + Web Push are untouched.
