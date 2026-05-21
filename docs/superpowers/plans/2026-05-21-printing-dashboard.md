# Printing Dashboard — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the merchant-facing dashboard UX for multi-device print pairing — pair-new-device modal (QR + short code), paired devices list with revoke, browser fallback that never leaves the operator stuck, and fix all 6 audit-flagged components that still branch on the legacy `printerType` enum. After this lands, operators can pair printer devices end-to-end from the browser without ever seeing a 400.

**Architecture:** Consume the pairing endpoints that landed in the server foundation plan (commits `42e4ee0..01bf440`). The dashboard becomes the operator console: it generates pair codes, shows paired devices, polls the live status endpoint, and offers graceful manual print fallbacks (Web Bluetooth click, system print dialog) when no agent is connected. No new build tooling — React + Vite + Tailwind + Zustand stay as-is. No test framework added (the client has none); each task ends with a manual smoke check.

**Tech Stack:** React 18, Vite, Tailwind, Zustand, axios. New dep: `qrcode.react` for QR rendering (~5KB).

**Related spec:** `docs/superpowers/specs/2026-05-21-printing-multi-device-strategy-design.md` (§9 Dashboard changes, §5.1 multi-agent, §6.5 revoke endpoint).
**Related audit:** `docs/audit-2026-05-21-printing-end-to-end.md` (issues 4.4–4.5, 6.1–6.5, 6.4).
**Predecessor plan (server):** `docs/superpowers/plans/2026-05-21-printing-server-foundation.md` (done).

---

## File structure

**Create:**
- `client/src/components/owner/PairNewDeviceModal.jsx` — modal: opens `POST /pair/start`, renders QR + 6-char code, polls status, flips to success when agent connects
- `client/src/components/owner/PairedDevicesList.jsx` — list of `printAgents[]` entries with status pills + revoke buttons
- `client/src/api/printAgent.js` — small API surface for pair/start, agent-status polling, revoke
- `client/src/services/printDispatcher.js` — single entry point for manual "Print X" clicks; decides agent-queue vs Web Bluetooth vs `window.print()` based on printerType + agent connectivity

**Modify:**
- `client/src/components/owner/PrinterModeSelector.jsx` — paired-devices list embedded, "Pair new device" button replaces token-prompt, delete `window.prompt`, fix CDN-URL EXE download
- `client/src/components/owner/AgentStatusPill.jsx` — aggregate status (`N agents connected / M of N offline / 0 paired`) + warn on legacy enum value
- `client/src/components/owner/KotReprintMenu.jsx` — new-enum branching, use `printDispatcher`, drop the `'lan'` default
- `client/src/components/owner/PrinterModeMigrationBanner.jsx` — keep as-is; verify no changes needed
- `client/src/utils/billPrinterReady.js` — rewrite predicate for new enum
- `client/src/pages/owner/OnboardingWizard.jsx` — replace 4-radio printerType picker with "Pair now" button → opens modal
- `client/src/pages/owner/TablesPage.jsx` — replace legacy enum branches at lines 332, 346, 652, 669 (4 spots)
- `client/src/pages/owner/OrdersPage.jsx` — replace legacy enum branches at lines 258–266
- `client/src/pages/owner/TableMapPage.jsx` — replace legacy enum branches at lines 443, 458
- `client/src/components/owner/BillManagementModal.jsx` — replace legacy enum branches at lines 726, 742
- `client/package.json` — add `qrcode.react` dependency

**Delete:** nothing.

---

## Phase 1 — Plumbing (API surface, dispatcher, QR dep)

### Task 1: Add `qrcode.react` dependency

**Files:**
- Modify: `client/package.json`

- [ ] **Step 1: Install the package**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && npm install qrcode.react@^3.1.0`
Expected: package added to `dependencies`, lock file updated.

- [ ] **Step 2: Verify install**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && grep '"qrcode.react"' package.json`
Expected: line like `"qrcode.react": "^3.1.0"`.

- [ ] **Step 3: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add client/package.json client/package-lock.json
git commit -m "$(cat <<'EOF'
chore(client): add qrcode.react dependency for pair modal

Adds qrcode.react ^3.1.0 (~5KB) — used by PairNewDeviceModal to
render the QR code that the Android print-agent app scans.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: API helpers for pairing endpoints

**Files:**
- Create: `client/src/api/printAgent.js`

- [ ] **Step 1: Create the file**

Create `client/src/api/printAgent.js`:

```js
import axios from './axiosInstance.js';

/**
 * POST /restaurants/me/print-agent/pair/start
 * Body: { deviceLabel? }
 * Returns: { pairingId, shortCode: 'XXX-YYY', qrPayload, expiresAt }
 */
export async function startPairing(deviceLabel) {
  const body = deviceLabel ? { deviceLabel } : {};
  const { data } = await axios.post('/restaurants/me/print-agent/pair/start', body);
  return data;
}

/**
 * GET /restaurants/me/print-agent/status
 * Returns: { agents: [{ agentId, deviceLabel, platform, version, printerKeys, lastSeenAt, connected }], anyConnected, totalAgents }
 */
export async function getAgentStatus() {
  const { data } = await axios.get('/restaurants/me/print-agent/status');
  return data;
}

/**
 * DELETE /restaurants/me/print-agent/:agentId
 */
export async function revokeAgent(agentId) {
  const { data } = await axios.delete(`/restaurants/me/print-agent/${encodeURIComponent(agentId)}`);
  return data;
}
```

- [ ] **Step 2: Verify imports resolve**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && node --check src/api/printAgent.js`

Expected: no syntax errors. (If `--check` complains about JSX, that's fine — there's no JSX in this file.)

- [ ] **Step 3: Commit**

```bash
git add client/src/api/printAgent.js
git commit -m "$(cat <<'EOF'
feat(client): print-agent API surface for pairing + status + revoke

Thin wrappers around the three new endpoints from the server foundation:
- startPairing(deviceLabel) → { pairingId, shortCode, qrPayload, expiresAt }
- getAgentStatus() → { agents[], anyConnected, totalAgents }
- revokeAgent(agentId)

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: `printDispatcher` — unified click-to-print fallback

**Files:**
- Create: `client/src/services/printDispatcher.js`

This service is the single entry point for manual "Print KOT" / "Print bill" / "Print receipt" clicks. It decides between three paths based on `printerType` + agent connectivity:
- `agent` mode + at least one connected agent → POST to server (queues a PrintJob)
- `agent` mode + no agent connected OR `bluetooth` mode → Web Bluetooth one-shot
- `browser_print` mode OR `none` → system print dialog via `browserPrinter.js`

- [ ] **Step 1: Create the file**

Create `client/src/services/printDispatcher.js`:

```js
import axios from '../api/axiosInstance.js';
import { printEscPosViaBluetooth, isBluetoothSupported } from './bluetoothPrinter.js';
import { printOrderReceiptViaBrowser, printInvoiceViaBrowser } from './browserPrinter.js';
import { getAgentStatus } from '../api/printAgent.js';

/**
 * Manual print dispatch.
 * @param {object} args
 *   - restaurant: lean restaurant with settings.printerType
 *   - order:      Mongoose order or plain (for receipts/KOT/bill)
 *   - bill:       full session-bill payload (for session invoice; OR pass `order`)
 *   - type:       'order' | 'bill' | 'kot' | 'invoice'
 *   - source:     'kot-reprint' | 'bill-print' | 'invoice-print' | 'receipt-print'
 * @returns { dispatchedVia: 'agent' | 'web-bluetooth' | 'browser-print', message: string }
 */
export async function dispatchPrint({ restaurant, order, bill, type, source }) {
  const printerType = restaurant?.settings?.printerType;
  const restaurantId = restaurant?._id || restaurant?.id;

  if (!printerType || printerType === 'none') {
    throw new Error('Printing is disabled. Enable a printer mode in Settings → Printer.');
  }

  // Agent mode: queue server-side. If no connected agent, fall through to browser.
  if (printerType === 'agent') {
    let agentConnected = false;
    try {
      const status = await getAgentStatus();
      agentConnected = !!status?.anyConnected;
    } catch {
      // status fetch failed — assume no agent and fall through to manual
    }
    if (agentConnected) {
      await postServerSidePrint({ restaurantId, order, bill, type });
      return { dispatchedVia: 'agent', message: 'Sent to printer' };
    }
    // No agent connected — graceful fallback. Prefer Web Bluetooth if supported.
    if (isBluetoothSupported()) {
      await runWebBluetoothPath({ restaurantId, order, bill, type });
      return {
        dispatchedVia: 'web-bluetooth',
        message: 'Agent offline — printed via Web Bluetooth from this browser',
      };
    }
    // Last resort: system print dialog.
    runBrowserPrintPath({ restaurant, order, bill, type });
    return { dispatchedVia: 'browser-print', message: 'Agent offline — opened system print dialog' };
  }

  if (printerType === 'bluetooth') {
    if (!isBluetoothSupported()) {
      throw new Error('Web Bluetooth not supported in this browser. Use Chrome or Edge.');
    }
    await runWebBluetoothPath({ restaurantId, order, bill, type });
    return { dispatchedVia: 'web-bluetooth', message: 'Printed via Web Bluetooth' };
  }

  if (printerType === 'browser_print') {
    runBrowserPrintPath({ restaurant, order, bill, type });
    return { dispatchedVia: 'browser-print', message: 'Opened system print dialog' };
  }

  throw new Error(`Unknown printerType "${printerType}"`);
}

async function postServerSidePrint({ restaurantId, order, bill, type }) {
  if (type === 'invoice') {
    // Session invoice — table.controller.js postPrintInvoice.
    const tableId = bill?.tableId || bill?.table?._id;
    if (!tableId) throw new Error('Bill has no tableId');
    const sessionId = bill?.sessionId;
    const orderIds = bill?.orders?.map((o) => o._id).join(',');
    const params = new URLSearchParams();
    if (sessionId) params.set('sessionId', sessionId);
    if (orderIds) params.set('orderIds', orderIds);
    await axios.post(
      `/restaurants/${restaurantId}/tables/${tableId}/print-invoice?${params.toString()}`
    );
    return;
  }
  // order/bill/kot — order.controller.js printOrderEscpos.
  await axios.post(`/restaurants/${restaurantId}/orders/print`, {
    orderId: order._id,
    type,
  });
}

async function runWebBluetoothPath({ restaurantId, order, bill, type }) {
  if (type === 'invoice') {
    const tableId = bill?.tableId || bill?.table?._id;
    if (!tableId) throw new Error('Bill has no tableId');
    const sessionId = bill?.sessionId;
    const orderIds = bill?.orders?.map((o) => o._id).join(',');
    const params = new URLSearchParams();
    if (sessionId) params.set('sessionId', sessionId);
    if (orderIds) params.set('orderIds', orderIds);
    const res = await axios.get(
      `/restaurants/${restaurantId}/tables/${tableId}/invoice-escpos?${params.toString()}`,
      { responseType: 'arraybuffer' }
    );
    await printEscPosViaBluetooth(res.data);
    return;
  }
  // order/bill/kot — raw bytes endpoint.
  const res = await axios.get(
    `/restaurants/${restaurantId}/orders/${order._id}/receipt-escpos?type=${type}`,
    { responseType: 'arraybuffer' }
  );
  await printEscPosViaBluetooth(res.data);
}

function runBrowserPrintPath({ restaurant, order, bill, type }) {
  if (type === 'invoice') {
    if (!bill) throw new Error('Bill required for invoice browser-print');
    printInvoiceViaBrowser(bill, restaurant);
    return;
  }
  if (!order) throw new Error('Order required for browser-print');
  // KOT via browser-print is not supported (no HTML KOT renderer). Fall back to 'order'.
  const effectiveType = type === 'kot' ? 'order' : type;
  printOrderReceiptViaBrowser(order, restaurant, effectiveType);
}
```

- [ ] **Step 2: Syntax check**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && node --check src/services/printDispatcher.js`
Expected: no errors.

- [ ] **Step 3: Verify the build still works**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && npm run build 2>&1 | tail -10`
Expected: build succeeds, no errors.

- [ ] **Step 4: Commit**

```bash
git add client/src/services/printDispatcher.js
git commit -m "$(cat <<'EOF'
feat(client): printDispatcher — unified manual-print fallback path

Single entry point for "Print KOT" / "Print bill" / "Print invoice"
buttons across the dashboard. Decides between three paths based on
printerType + live agent connectivity:

- agent + connected agent → POST to server queue
- agent + no agent OR bluetooth → Web Bluetooth one-shot
- browser_print OR fallthrough → system print dialog

Never leaves the operator stuck: every click results in either a
silent queue (agent), a one-click Web Bluetooth pair (bluetooth), or
a system print dialog (browser_print).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 2 — Settings UI revamp

### Task 4: `PairedDevicesList` component

**Files:**
- Create: `client/src/components/owner/PairedDevicesList.jsx`

- [ ] **Step 1: Create the component**

Create `client/src/components/owner/PairedDevicesList.jsx`:

```jsx
import { useEffect, useState } from 'react';
import { getAgentStatus, revokeAgent } from '../../api/printAgent.js';

/**
 * Lists paired print agents for the current restaurant.
 * Polls /me/print-agent/status every 15s for live status.
 *
 * Props:
 *   - onPairClick: () => void — open the pair-new-device modal
 */
export default function PairedDevicesList({ onPairClick }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [revokingId, setRevokingId] = useState(null);

  useEffect(() => {
    let cancelled = false;
    let timer;
    const poll = async () => {
      try {
        const data = await getAgentStatus();
        if (!cancelled) {
          setStatus(data);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(e?.response?.data?.error || e.message);
      }
      if (!cancelled) timer = setTimeout(poll, 15_000);
    };
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  async function handleRevoke(agentId) {
    if (!confirm('Revoke this paired device? The agent app will disconnect immediately.')) return;
    setRevokingId(agentId);
    try {
      await revokeAgent(agentId);
      const fresh = await getAgentStatus();
      setStatus(fresh);
    } catch (e) {
      alert('Revoke failed: ' + (e?.response?.data?.error || e.message));
    } finally {
      setRevokingId(null);
    }
  }

  if (error) {
    return <div className="text-sm text-red-700">Could not load paired devices: {error}</div>;
  }
  if (!status) {
    return <div className="text-sm text-gray-500">Loading paired devices…</div>;
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="font-semibold text-gray-900">Paired devices ({status.totalAgents})</h4>
        <button
          onClick={onPairClick}
          className="px-3 py-1.5 text-sm bg-orange-500 text-white rounded hover:bg-orange-600"
        >
          + Pair new device
        </button>
      </div>

      {status.agents.length === 0 ? (
        <div className="text-sm text-gray-600 py-3 border border-dashed border-gray-300 rounded text-center">
          No devices paired yet. Click "Pair new device" to set up your first printer agent.
        </div>
      ) : (
        <ul className="space-y-2">
          {status.agents.map((a) => (
            <li
              key={a.agentId || a.deviceLabel}
              className="border border-gray-200 rounded p-3 flex items-start justify-between gap-3"
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <span className={a.connected ? 'text-green-600' : 'text-amber-600'}>●</span>
                  <span className="font-medium text-gray-900 truncate">
                    {a.deviceLabel || 'Untitled device'}
                  </span>
                  <span className="text-xs text-gray-500">
                    {a.platform === 'windows' ? 'Windows EXE' : a.platform === 'android' ? 'Android' : 'Unknown'}
                    {a.version ? ` v${a.version}` : ''}
                  </span>
                </div>
                <div className="text-xs text-gray-600">
                  {a.connected
                    ? 'Connected'
                    : a.lastSeenAt
                    ? `Offline (last seen ${new Date(a.lastSeenAt).toLocaleString('en-IN')})`
                    : 'Never connected'}
                </div>
                {a.printerKeys?.length > 0 && (
                  <div className="text-xs text-gray-600 mt-1">
                    Printers: {a.printerKeys.join(', ')}
                  </div>
                )}
              </div>
              <button
                onClick={() => handleRevoke(a.agentId)}
                disabled={revokingId === a.agentId || !a.agentId}
                className="px-2 py-1 text-xs text-red-700 border border-red-300 rounded hover:bg-red-50 disabled:opacity-50"
              >
                {revokingId === a.agentId ? 'Revoking…' : 'Revoke'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Build check**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && npm run build 2>&1 | tail -10`
Expected: build succeeds.

- [ ] **Step 3: Commit**

```bash
git add client/src/components/owner/PairedDevicesList.jsx
git commit -m "$(cat <<'EOF'
feat(client): PairedDevicesList — paired-agents UI with revoke

Polls /me/print-agent/status every 15s. Lists each agent with
status pill (● connected / ● offline / never connected), device
label, platform, version, printerKeys, and a Revoke button that
hits DELETE /me/print-agent/:agentId.

Empty-state copy guides first-time setup.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: `PairNewDeviceModal` component

**Files:**
- Create: `client/src/components/owner/PairNewDeviceModal.jsx`

- [ ] **Step 1: Create the component**

Create `client/src/components/owner/PairNewDeviceModal.jsx`:

```jsx
import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { startPairing, getAgentStatus } from '../../api/printAgent.js';

/**
 * Pair new device modal.
 * Flow: start pairing → render QR + code + countdown → poll status every 3s
 *       → on new agent detected, flip to success state → onPaired callback.
 *
 * Props:
 *   - open: bool
 *   - onClose: () => void
 *   - onPaired: () => void
 */
export default function PairNewDeviceModal({ open, onClose, onPaired }) {
  const [session, setSession] = useState(null);   // { pairingId, shortCode, qrPayload, expiresAt }
  const [error, setError] = useState(null);
  const [remainingSec, setRemainingSec] = useState(0);
  const [paired, setPaired] = useState(null);     // { deviceLabel, platform, version }
  const initialAgentCount = useRef(0);

  // Start pairing when modal opens.
  useEffect(() => {
    if (!open) {
      setSession(null);
      setError(null);
      setPaired(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        // Capture current agent count so we can detect a NEW agent appearing.
        try {
          const status = await getAgentStatus();
          initialAgentCount.current = status?.totalAgents || 0;
        } catch {
          initialAgentCount.current = 0;
        }
        const s = await startPairing();
        if (!cancelled) setSession(s);
      } catch (e) {
        if (!cancelled) setError(e?.response?.data?.error || e.message);
      }
    })();
    return () => { cancelled = true; };
  }, [open]);

  // Countdown.
  useEffect(() => {
    if (!session?.expiresAt) return;
    const expiresAtMs = new Date(session.expiresAt).getTime();
    const tick = () => {
      const remaining = Math.max(0, Math.round((expiresAtMs - Date.now()) / 1000));
      setRemainingSec(remaining);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [session]);

  // Poll for the new agent to connect.
  useEffect(() => {
    if (!session || paired) return;
    let cancelled = false;
    let timer;
    const poll = async () => {
      try {
        const status = await getAgentStatus();
        if (cancelled) return;
        if (status.totalAgents > initialAgentCount.current) {
          // New agent appeared — find the one whose createdAt is newest.
          const sorted = [...status.agents].sort((a, b) => {
            const ta = a.lastSeenAt ? new Date(a.lastSeenAt).getTime() : 0;
            const tb = b.lastSeenAt ? new Date(b.lastSeenAt).getTime() : 0;
            return tb - ta;
          });
          setPaired(sorted[0]);
          return; // stop polling
        }
      } catch {
        /* ignore polling errors */
      }
      if (!cancelled) timer = setTimeout(poll, 3000);
    };
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [session, paired]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold">Pair a new printer device</h3>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700" aria-label="Close">✕</button>
        </div>

        {error && (
          <div className="text-sm text-red-700 mb-4">Error: {error}</div>
        )}

        {paired ? (
          <div className="space-y-3 text-center py-4">
            <div className="text-3xl">✅</div>
            <div className="font-semibold">Paired successfully</div>
            <div className="text-sm text-gray-700">
              {paired.deviceLabel || 'Device'} ({paired.platform === 'windows' ? 'Windows EXE' : 'Android'} v{paired.version || '—'})
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => {
                  setPaired(null);
                  setSession(null);
                  // re-open same modal
                  setTimeout(() => onPaired?.(), 0);
                }}
                className="px-3 py-1.5 text-sm bg-gray-100 rounded hover:bg-gray-200"
              >
                Pair another
              </button>
              <button
                onClick={() => { onPaired?.(); onClose(); }}
                className="px-3 py-1.5 text-sm bg-orange-500 text-white rounded hover:bg-orange-600"
              >
                Done
              </button>
            </div>
          </div>
        ) : session ? (
          <div className="space-y-4">
            <p className="text-sm text-gray-700">Scan the QR with the Android print-agent app:</p>
            <div className="flex justify-center bg-white p-3 rounded border border-gray-200">
              <QRCodeSVG value={session.qrPayload} size={180} level="M" includeMargin={false} />
            </div>
            <div className="text-sm text-gray-700">Or type this code in the Windows app:</div>
            <div className="flex items-center gap-3">
              <div className="font-mono text-2xl font-bold tracking-wider bg-gray-100 px-4 py-2 rounded select-all">
                {session.shortCode}
              </div>
              <button
                onClick={() => navigator.clipboard?.writeText(session.shortCode.replace('-', ''))}
                className="px-2 py-1 text-xs bg-gray-100 hover:bg-gray-200 rounded"
              >
                📋 Copy
              </button>
            </div>
            <div className="text-xs text-gray-600">
              {remainingSec > 0 ? `Expires in ${Math.floor(remainingSec / 60)}:${String(remainingSec % 60).padStart(2, '0')}` : 'Expired — close and reopen to get a new code.'}
            </div>
            <div className="flex items-center gap-2 text-sm text-gray-600">
              <span className="inline-block animate-pulse">◌</span> Waiting for device to connect…
            </div>
          </div>
        ) : (
          <div className="text-sm text-gray-500 py-4">Starting pairing session…</div>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Build check**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && npm run build 2>&1 | tail -10`
Expected: build succeeds.

- [ ] **Step 3: Commit**

```bash
git add client/src/components/owner/PairNewDeviceModal.jsx
git commit -m "$(cat <<'EOF'
feat(client): PairNewDeviceModal — QR + short-code pairing UX

Hits POST /me/print-agent/pair/start when opened, renders QR via
qrcode.react, displays the 6-char Crockford code with a Copy button,
shows a live countdown to expiry. Polls /me/print-agent/status every
3s until a new agent appears (totalAgents increased), then flips to a
success state showing the paired device's label + platform + version.

Replaces the prior window.prompt(token) flow that mobile Safari would
silently swallow.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: Refactor `PrinterModeSelector` — embed paired-devices list + pair modal

**Files:**
- Modify: `client/src/components/owner/PrinterModeSelector.jsx`

- [ ] **Step 1: Read the current file**

Run: `cat /Users/dashdub/Documents/SaaS/restrobomb.nosync/client/src/components/owner/PrinterModeSelector.jsx`

Confirm the file uses `window.prompt(...)` for token display (around line 44) and has the hardcoded `/downloads/print-agent-setup.exe` link (around line 95) — these are the things we're removing.

- [ ] **Step 2: Replace the file contents**

Replace the entire contents of `client/src/components/owner/PrinterModeSelector.jsx` with:

```jsx
import { useState } from 'react';
import axios from '../../api/axiosInstance.js';
import PairedDevicesList from './PairedDevicesList.jsx';
import PairNewDeviceModal from './PairNewDeviceModal.jsx';

const MODE_DESCRIPTIONS = {
  agent: 'A small app (Windows EXE or Android APK) installed on your counter device prints silently. Recommended.',
  bluetooth: 'Browser-side Web Bluetooth — manual click to print on this device. Works in Chrome/Edge desktop and Android Chrome.',
  browser_print: 'System print dialog — works with any printer your device knows. You confirm each print.',
  none: 'No printer configured.',
};

const LEGACY_VALUES = new Set(['lan', 'usb', 'local', 'network', 'browser']);

export default function PrinterModeSelector({ restaurant, onSettingsSaved }) {
  const initialMode = restaurant?.settings?.printerType || 'none';
  const [mode, setMode] = useState(initialMode);
  const [busy, setBusy] = useState(false);
  const [pairOpen, setPairOpen] = useState(false);
  const [listRefreshKey, setListRefreshKey] = useState(0);
  const isLegacy = LEGACY_VALUES.has(mode);

  async function saveMode(next) {
    setBusy(true);
    try {
      await axios.patch('/restaurants/me/settings', { printerType: next });
      setMode(next);
      onSettingsSaved?.();
    } catch (err) {
      alert('Failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <h3 className="font-semibold text-gray-900">Printer mode</h3>

      {isLegacy && (
        <div className="bg-amber-50 border border-amber-200 rounded p-3 text-sm">
          Your printer mode is on the legacy value <code className="bg-amber-100 px-1 rounded">{mode}</code>.
          Switch to <strong>Agent</strong> below to use the new pairing flow.
        </div>
      )}

      <div className="space-y-2">
        {['agent', 'bluetooth', 'browser_print', 'none'].map((m) => (
          <label key={m} className="flex items-start gap-2 cursor-pointer">
            <input
              type="radio"
              name="printerType"
              value={m}
              checked={mode === m}
              onChange={() => saveMode(m)}
              disabled={busy}
              className="mt-1"
            />
            <span>
              <span className="font-medium">
                {m === 'agent' ? 'Agent (recommended)'
                  : m === 'bluetooth' ? 'Web Bluetooth (manual)'
                  : m === 'browser_print' ? 'Browser print (manual)'
                  : 'None'}
              </span>
              <span className="block text-xs text-gray-600">{MODE_DESCRIPTIONS[m]}</span>
            </span>
          </label>
        ))}
      </div>

      {mode === 'agent' && (
        <div className="border rounded p-4 mt-4 bg-gray-50">
          <PairedDevicesList
            key={listRefreshKey}
            onPairClick={() => setPairOpen(true)}
          />
          <div className="mt-4 pt-3 border-t border-gray-200">
            <p className="text-xs text-gray-600 mb-2">Don't have the app yet?</p>
            <div className="flex flex-wrap gap-2 text-sm">
              <a
                href={`${import.meta.env.VITE_API_BASE_URL || ''}/print-agent/version`}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 bg-gray-200 rounded hover:bg-gray-300"
              >
                Get installer URLs
              </a>
            </div>
            <p className="text-xs text-gray-500 mt-2">
              The version endpoint returns direct download links for Windows + Android.
              Android app status: under development (use Windows EXE in the meantime).
            </p>
          </div>
        </div>
      )}

      {mode === 'bluetooth' && (
        <p className="text-sm text-gray-600">
          Use the existing "Print KOT" / "Print bill" buttons on order rows. The browser will pair
          with your BT printer on first click.
        </p>
      )}

      {mode === 'browser_print' && (
        <p className="text-sm text-gray-600">
          When you click a print button, your system print dialog opens. Choose your printer and confirm.
        </p>
      )}

      <PairNewDeviceModal
        open={pairOpen}
        onClose={() => setPairOpen(false)}
        onPaired={() => setListRefreshKey((k) => k + 1)}
      />
    </div>
  );
}
```

Key changes from the prior file:
- `window.prompt(token)` removed entirely (no more lost tokens on mobile Safari)
- The token-regen button removed (pairing via modal replaces it)
- Legacy enum warning banner added
- Paired-devices list + pair-modal embedded under Agent mode
- EXE download link now points at `/print-agent/version` JSON (operator clicks through to the CDN URL); we don't hardcode `/downloads/print-agent-setup.exe`
- Imports `qrcode.react`-using PairNewDeviceModal indirectly

- [ ] **Step 3: Build check**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && npm run build 2>&1 | tail -10`
Expected: build succeeds.

- [ ] **Step 4: Manual smoke**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && npm run dev
```

Open the dashboard in Chrome at `http://localhost:5173/owner/settings` (or wherever Settings → Printer & Agent lives). Verify:
1. Mode picker shows 4 radios (Agent, Web Bluetooth, Browser print, None).
2. Selecting "Agent" reveals the Paired devices section with "Pair new device" button.
3. Clicking "Pair new device" opens the modal with a QR + 6-char code + countdown.
4. (Optional, if you have a paired agent already) — close modal, verify the list shows it with status.

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/PrinterModeSelector.jsx
git commit -m "$(cat <<'EOF'
feat(client): PrinterModeSelector — paired devices list + pair modal

Replaces the previous token-paste flow (window.prompt) with the
multi-device pairing UI:
- Legacy enum warning banner when printerType is still 'lan/usb/...'
- Under Agent mode: embedded PairedDevicesList + Pair-new-device modal
- EXE download link replaced with /print-agent/version JSON link

window.prompt-based token display is gone — mobile Safari users can
now pair successfully via the QR modal.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: `AgentStatusPill` — aggregate status

**Files:**
- Modify: `client/src/components/owner/AgentStatusPill.jsx`

- [ ] **Step 1: Replace the file contents**

Replace `client/src/components/owner/AgentStatusPill.jsx` with:

```jsx
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { getAgentStatus } from '../../api/printAgent.js';

const LEGACY_VALUES = new Set(['lan', 'usb', 'local', 'network', 'browser']);

export default function AgentStatusPill({ printerType }) {
  const [status, setStatus] = useState(null);
  const isAgentMode = printerType === 'agent';
  const isLegacy = LEGACY_VALUES.has(printerType);

  useEffect(() => {
    if (!isAgentMode) return;
    let timer;
    let cancelled = false;
    const poll = async () => {
      try {
        const data = await getAgentStatus();
        if (!cancelled) setStatus(data);
      } catch {
        if (!cancelled) setStatus({ agents: [], anyConnected: false, totalAgents: 0 });
      }
      if (!cancelled) timer = setTimeout(poll, 30_000);
    };
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isAgentMode]);

  if (isLegacy) {
    return (
      <Link
        to="/settings"
        className="flex items-center gap-1 text-xs text-amber-700 hover:underline"
        title="Printer mode is on a legacy value — click to migrate"
      >
        <span>⚠️</span>
        <span>Legacy printer mode — click to fix</span>
      </Link>
    );
  }

  if (!isAgentMode) return null;
  if (!status) return null;

  const { agents, anyConnected, totalAgents } = status;
  let icon, text, color;

  if (totalAgents === 0) {
    icon = '❌';
    text = 'No paired devices';
    color = 'text-red-700';
  } else if (anyConnected) {
    const offlineCount = agents.filter((a) => !a.connected).length;
    if (offlineCount === 0) {
      icon = '✅';
      text = totalAgents === 1 ? 'Agent connected' : `${totalAgents} agents connected`;
      color = 'text-green-700';
    } else {
      icon = '⚠️';
      const connectedCount = totalAgents - offlineCount;
      text = `${connectedCount} of ${totalAgents} agents connected`;
      color = 'text-amber-700';
    }
  } else {
    icon = '⚠️';
    text = totalAgents === 1 ? 'Agent offline' : `All ${totalAgents} agents offline`;
    color = 'text-amber-700';
  }

  return (
    <Link
      to="/settings"
      className={`flex items-center gap-1 text-xs ${color} hover:underline`}
      title="Print agent status — click to manage"
    >
      <span>{icon}</span>
      <span>{text}</span>
    </Link>
  );
}
```

- [ ] **Step 2: Build check**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && npm run build 2>&1 | tail -10`
Expected: build succeeds.

- [ ] **Step 3: Manual smoke**

Open the dashboard. Verify the top-bar pill shows the correct status based on your restaurant's `printerType` and paired devices:
- If `printerType === 'agent'` and at least one agent connected → ✅ green pill.
- If `printerType === 'agent'` and no agents paired → ❌ red pill.
- If `printerType === 'agent'` and some offline → ⚠️ amber with "N of M connected".
- If `printerType === 'lan'` (legacy) → ⚠️ amber "Legacy printer mode — click to fix".

- [ ] **Step 4: Commit**

```bash
git add client/src/components/owner/AgentStatusPill.jsx
git commit -m "$(cat <<'EOF'
feat(client): AgentStatusPill — aggregate multi-agent status + legacy warning

Pill now reflects the new aggregate response from
GET /me/print-agent/status: { agents[], anyConnected, totalAgents }.

States:
- ✅ N agents connected (all paired devices online)
- ⚠️ N of M agents connected (some offline)
- ⚠️ All N agents offline
- ❌ No paired devices (printerType=agent but printAgents[] empty)
- ⚠️ Legacy printer mode (printerType is still lan/usb/...)

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 3 — Fix the audit-flagged components

### Task 8: Fix `billPrinterReady` predicate (pure function)

**Files:**
- Modify: `client/src/utils/billPrinterReady.js`

- [ ] **Step 1: Replace file contents**

Replace `client/src/utils/billPrinterReady.js` with:

```js
/**
 * True when Settings allow either silent (agent) or click-to-print
 * (bluetooth, browser_print) session-bill printing for this dashboard
 * session. Returns false only when explicitly disabled or on a stale
 * legacy enum value that hasn't been migrated yet.
 */
export function isSessionBillPrinterReady(settings) {
  const type = settings?.printerType;
  if (!type || type === 'none') return false;
  if (type === 'agent') return true;
  if (type === 'bluetooth') return true;
  if (type === 'browser_print') return true;
  // Legacy values (lan/usb/local/network/browser) — treat as not-ready
  // until the merchant migrates to one of the new modes.
  return false;
}
```

- [ ] **Step 2: Verify callers still work**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && grep -rn "isSessionBillPrinterReady\|billPrinterReady" src/ | head`
Expected: callers receive a boolean as before. The semantic change is that `'agent'`/`'bluetooth'`/`'browser_print'` now return `true` (they were all returning `false` before).

- [ ] **Step 3: Build check**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && npm run build 2>&1 | tail -10`
Expected: build succeeds.

- [ ] **Step 4: Commit**

```bash
git add client/src/utils/billPrinterReady.js
git commit -m "$(cat <<'EOF'
fix(client): billPrinterReady — recognize new printerType enum

Predicate previously returned true only for the legacy 'lan', 'usb',
'local', 'network', 'browser' values. After the printerType migration,
restaurants on 'agent', 'bluetooth', or 'browser_print' were silently
returning false — hiding the "Print bill" button on TableMap and
BillManagementModal for ALL migrated restaurants.

Closes audit issue 4.5.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 9: Fix `KotReprintMenu` branching

**Files:**
- Modify: `client/src/components/owner/KotReprintMenu.jsx`

- [ ] **Step 1: Replace file contents**

Replace `client/src/components/owner/KotReprintMenu.jsx` with:

```jsx
import { useState } from 'react';
import { dispatchPrint } from '../../services/printDispatcher.js';

/**
 * Reprint KOT for an order. Delegates to printDispatcher which handles
 * agent-queue / Web Bluetooth / system dialog fallbacks based on
 * settings.printerType + live agent connectivity.
 *
 * Props:
 *   - order: { _id, restaurantId, orderNumber?, kotPrints? }
 *   - restaurant: lean restaurant (needs settings.printerType + _id)
 *   - onSuccess?: (msg) => void
 *   - onError?: (msg) => void
 */
export default function KotReprintMenu({ order, restaurant, onSuccess, onError }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const prints = Array.isArray(order?.kotPrints) ? order.kotPrints : [];
  const printerType = restaurant?.settings?.printerType;

  // Hide entirely if no printer is configured.
  if (!printerType || printerType === 'none') return null;

  async function reprint(sequence) {
    setBusy(true);
    try {
      // The server-side KOT reprint endpoint accepts `kotSequence` for
      // selecting an older slip. The Web Bluetooth fallback (raw-bytes
      // endpoint) always returns the latest. For 'agent' + no-agent
      // case, dispatchPrint falls through to Web Bluetooth automatically.
      // We pass sequence via a special kot-with-sequence flow when the
      // agent path is active; for browser fallbacks, sequence is ignored.
      if (typeof sequence === 'number' && printerType === 'agent') {
        // Custom server-side call to honor sequence (printDispatcher
        // doesn't pass kotSequence through; do it directly).
        const axios = (await import('../../api/axiosInstance.js')).default;
        await axios.post(`/restaurants/${restaurant._id}/orders/print`, {
          orderId: order._id,
          type: 'kot',
          kotSequence: sequence,
        });
        onSuccess?.('KOT reprint sent to printer');
      } else {
        const result = await dispatchPrint({
          restaurant,
          order,
          type: 'kot',
          source: 'kot-reprint',
        });
        onSuccess?.(result.message);
      }
    } catch (err) {
      const msg = err.response?.data?.error || err.message || 'KOT reprint failed';
      onError?.(msg);
    } finally {
      setBusy(false);
      setOpen(false);
    }
  }

  const browserFallback = printerType === 'bluetooth' || printerType === 'browser_print';

  return (
    <div className="relative inline-block">
      <button
        type="button"
        disabled={busy}
        onClick={() => setOpen(!open)}
        className="px-3 py-1.5 text-sm bg-white hover:bg-gray-50 rounded border border-gray-300 disabled:opacity-50"
      >
        {busy ? 'Printing…' : 'Print KOT ▾'}
      </button>
      {open && (
        <div className="absolute right-0 mt-1 z-10 w-48 bg-white border border-gray-200 rounded shadow-lg">
          <button
            type="button"
            onClick={() => reprint()}
            className="w-full text-left px-3 py-2 text-sm hover:bg-gray-100"
          >
            Reprint latest
          </button>
          {prints.length > 0 && <div className="border-t border-gray-100" />}
          {prints.map((p) => (
            <button
              key={p.sequence + (p.printedAt || '')}
              type="button"
              onClick={() => reprint(p.sequence)}
              className="w-full text-left px-3 py-2 text-sm hover:bg-gray-100"
              disabled={browserFallback && p.sequence !== prints.at(-1)?.sequence}
              title={
                browserFallback && p.sequence !== prints.at(-1)?.sequence
                  ? 'Browser fallback only supports reprint-latest; install the agent app for older slips'
                  : undefined
              }
            >
              KOT #{p.sequence}{p.isReprint ? ' (reprint)' : p.sequence === 1 ? ' (initial)' : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Update callers to pass `restaurant` prop**

Search for existing `KotReprintMenu` usages and confirm they pass a `restaurant` prop. If not, you'll need to update each caller.

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && grep -rn "KotReprintMenu" src/ | head`

For each caller that currently passes `printerType={'lan'}` (or similar), change to pass the full `restaurant` object:

Example fix (for `OrdersPage.jsx`):
```jsx
// Before
<KotReprintMenu order={order} printerType={restaurant?.settings?.printerType} ... />
// After
<KotReprintMenu order={order} restaurant={restaurant} ... />
```

Update each caller. The full list to grep + fix is enumerated in Task 10–13 (TablesPage, OrdersPage, TableMapPage, BillManagementModal).

- [ ] **Step 3: Build check**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && npm run build 2>&1 | tail -10`
Expected: build succeeds. If any caller still passes the wrong prop shape, the build won't fail (React doesn't typecheck), but the component will hide itself in dev (since `restaurant.settings.printerType` will be undefined).

- [ ] **Step 4: Manual smoke**

Open the dashboard with `printerType === 'agent'` and at least one paired agent connected. Find an order with at least one KOT print in `order.kotPrints`. Click "Print KOT ▾" → "Reprint latest" → verify the slip queues + the agent prints.

Then test the no-agent-connected case: revoke the agent (or disconnect the EXE). Click "Reprint latest" again → should fall back to Web Bluetooth (if browser supports it) or system dialog.

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/KotReprintMenu.jsx
git commit -m "$(cat <<'EOF'
fix(client): KotReprintMenu — branch on new enum + use printDispatcher

Old logic checked printerType === 'browser' (legacy) vs everything-else
which routed to /orders/print. After the enum migration, EVERY new
value (agent, bluetooth, browser_print) fell into the else branch and
the server's /orders/print endpoint returned 400 due to the legacy lan
gate — which the server foundation has since removed, but the client
still routed all reprints through that path.

New logic delegates to printDispatcher (which knows the new enum +
live agent connectivity). KOT-with-sequence special-cases the
agent-mode path to send kotSequence to the server.

Closes audit issue 4.4.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 10: Fix `TablesPage` legacy enum branches

**Files:**
- Modify: `client/src/pages/owner/TablesPage.jsx`

- [ ] **Step 1: Locate the legacy branches**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && grep -n "printerType\|'lan'\|'usb'\|'local'\|'network'\|'browser'" src/pages/owner/TablesPage.jsx`

Expected lines (per audit): 332, 346, 652, 669. These will likely be `if (printerType === 'lan')` or similar legacy checks gating print buttons or routing logic.

- [ ] **Step 2: Replace the branches**

For each occurrence, replace the legacy gate with one of these patterns:

- If the branch was deciding whether to SHOW a print button: replace `printerType === 'lan'` with `printerType && printerType !== 'none'`.
- If the branch was choosing the print PATH (server vs Web Bluetooth): replace with a call to `dispatchPrint` from `client/src/services/printDispatcher.js`.
- If `KotReprintMenu` is rendered with `printerType={...}` prop: change to `restaurant={restaurant}` (matches Task 9).

Read each line in context before patching — don't blindly find-and-replace. The audit doc has the file:line for each.

After your patches, re-run:
Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && grep -nE "'lan'|'usb'|'local'|'network'\\b" src/pages/owner/TablesPage.jsx`
Expected: zero matches.

- [ ] **Step 3: Build check**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && npm run build 2>&1 | tail -10`
Expected: build succeeds.

- [ ] **Step 4: Manual smoke**

Open the dashboard's Tables page (`/owner/tables`). On a restaurant with `printerType: 'agent'`:
1. Verify table actions that involve printing (e.g., "Print bill", "Mark bill done") work.
2. Print buttons that were hidden under legacy enum should now appear.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/TablesPage.jsx
git commit -m "$(cat <<'EOF'
fix(client): TablesPage — replace legacy printerType enum branches

Audit issue 6.4: four spots in TablesPage gated on the legacy enum
('lan'/'usb'/'local'/'network'/'browser'). After the migration, these
branches never matched, hiding or breaking print actions for every
restaurant on the new enum.

Replaced with new-enum branches or with dispatchPrint() calls.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 11: Fix `OrdersPage` legacy enum branches

**Files:**
- Modify: `client/src/pages/owner/OrdersPage.jsx`

Same pattern as Task 10. Audit reference: lines 258–266.

- [ ] **Step 1: Locate**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && grep -nE "'lan'|'usb'|'local'|'network'\\b" src/pages/owner/OrdersPage.jsx`

- [ ] **Step 2: Replace branches** (same patterns as Task 10).

- [ ] **Step 3: Build check**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && npm run build 2>&1 | tail -10`

- [ ] **Step 4: Manual smoke**

Open `/owner/orders`. On a row with `printerType: 'agent'`:
1. "Print bill" and "Print KOT" actions on each row should work.
2. KOT reprint dropdown (KotReprintMenu) should show + work correctly.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/OrdersPage.jsx
git commit -m "$(cat <<'EOF'
fix(client): OrdersPage — replace legacy printerType enum branches

Audit issue 6.4: lines 258-266 of OrdersPage gated print actions on
the legacy enum. Replaced with the new enum and/or dispatchPrint()
delegation.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 12: Fix `TableMapPage` legacy enum branches

**Files:**
- Modify: `client/src/pages/owner/TableMapPage.jsx`

Same pattern. Audit reference: lines 443, 458.

- [ ] **Step 1: Locate**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && grep -nE "'lan'|'usb'|'local'|'network'\\b" src/pages/owner/TableMapPage.jsx`

- [ ] **Step 2: Replace branches**.

- [ ] **Step 3: Build check.**

- [ ] **Step 4: Manual smoke**

Open `/owner/table-map`. Verify print actions on each table cell work correctly under `printerType: 'agent'`.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/TableMapPage.jsx
git commit -m "$(cat <<'EOF'
fix(client): TableMapPage — replace legacy printerType enum branches

Audit issue 6.4: lines 443, 458 gated print actions on legacy enum.
Replaced with the new enum / dispatchPrint().

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 13: Fix `BillManagementModal` legacy enum branches

**Files:**
- Modify: `client/src/components/owner/BillManagementModal.jsx`

Same pattern. Audit reference: lines 726, 742.

- [ ] **Step 1: Locate**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && grep -nE "'lan'|'usb'|'local'|'network'\\b" src/components/owner/BillManagementModal.jsx`

- [ ] **Step 2: Replace branches**.

- [ ] **Step 3: Build check.**

- [ ] **Step 4: Manual smoke**

Open a table that has an active session → click "Manage bill" → verify the bill modal's print buttons (Print bill, Email invoice, etc.) work under `printerType: 'agent'`.

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/BillManagementModal.jsx
git commit -m "$(cat <<'EOF'
fix(client): BillManagementModal — replace legacy printerType enum branches

Audit issue 6.4: lines 726, 742 gated bill-print actions on legacy
enum. Replaced with the new enum / dispatchPrint().

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 14: Fix `OnboardingWizard` printer step

**Files:**
- Modify: `client/src/pages/owner/OnboardingWizard.jsx`

The audit (issue 6.4) flagged lines 268–270 and 825–858. The new design replaces the 4-radio printerType picker with a single "Pair now" button that opens the pair modal.

- [ ] **Step 1: Locate the printer step**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && grep -n "printerType\|'lan'\|'usb'\|'local'\|'network'\|'browser'" src/pages/owner/OnboardingWizard.jsx | head -20`

Read the surrounding context (use `Read` on the lines flagged).

- [ ] **Step 2: Replace the printer step UI**

Replace the printer-step block with a simplified one. Conceptually it should look like:

```jsx
import PairNewDeviceModal from '../../components/owner/PairNewDeviceModal.jsx';

// inside the wizard step:
const [pairOpen, setPairOpen] = useState(false);

// In the printer step section:
<section>
  <h3 className="text-lg font-semibold mb-3">Set up printing</h3>
  <p className="text-sm text-gray-600 mb-4">
    Pair a printer device now (Windows EXE or Android app) and your KOTs and bills will print silently as orders come in. You can pair more devices later from Settings.
  </p>
  <div className="flex gap-2">
    <button
      type="button"
      onClick={() => {
        // Set printerType to 'agent' if not already
        if (restaurant?.settings?.printerType !== 'agent') {
          axios.patch('/restaurants/me/settings', { printerType: 'agent' }).then(refetch);
        }
        setPairOpen(true);
      }}
      className="px-4 py-2 bg-orange-500 text-white rounded hover:bg-orange-600"
    >
      Pair a printer device
    </button>
    <button
      type="button"
      onClick={() => goNext()}
      className="px-4 py-2 bg-gray-100 rounded hover:bg-gray-200"
    >
      Skip — set up later
    </button>
  </div>
  <PairNewDeviceModal
    open={pairOpen}
    onClose={() => setPairOpen(false)}
    onPaired={() => {
      setPairOpen(false);
      goNext();
    }}
  />
</section>
```

(The exact integration depends on the wizard's existing patterns — read the file before patching. The pre-existing structure may already call `axios.patch('/restaurants/me/settings', ...)` for other fields; reuse that pattern.)

- [ ] **Step 3: Confirm legacy enum branches gone**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && grep -nE "'lan'|'usb'|'local'|'network'\\b" src/pages/owner/OnboardingWizard.jsx`
Expected: zero matches.

- [ ] **Step 4: Build check.**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && npm run build 2>&1 | tail -10`

- [ ] **Step 5: Manual smoke**

Walk through onboarding as a new restaurant (or reset via dev tools). At the printer step:
1. "Pair a printer device" opens the modal.
2. After successful pair, wizard auto-advances.
3. "Skip" also advances without forcing setup.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/OnboardingWizard.jsx
git commit -m "$(cat <<'EOF'
fix(client): OnboardingWizard printer step — one-click pair

Replaces the 4-radio printerType picker with two buttons: "Pair a
printer device" (opens PairNewDeviceModal with printerType
auto-set to 'agent') and "Skip — set up later". Removes the legacy
enum branches (lines 268-270, 825-858 per audit issue 6.4) that
were unreachable post-migration anyway.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 4 — Wire up + CLAUDE.md

### Task 15: Update CLAUDE.md

**Files:**
- Modify: `CLAUDE.md` — print-agent section

- [ ] **Step 1: Locate the existing print-agent section**

Run: `grep -n "Print agent unification\|Multi-device pairing" /Users/dashdub/Documents/SaaS/restrobomb.nosync/CLAUDE.md`

- [ ] **Step 2: Append a new bullet documenting the dashboard work**

Just after the existing "Multi-device pairing + Phase 2 server foundation" bullet, add:

```markdown
- **Dashboard pairing UI (2026-05-21):** Replaces the previous window.prompt(token) flow.
  - **Components:** `PairNewDeviceModal` (QR via `qrcode.react` + 6-char code + countdown + status polling), `PairedDevicesList` (per-device status pills + revoke buttons), revamped `PrinterModeSelector` (legacy-enum warning banner + paired-devices list embedded under Agent mode), aggregate `AgentStatusPill` showing "N agents connected" / "M of N offline" / "Legacy printer mode — click to fix".
  - **`printDispatcher` service:** single entry point for manual "Print X" clicks. Decides between agent-queue (POST to server), Web Bluetooth (one-shot), or `window.print()` based on `printerType` + live agent connectivity. Never leaves the operator stuck — every click results in either a silent queue, a one-click pair-and-print, or a system dialog.
  - **API helpers:** `client/src/api/printAgent.js` wraps the three pairing endpoints (`startPairing`, `getAgentStatus`, `revokeAgent`).
  - **Fixed audit issues:** 4.4 (`KotReprintMenu` branching), 4.5 (`billPrinterReady` predicate), 6.1 (`PrinterModeSelector` legacy-enum handling), 6.2 (`window.prompt` token leak on mobile Safari), 6.3 (hardcoded EXE download URL — now routes through `/print-agent/version`), 6.4 (six components with stale legacy-enum branches), 6.5 (aggregate status pill).
  - **Onboarding wizard printer step:** simplified — "Pair a printer device" opens the modal; "Skip" advances without forcing setup.
```

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "$(cat <<'EOF'
docs(claude): dashboard pairing UI — modal + paired devices + dispatcher

Documents the 2026-05-21 dashboard work:
- PairNewDeviceModal (QR + short code)
- PairedDevicesList (status + revoke)
- printDispatcher (manual-print fallback)
- Aggregate AgentStatusPill
- Onboarding wizard one-click pair
- 7 audit-issue fixes (4.4, 4.5, 6.1, 6.2, 6.3, 6.4, 6.5)

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 16: Full dashboard smoke (manual)

**Files:**
- None (verification only)

- [ ] **Step 1: Run the dev server**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/client && npm run dev`

Open Chrome at `http://localhost:5173` and log in to a dev restaurant.

- [ ] **Step 2: Pair-flow smoke**

1. Navigate to Settings → Printer & Agent (or wherever `PrinterModeSelector` is mounted).
2. Select "Agent" mode.
3. Click "Pair new device" — modal opens with QR + 6-char code + 10-min countdown.
4. (If you have a print-agent EXE/APK installed and configured to point at your dev server) — type the code in the EXE setup wizard. The dashboard modal should auto-flip to "Paired successfully" within a few seconds.
5. Close modal. The Paired devices list shows the new agent.
6. Click "Revoke" — confirm — agent disappears from the list. EXE shows "disconnected" in its tray.

If you don't have an EXE handy, you can manually call `POST /api/v1/print-agent/pair/claim` from a terminal with the short code to simulate the agent side.

- [ ] **Step 3: Print-flow smoke**

1. With an agent paired and connected: open OrdersPage, click "Print KOT" or "Print bill" on a row → verify the slip prints silently (toast "Sent to printer").
2. Revoke the agent. Click "Print KOT" again → verify graceful fallback to Web Bluetooth (Chrome on a desktop with a BT printer paired) OR `window.print()` dialog. Toast should say "Agent offline — printed via Web Bluetooth" or "...opened system print dialog".
3. Switch printerType to `'bluetooth'` mode. Click any Print button → Web Bluetooth chooser pops up.
4. Switch printerType to `'browser_print'` mode. Click any Print button → system print dialog opens.

- [ ] **Step 4: Pill behavior smoke**

1. Top bar pill shows correctly: ✅ when agent connected, ❌ when no devices paired, ⚠️ when some offline, ⚠️ "Legacy printer mode" when restaurant is still on `lan`/`usb`/...

- [ ] **Step 5: Onboarding smoke (optional)**

Reset onboarding state (via dev tools or a fresh test restaurant). Walk through the wizard to the printer step — verify "Pair a printer device" opens the modal and "Skip" advances.

No commit needed — this is verification only. If any step fails, fix and commit before continuing.

---

## Self-review (controller's responsibility — do not skip)

**Spec coverage check:**

| Spec section | Plan task | Notes |
|---|---|---|
| §9.1 Settings revamp + paired devices list + revoke | Tasks 4, 6 | ✓ |
| §9.2 Pair-new-device modal (QR + short code + countdown + success) | Task 5 | ✓ |
| §9.3 Audit issue 4.4 (KotReprintMenu branching) | Task 9 | ✓ |
| §9.3 Audit issue 4.5 (billPrinterReady) | Task 8 | ✓ |
| §9.3 Audit issue 6.1 (legacy enum handling) | Task 6, 7 | ✓ (banner in both) |
| §9.3 Audit issue 6.2 (window.prompt) | Task 6 | ✓ (deleted entirely) |
| §9.3 Audit issue 6.3 (EXE download href) | Task 6 | ✓ (replaced with `/print-agent/version` link) |
| §9.3 Audit issue 6.4 (6 client files) | Tasks 9 (KotReprintMenu), 10 (TablesPage), 11 (OrdersPage), 12 (TableMapPage), 13 (BillManagementModal), 14 (OnboardingWizard) | ✓ all 6 |
| §9.3 Audit issue 6.5 (aggregate status pill) | Task 7 | ✓ |
| §9.4 Onboarding wizard printer step | Task 14 | ✓ |
| §9.5 Browser fallback policy | Task 3 (printDispatcher) | ✓ central implementation |
| §9.6 Deletions of PrintRelayKey UI | — | No client UI existed for PrintRelayKey; nothing to delete |

**Placeholder scan:** all tasks include complete code blocks where they specify code. The "replace legacy branches" tasks (10-13) leave the actual patch to the implementer because the lines are scattered and need contextual judgment — but each task includes a clear grep recipe to find them and the patterns to apply. This is acceptable.

**Type consistency:**
- `agentStatus` shape: `{ agents[], anyConnected, totalAgents }` used consistently in Tasks 4, 5, 7.
- `printDispatcher` `dispatchPrint` signature: `{ restaurant, order, bill, type, source }` used in Tasks 3, 9.
- `KotReprintMenu` props: shifted from `printerType` to `restaurant` — Task 9 + Task 10 mention this consistency requirement.

---

**End of plan.**
