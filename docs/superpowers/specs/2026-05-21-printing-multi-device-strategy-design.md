# Printing Multi-Device Strategy — Design Spec

**Date:** 2026-05-21
**Status:** Approved by owner via brainstorm; ready for implementation plan
**Successor of:** `2026-05-06-print-agent-unification-design.md` (Phase 1 — Windows EXE only) and `2026-05-01-kot-printing-design.md`
**Related audits:** `docs/audit-2026-05-21-printing-end-to-end.md`

---

## 1. Why this spec

Today's printing setup has three failure modes:

1. **Windows EXE works but is incomplete.** Phase 1 (`2026-05-06`) merged but left legacy `printerType === 'lan'` gates in 3 server controllers + 6 client files. After the migration script runs (`lan → agent`), KOT reprints, test prints, and bill-close invoices all return 400 or fall through silently. Audit issues 4.1–4.5, 6.4.
2. **Android-only merchants have no path.** Many small cafes, QSRs, kiosks, and food trucks run their counter on an Android tablet or phone with a Bluetooth thermal printer. No agent exists for Android today.
3. **Browser mode is broken.** `KotReprintMenu.jsx` falls through to a 400 for every new enum value (`agent`/`bluetooth`/`browser_print`), so KOT reprint clicks fail even on Chrome where Web Bluetooth works. Audit issue 4.4.

The user's stated experience goal: **install once, prints silently forever** (Petpooja/Posist-style native agent model). Browser is a fallback for unpaired devices.

Constraints locked in via brainstorm:
- **Targets:** Windows PC + Android tablet + Android phone. iOS is browser-dashboard-only (system print dialog if anything); we don't build iOS apps.
- **Android scope:** single Bluetooth thermal printer per device (no multi-printer routing). Covers 95%+ of Android-counter setups.
- **Pairing:** QR scan on Android, 6-character short code on Windows. No more 36-char UUID paste.
- **Distribution:** Direct APK download from the dashboard (DO Spaces). Play Store deferred to V2 once stable.
- **Format:** ESC/POS thermal bytes only. PDF→A4 printing is decommissioned (rare and not worth maintaining).

## 2. Goals

- Every merchant gets silent, automatic background printing on their counter device (PC or Android), with one-time setup taking under 60 seconds.
- KOT and bill print via the same paired device by default; multi-station setups (separate bill/kot/tandoor printers) work only on Windows EXE.
- Operators who haven't paired yet (or whose agent is offline) can still hit a "Print" button and get a slip via Web Bluetooth or system dialog — one manual click, never a dead-end UI.
- Adding a new device is a single dashboard action: click "Pair new device" → scan QR or type a short code → done.

## 3. Non-goals

- iOS app implementation. Apple Safari blocks Web Bluetooth/WebUSB entirely, and an iOS-native print agent isn't in scope this iteration.
- Multi-printer support on Android (out of scope V1; if needed later, ships as a separate Phase 2 Android upgrade).
- WiFi/LAN thermal printer support on Android (BT only V1; ~50 LOC to add later if real demand).
- USB OTG on Android (rare setup, vendor-specific quirks).
- macOS/Linux desktop apps.
- Auto-silent-update for sideloaded APKs (Play Store would give this for free; manual update prompt is V1).
- PDF→A4 printing (decommissioned with this work).
- Multi-tenant agent (one EXE/APK serving multiple restaurants).
- Encrypted agent config (`config.json` stays plaintext; OS-level encryption is a follow-up).

## 4. Architecture

```
                    ┌──────────────────────────────────────────────┐
                    │  Cloud server (Express + Socket.IO)           │
                    │                                               │
   order events ───►│ printOrderReceipt / printOrderKOT             │
                    │   → queuePrintJob({printerKey, escposBytes})  │
                    │   → PrintJob row (TTL 1h pending)             │
                    │   → emit `print:job` to room                  │
                    │     "restaurant:<rid>"                        │
                    │                                               │
                    │ Pairing endpoints (NEW):                      │
                    │   POST /restaurants/me/print-agent/pair/start │
                    │   POST /print-agent/pair/claim (unauth, RL)   │
                    │   GET  /print-agent/version                   │
                    │                                               │
                    │ Auth on Socket.IO:                            │
                    │   handshake.auth.agentToken matches ANY entry │
                    │   in Restaurant.printAgents[].token           │
                    └────────────┬──────────────────────────────────┘
                                 │ Socket.IO
            ┌────────────────────┼───────────────────────┐
            │                    │                       │
            ▼                    ▼                       ▼
   ┌─────────────────┐   ┌──────────────────┐  ┌─────────────────────┐
   │ Windows EXE     │   │ Android app NEW  │  │ Browser fallback     │
   │ (multi-printer) │   │ (single-printer) │  │ (manual click only)  │
   │                 │   │                  │  │                      │
   │ Transports:     │   │ Transports:      │  │ Modes: bluetooth,    │
   │ • Bluetooth     │   │ • BT Classic SPP │  │  browser_print        │
   │ • USB queue     │   │ • BT LE          │  │ Used when dashboard  │
   │ • LAN TCP 9100  │   │                  │  │ has no agent active  │
   │ • Win-shared    │   │ Foreground svc + │  │ on this device.      │
   │                 │   │ persistent       │  │ Operator clicks      │
   │ Pair via 6-char │   │ notification.    │  │ "Print" each time.   │
   │ short code      │   │                  │  │                      │
   │                 │   │ Pair via QR scan │  │                      │
   └─────────────────┘   └──────────────────┘  └──────────────────────┘
            │                     │                       │
            ▼                     ▼                       ▼
     Thermal printer       Thermal printer          Thermal printer
     (any transport)       (Bluetooth)              (Web BT or AirPrint via dialog)
```

**Universal protocol:** the cloud emits `{ jobId, printerKey, payload (base64), label, type }`; agents emit `{ jobId, status: 'ok' | 'fail', agentId, error? }`. Same on Windows and Android.

**First-to-ack-wins** already implemented in `order.socket.js` via Mongo conditional update on `status: 'pending'`. Multi-agent (EXE + Android backup) is safe — whichever finishes first wins; the other ack is a no-op.

## 5. Data model deltas

### 5.1 `Restaurant.printAgents` — replaces `printAgentToken`

```js
// before
printAgentToken: { type: String, default: null }

// after
printAgents: [{
  _id: false,
  token: { type: String, required: true, unique: true, index: true },
  agentId: { type: String },          // stable per-install UUID from agentId.js
  deviceLabel: { type: String },      // operator-provided friendly name
  platform: { type: String, enum: ['windows', 'android'] },
  version: { type: String },
  printerKeys: { type: [String], default: undefined },
  lastSeenAt: { type: Date },
  createdAt: { type: Date, default: Date.now },
}]
```

Migration: existing `printAgentToken` → push as the first entry in `printAgents[]` with `platform: 'windows'` (best guess). `printAgentStatus` subdoc stays for now as the aggregate-view convenience; eventually deprecated in favor of reading the `printAgents` array.

### 5.2 `PairingSession` — new collection

```js
{
  restaurantId: ObjectId,         // indexed
  shortCode: String,              // 6 chars, unique among active, indexed
  agentToken: String,             // the long-lived token, generated at /pair/start
  status: ['pending', 'claimed', 'expired'],
  deviceLabel: String,            // optional, set by operator at /pair/start
  claimedByAgentId: String,
  claimedByPlatform: String,
  claimedAt: Date,
  expiresAt: Date,                // TTL index — auto-delete
  createdAt: Date,
}
```

TTL index on `expiresAt` auto-deletes after 10 minutes.

### 5.3 `PrintJob` — unchanged

Already has `printerKey`, `agentAcked` subdoc, and both TTL indexes (1h pending / 24h printed). No changes needed.

### 5.4 `Restaurant.settings.printerType` — unchanged

Stays as `['none', 'agent', 'bluetooth', 'browser_print']`. Migration already ran. No further enum changes in this work.

## 6. Server-side changes

### 6.1 New pairing endpoints

**`POST /api/v1/restaurants/me/print-agent/pair/start`**
- Auth: `requireOwner` + `requireActivePlan` (printing is free tier, so just owner)
- Body: `{ deviceLabel?: string }` (defaults to "Untitled device")
- Behavior:
  1. Generate `shortCode` using Crockford-style alphabet (`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, no `0/O/1/I/L`), 6 chars. Retry up to 5 times on collision with active sessions.
  2. Generate `agentToken` = `crypto.randomUUID()`.
  3. Create `PairingSession` with `status: 'pending'`, `expiresAt: now + 10min`.
  4. Return `{ pairingId, shortCode, qrPayload: JSON.stringify({v:1, url:<PUBLIC_API_BASE_URL>, code:shortCode}), expiresAt }`.

**`POST /api/v1/print-agent/pair/claim`** (unauthenticated, IP-rate-limited)
- Body: `{ code: string, agentId: string, platform: 'windows'|'android', appVersion: string }`
- Rate limit: `express-rate-limit` 5/min/IP.
- Behavior:
  1. Normalize `code` (remove hyphen, uppercase).
  2. Find `PairingSession` with `shortCode = code` and `status: 'pending'` and `expiresAt > now`.
  3. If not found → 404 `{ error: 'invalid_or_expired' }`.
  4. Mark session `status: 'claimed'`, set `claimedAt`, `claimedByAgentId`, `claimedByPlatform`.
  5. Push to `Restaurant.printAgents[]`: `{ token: session.agentToken, agentId, platform, version: appVersion, lastSeenAt: now }`. Idempotent on `agentId` match (re-pairing same device replaces its row).
  6. Return `{ token: session.agentToken, serverUrl: <PUBLIC_API_BASE_URL> }`.

**`GET /api/v1/print-agent/version`** (unauthenticated, no rate limit)
- Returns `{ windows: { latest: '2.0.1', url: '<DO Spaces>/...exe' }, android: { latest: '1.0.0', url: '<DO Spaces>/...apk' } }`.
- Version metadata lives in a JSON file on DO Spaces; server proxies it (or reads from env once at startup).

### 6.2 Drop the three legacy gates

**`server/src/controllers/order.controller.js:1878` (`printOrderEscpos`):**
Delete the `printerType !== 'lan'` gate (line 1889). The function already correctly delegates to `printOrderKOT` for `type: 'kot'` (which queues via `queuePrintJob`). For `type: 'order'|'bill'`, replace `sendToPrinter(restaurantId, settings.lanPrinterIp, settings.lanPrinterPort, buf, ...)` with `queuePrintJob(restaurantId, buf, { type, printerKey: 'bill', label })` — drops the dependency on `lanPrinterIp` entirely. Returns 200 once queued.

**`server/src/controllers/restaurant.controller.js:219` (`testPrint`):**
Delete the gate (line 228). Build sample ESC/POS via `buildEscPosKOTSample` (for `?type=kot`) or `buildEscPosOrderReceipt` (otherwise), call `queuePrintJob(... { printerKey: type === 'kot' ? 'kot' : 'bill' })`. Returns 200 once queued. Agent prints + acks.

**`server/src/controllers/table.controller.js:719` (`postPrintInvoice`):**
Rewrite the two-arm branch (lines 735–776) into a single queue path:
```js
const escBuf = buildEscPosSessionInvoice({restaurant, table, orders, gstBreakdown, invoiceNumber, paymentInfo, billSummary});
await queuePrintJob(restaurantId, escBuf, { type: 'invoice', printerKey: 'bill', label: `Invoice #${invoiceNumber}` });
return res.json({ success: true, message: 'Invoice queued for print' });
```

### 6.3 Delete decommissioned code

**`server/src/services/printer.service.js`:**
- Delete `printPdfToNetwork` function (lines 393–418).
- Delete the legacy direct-TCP escape hatch in `sendToPrinter` (the `PRINT_MODE === 'direct'` branch at lines 356–358). Keep `sendEscPosToLan` available for the LAN driver in the EXE (it's also imported there) but remove it from the server's export surface.

**`server/src/controllers/restaurant.controller.js`:**
- Delete `getPendingPrintJobs` (lines 709–723).
- Delete `markPrintJobDone` (lines 726–747).
- Delete `createPrintRelayKey`, `listPrintRelayKeys`, `revokePrintRelayKey` (lines 649–704).

**`server/src/models/PrintRelayKey.js`:**
- Delete the entire file.

**`server/src/routes/restaurant.routes.js`:**
- Delete `/me/print-relay-keys` (POST, GET, DELETE) and `/me/print-jobs` (GET, PATCH) routes (lines 50–54).

### 6.4 Socket auth update (`order.socket.js`)

Change the `agentToken` lookup from single-field to array-membership:
```js
// before
const restaurant = await Restaurant.findOne({ printAgentToken: agentToken }, '_id').lean();

// after
const restaurant = await Restaurant.findOne(
  { 'printAgents.token': agentToken },
  { _id: 1, 'printAgents.$': 1 }
).lean();
// `restaurant.printAgents[0]` is the matched entry
```

On `agent:hello`, update the specific subdoc (matched by `token`):
```js
await Restaurant.updateOne(
  { _id, 'printAgents.token': agentToken },
  { $set: {
    'printAgents.$.lastSeenAt': new Date(),
    'printAgents.$.version': version,
    'printAgents.$.printerKeys': printerKeys,
  }}
);
```

`getPrintAgentStatus` is updated to aggregate across `printAgents[]`:
```js
{
  agents: [
    { agentId, deviceLabel, platform, version, printerKeys, lastSeenAt, connected: lastSeenAt > now - 90s },
    ...
  ],
  anyConnected: bool,    // convenience
  totalAgents: number,
}
```

### 6.5 Optional: revoke endpoint

**`DELETE /api/v1/restaurants/me/print-agent/:agentId`** — owner removes a specific paired device. Removes the matching entry from `printAgents[]`. Agent's next socket op fails auth → reconnects → fails → app handles gracefully.

## 7. Windows EXE updates (`print-agent-desktop/`)

### 7.1 Bug fixes from audit

- **5.1 BT reconnect:** `printers/bluetooth.js` no longer requires `discoverBluetoothPrinters` to have populated `noble._peripherals` in the current process. On agent startup, read saved device IDs from `config.printers[*].deviceId`, run a short scan filtered by those IDs to repopulate the cache. Alternative: switch to `noble.connect(deviceId)` if the noble version supports it without a cache hit.
- **5.2 BT keep-alive:** keep the BLE connection open after print; close after 5 min of idle. Tracks idle timer per device.
- **5.3 Windows queue error capture:** in `printers/windowsQueue.js`, change `stdio: 'ignore'` to `['ignore', 'pipe', 'pipe']`, capture stderr, include in the failure ack's `error` field.
- **5.4 Config migration:** in `config.js`, on startup, if `config.printer` (singular, legacy) exists but `config.printers` (map) is missing, synthesize `config.printers.bill = { transport: <legacy.type>, ...legacy fields }` and re-save.
- **5.5 Server URL override:** support `RESTROBOMB_SERVER_URL` env var for dev installs.

### 7.2 Short-code pairing in setup wizard

Add a new step to `print-agent-desktop/setup-ui/index.html` + `setup-server.js`:

```
Step 1 (NEW): Enter pairing code
  ┌─────────────────────────────────────┐
  │  Enter the 6-character code from    │
  │  your RestroBomb dashboard:         │
  │                                     │
  │  [ _ _ _ ] - [ _ _ _ ]              │
  │                                     │
  │  [Submit]                           │
  └─────────────────────────────────────┘

  Backend calls POST /pair/claim with { code, agentId, platform: 'windows', appVersion }.
  On success, save token + serverUrl to config.json.

Step 2 (existing): Discover printers
Step 3 (existing): Assign printerKeys
Step 4 (existing): Test print
Step 5 (existing): Done — tray mode
```

The legacy "paste long token" flow stays available for one release as a fallback, marked "Advanced".

### 7.3 EXE config migration (Phase A inside the EXE)

First boot after upgrade: read existing `config.printer`, derive `config.printers.bill`, write back.

## 8. Android app (new build)

### 8.1 Stack

- **Language:** Kotlin
- **Min SDK:** 24 (Android 7.0) — covers 99% of active counter devices
- **Target SDK:** 34 (Android 14)
- **Dependencies:**
  - `io.socket:socket.io-client:2.x`
  - `com.journeyapps:zxing-android-embedded:4.3.0` (QR scanner)
  - `androidx.lifecycle:lifecycle-service:2.7.x`
  - `androidx.work:work-runtime-ktx:2.9.x`
  - `androidx.datastore:datastore-preferences:1.0.x`
  - `org.jetbrains.kotlinx:kotlinx-coroutines-android:1.7.x`
- **APK size target:** under 7MB signed
- **Codebase target:** ~600 LOC of Kotlin

### 8.2 Component structure

```
MainActivity
  ├─ PairingFragment       — first-run: camera QR scanner + 6-char input
  ├─ ChoosePrinterFrag     — BT scan + selection (after token claim)
  └─ StatusFragment        — main: connection state, recent prints, [Test print], [Reconnect]

PrintAgentService           — foreground service, type=connectedDevice
  ├─ SocketIoClient        — Socket.IO connection with agentToken auth
  │   • emits agent:hello on connect
  │   • receives print:job → enqueues
  │   • emits print:ack { status: 'ok'|'fail' }
  ├─ BtPrinterClient       — BluetoothAdapter + BluetoothSocket (Classic SPP)
  │   • fallback to BLE GATT if SPP unavailable
  │   • keep-alive 5 min idle
  │   • reconnect-on-print with 3 retries × 1s backoff
  └─ JobQueueManager       — in-memory FIFO; processes print:jobs sequentially

DataStore (encrypted)
  ├─ agentToken, serverUrl
  ├─ agentId (stable UUID, generated on first run)
  ├─ printerMac, printerName, printerKind: 'spp' | 'ble'
  └─ lastSeenVersion, dismissedUpdates
```

### 8.3 Permissions

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />          <!-- API 31+ -->
<uses-permission android:name="android.permission.BLUETOOTH_SCAN" />             <!-- API 31+ -->
<uses-permission android:name="android.permission.BLUETOOTH" />                  <!-- API ≤30 -->
<uses-permission android:name="android.permission.BLUETOOTH_ADMIN" />            <!-- API ≤30 -->
<uses-permission android:name="android.permission.CAMERA" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE" />  <!-- API 34 -->
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />         <!-- API 33+ -->
<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
<uses-permission android:name="android.permission.WAKE_LOCK" />
```

Runtime-requested in flow:
1. `POST_NOTIFICATIONS` immediately on first launch (Android 13+).
2. `CAMERA` at QR scan step.
3. `BLUETOOTH_CONNECT` + `BLUETOOTH_SCAN` at "Pair printer" step.

### 8.4 Foreground service

Type `FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE`. Persistent notification:
```
┌──────────────────────────────────────────────┐
│  RestroBomb Print                             │
│  ● Connected — POS-58 (Bluetooth)             │
│  [Open]  [Test print]                         │
└──────────────────────────────────────────────┘
```

States reflected in notification text:
- `● Connected — <printer name>` — happy path
- `⚠️ Reconnecting…` — Socket.IO retrying
- `⚠️ Printer offline — tap to reconnect` — last print failed BT-side
- `❌ Not paired` — no token in DataStore

### 8.5 Auto-start on boot

`BroadcastReceiver` on `BOOT_COMPLETED` starts the foreground service if `agentToken` is set. Some OEMs (Xiaomi, Oppo, Vivo) block this by default — onboarding includes a "Enable Auto-start" step that links to the OEM-specific settings screen (autostart for that vendor) with a one-line instruction.

### 8.6 Auto-update

On every socket connect, app fetches `/api/v1/print-agent/version`. If `android.latest > current`, shows a banner: "Update available — tap to install." Tap → downloads APK from CDN → invokes Android `ACTION_INSTALL_PACKAGE` intent. User confirms once. Service restarts after install.

Token + printer prefs survive update (DataStore is preserved across reinstalls).

### 8.7 Bluetooth strategy

At pair time:
1. Run BT discovery (`BluetoothAdapter.startDiscovery()` + register receiver).
2. Show all found devices, ranked by RSSI.
3. On selection: try Classic SPP first — open `BluetoothSocket` with SPP UUID `00001101-0000-1000-8000-00805F9B34FB`, write 1 byte, close. If succeeds → save `printerKind = 'spp'`.
4. If SPP fails (no SDP record or write fails): fall back to BLE GATT scan + connect + characteristic write. If succeeds → save `printerKind = 'ble'`.
5. Save MAC + name + kind to DataStore.

At print time:
- If `printerKind === 'spp'`: open Classic socket, write ESC/POS bytes (chunked at 1KB), keep open 5 min for idle.
- If `printerKind === 'ble'`: GATT connect, find writable characteristic, write in 180-byte chunks (matches EXE), keep open 5 min.

### 8.8 UI screens

Three screens; minimal Material 3.

**Pairing** (first run):
```
┌────────────────────────────────┐
│   RestroBomb Print              │
│                                  │
│   Pair with your restaurant    │
│                                  │
│   ┌────────────────────────┐    │
│   │  📷 Camera viewfinder   │    │
│   │  Point at QR code on    │    │
│   │  your dashboard          │    │
│   └────────────────────────┘    │
│                                  │
│   Or type the code:             │
│   [_ _ _] - [_ _ _]   [Submit]  │
└────────────────────────────────┘
```

**Choose printer** (after token claim):
```
┌────────────────────────────────┐
│  ✅ Paired with [Restaurant]    │
│                                  │
│  Pair your Bluetooth printer:  │
│  [🔍 Scan for printers]         │
│                                  │
│  Found:                         │
│  ○ POS-58 BC0F        ▓▓▓░     │
│  ○ MUNBYN P3          ▓▓░░     │
│                                  │
│  [Test print selected]          │
└────────────────────────────────┘
```

**Status** (main, persistent):
```
┌────────────────────────────────┐
│  Counter Printer    [Settings]  │
│                                  │
│  ●  Connected to RestroBomb     │
│  ●  Printer ready (POS-58)      │
│                                  │
│  Recent prints:                 │
│  ✓ KOT ORD-2451 (just now)      │
│  ✓ Bill ORD-2451 (just now)     │
│  ✗ KOT ORD-2449 (timeout)       │
│                                  │
│  [Test print]   [Reconnect]     │
└────────────────────────────────┘
```

Settings screen (small, behind a gear icon): version, server URL (read-only unless debug), re-pair (clears DataStore + opens pair screen), change printer, view logs.

## 9. Dashboard changes (`client/src/`)

### 9.1 Settings → Printer & Agent (revamped)

```
┌─────────────────────────────────────────────────┐
│  Printer & Agent                                 │
├─────────────────────────────────────────────────┤
│                                                  │
│  Mode:  ◉ Agent (silent, recommended)            │
│         ○ Manual from browser (Web Bluetooth)    │
│         ○ System print dialog (any printer)      │
│         ○ Disabled                                │
│                                                  │
├─ Paired devices ─────────────────────────────────┤
│                                                  │
│  ● Counter PC          (Windows EXE v2.0.1)      │
│    Last seen: just now                          │
│    Printers: bill, kot                          │
│                                       [Revoke]   │
│                                                  │
│  ⚠️ Tablet-1          (Android v1.0.0)            │
│    Last seen: 12 min ago                        │
│    Printers: bill                                │
│                                       [Revoke]   │
│                                                  │
│  [+ Pair new device]   [↓ Download installers]   │
└─────────────────────────────────────────────────┘
```

The 4-radio mode picker stays (backward compat) but most merchants pick "Agent" and forget. The paired-devices list is the primary surface.

### 9.2 Pair new device modal

```
┌─────────────────────────────────────────────────┐
│  Pair a new printer device                       │
│                                                 ✕│
│                                                  │
│  Scan QR with the Android app:                   │
│                                                  │
│       ┌──────────────┐                          │
│       │   QR code    │ ← rendered from qrPayload │
│       └──────────────┘                          │
│                                                  │
│  Or type this code in the Windows app:           │
│                                                  │
│       ╔═════════════╗                            │
│       ║   F2K-9XQ   ║   [📋 Copy]                 │
│       ╚═════════════╝                            │
│                                                  │
│  Expires in 9:48                                 │
│                                                  │
│  ◌ Waiting for device to connect…                │
└─────────────────────────────────────────────────┘
```

QR rendered with `qrcode.react`. Code rendered as monospace, hyphen-formatted. Dashboard polls `GET /me/print-agent/status` every 3s OR (preferred) subscribes to a `agent:connected` socket event from server; either way, on detection of a new connected agent matching this pairing session, the modal flips to:

```
┌─────────────────────────────────────────────────┐
│  ✅ Paired successfully                          │
│  Device: My-Counter-PC (Windows EXE v2.0.1)      │
│  [Pair another device]              [Done]       │
└─────────────────────────────────────────────────┘
```

### 9.3 Bug fixes from audit

| Audit issue | File | Fix |
|---|---|---|
| 4.4 | `client/src/components/owner/KotReprintMenu.jsx` | Rewrite branching: `agent` → POST `/orders/print` (server gates now removed); `bluetooth` → `printEscPosViaBluetooth`; `browser_print` → use `browserPrinter.js`. Drop the `printerType === 'lan'` default. |
| 4.5 | `client/src/utils/billPrinterReady.js` | Rewrite predicate: `type === 'agent' \|\| 'bluetooth' \|\| 'browser_print'` → true; `'none'` → false. |
| 6.1 | `client/src/components/owner/PrinterModeSelector.jsx` | If `printerType` is a legacy value, render an inline banner "Your config is outdated — click to migrate" that calls a tiny migration endpoint or just sets `printerType: 'agent'` directly. |
| 6.2 | `client/src/components/owner/PrinterModeSelector.jsx:44` | Delete `window.prompt()`. Token display is replaced by the pair modal (Section 9.2); long-token path is no longer user-facing. |
| 6.3 | `client/src/components/owner/PrinterModeSelector.jsx:95` | EXE download href → actual DO Spaces URL, served from `/api/v1/print-agent/version` lookup. |
| 6.4 | 6 client files (`OnboardingWizard.jsx`, `TablesPage.jsx`, `OrdersPage.jsx`, `TableMapPage.jsx`, `BillManagementModal.jsx`, `KotReprintMenu.jsx`) | Replace every legacy enum branch (`'lan' \| 'usb' \| 'local' \| 'network' \| 'browser'`) with the new enum. Where the old code was a 3-way switch on transport, collapse to: agent path (server-queue) vs browser path (Web BT or system dialog). |
| 6.5 | `client/src/components/owner/AgentStatusPill.jsx` | Show aggregate status: "● 2 agents connected", "⚠️ 1 of 2 offline", or "❌ No paired devices". Also show warning pill when `printerType` is still a legacy value. |

### 9.4 Onboarding wizard printer step

Replace the 4-radio printerType picker (current) with a single-screen flow:

```
┌─────────────────────────────────────────────────┐
│  Step 5: Set up printing                         │
│                                                  │
│  ◉ Pair a printer device now (recommended)       │
│    Opens a pair modal — scan QR or type code     │
│                                                  │
│  ○ Skip — pair from Settings later               │
│                                                  │
│                            [Back]    [Continue]   │
└─────────────────────────────────────────────────┘
```

Clicking "Pair now" opens the same modal as Section 9.2 inline. After successful pairing, the wizard auto-advances.

### 9.5 Browser fallback policy

When the operator clicks a manual print button (Print KOT, Print Bill, Reprint, Test):

| `printerType` | Behavior |
|---|---|
| `agent` + any agent connected | POST `/orders/print` (queue) → toast "Sent to printer" |
| `agent` + no agent connected | Toast "No print device connected" + offer one-shot button "Print via this browser" → uses Web Bluetooth if supported, else `window.print()` |
| `bluetooth` | `printEscPosViaBluetooth(buf)` — existing flow, fix already-tested code |
| `browser_print` | `browserPrinter.printOrderReceiptViaBrowser(order, restaurant, type)` |
| `none` | Button hidden entirely |

The dashboard never leaves the operator stuck: every Print click results in either a silent queue (agent), a one-click pair-and-print (Web BT), or a system dialog (window.print()). No 400 errors, no opaque failures.

### 9.6 Deletions

- All UI surfaces for `PrintRelayKey` management (if any exist — verify in implementation plan).
- Any "Generate token" UI in `PrinterModeSelector` that used `window.prompt`. The pair modal replaces it.

## 10. Print agent EXE deletions (`print-agent-desktop/`)

None beyond the bug fixes in Section 7. The headless `print-agent/` directory was already removed in a prior commit.

## 11. Error handling and reliability

### 11.1 Pairing session
- Code expires after 10 min → modal auto-regenerates if still open.
- Wrong code typed → app shows "Invalid code, check the dashboard." Server returns 404.
- Concurrent claim race (two operators try same code at once) → first wins, second gets 409 "Already claimed."
- Network drop mid-pairing → agent app retries `/pair/claim` with same agentId; server idempotent on `agentId` match.

### 11.2 Print delivery
- Agent offline at print time → job sits in PrintJob queue (pending, TTL 1h). Replays to next connecting agent via existing replay logic (last 30 min on socket connect).
- BT printer offline → 3 retries × 1s backoff in the agent. If still fails → `print:ack { status: 'fail' }`. Job marked failed. Dashboard's recent-prints list shows ✗ with retry button (manual reprint).
- Server unreachable → Socket.IO reconnect with exponential backoff up to 30s. Once reconnected, agent emits `agent:hello` + pending jobs replay.

### 11.3 Multi-agent races
- Two agents try to print same job → Mongo conditional update on `status: 'pending'` ensures first-to-ack wins. Second ack hits no-match, silently drops. Existing behavior. Documented.
- Owner revokes a paired device → that token removed from `printAgents[]`. Agent's next socket op fails auth → app shows "Disconnected — please re-pair" → DataStore cleared → returns to pair screen.

### 11.4 Auto-update
- Update download fails → silent retry on next launch.
- Install denied → banner stays visible, doesn't re-trigger automatically.
- Service crash mid-update → AlarmManager wakeup restarts service every 15 min.

## 12. Testing

### 12.1 Server (Vitest)
- `pairingController.test.js` (new): start/claim happy path, expired, concurrent claim, rate limit, invalid code, idempotent re-claim by same agentId.
- `order.socket.test.js` (new): array-membership auth, `agent:hello` updates correct subdoc, `print:ack` first-to-ack-wins, pending-job replay on connect.
- `printer.service.test.js` (extend): `queuePrintJob` honors `printerKey`; no legacy gate in `printOrderReceipt`.
- `restaurant.controller.test.js` (extend): new `getPrintAgentStatus` returns aggregate; `testPrint` queues without LAN gate.
- `migrate-print-agents.test.js` (new): migrates `printAgentToken` → `printAgents[]` correctly; idempotent.

### 12.2 Android (JUnit + Espresso)
- `PairingViewModelTest.kt`: QR parse, short-code claim, error states.
- `BtPrinterClientTest.kt`: SPP connect/print/disconnect; BLE fallback; reconnect-on-print retries.
- `SocketIoClientTest.kt`: agent:hello on connect; print:job → ack flow; reconnect.
- `JobQueueManagerTest.kt`: FIFO ordering, parallel handling.
- Espresso UI test: full first-run flow (mock QR → mock printer → test print → status).

### 12.3 EXE-side (`print-agent-desktop/test/`)
Add the 5 test files the original spec called for but never landed:
- `routeAndPrint.test.js`, `bluetooth.test.js`, `windowsQueue.test.js`, `lan.test.js`, `agent.test.js`
- Plus `pairing.test.js` for the new short-code flow.

### 12.4 E2E (Playwright)
- New: `e2e/print-pairing.spec.js` — start pairing session, claim from mock agent, verify status flips to connected.
- New: `e2e/print-queue-roundtrip.spec.js` — punch a test order, mock agent acks, verify PrintJob status flips to `printed` and dashboard shows ✓.

### 12.5 Manual E2E runbook
1. Install Android APK on a test Android device + pair a real BT thermal printer.
2. From dashboard on a separate browser, generate pair code → scan QR with Android app → app pairs.
3. Punch a test order → verify silent KOT + bill print on the Android-paired BT printer.
4. Stop the Android app → punch another order → verify job sits in PrintJob queue.
5. Restart the Android app → verify job replays + prints.
6. Pair a Windows EXE on a separate PC → verify multi-agent (both prints fire, first-to-ack wins).
7. Revoke the Android agent from dashboard → verify Android app disconnects and shows "re-pair" screen.

## 13. Rollout

### 13.1 Sequence
1. Server pairing endpoints + multi-agent schema migration + drop legacy gates + delete decommissioned code. Ship behind no feature flag — backwards-compatible (single token migrates to array's first entry).
2. Dashboard fixes (audit issues 4.4–6.5) + pair-new-device modal + revamped Settings UI.
3. Windows EXE updates (bug fixes + short-code pairing). Build new installer.
4. Android app V1. Build APK, host on DO Spaces, add download link to dashboard.
5. Pilot: 1 Windows merchant + 1 Android merchant. 24-hour observation.
6. Expand to 5 merchants/week 2.
7. After 2 weeks stable: submit to Play Store. Keep APK download as fallback.

### 13.2 Migration

- **Schema migration** (one-time): `printAgentToken` → `printAgents[]`. Existing token preserved as the first entry. Run via `server/src/scripts/migrate-print-agents.js`.
- **No printerType migration needed** — already done in the prior `2026-05-06` work.
- **EXE auto-update** — existing EXE installs get a notification banner on next launch pointing to v2 download. Manual install.

### 13.3 Deprecation timeline

| Item | Status | Removal |
|---|---|---|
| `printAgentToken` single field | Soft-deprecated (read for compat) | Remove in v3 after 1 month |
| `window.prompt` token display | Deleted in this work | — |
| `printPdfToNetwork` | Deleted in this work | — |
| HTTP-poll relay endpoints | Deleted in this work | — |
| Legacy server gates (`printerType !== 'lan'`) | Deleted in this work | — |
| Legacy client enum branches | Deleted in this work | — |
| `PrintRelayKey` model + CRUD | Deleted in this work | — |
| Play Store distribution | V2 milestone | After 2-week pilot |
| iOS support | Future / out of scope | TBD by demand |

## 14. Open questions for follow-up (non-blocking)

1. **Per-device labels on the dashboard.** Pair modal includes optional `deviceLabel` — operator can name "Counter PC" or "Backup Tablet" for clarity. Auto-default if unset = `<platform> agent`.
2. **Telemetry from agents.** Should the EXE/APK report periodic stats (jobs printed, errors, printer health) to the cloud for superadmin visibility? Lightweight, useful for support. Defer to follow-up.
3. **Browser-side Web Bluetooth manual fallback in the dashboard** — when the agent is offline, should we attempt a Web Bluetooth pair on the operator's current device? Currently yes; this is the fallback policy (§9.5). Confirms desired behavior at first user test.
4. **Encrypted agent config.** Plaintext `config.json` contains the agent token. OS-level encryption (Windows DPAPI, Android EncryptedSharedPreferences for the Android side, which we already use via DataStore). Android side already encrypted; Windows side is a follow-up.
5. **Auto-silent-update for sideloaded APKs.** Not possible in V1; banner-driven manual update only. Play Store gives this for free at V2.
6. **Multi-device-at-one-printer race.** If both EXE and Android agents are paired to the same restaurant AND both have the `bill` printerKey configured, both will receive the same `print:job` and both will print. First-to-ack-wins prevents duplicate state in the DB, but the operator physically sees two slips. Solution: dashboard surfaces a warning when multiple agents declare the same printerKey + suggests assigning unique keys (e.g. bill_counter vs bill_backup). Documented as a follow-up after observed pilot data.

## 15. Phase 2 (parked for context)

- iOS native app — when demand warrants. BT works in iOS apps; only Safari blocks it.
- Multi-printer support on Android — for medium-large restaurants who don't have a Windows PC.
- WiFi/LAN printer support on Android (~50 LOC).
- macOS/Linux desktop apps.
- Play Store listing + auto-update.
- Per-station KOT splitting (separate spec, pre-existing follow-up).
- Encrypted Windows config.

---

**End of design.**
