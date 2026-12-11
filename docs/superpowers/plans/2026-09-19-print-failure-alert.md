# Failed-print alert + one-tap reprint

**Goal:** When a ticket fails to print (or can't reach any print agent), every open dashboard/POS screen at that restaurant shows a red banner naming the printer, and staff can reprint the failed tickets in one tap once the printer is back.

**Why (evidence):** 2026-09-19 — Jalaram's main kitchen printer (`printerKey: kot-kitchen`) failed EVERY ticket from 07:02 to at least 15:48 IST: 159 KOTs, all `LAN printer connection timeout`, and nobody noticed for ~9 hours. Same failure mode on 2026-09-01 (65 KOTs lost) and twice in August (DHCP lease loss — see `ECONNREFUSED` on `area-ac-1 192.168.1.51:9100` the same afternoon). Failed `PrintJob`s are recorded (`status: 'failed'`, `agentAcked.errorMessage`) but nothing tells a human, and nothing lets them reprint the batch.

**Architecture:** Server emits a staff-room socket event on each failed ack (and when a job is queued with no agent connected), exposes a small REST surface (list unresolved failures, retry, dismiss), and records resolution on the original `PrintJob`. The client adds one banner component, mounted wherever staff work. Everything is behind a per-restaurant flag, OFF by default.

**Tech:** Node/Express/Socket.IO/Mongoose (server), React/Vite (client), node:test + mongodb-memory-server (server tests), vitest (client tests).

## Global constraints
- **Flag-gated, OFF everywhere:** `Restaurant.flags.printFailureAlerts` (Boolean, default `false`). With the flag off, behaviour is byte-for-byte what it is today: no new emits, the new endpoints return 404/403-style "not enabled" (pick one and be consistent), no banner. Rollout = `server/src/scripts/set-store-flag.js` for Sip & Kush first, then Jalaram — read how that script works and make sure the new flag is accepted by it.
- **Never change printing itself.** The ack handler's DB update, first-ack-wins semantics, the agent-picking in `queuePrintJob`, replay-on-connect and the 1-hour pending expiry stay exactly as they are. You ADD emits after the existing writes.
- Reprint = a NEW `PrintJob` with the original's `payload`, `printerKey`, `type`, `label` queued through `queuePrintJob` (so it goes through the same single-agent routing). The original gets `retriedAt`, `retriedBy` (user id), `retryJobId`. Never mutate the original's `status`.
- Tenant safety: every endpoint scopes by `restaurantId` from the route AND checks it matches `req.user.restaurantId` (same pattern as the existing restaurant-scoped controllers). Job ids from the client are always matched together with `restaurantId`.
- Auth: whoever can see the POS/order screens may see and retry (reuse the existing middleware used by the reprint endpoint `POST /restaurants/:rid/orders/print` — find it); kitchen-screen device tokens may LIST but not retry/dismiss unless that reprint endpoint already allows them.
- Commit trailer verbatim: `Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>`. No `git stash`, no push, no subagents.

## Server
1. `models/PrintJob.js`: add optional `retriedAt: Date`, `retriedBy: ObjectId`, `retryJobId: ObjectId`, `dismissedAt: Date`, `dismissedBy: ObjectId`. Index to serve "unresolved failures for a restaurant in the last N hours": `{ restaurantId: 1, status: 1, createdAt: -1 }` exists as `{restaurantId, status, createdAt: 1}` — reuse it if it serves the query; add nothing unless explain shows a scan.
2. `models/Restaurant.js`: `flags.printFailureAlerts: { type: Boolean, default: false }`.
3. Emits (only when the restaurant's flag is on — read it once per event with a tiny projection, or from a short in-process cache; do NOT add a query per ACK when the flag is off beyond one `findById(...).select('flags.printFailureAlerts')` — keep it cheap):
   - In `sockets/order.socket.js` `print:ack` failed branch, AFTER the existing update succeeds (i.e. the job actually moved pending→failed): emit `print:failed` to the staff room `restaurant:${rid}` (use the room helper in `sockets/rooms.js`, NOT `emitToBoards` — kitchen screens are fine to receive it only if the plan's auth says so; simplest: restaurant room only) with `{ jobId, printerKey, type, label, error, at }`.
   - In the `print:ack` ok branch, when the job moved pending→printed: emit `print:ok` `{ printerKey, at }` (lets banners clear a printer that recovered). Keep it tiny.
   - In `services/printer.service.js` `queuePrintJob`, in the existing "no print agent connected" branch: emit `print:failed` with `{ ..., reason: 'no_agent', error: 'No print agent connected' }` (the job stays pending and may still print when an agent reconnects — the banner must say "waiting for the print agent", not "failed").
4. Routes (new file `routes/printJobs.routes.js` or next to existing print routes — follow the codebase), controller `controllers/printJobs.controller.js`:
   - `GET /restaurants/:restaurantId/print-jobs/unresolved?hours=12` → failed jobs + pending jobs older than 2 minutes, in the window, with `retriedAt` and `dismissedAt` unset. Return `{ jobs: [{ jobId, printerKey, type, label, error, status, createdAt }] }` — never the `payload`.
   - `POST /restaurants/:restaurantId/print-jobs/retry` `{ jobIds: [...] }` (max 200) → for each unresolved job: `queuePrintJob` a copy, stamp the original. Return `{ retried: n, skipped: n }`. Idempotent: a job already retried is skipped, not reprinted twice (use a conditional update on `retriedAt: null` BEFORE queueing, so two staff tapping at once can't double-print).
   - `POST /restaurants/:restaurantId/print-jobs/dismiss` `{ jobIds: [...] }` → stamp `dismissedAt/By`.
   - Mount in `app.js` alongside the other restaurant routes; add to `config/routeCoverage` / RBAC module mapping the way existing routes are registered (there is a test that enforces route coverage — make it pass properly, don't weaken it).
5. Tests (node:test + mongodb-memory-server; model on `server/src/sockets/agentHelloHeartbeat.test.js` and `server/src/controllers/settleCounterOrderUpdatedEmit.test.js`): failed ack with flag on → `print:failed` emitted with the fields; flag off → nothing emitted; ok ack → `print:ok`; no-agent queue → `print:failed` reason `no_agent`; unresolved list excludes retried/dismissed/old/other-restaurant jobs and never returns `payload`; retry queues a copy with identical payload/printerKey and stamps the original; concurrent retry of the same job prints once; cross-tenant job ids are ignored; auth.

## Client
1. `components/PrintFailureBanner.jsx`: renders nothing unless `useRestaurant()?.flags?.printFailureAlerts`. On mount (and on socket reconnect) GETs `/restaurants/:rid/print-jobs/unresolved`; listens to `print:failed` (add/merge) and `print:ok` (for that printerKey: keep the failed jobs listed but mark the printer "printing again" so staff know it's safe to reprint). Groups by `printerKey`. One red bar per printer:
   - failed: "**Kitchen printer (kot-kitchen)** is not printing — 12 tickets failed since 7:02 AM. Last error: printer not reachable on the network." + **Reprint 12** + **Dismiss**.
   - waiting (`no_agent`): amber, "Print agent offline — 3 tickets waiting to print."
   - Human-readable error mapping: `LAN printer connection timeout` / `ETIMEDOUT` → "printer not reachable (off, unplugged or off the network)"; `ECONNREFUSED <ip>` → "another device is using the printer's network address (<ip>) — the printer's IP has changed"; Bluetooth / broken pipe → "printer connection dropped"; else the raw message. Keep the raw text available (title attribute).
   - Friendly printer name: `bill` → "Bill printer", `kot` → "Kitchen printer", `kot-<x>` → "Kitchen printer (<x>)", `area-<x>` → "<x> printer" — plus the key in brackets.
   - Reprint: POST retry with that printer's job ids; show result count; disable the button while in flight. Dismiss: POST dismiss.
   - Uses `useSocket()` (don't open a new connection), axios instance from `api/axiosInstance.js`, existing Tailwind styles; inline `<svg>` for any icon — **no emoji** (house rule).
2. Mount it in `layouts/OwnerLayout.jsx` (top of the content area, above page content, visible on every page) and in the full-screen POS route (`pages/owner/FullScreenPos.jsx` or wherever `/pos` renders outside OwnerLayout — verify). Not on the kitchen display in this change.
3. Tests (vitest + @testing-library/react): hidden when flag off; renders grouped failures from the GET; a `print:failed` event adds to the right group; Reprint posts the ids and clears them; `no_agent` shows the waiting variant; error text mapping.

## Rollout (document in the PR, don't run)
- Deploy server + client. `node src/scripts/set-store-flag.js <sip&kush id> printFailureAlerts true` (use the script's real syntax) → test by unplugging/misconfiguring a printer key on Sip & Kush (test DB first, `restrobomb_test`), then Jalaram.
