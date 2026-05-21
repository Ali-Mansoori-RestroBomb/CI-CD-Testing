# Printing System — End-to-End Audit

**Date:** 2026-05-21
**Branch:** `main` @ `a4f7af3`
**Scope:** Every print path (auto + manual), every transport (agent / LAN / Web Bluetooth / WebUSB / browser print), every component (server, agent EXE, dashboard, customer PWA).
**Sources read:** spec `2026-05-06-print-agent-unification-design.md` (full), 6 server files, 7 EXE files, 8 client files, 1 migration script, all test files. Findings verified by grep.

---

## 1. The intended architecture (from spec)

```
                  ┌─────────────────────────────────────────────────┐
                  │  Cloud server                                   │
                  │                                                 │
   order events ─►│ printOrderReceipt / printOrderKOT               │
                  │ (auto-fire — never gated by printerType==='lan')│
                  │      │                                          │
                  │      ▼                                          │
                  │ queuePrintJob(restaurantId, bytes,              │
                  │   { type, printerKey, label })                  │
                  │      │                                          │
                  │      ├─ persists PrintJob row                   │
                  │      └─ emits  print:job  to                    │
                  │           room "restaurant:<rid>"               │
                  └─────────────────┬───────────────────────────────┘
                                    │
                                    ▼ WebSocket
                ┌───────────────────┴────────────────────┐
                │  Desktop EXE (print-agent-desktop)      │
                │  authenticates with  agentToken         │
                │                                         │
                │  on print:job:                          │
                │    routeAndPrint by printerKey →        │
                │      bluetooth.js │ lan.js │ windowsQueue.js
                │  emit print:ack { jobId, status, … }    │
                │                                         │
                │  on connect: emit agent:hello {         │
                │    agentId, version, printerKeys }      │
                └─────────────────────────────────────────┘

  Dashboard (manual fallbacks — Web Bluetooth / WebUSB / browser print)
  Customer PWA (no print code — server-side only)
```

**Key invariant:** the cloud doesn't know about transport types. It just queues `{printerKey, escposBytes}`. The agent picks up whatever is pending for its restaurant and prints it via the right local driver.

---

## 2. File inventory

### Server (Node)
| File | Role |
|---|---|
| `server/src/services/printer.service.js` | ESC/POS builders (receipt, bill, session invoice), `queuePrintJob`, `sendToPrinter`, `printOrderReceipt`, `printPdfToNetwork` |
| `server/src/services/kot.service.js` | `buildEscPosKOT`, `buildEscPosKOTSample`, `printOrderKOT` |
| `server/src/services/invoice.service.js` | PDFKit GST invoice builder |
| `server/src/models/PrintJob.js` | Job queue schema (with TTL indexes) |
| `server/src/models/PrintRelayKey.js` | (Legacy) HTTP-poll relay key |
| `server/src/sockets/order.socket.js` | `agent:hello`, `print:ack`, pending-job replay on connect |
| `server/src/controllers/restaurant.controller.js` | `testPrint`, `generatePrintAgentToken`, `getPrintAgentStatus`, plus legacy `getPendingPrintJobs` / `markPrintJobDone` / PrintRelayKey CRUD |
| `server/src/controllers/order.controller.js` | `printOrderEscpos` (manual reprint), `getOrderReceiptEscpos` (raw bytes for browser BT/USB), auto-fire call sites |
| `server/src/controllers/payment.controller.js` | Auto-fire call sites at payment-confirm |
| `server/src/controllers/roomService.controller.js` | Auto-fire call site for room-service order |
| `server/src/controllers/table.controller.js` | `postPrintInvoice` (session invoice at bill-close), `getInvoiceEscpos` (raw bytes) |
| `server/src/routes/restaurant.routes.js` | Routes: `/me/print-agent/status`, `/me/print-agent-token`, `/me/print-jobs`, `/me/settings/test-print` |
| `server/src/scripts/migrate-printer-types.js` | Legacy enum → new enum migrator |

### Print agent EXE (`print-agent-desktop/`)
| File | Role |
|---|---|
| `src/main.js` | Electron main process; bootstrap + tray |
| `src/agent.js` | Socket.IO client; `handlePrintJob`, `agent:hello` |
| `src/printerRouter.js` | `routeAndPrint({printerKey, escposBytes})` dispatcher |
| `src/printer.js` | Thin BC wrapper re-exporting router + discovery |
| `src/printers/bluetooth.js` | `discoverBluetoothPrinters`, `printToBluetooth` (noble) |
| `src/printers/lan.js` | `scanLanPrinters`, `printToLan` (raw TCP port 9100) |
| `src/printers/windowsQueue.js` | `detectWindowsPrinters`, `printToWindowsQueue` (`copy /b`) |
| `src/config.js` | `readConfig`, `writeConfig`, multi-printer `printers: {}` map |
| `src/agentId.js` | Stable per-install UUID (persisted) |
| `src/tray.js` | systray2 tray with Open Settings / Restart / Quit |
| `src/setup-server.js` | Setup wizard HTTP server (localhost:19100) |

### Client (React dashboard)
| File | Role |
|---|---|
| `src/components/owner/PrinterModeSelector.jsx` | Settings: pick `agent`/`bluetooth`/`browser_print`/`none`; regenerate agent token |
| `src/components/owner/AgentStatusPill.jsx` | Top-bar pill polling `/print-agent/status` |
| `src/components/owner/PrinterModeMigrationBanner.jsx` | One-time "your printer was migrated" notice |
| `src/components/owner/KotReprintMenu.jsx` | Per-order Print KOT dropdown |
| `src/services/bluetoothPrinter.js` | Web Bluetooth manual-click ESC/POS |
| `src/services/webUsbPrinter.js` | WebUSB manual-click ESC/POS |
| `src/services/browserPrinter.js` | `window.print()` + hidden iframe (HTML receipt) |
| `src/utils/billPrinterReady.js` | Predicate: is server-side session-bill print ready? |

### Customer PWA
None — no print code. Customers never print.

---

## 3. Auto-print flow — WORKING (post-migration paths)

This is the path the unification spec intended. It works correctly.

### Trigger sites (all auto-fire `{ triggeredBy: 'auto-punch' }`):
- `order.controller.js:639-640` (place order, dine-in)
- `order.controller.js:848-849` (alternate place-order path)
- `payment.controller.js:251-252` (online payment confirmed)
- `payment.controller.js:395-396` (manual/cash payment confirmed)
- `roomService.controller.js:137-138` (room service order)

All five sites call the pair `printOrderReceipt(order, restaurant)` then `printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' })`.

### `printOrderReceipt` — `services/printer.service.js:369`
- Skips only if `settings.printerType === 'none'`. **No legacy gate.**
- Builds ESC/POS, calls `queuePrintJob(rid, buf, { type: 'receipt', printerKey: 'bill', label })`.
- Wrapped in try/catch — failures log only, never break the order flow.

### `printOrderKOT` — `services/kot.service.js:159`
- Skips if `settings.kot?.enabled === false` (unless `opts.forceEnabled`).
- Skips if `printerType === 'none'` or unset.
- Builds ESC/POS with `buildEscPosKOT` (double-height item names, inverse text for special instructions, station tags).
- Calls `queuePrintJob(rid, buf, { type: 'kot', printerKey: 'kot', label })`.
- Appends an audit entry to `Order.kotPrints[]` with `sequence`, `isReprint`, `triggeredBy`, `itemSnapshot`, `printedAt`.

### `queuePrintJob` — `services/printer.service.js:325`
- Creates `PrintJob` row with `status: 'pending'`, `printerKey`, base64 payload.
- Emits `print:job` event to `restaurant:${rid}` Socket.IO room.

### `PrintJob` TTL — `models/PrintJob.js:36-41`
- Pending → auto-delete after 1 hour (matches spec).
- Printed/failed → auto-delete after 24 hours.

### Agent socket handlers — `sockets/order.socket.js`
- Connection auth: `socket.handshake.auth.agentToken` matched against `Restaurant.printAgentToken`. On match, joins `restaurant:${rid}` room with role `print_agent`.
- `agent:hello` → updates `Restaurant.printAgentStatus.{agentId, version, printerKeys, lastSeenAt}`.
- `print:ack` → if `status === 'ok'`, sets `PrintJob.status = 'printed'` via conditional `findOneAndUpdate({_id, status: 'pending'})` (**first-to-ack-wins**). If `status === 'fail'`, sets `failed`.
- **Pending replay** (line 160-184): on agent connect, replays jobs from the last 30 minutes that are still `pending`. Smart resync — not in spec but useful.

### `getPrintAgentStatus` — `restaurant.controller.js:767`
- Returns `{ connected, agentId, version, printerKeys, lastSeenAt }`.
- `connected` is derived: `lastSeenAt && now - lastSeenAt < 90s`.

### EXE side — `print-agent-desktop/src/agent.js`
- On `connect`: emits `agent:hello { agentId, version, printerKeys: Object.keys(config.printers) }`.
- On `print:job`: `routeAndPrint({printerKey, escposBytes})` then emit `print:ack { status: 'ok' | 'fail' }`.

### `routeAndPrint` — `print-agent-desktop/src/printerRouter.js`
- Reads `config.printers[printerKey]` from local `config.json`.
- Switch on `transport`: `usb|windows` → `printToWindowsQueue`, `bluetooth` → `printToBluetooth`, `lan` → `printToLan`.

This whole path is healthy. All five trigger sites correctly use the unified queue pattern.

---

## 4. Manual-print flow — BROKEN (legacy gates remain)

The unification spec dropped the `printerType !== 'lan'` gate from auto-fire functions but left it in three controllers handling manual click paths. Result: after the migration script runs (`lan → agent`), every manual button returns 400.

### Issue 4.1 — `printOrderEscpos` (manual reprint POST `/orders/print`)

**File:** `server/src/controllers/order.controller.js:1878-1931`
**Gate:** line 1889
```js
if (settings.printerType !== 'lan' || !settings.lanPrinterIp) {
  return res.status(400).json({ error: 'LAN thermal printer not configured ...' });
}
```

**Callers** (every "Print KOT" / "Print bill" button on the dashboard):
- `KotReprintMenu.jsx:26` (every order row in OrdersPage, TableMapPage, TablesPage)
- `OrdersPage.jsx:216`
- `TablesPage.jsx:687`

**Effect post-migration:** clicking any manual print button on a migrated restaurant returns 400 with a stale error message about LAN setup. The job never queues. The agent never sees it.

**Fix:** delete the gate. For `type: 'kot'`, the code already calls `printOrderKOT` which queues correctly. For `type: 'order'|'bill'`, call `sendToPrinter` without the `lanPrinterIp` parameter (it'll fall through to `queuePrintJob` in relay mode).

---

### Issue 4.2 — `testPrint` (test-print button in Onboarding + Settings)

**File:** `server/src/controllers/restaurant.controller.js:219-247`
**Gate:** line 228 (same shape as 4.1).

**Callers:**
- `OnboardingWizard.jsx:284` — POST `/me/settings/test-print` (general)
- `SettingsPage.jsx:155` — POST `/me/settings/test-print?type=kot`

**Effect post-migration:** the "Test print" button in onboarding step `printer` and in Settings → KOT both return 400. Users on `printerType === 'agent'` cannot validate their setup at all.

**Fix:** delete the gate; pass the ESC/POS buffer through `queuePrintJob` directly (no `lanPrinterIp` lookup needed).

---

### Issue 4.3 — `postPrintInvoice` (session invoice at bill-close)

**File:** `server/src/controllers/table.controller.js:719-780`
**Gate:** lines 735, 746 (two-arm branch — `network` and `lan`).

```js
if (printerType === 'network') {
  // … printPdfToNetwork
}
if (printerType === 'lan') {
  // … sendToPrinter (queue path)
}
return res.status(400).json({ error: 'Bill printer not configured ...' });  // ← falls through for 'agent'
```

**Caller:** `BillManagementModal.jsx` — when an operator hits "Print Bill" at bill-close, after migration `printerType === 'agent'`, neither branch matches, controller returns 400. **Invoice silently does not print.**

**Fix:** add an `'agent'` arm that builds the ESC/POS invoice via `buildEscPosSessionInvoice` and calls `queuePrintJob(... { type: 'invoice', printerKey: 'bill' })`. Or simpler — make the queue path the default, and only run the legacy `printPdfToNetwork` if `PRINT_MODE === 'direct'`.

---

### Issue 4.4 — Client `KotReprintMenu` broken for every new enum value

**File:** `client/src/components/owner/KotReprintMenu.jsx`

Prop default: `printerType = 'lan'`. Logic at line 40-50:
```js
if (printerType === 'browser') await reprintBluetooth();
else                          await reprintLan(sequence);  // POST /orders/print
```

For every new enum value:
- `'agent'` → falls into `reprintLan()` → hits the gate from issue 4.1 → 400.
- `'bluetooth'` → also falls into `reprintLan()` (because the check is `=== 'browser'`, not `'bluetooth'`) → 400.
- `'browser_print'` → also falls into `reprintLan()` → 400.
- The component visibility check (line 21) only hides on `'none'` or undefined.

**Fix:** rewrite the branching:
- `agent` → `reprintAgent()` (POST `/orders/print` which now correctly queues via the unified path after 4.1 is fixed)
- `bluetooth` → `reprintBluetooth()` (existing path, reading raw bytes via `receipt-escpos`)
- `browser_print` → new `reprintBrowser()` path (use the HTML iframe in `browserPrinter.js`)

---

### Issue 4.5 — `billPrinterReady` predicate is wholly legacy-enum

**File:** `client/src/utils/billPrinterReady.js`

Entire file:
```js
if (type === 'network') return String(settings.printerUrl || '').trim().length > 0;
if (type === 'lan') return String(settings.lanPrinterIp || '').trim().length > 0;
if (type === 'usb' || type === 'local' || type === 'browser') return true;
return false;
```

**Effect:** for any post-migration restaurant (`'agent'`/`'bluetooth'`/`'browser_print'`), this returns `false`. The "Print bill" button on TableMap / BillManagementModal is therefore hidden or disabled for everyone after migration.

**Fix:** rewrite as:
```js
export function isSessionBillPrinterReady(settings) {
  const type = settings?.printerType;
  if (!type || type === 'none') return false;
  if (type === 'agent') return true;          // queue always works
  if (type === 'bluetooth') return true;      // browser-side click
  if (type === 'browser_print') return true;  // system dialog
  return false;
}
```

---

### Issue 4.6 — `printPdfToNetwork` still exists despite spec saying "decommissioned"

**File:** `server/src/services/printer.service.js:393`
**Spec §3:** "Network-URL PDF printing (decommissioned — niche, replaced by the agent)."

Function is still present and is the only thing inside the `printerType === 'network'` arm at `table.controller.js:735`. After migration, `'network' → 'browser_print'`, so the controller arm becomes dead — but the function and the controller branch are both still in the tree, both reachable only via stale data. Decommission incomplete.

**Fix:** delete `printPdfToNetwork` and the `'network'` arm in `postPrintInvoice`. Update the migration script ESLint/test pass.

---

### Issue 4.7 — Legacy HTTP-poll relay endpoints still routed and active

**Files:**
- `server/src/controllers/restaurant.controller.js:709` `getPendingPrintJobs` (GET `/me/print-jobs`)
- `server/src/controllers/restaurant.controller.js:726` `markPrintJobDone` (PATCH `/me/print-jobs/:jobId/done`)
- `server/src/controllers/restaurant.controller.js:649-703` PrintRelayKey CRUD
- `server/src/models/PrintRelayKey.js` (entire model)

These were used by the now-deleted headless `print-agent/` directory. The new EXE uses Socket.IO + `agentToken`, not HTTP polling + `PrintRelayKey`.

**Effect:** dead code shipping in prod; the API surface is larger than necessary; the deleted-but-not-forgotten predecessor is still callable.

**Fix:** confirm no live agents use these endpoints, then drop the controllers + routes + model + key CRUD UI (if any). Decision: keep as fallback or delete cleanly? The spec is clear — drop them.

---

## 5. EXE-side issues

### Issue 5.1 — `printToBluetooth` requires `discoverBluetoothPrinters` to have been called in the same process

**File:** `print-agent-desktop/src/printers/bluetooth.js:84-88`
```js
const peripheral = noble._peripherals?.[deviceId];
if (!peripheral) {
  throw new Error(`BLE peripheral ${deviceId} not in noble cache — re-run discoverBluetoothPrinters first`);
}
```

After every EXE restart, the noble cache is empty. The first `print:job` for a BT-mapped printer fails with this exact error, until the user goes back to the setup wizard and re-runs discovery. Restarting the EXE happens often: Windows reboots, EXE crash + auto-restart, "Restart Agent" tray menu.

**Effect:** BT printing breaks on every agent restart. KOTs sit in the queue, expire after 1 hour, slowly accumulate as `AggregatorAlert`-like noise.

**Fix:** on agent startup, re-run a short BLE scan with the saved device IDs as filters, or use noble's direct connect-by-ID API. Persist last-known peripheral state. Alternative: re-discover on the first failed print, then retry once.

---

### Issue 5.2 — `printToBluetooth` connects and disconnects per print

**File:** `print-agent-desktop/src/printers/bluetooth.js:84-117`

Every print: `connect → discoverServices → discoverCharacteristics → write in 180-byte chunks → disconnect`. BLE connect is 2-5 seconds. For a busy kitchen (40 KOTs/hour) this is a connect storm — total agent overhead is dominated by connect/disconnect, not printing.

**Fix:** keep the peripheral connection alive after first print; tear down after N minutes of idle. Use a small connection-cache module.

---

### Issue 5.3 — `printToWindowsQueue` swallows `copy /b` errors

**File:** `print-agent-desktop/src/printers/windowsQueue.js:16-20`
```js
execFileSync('cmd', ['/c', 'copy', '/b', tmpFile, '\\\\localhost\\' + printerName], {
  stdio: 'ignore',
  timeout: 15000,
  windowsHide: true,
});
```

`stdio: 'ignore'` swallows `copy`'s stderr. If the Windows printer is offline, paused, out of paper, or the name is wrong, `execFileSync` throws but the message is just a non-zero exit code — no diagnostic. The agent reports `print:ack { status: 'fail', error: <generic exit-code message> }`, and the operator sees a useless error in the dashboard.

**Fix:** capture stdout/stderr (`stdio: ['ignore', 'pipe', 'pipe']`), forward in the failure path. Better: switch to a Win32 native bridge (e.g. `printer` npm) that returns structured errors.

---

### Issue 5.4 — `config.js` doesn't migrate the legacy single-printer config to the multi-printer `printers: {}` map

**File:** `print-agent-desktop/src/config.js:11-20`
```js
const DEFAULT_CONFIG = {
  serverUrl: 'https://api.restrobomb.com',
  agentToken: '',
  printer: {           // ← legacy single-printer shape
    type: 'windows',
    name: '',
    ip: '',
    port: 9100,
  },
};
```

`readConfigWithPrinters()` returns `printers: config.printers || {}` — does NOT translate `config.printer` (singular) into `config.printers` (map). Agents installed before the multi-printer rollout have `config.printer` populated and `config.printers = undefined`. On first `print:job`, `routeAndPrint` looks up `config.printers?.[printerKey]` → undefined → throws `No printer assigned for key "bill"`.

**Fix:** on EXE startup, if `config.printer && !config.printers`, synthesize `printers.bill = { transport: 'windows' | 'lan' | 'bluetooth', ... }` from the legacy fields and re-save.

---

### Issue 5.5 — Hardcoded `serverUrl: 'https://api.restrobomb.com'`

**File:** `print-agent-desktop/src/config.js:12`

Dev installs require hand-editing `config.json` in `%APPDATA%/RestroBomb Print Agent/`. No env var, no CLI flag, no setup-wizard field for it. Acceptable for prod-only, but slows local dev iteration.

**Fix:** add a hidden "server URL" field in the setup wizard or read from a `RESTROBOMB_SERVER_URL` env var if set.

---

### Issue 5.6 — Setup wizard step 2-4 (discovery / assignment / test) not visible in this codebase

The spec §7.4 describes a multi-printer setup wizard with steps 1-5 (token / discovery / assignment / test print / done). I haven't verified the wizard implementation — only the launcher exists (`setup-server.js`, not read here). The `setup-ui/index.html` wasn't inspected. If the wizard was never built out to match the spec, owners can't assign printerKeys → all `print:job` events fail with `No printer assigned for key "bill"`.

**Action:** read `print-agent-desktop/setup-ui/index.html` and `setup-server.js` to confirm the wizard supports multi-printer assignment, before depending on this UI in pilot rollouts.

---

## 6. Client UI issues

### Issue 6.1 — `PrinterModeSelector` doesn't acknowledge legacy enum values

**File:** `client/src/components/owner/PrinterModeSelector.jsx`

Radio options are exactly `['agent', 'bluetooth', 'browser_print', 'none']`. A restaurant with `printerType === 'lan'` (un-migrated) opens Settings → all radios are unchecked, the description block is blank. The Restaurant model `enum` would reject a save attempt, so the user can't even fix it by clicking.

**Fix:** at top of component, if `mode` is a legacy value, render a banner: "Your printer setup is on a legacy mode (`<value>`). Click **Agent** to migrate." The migration script handles this at the DB level but installs may need a backstop.

---

### Issue 6.2 — Token shown via `window.prompt`

**File:** `client/src/components/owner/PrinterModeSelector.jsx:44`
```js
window.prompt('Copy this token into your print agent app:', token);
```

- Mobile Safari can suppress `prompt()` entirely → token never visible.
- Browser extensions can intercept `prompt()` dialogs.
- No copy-to-clipboard button.
- Token is shown exactly once; if the user dismisses, it's lost — they have to regenerate, invalidating any agent already configured.

**Fix:** replace with an in-app modal containing the token, a "Copy" button, a clear warning, and a "Done" close.

---

### Issue 6.3 — `<a href="/downloads/print-agent-setup.exe">` assumes file is served from dashboard origin

**File:** `client/src/components/owner/PrinterModeSelector.jsx:95-98`

There's no static-file route or proxy config that serves `/downloads/print-agent-setup.exe` from the dashboard or server. The spec §8.6 says EXE should be on a CDN. Currently this link 404s.

**Fix:** publish the installer to DO Spaces (matches your existing pattern), update the href to the CDN URL, or add a server-side redirect.

---

### Issue 6.4 — Multiple un-migrated client files still branch on legacy enums

From the earlier full-system audit, six client files still gate on `'lan' | 'usb' | 'local' | 'network' | 'browser'`:
- `client/src/pages/owner/OnboardingWizard.jsx:268-270, 825-858`
- `client/src/pages/owner/TablesPage.jsx:332, 346, 652, 669`
- `client/src/pages/owner/OrdersPage.jsx:258-266`
- `client/src/pages/owner/TableMapPage.jsx:443, 458`
- `client/src/components/owner/BillManagementModal.jsx:726, 742`
- `client/src/components/owner/KotReprintMenu.jsx:11`

Each needs a per-file pass to map old → new enum. The OnboardingWizard one is the highest impact — first-time setup completely breaks.

---

### Issue 6.5 — `<AgentStatusPill>` only renders when `printerType === 'agent'`

**File:** `client/src/components/owner/AgentStatusPill.jsx:9, 25`

Returns null for all other modes. This is correct intent — there's no agent in `bluetooth` or `browser_print` modes. But for un-migrated restaurants with `'lan'`, also returns null → no indicator of broken state. Combined with 6.4 (`PrinterModeSelector` not showing the value), the user has zero feedback.

**Fix:** when `printerType` matches the legacy enum, show a warning pill that links to Settings.

---

## 7. Protocol mismatch with spec (cosmetic, doesn't break anything)

Spec §6.3 says agent `print:ack` should send `status: 'printed' | 'failed'`. Actual implementation:
- Agent sends `status: 'ok' | 'fail'` (`agent.js:28, 32`).
- Server checks `if (status === 'ok')` (`order.socket.js:121`).
- Server then translates to the model enum `agentAcked.status: 'printed' | 'failed'` (`order.socket.js:129, 147`).

Consistent server-to-agent, only the spec doc drifted. Update the spec or align to it — your call. No bug.

---

## 8. Test coverage

| File | Tests | Coverage |
|---|---|---|
| `printer.service.test.js` | 10 | builders + queue + send-to-printer |
| `kot.service.test.js` | 32 | comprehensive — KOT builder, reprints, sequence, skip rules |
| `printAgentStatus.test.js` | 6 | controller + status derivation |
| `migrate-printer-types.test.js` | 8 | enum mapping, idempotency |
| `printAgentSchemas.test.js` | — | schema validation |

**Coverage gaps:**
- No test for the socket handlers (`agent:hello`, `print:ack`, pending-job replay). First-to-ack-wins logic has no automated guard.
- No EXE-side tests under `print-agent-desktop/test/` — spec listed five test files (`routeAndPrint.test.js`, `bluetooth.test.js`, `windowsQueue.test.js`, `lan.test.js`, `agent.test.js`) but they aren't in the current tree.
- No E2E test for the queue → socket → agent → ack round-trip.
- No test for `KotReprintMenu` branching across enum values.
- No test for `postPrintInvoice` controller branches.

---

## 9. Issues by severity

### HIGH (production-breaking after the printer-type migration runs)
| # | File | Issue |
|---|---|---|
| 4.1 | `order.controller.js:1889` | Manual reprint endpoint hard-gated on `printerType === 'lan'` |
| 4.2 | `restaurant.controller.js:228` | Test-print endpoint same gate |
| 4.3 | `table.controller.js:735, 746` | Session invoice has only `network`/`lan` arms; falls through to 400 for `agent` |
| 4.4 | `KotReprintMenu.jsx:40-50` | Branching breaks for `agent`/`bluetooth`/`browser_print` |
| 4.5 | `billPrinterReady.js` | Entire predicate is legacy-enum only — `agent` returns false → "Print bill" UI hidden |
| 6.4 | 6 client files | Legacy enum branches in onboarding, tables, orders, bill modal |

### MEDIUM
| # | File | Issue |
|---|---|---|
| 4.6 | `printer.service.js:393` + `table.controller.js:735` | `printPdfToNetwork` not decommissioned per spec |
| 4.7 | `restaurant.controller.js:709, 726, 649-703` | Legacy HTTP-poll endpoints + PrintRelayKey CRUD still live |
| 5.1 | `bluetooth.js:84-88` | BT printing breaks on every agent restart (noble cache empty) |
| 5.2 | `bluetooth.js:84-117` | Connect/disconnect per print → connect storm at scale |
| 5.4 | `config.js:11-20` | No migration from legacy single-printer config to multi-printer map |
| 5.6 | EXE setup wizard | Not verified that multi-printer assignment UI exists |
| 6.1 | `PrinterModeSelector.jsx` | Legacy enum values render as "no selection" |
| 6.2 | `PrinterModeSelector.jsx:44` | Token shown via `window.prompt` — mobile Safari can swallow it |
| 6.3 | `PrinterModeSelector.jsx:95` | EXE download `/downloads/print-agent-setup.exe` likely 404s |
| 6.5 | `AgentStatusPill.jsx:25` | Returns null for legacy enums → no warning to user |

### LOW
| # | File | Issue |
|---|---|---|
| 5.3 | `windowsQueue.js:16-20` | `copy /b` errors swallowed — opaque failure reasons |
| 5.5 | `config.js:12` | Server URL hardcoded — dev installs awkward |
| §7 | spec doc | `print:ack` status terminology drift (`ok/fail` vs `printed/failed`) |
| §8 | tests | Missing socket handler tests, EXE tests, E2E |

---

## 10. Suggested fix order

### Tier A — Unblock manual print buttons for migrated restaurants
A single PR can knock out HIGH 4.1, 4.2, 4.3, 4.5:
1. Server: delete the three legacy gates (`order.controller.js:1889`, `restaurant.controller.js:228`, `table.controller.js:735-776`). Route everything through `queuePrintJob` (or `printOrderKOT` for KOTs).
2. Client: rewrite `billPrinterReady.js` to the new enum (4.5).

After this PR, every server-side print path queues correctly. Manual buttons work for `agent`. `bluetooth` and `browser_print` still go through the client-side fallbacks (5 buttons remaining at issue 6.4 to migrate).

### Tier B — Fix the client UI branching
PRs per file for issue 6.4. Convert `printerType === 'lan'` → `printerType === 'agent'` (or queue-irrespective). Rewrite `KotReprintMenu` branching per 4.4.

### Tier C — EXE robustness
1. 5.4 — config migration on EXE startup (10-line fix).
2. 5.1 — BT re-discover on restart (medium — re-architect the cache).
3. 5.2 — keep BT connection alive (depends on 5.1).

### Tier D — Decommission as spec intended
1. 4.6 — delete `printPdfToNetwork` and the `network` branch.
2. 4.7 — delete HTTP-poll endpoints + PrintRelayKey model + relevant UI.
3. 6.2 — replace `window.prompt` with a proper modal.
4. 6.3 — publish EXE to CDN; update href.

### Tier E — Tests
Add socket handler tests (`order.socket.test.js`) and EXE-side tests. Add one E2E that runs an order → agent ack round-trip.

---

## 11. Open questions / verification needed

- Does `print-agent-desktop/setup-ui/index.html` actually implement the multi-printer assignment wizard from spec §7.4? Need to read it before pilot.
- Is `/downloads/print-agent-setup.exe` served anywhere in prod? Or is the EXE only available out-of-band?
- The `agentEvents.emit('status', 'connected', ...)` calls in `agent.js` update the tray label — does the tray actually show useful status to the operator?
- Are there any operators currently on the legacy headless `print-agent/` agent (which is removed but whose HTTP endpoints still exist)? If yes, they go dark when we delete 4.7.

---

**End of audit.** When you're ready to start fixing, Tier A is the cheapest and highest impact — a single coordinated change to four files unblocks the manual-print buttons for all migrated restaurants.
