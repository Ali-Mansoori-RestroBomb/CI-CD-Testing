# Print Agent Unification — Phase 1 Design

**Date:** 2026-05-06
**Status:** Draft for review
**Branch:** `feat/print-agent-unify`
**Successor of:** the existing `print-agent/` headless script (deleted in this work) and `print-agent-desktop/` (extended in this work).

---

## 1. Why this spec

Today's printer story is a maze of conditional flows: cloud-direct LAN TCP for one type, Web Bluetooth manual-click for another, USB-via-network-URL for yet another. The KOT auto-print only fires for `printerType === 'lan'` — leaving Bluetooth merchants (the bulk of RestroBomb's customer base) without auto-print. Every transport has different setup, different gating, different UX.

Petpooja and Posist solve this with a single local agent app that abstracts every printer type behind one routing layer. This spec mirrors that approach: every merchant installs **either** a Windows EXE **or** an Android app; the cloud always queues `PrintJob`s tagged with a routing key (`bill`, `kot`, or custom station); the agent decides how to physically print.

V1 ships the **Desktop EXE complete + ready for production**. The Android app is built in parallel (separate spec) and ships in a follow-up.

## 2. Goal

- Every merchant gets silent, automatic printing — no manual click required for receipts or KOTs.
- Multi-printer support — owner assigns a printer per role (`bill`, `kot`) and per station (`tandoor`, `bar`, etc.).
- Three printer modes, no more: **Agent** (default), **Web Bluetooth** (browser fallback), **Browser print** (`window.print()` last resort).
- Backwards compatible — existing manual-click BT prints keep working as fallback.
- Existing dashboard manual-print buttons stay available when the agent is offline.

## 3. Non-goals

- Android app implementation (separate spec, parallel work).
- Per-station KOT splitting — the routing infrastructure ships, but KOT itself stays as one slip per order in V1. Per-station splitting is Phase 2 KOT work.
- macOS / Linux EXE builds — Windows-only V1.
- Auto-update for the EXE.
- Multi-tenant agent (one EXE serving multiple restaurants).
- Cloud-direct LAN TCP printing (decommissioned — the cloud was never reliably on the same network as the merchant's printer in production).
- Network-URL PDF printing (decommissioned — niche, replaced by the agent).

## 4. Architecture

```
Cloud server
   │
   │  printOrderReceipt / printOrderKOT (and any future cloud-side print path)
   │    → ALWAYS queue PrintJob + emit `print:job` socket event
   │       payload: { jobId, printerKey: 'bill' | 'kot' | <station>, escposBytes }
   │       (no `printerType` gate — drops on this work)
   │
   │  Existing manual-click endpoints stay (printOrderEscpos POST, getOrderReceiptEscpos GET)
   │
   ▼
WebSocket: `print:job` → broadcast to room `restaurant:${rid}`
   │
   ├─►  Desktop EXE — `print-agent-desktop` (Windows V1)
   │       Connects with `agentToken` (existing), drains queue.
   │       Routes by printerKey using local printer assignment map (config.json).
   │       Drivers: Bluetooth (noble), USB/Windows-queue, LAN TCP.
   │
   └─►  Android app (Phase 2 — built in parallel, ships separately)
           Same `agentToken` flow. One app per station (multi-station = multiple installs).

PrintJob TTL: pending jobs auto-expire 1 hour if no agent picks them up.
First-to-ack wins (Mongo conditional update).

Browser dashboard:
- Management + setup (assign printerKey to physical printer through the agent's wizard).
- Manual click fallback (existing buttons keep working — Web Bluetooth path).
- Small `<AgentStatusPill>` indicator in top bar.
```

**Key insight:** the cloud doesn't know about transport types anymore. It just queues `{printerKey, bytes}`. Whichever installed agent picks up the job decides how to physically print. Browser-side fallbacks (Web Bluetooth manual click, `window.print()`) handle the rare case the agent is offline.

## 5. Data model deltas

### 5.1 `Restaurant.printers` — new declarative map

```js
// server/src/models/Restaurant.js (additive)
printers: {
  type: Map,
  of: new Schema({
    printerKey: { type: String, required: true },     // 'bill' | 'kot' | <custom>
    label: { type: String },                          // operator-visible name e.g. "Counter Munbyn"
    transport: { type: String, enum: ['bluetooth', 'usb', 'lan'], required: true },
    enabled: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
  }, { _id: false }),
  default: undefined,
},
```

Cloud only stores the *declaration* (key + transport hint + label) for dashboard display. The actual physical-printer mapping (Bluetooth address, USB queue name, IP address) lives **only on the local agent's `config.json`** — never sent to cloud. This keeps secrets-at-rest concerns to a minimum.

### 5.2 `PrintJob` — extended

```js
// server/src/models/PrintJob.js (additive)
printerKey: { type: String, default: 'bill' },
agentAcked: {
  agentId: { type: String },
  status: { type: String, enum: ['printed', 'failed'] },
  ackedAt: { type: Date },
  errorMessage: { type: String },
},
```

Plus a new TTL index: `expireAfterSeconds: 3600` partial-filter on `status: 'pending'` — pending jobs older than 1 hour auto-delete (no agent ever picked it up).

### 5.3 `Restaurant.settings.printerType` — collapsed enum

Old: `['none', 'local', 'network', 'lan', 'usb', 'browser']` (6 values, mostly redundant).

New: `['none', 'agent', 'bluetooth', 'browser_print']` (4 values).

| New value | Meaning |
|---|---|
| `none` | No printer configured |
| `agent` | EXE or Android app drives printing (silent, default) |
| `bluetooth` | Browser-side Web Bluetooth manual-click only |
| `browser_print` | `window.print()` last-resort fallback |

Migration on deploy:
- `lan` / `usb` / `local` → `agent`
- `network` → `browser_print`
- Everything else → unchanged
- One-time banner in dashboard: "Your printer mode was simplified — see Settings → Printer."

## 6. Server-side changes

### 6.1 Drop the gate in `printOrderReceipt` and `printOrderKOT`

Both functions currently skip when `settings.printerType !== 'lan'`. That gate goes — every print queues:

```js
// server/src/services/printer.service.js — printOrderReceipt
export async function printOrderReceipt(order, restaurantOrName) {
  // No gate — always queue.
  const restaurant = resolveRestaurant(restaurantOrName);
  const buf = buildEscPosOrderReceipt(order, restaurant);
  await queuePrintJob(restaurant._id, buf, {
    type: 'receipt',
    printerKey: 'bill',
    label: `Bill #${order.orderNumber || order._id}`,
  });
}

// server/src/services/kot.service.js — printOrderKOT
// Drop the `'no_lan_printer'` skip entirely. Always queue with printerKey='kot'.
```

### 6.2 Extend `queuePrintJob` to persist + emit `printerKey`

```js
export async function queuePrintJob(restaurantId, buffer, opts = {}) {
  const job = await PrintJob.create({
    restaurantId,
    type: opts.type || 'receipt',
    printerKey: opts.printerKey || 'bill',
    payload: buffer.toString('base64'),
    label: opts.label || 'Print job',
    status: 'pending',
  });
  if (_io && restaurantId) {
    _io.to(`restaurant:${restaurantId}`).emit('print:job', {
      jobId: job._id.toString(),
      printerKey: job.printerKey,
      payload: job.payload,
      label: job.label,
      type: job.type,
    });
  }
  return job;
}
```

### 6.3 New `print:ack` socket handler

In `server/src/sockets/order.socket.js` (where `agentToken` auth already lives):

```js
socket.on('print:ack', async ({ jobId, status, errorMessage, agentId }) => {
  if (!['printed', 'failed'].includes(status)) return;
  await PrintJob.updateOne(
    { _id: jobId, status: 'pending' },                     // first-to-ack wins
    {
      $set: {
        status,
        agentAcked: { agentId, status, ackedAt: new Date(), errorMessage },
        printedAt: status === 'printed' ? new Date() : undefined,
      },
    }
  );
});
```

The `status: 'pending'` filter handles multi-agent races — if Desktop EXE acks first, the Android app's later ack hits a no-match and silently drops. No duplicate prints in the cloud's audit.

### 6.4 New `agent:hello` socket handler

When an agent connects, it announces what `printerKey`s it has configured locally — so the dashboard knows what to display in the status pill:

```js
socket.on('agent:hello', async ({ agentId, printerKeys, version }) => {
  // Update an in-memory map: { restaurantId → { agentId, printerKeys, version, lastSeenAt } }
  // Also persist agentId + printerKeys + version on Restaurant.printAgentStatus
  //   (or a sibling collection if we don't want to write Restaurant doc on every connect)
});
```

A small `Restaurant.printAgentStatus` subdoc (additive):

```js
printAgentStatus: {
  agentId: { type: String },
  version: { type: String },
  printerKeys: { type: [String], default: undefined },
  lastSeenAt: { type: Date },
  // No connect-state bool — derived from lastSeenAt + 90s heartbeat threshold
},
```

### 6.5 Drop the direct-TCP path from `sendToPrinter`

In `printer.service.js`, the legacy direct-TCP branch (`PRINT_MODE=direct` + `lanPrinterIp` + `connect host:port` + raw write) goes. Production has always been `PRINT_MODE=relay`; the direct path was a dev-convenience that confused the codebase.

Keep `PRINT_MODE=direct` as an env-var-gated dev escape hatch (skip queueing, write directly) — but document it as developer-only. After this change, `sendToPrinter()` becomes a thin alias for `queuePrintJob()` in production.

### 6.6 New endpoint: agent status check

```
GET /api/v1/restaurants/me/print-agent/status
auth: requireOwner

response:
{
  connected: bool,                              // lastSeenAt > now - 90s
  agentId: string | null,
  version: string | null,
  printerKeys: string[],                        // e.g. ['bill', 'kot', 'tandoor']
  lastSeenAt: Date | null,
}
```

Used by the dashboard's `<AgentStatusPill>` indicator.

## 7. Desktop EXE changes (`print-agent-desktop`)

### 7.1 New file: `print-agent-desktop/src/printers/bluetooth.js`

Wraps `@abandonware/noble` for Windows BLE. Pseudo-API:

```js
export async function discoverBluetoothPrinters({ scanSeconds = 8 } = {}) {
  // Start noble scan, collect BLE peripherals advertising printer service UUIDs
  // (same UUIDs as client/src/services/bluetoothPrinter.js: Nordic UART, HM-10, etc.)
  // Returns: [{ id, name, address, rssi }]
}

export async function pairBluetoothPrinter(deviceId) {
  // Connect, persist deviceId in agent config
}

export async function printToBluetooth(deviceId, escposBytes) {
  // Reconnect to deviceId, find writable characteristic,
  // write in 180-byte chunks (matching client/src/services/bluetoothPrinter.js), disconnect
}
```

Native deps: `@abandonware/noble` + WinRT bindings. `pkg`-built EXE bundles them as `.node` files alongside the executable. Windows 10+ required (WinRT BLE APIs).

### 7.2 Refactor `print-agent-desktop/src/printer.js` into a router

Currently single-printer. Becomes a router that dispatches by `printerKey`:

```js
// Reads from agent config.json:
//   printers: {
//     bill:    { transport: 'usb', name: 'POS-58' },
//     kot:     { transport: 'bluetooth', deviceId: 'xx:xx:xx' },
//     tandoor: { transport: 'lan', ip: '192.168.1.41' },
//   }

export async function routeAndPrint({ printerKey, escposBytes }) {
  const config = readConfig();
  const target = config.printers?.[printerKey];
  if (!target) throw new Error(`No printer assigned for key "${printerKey}"`);

  switch (target.transport) {
    case 'bluetooth':  return printToBluetooth(target.deviceId, escposBytes);
    case 'usb':        return printToWindowsQueue(target.name, escposBytes);
    case 'lan':        return printToLan(target.ip, target.port || 9100, escposBytes);
    default:           throw new Error(`Unknown transport: ${target.transport}`);
  }
}
```

The existing `detectWindowsPrinters()` + `scanLanPrinters()` (in `printer.js`) stay — used by the setup wizard for discovery.

### 7.3 Extend `print-agent-desktop/src/agent.js` (WebSocket handler)

```js
socket.on('connect', () => {
  socket.emit('agent:hello', {
    agentId: getAgentId(),
    printerKeys: Object.keys(readConfig().printers || {}),
    version: pkg.version,
  });
});

socket.on('print:job', async ({ jobId, printerKey, payload, label }) => {
  try {
    const buffer = Buffer.from(payload, 'base64');
    await routeAndPrint({ printerKey: printerKey || 'bill', escposBytes: buffer });
    socket.emit('print:ack', { jobId, status: 'printed', agentId: getAgentId() });
  } catch (err) {
    console.error(`[agent] print failed [${label}]:`, err.message);
    socket.emit('print:ack', { jobId, status: 'failed', errorMessage: err.message, agentId: getAgentId() });
  }
});
```

`getAgentId()` returns a stable UUID generated on first install and persisted in `config.json`.

### 7.4 Setup wizard — multi-printer config flow

Extends `print-agent-desktop/setup-ui/index.html` + `setup-server.js`:

```
Step 1: Paste agent token (existing)
Step 2: Discover printers (NEW)
   - "Scan now" button runs discoverBluetoothPrinters() + detectWindowsPrinters() + scanLanPrinters()
   - Lists results with type badges:
       [USB]  POS-58
       [USB]  HP LaserJet
       [LAN]  192.168.1.41
       [BT]   MUNBYN P3 (xx:xx:xx)
Step 3: Assign printers to keys (NEW)
   - For each well-known key (bill, kot): dropdown of detected printers
   - "Add custom key" button (e.g. tandoor, bar) → key name + printer dropdown
   - Save → writes to config.json
Step 4: Test print (NEW)
   - "Test print bill" / "Test print kot" / "Test print <custom>" buttons
   - Sends a sample slip via the configured route, displays success/error
Step 5: Done — agent runs in tray
```

Tray + auto-start + config persistence stay as-is (existing `tray.js`, `config.js`).

### 7.5 Sync printer-key map back to cloud

Already covered in §7.3 — `agent:hello` on every (re)connect. Server stores in `Restaurant.printAgentStatus`.

## 8. Dashboard changes

### 8.1 New page: Settings → Printer & Agent

Replaces the existing single-printer dropdown card.

```
┌─ Printer mode ─────────────────────────────────────┐
│  ◉ Agent (recommended — silent, multi-printer)     │
│  ○ Web Bluetooth (manual click, single printer)    │
│  ○ Browser print (manual click, system dialog)     │
└────────────────────────────────────────────────────┘

If Agent selected:
┌─ Print agent ──────────────────────────────────────┐
│  Status: ● Connected                                │
│  Last seen: just now                                │
│  Agent: print-agent-desktop v1.2.0 (counter-PC)     │
│                                                      │
│  Configured printers (synced from agent):           │
│    ✓ bill    →  Counter Munbyn (USB)                │
│    ✓ kot     →  Kitchen MUNBYN-P3 (Bluetooth)       │
│    ✓ tandoor →  192.168.1.41 (LAN)                  │
│                                                      │
│  [ Generate new agent token ]   [ Download EXE ]    │
└─────────────────────────────────────────────────────┘

If Web Bluetooth selected:
┌─ Web Bluetooth ────────────────────────────────────┐
│  Pair browser-side BT printer (one-time):           │
│  [ Pair Bluetooth printer ]                         │
│  Paired: MUNBYN P3 ✓                                │
└─────────────────────────────────────────────────────┘

If Browser print selected:
┌─ Browser print ────────────────────────────────────┐
│  Opens your system print dialog. Works with any     │
│  printer your device knows about. You confirm each  │
│  print in the dialog (browsers cannot send silently │
│  to the default printer).                           │
└─────────────────────────────────────────────────────┘
```

### 8.2 `<AgentStatusPill>` in dashboard top bar

Tiny indicator (only when mode = `agent`):
- ✅ Connected — recent heartbeat
- ⚠️ Offline (last seen X min ago) — was connected within 24h
- ❌ Never connected — token issued but no agent yet
- ⚪ No token — admin needs to generate one

Click → jumps to Settings → Printer & Agent.

### 8.3 Migration banner

One-time banner on first dashboard load after deploy if the merchant was on a legacy mode:

> **Printer settings simplified.**
> Your previous mode (`<old value>`) was migrated to `<new value>`. Visit Settings → Printer if you want to change it.
> [Take me there] [Dismiss]

Dismissed via `Restaurant.dismissedFlags.printerModeMigration: true`.

### 8.4 Existing manual-click buttons — keep as-is

The 5 existing manual-click buttons (BillManagementModal, KotReprintMenu, OrdersPage, TableMapPage, TablesPage) keep working unchanged. They use Web Bluetooth manual click — the fallback path. No code change required for them in this work.

### 8.5 Owner self-service token regeneration

Already exists at `POST /restaurants/me/print-agent-token`. Wire it to the new UI's "Generate new agent token" button.

### 8.6 EXE download link

Hosted on a public CDN URL (DO Spaces, your existing pattern). Dashboard's "Download print agent" button links there. Below: placeholder text "Android app coming soon" for V2.

## 9. Decommission

```
DELETE  print-agent/                              # entire folder
                                                   # headless single-printer Node script
                                                   # superseded by print-agent-desktop
DELETE  the direct-TCP branch in
        server/src/services/printer.service.js     # sendToPrinter's `if (PRINT_MODE !== 'relay')` path
                                                   # keep PRINT_MODE=direct as dev escape hatch only
DELETE  the `printerType === 'lan'` gate in
        printOrderReceipt + printOrderKOT          # always queue now
SHRINK  Restaurant.settings.printerType enum       # ['none', 'agent', 'bluetooth', 'browser_print']
                                                   # migrate legacy values on deploy
```

The "Browser print (any printer)" `window.print()` UI option **stays** — explicit fallback for cases where neither agent nor Web Bluetooth works. It just becomes one of three modes in the Settings UI, not the default.

The Network/PDF invoice path (POST PDF over HTTP to a printer URL) is removed — niche, replaced by the agent.

## 10. Tests

### 10.1 Server-side

```
server/src/services/printer.service.test.js          # extend
  - printOrderReceipt always queues regardless of printerType
  - queuePrintJob persists printerKey + emits print:job

server/src/services/kot.service.test.js              # extend
  - printOrderKOT always queues with printerKey='kot' (no_lan_printer skip removed)

server/src/sockets/order.socket.test.js              # new (or extend)
  - print:ack updates PrintJob conditionally (first-to-ack wins)
  - agent:hello updates Restaurant.printAgentStatus

server/src/controllers/restaurant.controller.test.js # extend
  - GET /me/print-agent/status returns the right shape
```

### 10.2 EXE-side (`print-agent-desktop/test/`)

```
routeAndPrint.test.js             # unit: routes by printerKey to correct driver (mocked)
bluetooth.test.js                 # unit: noble adapter mocked, asserts pair/print/disconnect
windowsQueue.test.js              # unit: spool to \\localhost\<name> mocked
lan.test.js                       # unit: TCP connect + write mocked
agent.test.js                     # integration: socket connect, receive print:job, ack
```

### 10.3 Manual E2E runbook (separate doc)

1. Install EXE on a Windows VM (or real Windows machine)
2. Open the dashboard, generate agent token, paste into the EXE setup wizard
3. Run "Discover printers" — verify it finds USB + LAN + BT (have at least one of each connected)
4. Assign `bill` → USB printer, `kot` → BT printer
5. Run "Test print bill" — verify slip prints from USB printer
6. Run "Test print kot" — verify slip prints from BT printer
7. Punch a real test order in the dashboard
8. Watch both slips print silently, agent acks back, dashboard pill turns ✅
9. Stop the EXE; punch another order; verify pill turns ⚠️ and the job sits in PrintJob queue (pending)
10. Wait 1 hour (or fast-forward by editing TTL); verify the pending job auto-deletes

## 11. Rollout

### 11.1 Pre-deploy

- Build + host the EXE installer (via existing `npm run build:exe` + `installer/build.js`).
- Migration script (or migration-on-read in the model getter) for `Restaurant.settings.printerType`.
- Verify `Restaurant.printers` field default is `undefined` (additive, no breakage).
- Verify `PrintJob.printerKey` field default is `'bill'` (additive, defaults old jobs).

### 11.2 Pilot

- Pick 1 Windows-using merchant.
- Superadmin: send installer link, generate agent token.
- Operator: install EXE, paste token, run discovery, assign 1-2 printers.
- Punch a test order; verify silent print + agent ack + dashboard pill.
- Monitor `[print-agent]` server logs + `Restaurant.printAgentStatus.lastSeenAt` for 24h.

### 11.3 Expand

- 5 more Windows merchants in week 2.
- Start Android app development in parallel (separate spec, separate branch).
- After Android ships, expand to mobile-first merchants.

## 12. Open questions for follow-up (non-blocking)

1. **EXE auto-update.** Currently manual download. Phase 2 candidate.
2. **Agent telemetry.** Should the EXE send periodic stats (jobs printed, errors, printer health) to the cloud for the superadmin? Lightweight nice-to-have.
3. **Per-station KOT splitting.** The routing infrastructure here unblocks the Phase 2 KOT spec, but that spec is separate.
4. **Encrypted agent config.** Agent's `config.json` contains the agent token + printer device IDs. Currently plaintext on disk. Consider OS-level encrypted storage (Windows DPAPI) for production.
5. **Multi-tenant agent.** One EXE serving multiple restaurants from a kiosk. Out of scope V1; possible Phase 3.

## 13. Phase 2 (out of scope here, parked for context)

- Android app (separate spec, parallel work).
- Per-station KOT splitting (separate KOT Phase 2 spec).
- macOS / Linux EXE builds.
- Auto-update for the EXE.
- Encrypted agent config.
- Browser-side per-printer-key Web Bluetooth pairing (so the manual fallback can also route by key).
