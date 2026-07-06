# WhatsApp Single-Instance Boot Guard

**Date:** 2026-07-06
**Status:** Design approved, building
**Area:** `server/src/services/whatsapp/sessionManager.js`, new `instanceLock.js`, `WhatsappInstance` model

## Problem

Every process that runs the API opens a Baileys socket per linked WhatsApp instance (`bootWhatsapp()` on startup + on-demand `link()`). WhatsApp allows only one live socket per linked device, so if **two processes** connect the **same** number they endlessly kick each other off — the `conflict / replaced` loop — and no messages send. This happens when: (a) the API runs in **PM2 cluster mode** (each worker boots every instance), (b) a **second deploy** or a **dev server** points at the same Mongo (which stores the session creds), or (c) any accidental duplicate. It just took down Sip & Kush's e-bills in prod. This is multi-tenant infra: at scale, one bad cluster deploy would knock **every** restaurant's WhatsApp offline.

## Goal

Guarantee that **at most one process holds a live Baileys socket for a given `instanceKey`**, so the conflict loop is structurally impossible regardless of how many processes run. A single-process deploy behaves exactly as today; a second process refuses to open a duplicate socket; if the owning process dies, another can take over after a short lease timeout.

## Non-goals (v1)

- **Cross-process send routing.** Sockets remain sticky to the process that owns them; a send attempted on a non-owner process returns `no_session` (as it does today when a socket isn't present locally). Making sends work across a cluster (queue → owner) is a separate, deliberate future step. This guard only prevents the destructive conflict, which is the immediate need.
- No change to linking UX, QR flow, or the gateway send API.

## Architecture

A per-instance **Mongo lease** on the existing `WhatsappInstance` doc. Each process has a unique `ownerToken` (a uuid generated once per process). Before `sessionManager.link()` opens a socket, it must **acquire the lease**; if another process holds a live lease it skips connecting. While connected, the process **renews** the leases it holds via a heartbeat; it **releases** them on logout/unlink. A lease older than the TTL is considered dead and can be taken over.

### Model change — `WhatsappInstance`

Add:
- `ownerToken: { type: String, default: null }` — the process currently holding the connection.
- `ownerHeartbeatAt: { type: Date, default: null }` — last renew time.

### New module — `server/src/services/whatsapp/instanceLock.js`

```
OWNER_TOKEN            // crypto.randomUUID(), unique per process
LEASE_TTL_MS = 60_000
HEARTBEAT_MS = 20_000

acquireInstanceLease(instanceKey, ownerToken=OWNER_TOKEN, {ttlMs, now}) -> Promise<boolean>
   // ensure the WhatsappInstance doc exists (idempotent upsert of instanceKey+purpose),
   // then atomic findOneAndUpdate where the lease is unowned OR ours OR stale
   // (ownerHeartbeatAt < now-ttlMs); set ownerToken+ownerHeartbeatAt; return true iff we now own it.
renewLeases(instanceKeys[], ownerToken=OWNER_TOKEN, now) -> Promise<void>
   // updateMany({ instanceKey in keys, ownerToken }, { $set: { ownerHeartbeatAt: now } })
releaseInstanceLease(instanceKey, ownerToken=OWNER_TOKEN) -> Promise<void>
   // updateOne({ instanceKey, ownerToken }, { $set: { ownerToken: null } })
```

Injectable `ownerToken`/`now` so a test can simulate two processes + clock.

### `sessionManager` changes

- At the top of `link(instanceKey)`: `if (!(await acquireInstanceLease(instanceKey))) { console.warn('[whatsapp] instance <k> owned by another process — skipping connect'); return; }` — before any socket creation.
- Start a single heartbeat interval (once) that calls `renewLeases([...this.sockets.keys()])` every `HEARTBEAT_MS`.
- On `connection.update` close with `loggedOut`/`banned`, and in `unlink()`: `await releaseInstanceLease(instanceKey)` (so takeover is immediate). Transient-reconnect keeps the lease (re-`link()` re-acquires as the same owner).
- Add `releaseAllLeases()` + `stopHeartbeat()` for a clean shutdown; wire a best-effort call on `SIGTERM`/`SIGINT` in `server.js` so a redeploy hands off fast (TTL is the fallback if the process is killed hard).

## Data flow

```
Process A boot → bootWhatsapp → link(k) → acquireInstanceLease(k) = true → open socket → heartbeat renews k
Process B boot (cluster worker / dev server / 2nd deploy) → link(k) → acquireInstanceLease(k) = FALSE (A holds live lease) → skip, no socket → no conflict
Process A dies → heartbeat stops → after 60s lease is stale → Process B's next link(k)/boot acquires it → takes over
```

## Testing

Server (`node --test`, `MONGOMS_ARCH=arm64`):
- `instanceLock`: owner A acquires; owner B (different token) fails while A's lease is fresh; after A's lease goes stale (`now` advanced past TTL) B acquires; `renewLeases` extends only rows owned by the caller; `releaseInstanceLease` frees it so B acquires immediately.
- `sessionManager`: with an injected `socketFactory`, two SessionManager instances sharing the Mongo — first `link(k)` opens a socket, second `link(k)` (different ownerToken) opens **no** socket (guard skips); after release, the second `link(k)` opens one.

## Rollout

Additive model fields (no migration). No env. On deploy, the running single process acquires all leases and behaves as before; the guard only changes behavior when a *second* process appears. Safe to ship independently.
