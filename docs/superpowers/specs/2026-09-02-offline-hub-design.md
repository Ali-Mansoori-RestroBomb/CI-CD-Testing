# Offline Hub — Design (Phase 2 of offline mode)

**Status:** design approved, not built
**Supersedes:** §6 of `docs/superpowers/plans/2026-07-05-offline-mode-grounded-plan.md`, which is not
implementable as written (see "Why the old Phase 2 plan is wrong" below).

## 0. The problem

Phase 1 is live: 27 stores carry the `offlineMode` override, 25 have registered devices, and 212
orders were punched offline in the 30 days to 2026-08-31 (figures from the prod audit of that date,
not re-verified when this spec was written). It works, and it has one shape of failure that no amount
of polish fixes.

**Every device is an island.** A captain's tablet keeps selling during an outage, but its orders
live in that tablet's IndexedDB. The kitchen screen does not see them. The till does not see them.
The other captain does not see them. Nothing reconciles until the network returns.

For a single-tablet cafe that is fine. For any shop with a kitchen screen and more than one person
taking orders, an outage silently degrades from "we keep trading" to "we keep trading blind, and the
kitchen finds out later."

This spec covers the fix: a **hub** on the shop's LAN that every staff device talks to during an
outage, so orders punched anywhere are visible everywhere, print immediately, and sync once.

## 1. What already exists, and is not rebuilt

Phase 1 did the genuinely hard correctness work. This design consumes it rather than re-deriving it.

- **`OfflineOpAudit(restaurantId, clientOpId)` unique index.** Applying the same op twice is a no-op.
  This single property is what makes the whole hub safe — see §8.
- **Device labels.** `POST /restaurants/:rid/offline/device` hands each device a letter (`A`, `B`,
  `C`…). Offline orders carry a ref like `A-3`, which is what prints on the KOT. Labels are disjoint
  per device, so **the hub never has to arbitrate order numbers.** The retired lease system did, and
  it inflated the live `ORD` sequence permanently; the route now answers `410` on purpose.
- **Real numbers are assigned at replay,** by the existing `createManualOrder` pre-save hook, from
  the live sequence. The hub inherits this untouched.
- **The op envelope.** `client/src/services/offlineSync.js` already POSTs
  `{ clientOpId, opType, ref, targetOrderId, tableId, targetTableId, deviceId, clientTs, payload }`
  to `/offline/replay`, and `offline.controller.js:dispatchOp` already understands
  `create_order · settle · cancel · bill_done · transfer_session`. **The hub stores and forwards this
  exact envelope.** No new wire format, no translation layer, no second op vocabulary to keep in step.
- **Terminal-vs-transient classification** (`utils/offlineTerminal.js`, fixed 2026-09-01 in
  `d4575773`): a transient failure is retried, a terminal one is not. The hub's drain reuses it.
- **Client-side ESC/POS builders**, already extracted for the Web Bluetooth path and reused by the
  `127.0.0.1` till fix (`af881ded`).

## 2. Why the old Phase 2 plan is wrong

The 2026-07-05 plan says the client "switches its axios baseURL to the relay". It cannot.

The dashboard is served over HTTPS — it has to be, because service workers require a secure context.
**An HTTPS page is blocked from making requests to `http://192.168.1.50` as active mixed content.**
`http://127.0.0.1` is exempt, because loopback counts as a potentially trustworthy origin, and that
exemption is the entire reason the till-print fix works and why it rescues only the machine the agent
runs on.

So re-pointing an API base URL at a LAN address fails silently in every browser. The consequences
cascade:

- **The hub must serve the page**, and the device must *navigate* to it. Top-level navigation from
  HTTPS to HTTP is permitted — mixed content governs subresources and XHR, not navigation.
- Once the page is served by the hub, `/api/v1/...` and the socket are **same-origin**. Mixed content,
  CORS and certificates all stop being problems. This is a simplification, not a cost.
- But the hub is a **different origin** from the cached HTTPS app: separate localStorage, separate
  IndexedDB, no `rb_auth` cookie, and no service worker (a LAN IP is not a secure context). So the
  hub must be the source of truth during an outage, and must authenticate staff itself.

The alternatives to serving over plain HTTP were considered and rejected: a public CA will not issue
for a private IP; a real hostname needs DNS, which is the first thing an internet outage removes; and
a self-signed cert means installing a CA on every tablet, which is per-device ops burden and a durable
security hole in the shop.

## 2b. What the spike proved (2026-09-02)

Before planning, the load-bearing assumption was tested for real: `client/dist` was built, served
over plain HTTP from a laptop on the LAN, and driven from a live HTTPS origin in Chrome.

| Question | Result |
|---|---|
| Does the dashboard boot from a plain-HTTP LAN origin? | **Yes.** Router, assets, brand, login screen. 13 requests, 8 distinct assets, zero failures. |
| Is HTTPS → LAN-HTTP top-level navigation allowed? | **Yes.** Proved from `https://restrobomb.com` → `http://192.168.0.188:7180`. |
| Does a cart survive the hop in the fragment? | **Yes.** Round-tripped intact and scrubbed from history with `replaceState`. |
| Is Back a real escape hatch? | **Yes.** `history.back()` returned to the HTTPS origin. |
| Do localStorage and IndexedDB work on the insecure origin? | **Yes**, both. |
| Same-origin `/__hub` probe? | **Yes**, 200. |
| Bundle size | 5.2 MB raw, **1.7 MB gzipped**, 175 files. |

Two findings that change the design, and one that pleasantly did not:

- **A blocked mixed-content fetch HANGS — it does not reject.** An `await fetch()` from HTTPS to a
  LAN address sat for 45 seconds in the spike rather than failing fast. Any place we are tempted to
  "just try the hub and see" must carry its own `AbortController` timeout, or it wedges the caller.
  This is a second, independent reason the switch cannot be gated on a probe from the HTTPS origin.
- **Device identity is per-origin.** `offlineDevice.js` keeps its deviceId in localStorage, so on the
  hub origin a tablet generates a *different* deviceId — and would therefore be issued a *different*
  label — than it holds on the cloud origin. Two labels for one physical tablet means two refs for
  one shift. **The hub must assign the ref itself** from its snapshot of registered devices, rather
  than trusting a label the device brings with it. See §6.
- `crypto.randomUUID` and `navigator.serviceWorker` are both **absent** (not merely failing) on an
  insecure origin — but all five call sites in the client are already guarded
  (`crypto?.randomUUID?.() || fallback`, `!navigator.serviceWorker`). **No client changes needed** for
  secure-context APIs, which was not a given.

**Confirmed on real hardware the same day:** the owner opened the spike URL on a shop tablet over the
LAN and the dashboard loaded and rendered the login screen. (Login itself failed, correctly — the
spike serves static files only, with no API behind it.) The address had to be typed because the
automatic switch is client code that does not exist yet; that is slice 2, not a property of the
design.

Still untested: iOS Safari, and what an **installed** PWA does when navigation leaves its scope. That
last one decides how ugly the no-shell path looks, not whether the design works — and slice 4 removes
it from the captains' path entirely.

## 3. Decisions

| Decision | Choice | Why |
|---|---|---|
| Role | **Failover only** | The hub runs during outages. Cloud stays primary. The hub being down degrades to Phase 1, never to nothing. |
| Depth | **Thin — a shared op-log** | Business rules stay in the bundle the hub serves. One implementation of pricing, GST and bill maths, not three. |
| v1 host | **Counter PC** (`print-agent-desktop`) | Plain Node + `pkg`, already runs Express, already holds the printers, already on mains power. Reuses repo JS instead of a Kotlin port. |
| Later host | Android (`print-agent-android`) | Same contract, straight port. Out of scope here. |
| UI | **The real dashboard build**, downloaded from cloud | No second POS UI. Avoids adding to the duplicated-rules problem the repo already tracks. |
| Clients | Staff tills, captain tablets, KDS, printers | Customer scan-to-order is excluded: a guest's phone is on mobile data and cannot reach the LAN. |
| Switch | **Fully automatic, no countdown** | Staff do nothing during the worst moment of a shift. Safe only because the in-flight cart travels with the navigation (§5). |
| Captain UX | **Android WebView shell** | The only way to span both origins inside one home-screen app. |

The contract is deliberately shaped so the hub *could* later grow a domain model (validate ops,
compute bills, own sessions) without any client change — clients say "here is an op" and never learn
whether the hub inspected it.

## 4. Architecture

```
             ── internet up ──▶  cloud  (unchanged; hub idle, refreshing its snapshot)
Devices ─────┤
             ── internet down ─▶  HUB on the counter PC
                                   │
   navigate http://<hub>:7180 ─────┤  serves the dashboard build
   POST /api/v1/hub/ops ───────────┤  appends to SQLite op-log, assigns seq
   socket order:new ◀──────────────┤  fans out to every device incl. KDS
   ESC/POS ───────────────────────▶│  printerRouter → LAN / USB / BT printers
                                   │
             ── internet back ─────▶  drains log to POST /offline/replay (existing)
                                      cloud dedupes on clientOpId, assigns real numbers
```

The hub is a **role inside the existing agent EXE**, not a second install: one download, one tray
icon, one update channel. When enabled it binds a second Express instance on `0.0.0.0:7180`, beside
the loopback setup server on `19100`.

## 5. The failover seam

**Discovery happens while the network is up.** The agent enumerates its LAN addresses and includes
them on `agent:hello` (which today carries only `agentId`, `version`, `printerKeys`). The cloud stores
them on the `printAgents[]` subdoc, and `GET /restaurants/me/print-agent/status` returns them. Every
dashboard already polls that endpoint, so each device caches `hubUrl` in localStorage long before it
is needed. **Discovery must not require the network at the moment the network dies.**

**The switch.** `connectionStore` gains a third state — its own comment already says
`relay mode arrives in Phase 2`. On flipping offline with a cached `hubUrl`, the client switches.

**Whether it can check the hub is alive first depends on the surface, and this matters.** The same
mixed-content rule that blocks the API also blocks a health probe — an HTTPS page cannot XHR, fetch,
`sendBeacon` or open a WebSocket to a LAN address, and an `<img>` probe is not reliable either. Worse,
the spike showed a blocked fetch **hangs rather than rejecting** (45 seconds, no error), so a probe
would not merely fail — it would stall whatever awaited it. So:

| Surface | Can it probe before switching? |
|---|---|
| Android POS shell | **Yes** — the shell makes the request natively, then swaps its WebView. Never navigates blind. |
| Counter PC till | **Yes** — the hub is at `http://127.0.0.1:7180` on that same machine, and loopback is exempt. |
| Plain browser tablet (iPad, or before the shell ships) | **No.** It must navigate blind. |

For the blind case the switch must be *recoverable*: navigate with `location.assign`, never
`replace`, so the browser Back button returns to the cached PWA; and write a `hubFailedAt` stamp
before leaving, so that on return the client knows the hub did not answer and does not retry for
several minutes. A dead hub then costs one tap, not a stranded tablet. This is the main reason the
POS shell is in scope rather than deferred — it is what makes automatic switching genuinely safe on
the surface that matters most.

**The cart travels in the fragment.** Automatic switching without carrying state would eat a
half-typed order — the cart lives in the old origin's memory and does not follow. So the client
serialises the in-flight cart into the URL fragment:

```
http://192.168.1.50:7180/spot-map#rbhandoff=<base64 json>
```

A fragment is never sent to a server. `print-agent-android/tv-kds/.../BoardUrl.kt` already uses this
exact trick for the KDS device token, and documents the reasoning; the hub handoff follows it. The
hub page reads the fragment on boot, restores the cart, and replaces the URL so it does not linger in
history.

**Coming back.** The hub polls cloud health. On success it tells connected pages, they show "Back
online", and navigate to the HTTPS origin.

## 6. The hub contract

Host-neutral, so the Android port implements the same thing. The hub speaks the cloud's shapes
wherever it can, so client code does not branch on "am I on a hub".

```
GET  /__hub                     → { hubId, restaurantId, bundleVersion, offlineSince, cloudReachable }
GET  /  + static                → the dashboard build
POST /api/v1/auth/login         → local check against snapshot roster → hub-scoped token
GET  /api/v1/auth/me
GET  /api/v1/restaurants/me
GET  /api/v1/…/menu/order-items · /tables/active-by-table · /offers · /frequent-items
POST /api/v1/hub/ops            → append { clientOpId, opType, ref, targetOrderId, tableId,
                                           targetTableId, deviceId, clientTs, payload } → { seq }
GET  /api/v1/hub/ops?since=N    → catch-up for a device that just joined mid-outage
POST /api/v1/hub/print          → { printerKey, escposBytes, type } → printerRouter.routeAndPrint
socket: order:new · order:updated · menu:availability_changed   ← same names and shapes as cloud
```

`/__hub` is the only genuinely new idea the client needs. On boot, if the page was served from an
origin other than the build's own, the client probes `/__hub` **same-origin** — which is allowed,
because by then it is already on the hub — and on an answer points `baseURL` and `SOCKET_URL` at that
origin and renders hub mode. Both are baked in at build time today (`VITE_API_BASE_URL`, and
`SOCKET_URL` derived from it); both gain a runtime override. That is the whole client-side plumbing
change.

**Serving the bundle is new server work, not just agent work.** The cloud needs to publish the built
dashboard as a versioned artifact the agent can fetch — `GET /print-agent/dashboard-bundle` returning
the current build plus its version, alongside the existing `GET /print-agent/version`. The agent
downloads it while online and keeps it on disk. Downloading beats embedding it in the EXE because the
bundle must stay in step with the deployed server, and the EXE update cycle is far slower than a
deploy. **Measured in the spike: 5.2 MB raw, 1.7 MB gzipped, 175 files** — small enough to fetch
whole on each deploy, so no incremental-sync machinery is needed.

**The hub assigns the ref, not the device.** The spike found that a tablet on the hub origin generates
a different `deviceId` than it holds on the cloud origin, because localStorage is per-origin — so a
label the device brings with it would be a second identity for the same physical tablet. The hub
therefore issues the ref from its own snapshot of `Restaurant.offlineDevices`, keyed on something
stable the device can present (its hub login plus a hub-issued device id). A device's own Phase-1
label is still used when it is running device-only with no hub, which is unchanged.

**Life of an order.** A captain punches two dosa:

1. The tablet computes the order exactly as Phase 1 already does offline — cached menu, variant
   price, GST, round merge. Unchanged code.
2. It POSTs the op to `/api/v1/hub/ops`.
3. The hub appends it, assigns a sequence number, and broadcasts `order:new`.
4. **The KDS draws the ticket.** This is the thing Phase 1 cannot do.
5. The hub hands the KOT bytes to `printerRouter`, which is already holding the printers.
6. Every connected device applies the op, so their local stock mirrors converge on the same numbers
   without the hub computing anything.

## 7. Storage

SQLite on the counter PC. Two things only:

**Snapshot** — menu, categories, spots/tables, staff roster, restaurant settings, printer config,
plus currently open sessions and unsettled orders. Refreshed from the cloud on a schedule while
online. This is what lets a tablet that has never seen this shop still punch an order.

**Op-log** — append-only, ordered, every op since the outage began, each with `clientOpId`,
`deviceId` and `ref`. This is the durable record and the thing that drains on reconnect. It is
retained after a successful drain (not deleted) so a disputed shift can be reconstructed.

Nothing else. No pricing tables, no GST rules, no stock maths.

## 8. Auth

The `rb_auth` cookie belongs to the cloud origin; the hub cannot see it. So the hub authenticates
staff itself:

- The snapshot carries the staff roster with the **existing bcrypt hashes** — never a plaintext
  password, and never a hash for a role that cannot use the POS.
- `POST /api/v1/auth/login` validates locally and issues a short-lived token scoped to that hub,
  signed with a per-hub secret generated at role-enable time.
- Staff log in the way they always do. A device already logged in on the cloud origin still logs in
  once on the hub origin, because they are different origins. That is unavoidable, and it is one
  login per outage, not per order.
- The hub token is worthless against the cloud and vice versa. Neither can be replayed at the other.

## 9. Printing

The hub *is* the print agent, so this is mostly wiring: `/api/v1/hub/print` hands
`{ printerKey, escposBytes, type }` to the existing `printerRouter.routeAndPrint`. Every device on
the LAN can now reach every printer — the `127.0.0.1` fix from `af881ded` rescued only the agent's own
machine, and this generalises it.

`printDispatcher.js` gains a hub branch. It currently returns four `dispatchedVia` values —
`agent` (cloud queue), `local-agent` (the `127.0.0.1:19100` path added by `af881ded`, in
`client/src/services/localAgent.js`), `web-bluetooth` and `browser-print` — and the hub slots in
between `agent` and `local-agent`: cloud queue if reachable, else the hub if we are on one, else this
counter's own agent, else the manual fallbacks.

## 10. Reconnect and drain

The hub polls `GET /api/v1/health` (already strict-bodied, to defeat captive portals). On success it
drains the op-log **in sequence order** into the existing
`POST /restaurants/:rid/offline/replay`, in batches, unchanged.

The cloud dedupes on `OfflineOpAudit`, assigns real `orderNumber` / `tokenNumber` / invoice numbers,
and returns per-op `{ status: applied | duplicate | failed, serverId, orderNumber, terminal }`. The
hub broadcasts the temp→real mapping and tells devices to go home.

**Devices still hold the same ops in their own Phase-1 outboxes.** When they drain, `clientOpId`
dedup makes it a no-op. This is belt-and-braces on purpose: it means a device that never reached the
hub, or reached it and then lost it, still gets its orders in, and the shop cannot end a shift with
takings stranded in one machine.

## 11. The Android POS shell

A WebView app in `print-agent-android`, alongside `tv-kds`. It loads the cloud dashboard normally and
swaps its own URL to the hub on outage, so staff see **no switch at all** — same icon, same app, the
screen reloads and says "Local mode".

Note `tv-kds` uses a **Trusted Web Activity**, which cannot help here: a TWA requires HTTPS plus
Digital Asset Links verification. The POS shell uses a plain `WebView` with a network-security-config
permitting cleartext to private ranges (`print-agent-android/app` already carries one).

It reuses `tv-kds`'s pairing, `UpdateChecker`, boot receiver and DataStore config. iPads and desktop
browsers fall back to a visible browser-tab handoff, which works and merely looks worse.

## 12. Failure modes

| Failure | Behaviour |
|---|---|
| Hub not running when the outage starts | Devices fall back to Phase 1 device-only. Today's behaviour, not worse. |
| Hub dies mid-outage | The page stops loading. The shell and the till detect it and go back on their own; a plain browser tablet needs one Back tap (§5), then runs Phase 1 device-only. Orders already acked by the hub are also still in each device's own outbox, so nothing is lost either way. |
| The PC never comes back | The hub is the **sole** holder of those ops — IndexedDB is per-origin, so ops punched on the hub origin sit in the hub origin's store and the device cannot see them once it returns to the cloud origin. So the hub writes every op to a plain append-only JSON file beside the SQLite: recovery is copying one file off the disk, uploaded through the dashboard and run through the same replay path, with no database tooling needed. If the disk itself is gone, the KOTs and bills already printed are the paper fallback and the owner re-punches. **Ships with v1.** |
| Two hubs on one LAN | Refused. A second agent that finds a hub already advertising must decline the role and say so in the tray and the dashboard. `instanceLock.js` already does this one level down, after five copies of the agent printed every slip five times at Jalaram on 2026-08-30; two op-logs would split a shop in half. |
| The hub's IP moves (DHCP) | The origin changes, and that origin's localStorage is orphaned. The hub needs a DHCP reservation — which Jalaram's printers already need for the same reason. Treated as a first-class case: the hub reports its address on every `agent:hello`, so devices re-cache it while online. |
| Two devices on one table | Serialised by log order. No locking, no merge algorithm. |
| Stale bundle | The hub refuses to serve a build older than the last version the cloud told it about, so an outage cannot resurrect an old POS. |
| Clock skew | `clientTs` clamped at replay, as the Phase 1 plan specifies. |
| The PC does not restart after a power cut | **Open gap.** No Startup shortcut, scheduled task or service registration exists anywhere in `print-agent-desktop/installer/`. Survivable for a printer bridge; fatal for a hub, because the outage and the power cut are usually the same event. The hub role must register a Windows service or a boot scheduled task. |

## 13. Out of scope

Named so nobody assumes them:

- **Customer scan-to-order during an outage.** Guests are on mobile data; the table QR points at a
  public HTTPS URL that will not resolve. Excluded deliberately.
- **Android as a hub host.** Same contract, later.
- **A hardware appliance.** The "offline box" is software on the counter PC. Nothing here forecloses
  an appliance later — it would be the same Node build on a headless host.
- **Hub-side validation, pricing, stock or session ownership.** That is depth B, kept available by the
  contract but not built.
- **Rider and superadmin surfaces.**
- **Menu edits, inventory, reports, analytics and Brain during an outage.** The hub serves the POS
  screens; everything else is honestly unavailable.

## 14. Rollout

Standing rule: new features off everywhere, Sip & Kush first, via `server/src/scripts/set-store-flag.js`.

- `Restaurant.flags.offlineHub` — default `false`. Gates the hub role, the discovery fields on
  `print-agent/status`, and the client's willingness to switch.
- The existing `offlineMode` plan feature (Growth+) remains the outer gate; the hub is an upgrade
  within it, not a separate entitlement.
- Development and testing happen **only** on Sip & Kush and `restrobomb_test` — no other live store is
  touched while this is being built.
- Pilot order is the owner's call, not the build's. The natural second store is a multi-device outlet
  with a real kitchen screen; Jalaram fits (70 spots, four halls, service-area printing already
  configured, and it has both the printer-DHCP and multi-instance history this design guards against),
  but nothing is enabled there without an explicit decision.

## 15. Testing

The hub is Node, so most of it is testable in CI with no EXE and no hardware.

- `node:test` over the op-log: append, sequence, catch-up `since=N`, duplicate `clientOpId`, drain
  ordering, terminal-vs-transient handling on drain, refusal to serve a stale bundle, second-hub
  refusal.
- Snapshot refresh: schema drift between cloud and snapshot must fail loudly, not serve a menu with
  missing prices.
- Auth: hub token rejected by cloud, cloud token rejected by hub, roster with no POS role cannot log in.
- **The Playwright offline spec Phase 1 still owes** (task 17 of the grounded plan, never written):
  block the cloud, assert the automatic switch, assert the cart survived the fragment handoff, punch
  on two devices, assert the KDS saw both, restore the network, assert zero duplicates and correct
  sequential numbers.

Note for whoever runs the suites: neither the client nor the server suite completes a full run on
clean `main` today — the client dies around file ~309 of ~335, the server stalls at ~315 of 468. Scope
any "tests pass" claim to the files actually run.

## 16. Build order

Each slice is independently useful, so stopping early still leaves the shop better off.

1. **Agent reports its LAN IP + starts on boot.** Small, and it fixes a gap that exists *today* — the
   agent does not restart after a power cut at all.
2. **Hub serves the bundle** + `/__hub` + the client's runtime origin override + the automatic switch
   with the fragment handoff. A tablet moves itself to the PC and shows the POS.
3. **Op-log + `/hub/ops` + socket fan-out → the KDS sees offline orders.** The actual win. Everything
   before this is scaffolding.
4. **Android POS shell.** Moved up from last: with staff who should never see a URL bar or type an
   address, the shell is what makes the switch invisible, and it removes the blind-navigation case
   entirely. It is also what every competitor already ships as their captain app.
5. **Printing through the hub** — any device reaches any printer.
6. **Drain to `/offline/replay`, plus the append-only recovery file and its upload path.**
7. **The offline E2E** Phase 1 still owes (task 17 of the grounded plan).

## 17. Open questions

1. **Snapshot refresh cadence.** Too rare and a menu price change is missed during an outage; too
   frequent and it is a needless load on an M0 Atlas cluster that has already dropped the platform
   once. A change-driven push over the existing agent socket is probably better than polling.
3. **How long the op-log is retained** after a successful drain, and whether it is exposed anywhere
   in the dashboard for dispute resolution.
3b. **A printed QR slip** as the last-resort way onto the hub — the shop already has a thermal
   printer, and ESC/POS plus QR generation are both already in the repo, so it is cheap. Deferred:
   the automatic switch and the shell should make it unnecessary. Revisit if the pilot shows staff
   getting stuck.
4. **Whether the KDS should prefer the hub even when the cloud is reachable.** Out of scope by the
   failover decision, but it is the first thing anyone will ask for once they see it work.
