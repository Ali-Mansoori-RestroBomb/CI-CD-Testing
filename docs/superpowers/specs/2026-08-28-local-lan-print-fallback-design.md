# Local LAN Print Fallback — Design

**Status:** approved, not built
**Date:** 2026-08-28
**Pilot:** Jalaram Kathiyawadi
**Phase:** 1 of 2 — printing only. Live cross-device spot-map sync during an
outage is a deliberately separate, later spec (§9).

---

## 1. Why this spec

The whole print pipeline is cloud-dependent: a tablet's punch reaches the
print agent by going tablet → cloud API (creates a `PrintJob`, emits a
socket event) → print agent (subscribed to the cloud over Socket.IO) →
physical printer. If the restaurant's internet drops — an ISP outage, a
modem restart, anything short of the whole building losing power — every
device involved (tablets, the print-agent PC, the printers themselves) can
be sitting there fully powered and working, and **nothing prints**, because
the one thing actually missing is the round-trip to a server that isn't in
the building.

This was surfaced directly: a live report of "KOT/bill not printing" during
a WiFi-down window at Jalaram, traced to exactly this — the tablet queues
the order fine (the existing offline outbox handles that), but the
resulting print job is created *server-side*, and the server was never
reached.

There's already a client-side offline-print fallback (`offlinePrint.js` →
`dispatchPrint`'s Web Bluetooth / browser-print branches), built for exactly
this kind of gap. It doesn't help here: Jalaram's printers are LAN printers
wired through the agent PC, not Bluetooth devices a tablet can pair to
directly, so that fallback silently no-ops.

## 2. Goal

When the cloud is unreachable but the local network and the print agent are
both fine, a tablet's KOT/bill printing keeps working — routed straight to
the print agent over the LAN, bypassing the cloud entirely for that one
job. No change to what happens when things are working normally; this is
purely an additional path that only engages once the existing cloud path
has already failed.

## 3. Non-goals

- **No live cross-tablet sync during an outage.** Two captains' spot-map
  screens do not see each other's actions in real time while offline —
  that's Phase 2 (§9). Each tablet's own offline outbox (queue-then-replay
  once back online) is unchanged and remains the only mechanism for orders
  themselves to reach the server.
- **No print audit trail for locally-printed jobs.** A bill/KOT sent over
  the local path does not create a `PrintJob` document and will not appear
  in print history — matching how the existing Bluetooth/browser-print
  fallback already behaves. See §7 for the reasoning and how to add this
  later if wanted.
- **No fix to printer-level failures.** A specific printer being
  unreachable (wrong IP, unplugged, powered off — the "LAN printer
  connection timeout" class of bug, seen live on Jalaram's Farshan
  printer) is unaffected by this spec either way. The local path uses the
  same `printerRouter` / `printToLan` code as the cloud path; a printer
  that's down is down on both.
- **No changes to `print-agent-android`.** Jalaram's setup is the Windows
  desktop agent. If a restaurant later relies on the Android agent for
  local printing, extending this design to it is a follow-up, not blocked
  by anything here since the local-server piece is additive.
- **No port forwarding, no internet-facing exposure.** The agent's local
  server binds to the LAN interface only. This is exclusively a
  same-network capability.

## 4. Architecture

Three components change, each additively — nothing about the existing
cloud path is removed or altered.

### 4.1 `print-agent-desktop` — local server

The agent gains a small local HTTP server (Express — already a dependency
of the setup wizard's `setup-server.js`, same pattern reused) alongside its
existing outbound Socket.IO connection to the cloud. It:

- Detects the machine's own LAN IPv4 address(es), reusing the interface
  enumeration `scanLanPrinters()` already does (`os.networkInterfaces()`),
  just reporting the agent's own address instead of scanning for printers.
- Exposes `GET /health` (mirrors the cloud health check tablets already
  poll) and `POST /print` (accepts raw ESC/POS bytes + a `printerKey`,
  dispatches through the same `printerRouter.routeAndPrint` the cloud path
  already uses — no new printing logic).
- Requires the restaurant's `agentToken` on every request (see §6).

### 4.2 Server — reporting the local address

The agent's existing periodic heartbeat to the cloud (it already does this
to stay marked "connected") gains two more fields: local IP and port. The
server stores these on the matching entry in `Restaurant.printAgents[]`
(new subfields, e.g. `localAddress: { ip, port, updatedAt }`) and includes
them in the `/restaurants/me` payload every tablet already fetches and
caches for offline use. A restaurant with more than one paired agent (the
multi-device pairing feature already supports this) gets a small list —
one `{ ip, port, token }` entry **per agent**, each using that specific
agent's own `printAgents[].token`, not one secret shared across every
agent on the account (see §6).

### 4.3 Client — trying local when cloud fails

`connectionStore.js`'s existing health-check ping (10s interval, hysteresis
already built in) gains a companion check: when the cloud ping fails, try
each cached local agent address in turn with a short timeout. The first to
answer flips a `localPrintAvailable` state the print dispatch logic reads.

`printDispatcher.js` already has a fallback chain for agent-mode printing
(agent → Web Bluetooth → browser-print dialog, see the existing `agent`
branch). This adds "agent over LAN" as a rung in that same chain, tried
*before* falling through to Bluetooth/browser-print — those two remain the
last resort exactly as today, now reached less often.

When routed locally, the tablet builds the ESC/POS bytes itself — this
already exists, it's the same `buildKotBytes` / `buildBillBytes` /
`buildSessionBillBytes` code the offline-Bluetooth path already uses — and
POSTs them straight to the agent's local `/print` endpoint instead of
asking the cloud to queue a job.

## 5. Discovery flow, end to end

1. Agent starts, detects its LAN IP, reports it on the next heartbeat.
   Repeats periodically (a few minutes) so a DHCP-assigned IP change
   propagates without anyone doing anything.
2. Server stores it on `Restaurant.printAgents[]`, serves it as part of the
   already-cached `/restaurants/me` response.
3. Tablet's normal operation keeps this cache fresh, same as every other
   field in that payload.
4. Cloud ping fails → tablet tries its cached local address(es) with a
   short timeout, every reconnect attempt (no backoff state to manage —
   cheap check, self-heals the moment the agent answers).
5. If the cached address is stale (agent's IP changed since the tablet was
   last online), the local check simply times out and falls through to
   Bluetooth/browser-print — no worse than today, just one extra short
   timeout on the way there.
6. Cloud comes back → the existing ping picks it up on its normal cadence
   and new print jobs go back to the cloud path automatically. No manual
   "reconnect" step.

## 6. Security

The agent's local server is a new trust boundary — anyone on the same WiFi
could otherwise spam print jobs. This reuses what already exists rather
than inventing a new secret:

- Every paired agent already has its own `printAgents[].token` (used for
  its cloud socket auth). It already has this locally; nothing new to
  provision there.
- Tablets don't currently hold these tokens. The same heartbeat-driven
  payload that carries an agent's local IP (§4.2) also carries *that
  agent's own* token, scoped to the tablet's own restaurant — not new
  exposure, since staff can already see their own restaurant's paired
  agents in Settings. A restaurant with several agents hands down several
  `{ip, port, token}` triples, never one secret that would work against
  every agent on the account.
- Each agent's local `/health` and `/print` endpoints require *that
  agent's* token on every request — a header check, not full JWT
  verification. There's no internet from the local server's position to
  check revocation against, so this is "prove you know this specific
  agent's own secret," not a complete auth system. A token that's since
  been revoked centrally (e.g. that device unpaired) stops working for
  tablets the next time they're online and refresh their cache — same
  staleness window as the local IP itself.
- Explicitly local-network trust: no port forwarding, the local server
  never listens on anything but the LAN interface.
- **Decision:** the long-lived `agentToken` is reused as-is rather than
  minting a separate short-lived local token. Revisit only if this proves
  to be a real problem in practice.

## 7. What happens to the print audit trail

A print sent over the local path never touches the server, so it creates
no `PrintJob` document and won't appear in print history. This matches the
*existing* Bluetooth/browser-print fallback exactly — not a new gap this
spec introduces, the same one on a new path.

**Decision:** skip this for Phase 1. The goal is "food still gets ordered
and printed during the outage," which this fully satisfies without an
audit trail. If wanted later, the addition is small and doesn't touch the
printing path itself: the tablet queues a lightweight "this printed
locally, here's what and when" record in its existing offline outbox,
reported to the server once back online purely for history — never
triggering a duplicate physical print.

## 8. Failure handling & edge cases

- **Both cloud and local agent unreachable** (agent PC itself is off, not
  just the internet): falls through to Bluetooth, then browser-print,
  exactly as today. No regression — one more rung tried first.
- **A specific printer is down but the agent is reachable**: unaffected,
  same `printerRouter` / `printToLan` code, same failure mode as the cloud
  path today.
- **Cloud recovers mid-outage**: picked up by the existing ~10s health
  ping, switches back automatically.
- **Multiple paired agents**: tablet tries each cached local address; the
  first to answer handles the job through its own printer-key routing,
  same as the cloud path already supports multiple agents.

## 9. Deferred — Phase 2 (separate spec)

Live spot-map sync between tablets during an outage, using the same
print-agent-PC-as-hub topology, as a **dumb relay**: it never holds its own
copy of order/table state or reimplements business rules, it just
rebroadcasts each tablet's local actions (punch, settle, item add) to every
other tablet currently connected to it. Each tablet keeps building its own
local picture from its last known cloud state plus everything relayed
since — the existing offline outbox is still what reconciles with the
server once back online; the hub only keeps everyone's *live view* in sync
in the meantime. Not designed further here — this phase's local-server and
discovery infrastructure (§4, §5, §6) is exactly what Phase 2 would build
on, which is why printing goes first.

## 10. Testing

- **Agent (`print-agent-desktop/test/`)**: unit tests for the local
  server's IP detection, the `agentToken` check (accept/reject), and that
  `POST /print` reaches `printerRouter.routeAndPrint` with the right
  `printerKey` — mirrors the existing style in `printerRouter.test.js` /
  `config.test.js`.
- **Server**: a test that the heartbeat endpoint persists
  `localAddress`/token onto the right `printAgents[]` entry, and that
  `/restaurants/me` includes it.
- **Client**: `connectionStore`'s local-address-try logic (mock the health
  check, assert it tries cached addresses in order, assert it flips
  `localPrintAvailable` correctly); `printDispatcher`'s new rung in the
  agent-mode fallback chain (assert it's tried before Bluetooth/browser-print,
  assert correct fallthrough when the local check fails).
- **Manual**: real hardware verification at Jalaram — pull the WAN link
  with the agent PC and a tablet both still on the local WiFi, confirm a
  KOT/bill prints; reconnect the WAN, confirm new jobs return to the cloud
  path.
