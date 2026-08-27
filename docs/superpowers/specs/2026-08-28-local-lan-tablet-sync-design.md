# Local LAN Tablet Status Sync — Design

**Status:** approved, not built
**Date:** 2026-08-28
**Pilot:** Jalaram Kathiyawadi
**Phase:** 2 of 2 — builds directly on Phase 1's local hub
(`2026-08-28-local-lan-print-fallback-design.md`). Not buildable
independently of it: this reuses that spec's local server, discovery flow,
and security model wholesale, adding one more responsibility to the same
connection rather than a second one.

---

## 1. Why this spec

Phase 1 gets printing working again during an internet outage. It doesn't
help two captains on two different tablets stay coordinated with each
other — each tablet's own offline outbox keeps working (punches/settles
queue locally, replay once back online), but with no live connection to
the cloud, nobody sees what anyone else just did. A table another captain
just seated and started punching still shows "free" on every other
tablet's spot map until the outage ends — the exact condition that leads
to a second captain trying to serve the same table.

## 2. Goal

While the local hub (Phase 1) is active, every connected tablet's spot map
shows an accurate **occupied/free status, and who's on it**, for every
table — sourced from the other tablets in the building, not the cloud.
Deliberately narrow: this is a "heads up" layer for staff coordination,
not a live mirror of orders, totals, or items.

## 3. Non-goals

- **No order/item/total sync.** A tablet showing a table as "occupied —
  Ravi" tells a captain to go check with Ravi, or open the table normally
  once reconnected — it does not show what was ordered or how much is
  owed. Opening the table for real detail already works once the app is
  back online.
- **No conflict prevention, only reduction.** Two captains can still both
  tap the same free table in the few seconds before either's status
  broadcast arrives and both punch orders on it. This spec narrows that
  window; it does not close it. See §7.
- **No fix to the known offline-replay duplicate-session issue**
  (`E11000 uniq_open_session_per_table` on replay, previously logged as a
  chronic but separate bug). Explicitly out of scope here — documented as
  residual risk, not a blocking prerequisite (§7).
- **No persistence.** The hub's status board is in-memory only. Nothing
  about this spec writes to the database, ever — see §6.
- **No new connection or transport.** This is additional message types on
  the same local Socket.IO connection Phase 1 already establishes for
  printing, using the same discovery and `agentToken` security model.
  Nothing here changes how a tablet finds or authenticates to the hub.

## 4. Architecture

The print agent's local server (built in Phase 1) gains one more
responsibility on the same socket connection: relaying table-status
messages between connected tablets, and holding a small **status board**
— an in-memory map, `tableId → { status: 'occupied' | 'free', capturedBy,
since }`. Nothing about orders, items, or totals lives here; a table's
entry is exactly those four fields, always the *latest* one, never a
history.

Flow:

1. A tablet takes an action that changes a table's occupied/free state.
   It's already writing this to its own offline outbox (unchanged,
   §5) — it additionally emits one small message to the local hub, if
   currently connected to one.
2. The hub updates its status board for that table and rebroadcasts the
   message to every *other* tablet currently connected.
3. Each receiving tablet applies it as a local display overlay on its spot
   map (§6) — never writes it to any order, session, or local outbox.
4. A tablet that connects or reconnects mid-outage requests the current
   status board on connect and gets caught up immediately, rather than
   waiting for the next live event.

## 5. What triggers a broadcast

Maps directly onto the offline outbox's existing `opType`s — no new event
taxonomy, one more emit alongside what already happens when each of these
gets queued locally today:

| Local action (`opType`) | Broadcast |
|---|---|
| `create_order` on a free table | `{ tableId, status: 'occupied', capturedBy: <captain's name>, since: now }` |
| `bill_done` (settle) | `{ tableId, status: 'free' }` |
| `transfer_session` | `free` for the source table, `occupied` (same `capturedBy`) for the target |
| `cancel` on a table's only order | `{ tableId, status: 'free' }` |
| `create_order` continuing an *already*-occupied table (adding a round) | nothing — status hasn't changed |

`capturedBy` is the punching captain's display name, already available on
the client from their own auth state (the login-name work shipped earlier
this session) — no extra lookup.

## 6. Applying it on the tablet

Purely a display overlay, not a data model change. `SpotGrid` already
renders tiles from `tables` (normally sourced from polled
`active-by-table`). While the local hub is connected, each tablet keeps a
small local map of "status overrides received from the hub" and merges it
on top of its last-known `tables` data for rendering only — occupied/free
and the captain's name, nothing else recomputed, nothing written back to
any order, session, or the offline outbox.

The moment the cloud reconnects, this overlay is dropped entirely —
`active-by-table` polling resumes and is authoritative again immediately,
exactly as before the outage. There is nothing to reconcile: this was
never a source of truth, only a heads-up layer. The actual orders/settles
went through the unchanged offline-outbox-then-replay path the entire
time, completely independent of anything in this spec.

## 7. Residual risk — the race window (documented, not fixed)

Two captains can still both tap the same free table within the few
seconds before either's broadcast reaches the other's tablet, and both
punch orders on it. This spec reduces how often that happens (a table
that's been occupied for more than a few seconds will correctly show
"occupied" everywhere) — it does not, and cannot, fully close the window,
since there's no distributed lock here, only a fast heads-up.

When that race does happen, the pre-existing offline-replay behavior
takes over unchanged: both punches queue locally, and once back online
one of them may hit the previously-logged
`E11000 uniq_open_session_per_table` duplicate-session error on replay.
**Decision:** fixing that replay behavior is a separate, already-known
issue and is explicitly not a prerequisite for shipping this spec — this
spec's job is narrowing how often staff hit it in practice, not
guaranteeing it can never occur.

## 8. Testing

- **Agent**: unit tests for the status-board update/broadcast logic
  (occupied → free → occupied transitions, a late-connecting client
  receiving the current board on connect, no persistence across an agent
  restart).
- **Client**: the local-overlay merge logic (tables + overrides →
  rendered tile state), and that the overlay is fully cleared the moment
  `active-by-table` polling resumes.
- **Manual**: two tablets + the agent PC, WAN pulled — punch a table on
  one, confirm the other shows "occupied — <name>" within the broadcast
  latency; settle it, confirm the other flips back to free; reconnect WAN,
  confirm both fall back to normal cloud-polled status with no visible
  glitch.
