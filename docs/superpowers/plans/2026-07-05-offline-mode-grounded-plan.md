# Offline Mode — Grounded Plan (v2, browser-first)

**Date:** 2026-07-05
**Supersedes phasing of:** `specs/2026-05-19-offline-mode-design.md` + `plans/2026-05-19-offline-mode-phase-1.0.md` (relay-first).
**Basis:** 4-subsystem audit of current `main` (order/number allocation, inventory, printing, client/auth).

---

## Implementation status — Phase 1 BUILT (2026-07-05, branch `feat/offline-mode`)

All five slices are implemented, committed, and test/regression-clean. NOT merged to main (client UI needs a real deploy to verify — it can't `vite build` on the dev Mac; server + pure-JS logic are fully tested).

| Slice | Commit | What shipped | Tests |
|---|---|---|---|
| A | `91ae8f8c` | Leases + idempotent replay + models + stock plumbing + `offlineMode` flag + strict `/health` | 6 server |
| B | `d4769d9a` | Connection store + persist-user (stay logged in offline) + IndexedDB read cache + banner | esbuild |
| C | `e36dfac9` | IndexedDB outbox + lease client + optimistic ordering + sync engine + SPA offline shell | esbuild |
| D | `c19db7d7` | Client ESC/POS (KOT+bill) over Web Bluetooth + offline auto-KOT | 2 (node) |
| E | `c18a9e31` | settle/cancel replay (tmp-id resolution) + queueing + 50-op outage test + Settings→Offline page | 2 server |

**Test totals:** 8 server offline tests + 2 escpos + **63/63 regression** (orderNumber, createManualOrder ×4, settle, cancel, stockMutator, plans) all green.

**Deferred within Phase 1 (documented, low-risk):** local BOM stock-mirror (overselling guard during outage — single-device risk is low); dine-in `markBillDone` offline with invoice-lease (counter settle done; dine-in session settle is the harder invoice-numbering case); Web-Bluetooth auto-print is best-effort (needs a prior gesture-connection). Phase 2 (relay) unchanged below.

---

## 0. Goal (unchanged)

When the internet/wifi is down, staff must **stay logged in**, **take orders**, deduct stock locally, **print KOT + bill**, and mark payment — then **sync cleanly to the cloud** when the network returns, with **no lost orders, no duplicates, and GST-safe invoice numbers.**

## 1. What the May spec got wrong (reconcile to today's code)

The May design is sound but predates big changes. Corrections that change the plan:

1. **Auth is httpOnly-COOKIE based, not a localStorage JWT.** `authStore` holds `{user}` in memory only (no persist, no token). The spec's "existing JWTs in localStorage keep working" is void. **New crux:** `restoreSession()` calls `GET /auth/me` on boot and treats *any* failure (incl. offline) as logged-out → an offline reload **kicks the user out**. Must persist `user` + distinguish 401 (logout) from network error (stay). The auth cookie itself persists 7 days, so requests to a *reachable* endpoint still authenticate.
2. **Counter/takeaway sales have NO GST invoice counter today** — `settleCounterOrder` uses `order.orderNumber` as the bill ref (no `lastInvoiceNumber` `$inc`). Only dine-in `markBillDone` allocates a sequential invoice number. So the lease system only needs to cover: `orderNumber`, `tokenNumber`, and (dine-in) `lastInvoiceNumber`.
3. **No `clientOpId`/idempotency anywhere** on native orders (only aggregator `externalOrderId`). This must be added first — it's the foundation of safe replay.
4. **No client caching + no connectivity detection.** SW precaches the app shell only (no `fetch` handler); menu/restaurant/tables are re-fetched every mount; there's no `navigator.onLine`/connection store. All net-new but small.
5. **Relay (print-agent EXE) is a cloud socket *client* only** — its one local server is loopback (`127.0.0.1:19100`) for setup. A LAN relay is fully net-new (Express + SQLite + mDNS + firewall). This is why we defer it.

## 2. Decision: browser-first (Phase 1), relay later (Phase 2)

The relay half of the May plan (~15 of 21 tasks: SQLite, mDNS, embedded server, sync worker inside Electron) is the heavy, risky part and gates offline on "counter PC installed + updated." The **value the user asked for is delivered by the lighter half** — and the genuinely hard correctness (leases + idempotent replay + stock reconciliation) is identical in both and lives in Phase 1 regardless.

- **Phase 1 (this plan):** browser IndexedDB **outbox** + connection detector + cloud backbone (leases, idempotent replay, `OfflineOpAudit`, shared billing-math) + client-side ESC/POS over **Web Bluetooth**. One device keeps working offline and resyncs. Pure web → testable in CI, zero EXE dependency.
- **Phase 2 (defer):** the counter-PC relay for **multi-device** sharing during an outage (dashboard + KDS see the same orders) + counter-PC persistence. Reuses Phase-1 leases/replay/idempotency verbatim.

## 3. Architecture (Phase 1)

```
Dashboard (React) ── online ──▶ cloud (/orders/manual, /settle, …)
      │
      │ offline (network error OR connectionStore=offline)
      ▼
  axios request-interceptor ──▶ IndexedDB OUTBOX (op with clientOpId, tempId, leasedNumber)
      │                              │
      │                              ├─ optimistic resolve → UI shows order (chip: "Local")
      │                              ├─ client ESC/POS KOT/bill → Web Bluetooth printer
      │                              └─ local stock mirror decremented (availability)
      ▼
  connectionStore flips online ──▶ SYNC ENGINE drains outbox in order
      │
      ▼
  POST /restaurants/:rid/offline/replay { ops:[…] }
      └─ server dedupes by clientOpId (OfflineOpAudit), dispatches each op to the
         EXISTING controller (createManualOrder / settle / …) with req._offlineReplay,
         returns per-op { clientOpId, serverId, orderNumber } → client maps temp→real.
```

**Cloud backbone (new):**
- `POST /restaurants/:rid/offline/leases` → `{ orderNumberRange:[a,b], tokenNumberRange:[…], invoiceNumberRange:[…], leaseId, expiresAt }`. Reserves disjoint ranges per device in a `NumberLease` collection; issued ranges are never reissued. Default 200 each. Client refreshes when a range < 50 remain (while online).
- `POST /restaurants/:rid/offline/replay` → idempotent op-log replay (dedupe on `OfflineOpAudit(restaurantId, clientOpId)` unique index; dispatch to existing controllers; return per-op result).
- `GET /api/v1/health` → strict `{ok:true, server:'restrobomb'}` body (defeats captive-portal false-positives).
- `offlineMode` plan feature (Growth+).

**Client (new):**
- `connectionStore` (Zustand): `navigator.onLine` + `online`/`offline` events + a 10s health-ping w/ hysteresis (slow to go offline, slow to return) + `BroadcastChannel` across tabs.
- `offlineOutbox` (IndexedDB via `idb`): ops `{clientOpId, tempId, type, endpoint, payload, leasedNumbers, clientTs, status}`.
- axios **request interceptor**: if offline (or on network-error for whitelisted writes) → enqueue + resolve optimistically with a temp order shell (client temp id + leased `orderNumber`). Dependent ops (settle/void/add-item) reference the temp id and are re-pointed at sync.
- **Auth fix:** persist `user` (localStorage), and in `restoreSession`, on network error keep the persisted user instead of logging out. Add an `offlineOk` guard so a network 401-vs-network-error distinction is explicit.
- **Cache** the 5 read GETs (`/restaurants/me`, `active-by-table`, `menu/order-items`, `frequent-items`, `offers`) into IndexedDB; hydrate screens from cache when offline.
- Client-side ESC/POS: extract `buildEscPosKOT` (+ later bill) into a shared module usable by client → feed `printEscPosViaBluetooth` (already exists). **KOT first** (no tax math); bill needs the billing-math extraction.
- Local **stock mirror**: port `deductRecipeStock` + `computeMaxServable` math to decrement a cached ingredient map so availability greys out during the outage.

## 4. The hard parts & how we solve them (grounded)

| Problem (today) | Solution (Phase 1) |
|---|---|
| `orderNumber` = MAX(suffix)+1 per restaurant → two offline devices mint the same `ORD-0008`; retry loop would silently renumber (breaking a printed token) | **Number lease**: device holds a reserved disjoint `orderNumber` range; offline orders use leased numbers; replay accepts them as-is (no recompute). |
| `tokenNumber` = daily `$inc` counter → offline collisions | Include `tokenNumber` in the lease. |
| GST invoice # = single `Restaurant.lastInvoiceNumber` `$inc` → offline can't increment; must stay sequential/gap-free (law) | **Lease** an invoice-number range (dine-in only). Or **proforma-until-sync** (`allocateInvoiceNumber:false` already emits `PRO-<ts>`; real number assigned at replay). Lease is cleaner; proforma is the safe fallback if a device's lease runs out. |
| No idempotency key → lost-ACK re-send creates a duplicate order | Add `Order.offline.clientOpId` + `OfflineOpAudit(restaurantId, clientOpId)` unique index; replay skips already-applied ops and returns the prior result. |
| Stock deducts once at create (`deductRecipeStock`, ≤2 `updateIngredientStock` calls), commutative `$inc` | Replay re-runs `deductRecipeStock` through the **same single write path**; deltas commute so cloud converges. Thread `meta.timestamp` + `meta.externalRefId=clientOpId` into `StockLog`; add a "already deducted for this clientOpId?" guard. `recomputeAvailability` runs once at end of replay (avoid socket spam). |
| Auth logs out on offline reload | Persist `user`; `restoreSession` keeps it on network error. |
| No offline printing (even BT mode fetches bytes from cloud) | Client-side ESC/POS builders → existing Web-BT writer. |
| Session/settle conflicts (round added offline on a settled session) | Phase 1 scope-limits: **counter/takeaway + single-round dine-in** offline; multi-device same-session round conflicts are a Phase 2 concern (LWW by clientTs + `offline_duplicate_suspect` alert per spec). |

## 5. Phase 1 slice plan (build order — each slice independently shippable/testable)

**Slice A — Foundation & idempotency (no UI yet).**
1. `Order.offline` subfields (`clientOpId`, `source: offline_device`, `leaseId`); `OfflineOpAudit` + `NumberLease` models.
2. `POST /offline/leases` + `POST /offline/replay` (replay dispatches to `createManualOrder`/`settle*` with `req._offlineReplay`, dedupes by clientOpId). `GET /health` strict body. `offlineMode` Growth+ flag.
3. Thread `meta.timestamp`/`meta.externalRefId` through `updateIngredientStock` → `StockLog`; add stock-dedup guard.
4. **Tests (node + mongodb-memory-server):** replay-twice-same-result; 50-op batch → 50 unique orders; lease issue/exhaustion; stock convergence. *This slice proves the correctness core before any client work.*

**Slice B — Client detection + cached reads + auth persistence.**
5. `connectionStore` + health ping + `navigator.onLine`.
6. Persist `user`; fix `restoreSession` offline path.
7. IndexedDB cache of the 5 read GETs; hydrate screens offline.
8. `OfflineBanner` (mode + unsynced count).

**Slice C — Outbox + optimistic take-order (Fast POS first).**
9. `offlineOutbox` (IndexedDB) + axios request interceptor for `/orders/manual`.
10. Optimistic order shell w/ temp id + leased `orderNumber`; "Local" chip on tiles.
11. Local stock mirror decrement + availability.
12. **Sync engine**: drain outbox → `/offline/replay` → map temp→real ids; recovery toast.

**Slice D — Offline printing (KOT, then bill).**
13. Extract `buildEscPosKOT` to shared module; wire client → `printEscPosViaBluetooth`.
14. Extract billing-math (`sessionBill`) to shared module; client bill ESC/POS; settle offline (counter first — no invoice counter; dine-in adds invoice-lease).

**Slice E — Hardening & the rest of the write ops.**
15. Queue settle/cancel/void/mark-served relative to temp ids; conflict alerts.
16. Settings → Offline Mode page (enable, lease counts, force-offline test); telemetry.
17. E2E (Playwright) — block cloud mid-session, verify zero loss / zero dup / numbers.

## 6. Phase 2 — multi-device offline (the relay is a ROLE, not a Windows box)

Phase 1 already covers **every single-device shop** (one tablet/phone) with zero native work. Phase 2 adds **live multi-device sharing during an outage** (waiter tablets + KDS see the same orders) and counter persistence.

**Hard constraint:** a browser/PWA cannot bind a listening port, so the offline **hub must be a native app** — never the dashboard tab. We already ship two native agents that can host it:

| Shop | Hub host |
|---|---|
| **Android-only** (common for Indian small cafes) | **`print-agent-android` (Kotlin)** gains the relay — Room DB + local HTTP/WS server (`0.0.0.0:7180`) + NSD/mDNS. Android apps *can* bind ports. |
| Windows counter PC | `print-agent-desktop` EXE gains the relay (SQLite + local server + mDNS). |
| 1 device / no agent | No hub — Phase-1 device-only mode. |

Both hosts implement the **identical relay contract** and reuse the **same Phase-1 cloud backbone** (`/offline/leases`, `/offline/replay`, `OfflineOpAudit`, shared billing-math). Only the shell (Kotlin vs Node) differs.

**Device tiers at runtime:**
1. **Single device** → Phase 1 (own outbox + leased range). No hub.
2. **Multi-device + hub present** → dashboards/KDS discover the hub on the LAN (NSD/mDNS, stored-IP fallback); POST orders to it; hub assigns leased numbers, deducts stock, fans out `order:new` to KDS, batches the sync to cloud on reconnect.
3. **Multi-device, no hub** → each device runs device-only with a **disjoint lease range** (numbers never collide); each syncs independently. Cost: KDS doesn't see other devices' offline orders live — they reconcile at sync. Acceptable for 1–2 device cafes; surfaced honestly in the banner.

**Phase 2 build order (Android hub FIRST — matches the Indian small-cafe reality):**
- **2A — Android hub** (relay inside `print-agent-android`): Room schema, local HTTP/WS server on `0.0.0.0:7180`, **NSD** advertise (`restrobomb-relay`), JWT verify against cached secret, order-create + **lease dispense** + stock mirror, **bill render** (shared ESC/POS builders), **cloud sync worker**, and a **foreground service + wake-lock** so the hub tablet stays reachable/awake. Reuses the Windows relay design (Tasks 7–15 of the May plan) ported to Kotlin.
- **2B — Client relay-mode:** connection state machine adds a `relay` state; discovery (NSD/mDNS + `rb-relay-ip` fallback); axios baseURL switches to the relay; **KDS subscribes to the relay's socket** (same `order:new`/`order:updated` shapes).
- **2C — Windows EXE relay:** parallel port of 2A into `print-agent-desktop` for PC-counter shops.
- **2D — Multi-device conflict handling:** last-write-wins by `clientTs` on pre-existing orders; `AggregatorAlert(type:'offline_duplicate_suspect')` when two devices hit the same table session; `offline_stock_negative` alert.
- **2E — Long tail:** refund/void offline, A4/B2B GSTIN PDF offline, customer scan-PWA + rider PWA offline, UPS pre-cut warning, lease-audit report for the CA.

**Serverless alternative (noted, not chosen):** Android **Nearby Connections / Wi-Fi Direct** could form a hubless mesh, but it's native-only and more complex than a designated-host LAN server; the host-relay path above matches the Windows design and is easier to reason about.

## 7. Risks / open questions

- **Lease exhaustion** mid-outage → fall back to proforma-until-sync for invoices; for orderNumber, block the 201st with a clear message (Phase 2 enlarges default + emergency refresh).
- **Two dashboards both offline on the same table** (no relay) → both queue; merged as two orders on the session at sync; flag `offline_duplicate_suspect`. Acceptable for Phase 1 (rare on one counter).
- **Clock skew** → clamp `clientTs = min(clientTs, serverNow)` at replay.
- **Bill offline needs the billing-math extraction** — the single biggest client port; KOT ships first without it.
</content>
