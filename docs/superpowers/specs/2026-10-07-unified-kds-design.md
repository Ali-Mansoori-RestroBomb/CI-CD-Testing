# Unified kitchen display (KDS) — design

**Date:** 2026-10-07
**Status:** design approved in chat (2026-10-07); this file is the written spec.
**Asked by:** Benne Podi — "not able to click mark done", "do not want batch system", "unify the KDS for everyone with a clear setting".

## 1. Why

Today `/kitchen` (`client/src/pages/kitchen/KitchenDisplay.jsx`) picks one of three boards, each with its own meaning of "done":

| Board | Chosen when | "Done" means | Route | Role gate |
|---|---|---|---|---|
| Course rail (`RailView.jsx`) | `settings.kitchen.railModeEnabled` | course wave → `done_cooking`; the next course fires only when the 30 s cron passes `autoFireBufferMinutes` | `PATCH /orders/:id/wave-done`, `POST /orders/wave-done-batch` | `requireKitchen` |
| Cafe "Make Next" (`CafeView.jsx`) | segment `cafe`/`qsr` or `settings.kitchen.cafeMode` | item `preparedQty` → order `ready` when all made; then a separate Serve step | `POST /orders/mark-cafe-items-done`, `POST /orders/mark-items-served` | `requireKitchen` |
| Plain board (inline in `KitchenDisplay.jsx`) | neither | whole-order status step | `PATCH /orders/:id/status` | `requireOrdersOps` |

What that costs, all seen on prod:

- **Buttons that look dead.** A paired TV could not call `mark-items-served` (fixed in PR #152, `fix/kds-tv-serve`), and the click swallowed the error. On the rail, DONE changes nothing visible until the cron runs, and an order with no course set has no button at all.
- **Different rules per role.** A cashier can advance a plain-board ticket but gets 403 on rail and cafe DONE.
- **Batching nobody can see or switch off.** `settings.kitchen.batchItems` (default `true`) pools the same item across orders on the cafe board, and no settings screen shows it.
- **Settings scattered.** The rail toggle is in "Kitchen settings", `cafeMode` and `batchItems` have no screen, and station tabs on the plain board hide behind `flags.kitchenBoardV2`.

Who uses it (prod, last 7 days, read 2026-10-07): Benne Podi Ahmedabad marks done on the KDS for 479 of 489 orders; K-Town runs the rail (1,202 orders with waves); Sip & Kush (test) uses the cafe board; every other store shows almost no KDS done-marking.

## 2. What we build

**One board for every store, on TV, phone and dashboard alike.** The same component, the same rules, the same server routes, whoever is looking.

### 2.1 The board

- **"To make"** — one card per order, oldest first. A card shows the token / table / counter label (`KdsOrderHeadline`), dine-in / takeaway / delivery, a timer since the order came in (`OrderAge`), and its items with variant and notes.
- **Done.** Tap an item to mark it done; "All done" on the card marks every remaining item. Done items stay on the card, struck through, so a tick never makes a line vanish.
- **Ready.** When every live item (voided lines excluded) is done the order becomes `ready` and `readyAt` is set. The card moves to a **"Ready" strip**.
- **The Ready strip clears itself.** A ready order leaves the board `readyClearMinutes` after `readyAt` (default 3), or sooner when the counter / pickup board / settle moves it to `served`, `delivered` or `cancelled`. The kitchen never has to tap anything after Ready.
- **Undo.** Each done tap shows a 10-second "Undo" on the card. Undo puts the items back; an order that had become `ready` goes back to `preparing` — unless it has already moved on to `served`/`delivered`/`cancelled`, in which case Undo is refused with a message.
- **Never a dead button.** Every tap waits for the server; a refused or failed tap shows an error on the board and the card stays as it was.

### 2.2 Options (all OFF by default)

1. **Batch same items** — a "Make together" strip above the cards, e.g. "Masala Dose ×4 (#12, #14, #15)". It is only a summary: tapping a row ticks those lines on each order's own card (same done route, one request). Cards never disappear into a batch.
2. **Course rail** (K-Town) — a card shows only the current course's items as tappable; later courses are greyed with "Next course fires in m:ss" counted from the wave's done time plus the gap (`autoFireBufferMinutes`). The cron that fires the next course is unchanged. An order whose items have no course is treated as a single course, so it always has a done button.
3. **Split by station** — when `settings.kitchen.stations[]` exist, a tab per station plus "All". Each item belongs to the station `stationForItem` (`server/src/utils/kotRouting.js`, the rule KOT printing already uses) returns; a station tab shows only its items, and the order is Ready when every station's items are done. This replaces the `kitchenBoardV2` station tabs.
4. **Serve step** — for kitchens that hand food out: the Ready strip shows "Served" on each order, and the strip no longer clears by timer (the order leaves when served).

### 2.3 Settings — one place

New section **"Kitchen display"** under Settings → Kitchen & printing. Every KDS behaviour lives here:

| Setting | Field | Default |
|---|---|---|
| Kitchen display on / off | `settings.kitchen.mode` (`kds` / `kot_only`) — existing | `kds` |
| Ready disappears after (minutes, 1–60) | `settings.kitchen.kds.readyClearMinutes` — new | 3 |
| Batch same items | `settings.kitchen.kds.batchSameItems` — new | false |
| Course rail + gap between courses | `settings.kitchen.railModeEnabled`, `autoFireBufferMinutes` — existing | off, 3 |
| Split by station | `settings.kitchen.kds.stationSplit` — new (only shown when stations exist; stations are still edited in "Kitchen settings") | true |
| Serve step | `settings.kitchen.kds.serveStep` — new | false |

`batchSameItems` is a **new** field on purpose: the old `batchItems` defaults to `true` and is stored `true` on most stores, so reusing it would switch batching on for everyone the day they move. The old field keeps driving the old cafe board until that board is deleted. The rail toggle moves out of "Kitchen settings" into this section (same field). `PATCH /restaurants/me` validates the new fields (`restaurant.controller.js`, beside the existing `batchItems` check); owner and manager may change them, as today.

### 2.4 Server

- **`POST /:rid/orders/:orderId/kds/done`** `{ itemIndexes: number[] | 'all', station?: string }` → sets `preparedQty = quantity` for those live items (with `station`, `'all'` means that station's items); in rail mode it only touches the active course and marks that wave `done_cooking` when its items are all done; when every live item is done: `status = 'ready'`, `readyAt = now`, push "Order ready". Emits through `emitOrderUpdatedWithQueuePosition` like today. Returns the updated order.
- **`POST /:rid/orders/kds/done-many`** `{ entries: [{ orderId, itemIndex }] }` — the batch strip's one request; same per-order rules.
- **`POST /:rid/orders/:orderId/kds/undo`** `{ itemIndexes }` — reverses; `ready → preparing` and clears `readyAt`; 409 if the order is `served`/`delivered`/`cancelled`.
- **Concurrency:** each write is one conditional update per order (filter on `__v`/version and status), retried once on conflict — two screens tapping the same ticket must not double-count or lose a tick.
- **Auth, the same for every route above:** `kdsScreenOr(requireOrdersOps)` → `requireActivePlan`. Kitchen, cashier, captain, supervisor, manager, owner and a paired screen all get the same answer. The device allowlist grows by these three routes; `kdsRouteScope.test.js` gains them on the allowed side and keeps every refusal.
- **Reading the board:** the existing `GET /:rid/orders` (`view=kitchen`) with statuses `received, preparing, ready`; the server drops ready orders older than `readyClearMinutes` (unless `serveStep`) so every screen clears at the same moment. Batching, stations and course display are computed on the client from the cards — no `cafeMakeNext` for this board.
- `settings.kitchen.kds` is added to the KDS bootstrap payload a paired TV reads (`GET /kds/bootstrap`).

### 2.5 Rollout

- Per-store flag **`flags.unifiedKds`** (default `false`). `KitchenDisplay.jsx` renders the new board when it is on and the old boards otherwise — Customer Pickup Board screens (`kdsDevices[].screen === 'pickup'`) are untouched either way.
- Order: Sip & Kush on the test DB → Benne Podi (both stores, by exact `_id`) → K-Town (rail) → everyone else. Old boards, `cafeMakeNext`, `mark-cafe-items-done`, `wave-done(-batch)` and `kitchenBoardV2` station tabs are deleted in a later change once every store is on the new board.
- **No migration**: new fields default on the schema.
- **Offline hub:** unchanged — the board is read-only on the hub origin (`hubActionBlocked`), exactly as now.
- KOT printing, the Customer Pickup Board and the dashboard Orders page are not changed.

## 3. Out of scope

Kitchen-side status changes while offline; rider hand-off from the KDS; per-item cooking timers; AI ordering ("Cook next"); deleting the old boards (follow-up after rollout).

## 4. Testing

Server (node:test + mongodb-memory-server): done on one item / all items / a station's items; order → `ready` + `readyAt` only when every live item is done; voided lines ignored; rail touches only the active course and marks the wave `done_cooking`; an order with no course is one course; undo reverts `ready → preparing` and is refused after served; two concurrent dones on one order both land exactly once; ready orders past `readyClearMinutes` are not returned (and are with `serveStep`); route scope — the three new routes open to a screen token and to cashier/captain, still refused without auth, with a revoked screen, or an expired plan.

Client (vitest): card per order, tap → done (struck), "All done", ready strip, auto-clear timer, Undo for 10 s, refused tap shows an error and keeps the card; batch strip off by default and ticks each card's lines; station tabs; rail countdown and greyed later courses; serve step; settings section saves each field and only shows Split by station when stations exist.

## 5. Decisions taken (confirm or change)

1. Every role that can see the board can mark done — kitchen, cashier, captain, supervisor, manager, owner, and a paired screen.
2. Undo is refused once an order is served/delivered/cancelled, so the kitchen can't pull back food the counter has handed over.
3. With the serve step on, the Ready strip does not clear by timer.
4. Batching is a summary on top of the cards, never a replacement for them.
5. New settings live under `settings.kitchen.kds`, and batching gets a new field so nobody's board changes when they move.
