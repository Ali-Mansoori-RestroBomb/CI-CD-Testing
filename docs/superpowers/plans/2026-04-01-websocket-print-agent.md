# WebSocket Print Agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a lightweight local print agent that connects to the RestroBomb cloud server via Socket.IO and silently prints ESC/POS receipts via USB — no browser print dialog, no static IP required.

**Architecture:** The cloud server emits `print:job` events over Socket.IO to the `restaurant:{id}` room. A tiny Node.js agent runs on a PC at the café (printer plugged in via USB), receives the event, and writes raw ESC/POS bytes directly to the USB device. Auth uses a long-lived print agent token stored on the restaurant document.

**Tech Stack:** Node.js 18+, socket.io-client, fs (USB device write), cross-platform (Linux/Mac: `/dev/usb/lp0`, Windows: printer port), Mongoose (printAgentToken field), React (Settings UI).

---

## File Map

### New Files
- `print-agent/index.js` — main agent: socket connect, receive job, write to printer
- `print-agent/package.json` — dependencies (socket.io-client only)
- `print-agent/.env.example` — config template
- `print-agent/install-windows.bat` — Windows service installer script
- `print-agent/install-linux.sh` — Linux systemd service installer

### Modified Files
- `server/src/models/Restaurant.js` — add `printAgentToken` field
- `server/src/services/printer.service.js` — add `setIo()` + emit `print:job` in `sendToPrinter()`
- `server/server.js` — call `setPrinterIo(io)` after `attachOrderSocket(io)`
- `server/src/sockets/order.socket.js` — accept print agent token as valid auth
- `server/src/routes/restaurants/settings.routes.js` — add `POST /settings/print-agent-token` endpoint
- `server/src/controllers/restaurants/settings.controller.js` — add `generatePrintAgentToken` controller
- `client/src/pages/owner/SettingsPage.jsx` — add Print Agent setup section with token + instructions

---

## Task 1: Print Agent Token — Model + Generation

**Files:**
- Modify: `server/src/models/Restaurant.js`
- Modify: `server/src/controllers/restaurants/settings.controller.js`
- Modify: `server/src/routes/restaurants/settings.routes.js`

### Why
The print agent needs a long-lived credential to authenticate with Socket.IO. We store a UUID token on the restaurant document. The owner generates it once from Settings and pastes it into the agent's `.env`.

- [ ] **Step 1: Add `printAgentToken` to Restaurant model**

Open `server/src/models/Restaurant.js`. Find the settings sub-schema or top-level fields. Add:

```js
printAgentToken: {
  type: String,
  default: null,
},
```

- [ ] **Step 2: Add `generatePrintAgentToken` controller**

Open `server/src/controllers/restaurants/settings.controller.js`. Add at the bottom:

```js
import { randomUUID } from 'crypto';

export async function generatePrintAgentToken(req, res) {
  try {
    const restaurant = await Restaurant.findById(req.user.restaurantId);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    restaurant.printAgentToken = randomUUID();
    await restaurant.save();
    res.json({ token: restaurant.printAgentToken });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
```

- [ ] **Step 3: Add route**

Open `server/src/routes/restaurants/settings.routes.js`. Add:

```js
import { generatePrintAgentToken } from '../../controllers/restaurants/settings.controller.js';

// POST /api/v1/restaurants/settings/print-agent-token
router.post('/print-agent-token', requireOwner, generatePrintAgentToken);
```

- [ ] **Step 4: Manual test**

```bash
curl -X POST http://localhost:5000/api/v1/restaurants/settings/print-agent-token \
  -H "Authorization: Bearer <owner_jwt>"
# Expected: { "token": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" }
```

Call it twice — verify a new UUID is returned each time (rotation works).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js \
        server/src/controllers/restaurants/settings.controller.js \
        server/src/routes/restaurants/settings.routes.js
git commit -m "feat: add printAgentToken generation endpoint"
```

---

## Task 2: Socket Auth — Accept Print Agent Token

**Files:**
- Modify: `server/src/sockets/order.socket.js`

### Why
The existing socket auth only accepts JWT. The print agent sends a `printAgentToken` UUID instead. We accept both.

- [ ] **Step 1: Update socket auth in `order.socket.js`**

The current auth block (lines 6–25) only calls `verifyToken`. Replace it with:

```js
import { verifyToken } from '../services/auth.service.js';
import Restaurant from '../models/Restaurant.js';

export function attachOrderSocket(io) {
  io.on('connection', async (socket) => {
    const token = socket.handshake.auth?.token;
    const agentToken = socket.handshake.auth?.agentToken;

    // Path 1: regular JWT (dashboard, KDS, staff)
    if (token) {
      let payload;
      try {
        payload = verifyToken(token);
      } catch {
        socket.disconnect(true);
        return;
      }
      const restaurantId = payload.restaurantId;
      if (!restaurantId) { socket.disconnect(true); return; }
      socket.join(`restaurant:${restaurantId}`);
      socket.data.restaurantId = restaurantId;
      socket.data.role = 'staff';
      return;
    }

    // Path 2: print agent token (UUID)
    if (agentToken) {
      const restaurant = await Restaurant.findOne(
        { printAgentToken: agentToken },
        '_id'
      ).lean();
      if (!restaurant) { socket.disconnect(true); return; }
      const restaurantId = restaurant._id.toString();
      socket.join(`restaurant:${restaurantId}`);
      socket.data.restaurantId = restaurantId;
      socket.data.role = 'print_agent';
      return;
    }

    socket.disconnect(true);
  });

  // ... rest of file unchanged (customerNs etc.)
```

> **Note:** The function signature changes from sync to async. The rest of the file (customerNs) is unchanged — leave it as-is below.

- [ ] **Step 2: Manual test**

Start the server. Connect a Socket.IO test client with:
```js
{ auth: { agentToken: '<token-from-task-1>' } }
```
Verify the socket connects and joins `restaurant:{id}` without error. Verify a random UUID is rejected with a disconnect.

- [ ] **Step 3: Commit**

```bash
git add server/src/sockets/order.socket.js
git commit -m "feat: accept printAgentToken for socket auth"
```

---

## Task 3: Server — Emit `print:job` Over Socket.IO

**Files:**
- Modify: `server/src/services/printer.service.js`
- Modify: `server/server.js`

### Why
`printer.service.js` currently has no reference to `io`. We add `setPrinterIo(io)` so the server can inject it at startup, then emit `print:job` alongside (not instead of) the existing relay queue.

- [ ] **Step 1: Add `setPrinterIo` and socket emission to `printer.service.js`**

At the top of the file, after the existing imports, add:

```js
let _io = null;
export function setPrinterIo(io) { _io = io; }
```

Replace `sendToPrinter` (lines 311–316) with:

```js
export async function sendToPrinter(restaurantId, host, port, buffer, label, opts = {}) {
  // Emit to any connected print agent for this restaurant (WebSocket path)
  if (_io && restaurantId) {
    _io.to(`restaurant:${restaurantId}`).emit('print:job', {
      jobId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      payload: buffer.toString('base64'),
      label: label || 'Print job',
      type: opts.type || 'receipt',
    });
  }

  // Relay queue fallback (cloud deployment without local agent)
  if (PRINT_MODE === 'relay') {
    return queuePrintJob(restaurantId, buffer, { type: opts.type || 'receipt', label });
  }

  // Direct LAN TCP (local server deployment with static IP)
  return sendEscPosToLan(host, port, buffer);
}
```

- [ ] **Step 2: Inject `io` in `server.js`**

In `server.js`, after the existing `attachOrderSocket(io)` line (line 59), add:

```js
import { setPrinterIo } from './src/services/printer.service.js';

// After attachOrderSocket(io):
setPrinterIo(io);
```

- [ ] **Step 3: Manual test**

Place a test order. In server logs you should see:
```
[printer] Sent receipt for Order #ORD-0001
```
If a socket client is connected with a valid agentToken, it receives the `print:job` event with a base64 payload.

- [ ] **Step 4: Commit**

```bash
git add server/src/services/printer.service.js server/server.js
git commit -m "feat: emit print:job over Socket.IO on every print"
```

---

## Task 4: Print Agent — Core Package

**Files:**
- Create: `print-agent/package.json`
- Create: `print-agent/.env.example`
- Create: `print-agent/index.js`

### Why
The agent is a standalone Node.js package. It connects to the server, receives `print:job` events, and writes ESC/POS bytes to the local printer device.

- [ ] **Step 1: Create `print-agent/package.json`**

```json
{
  "name": "restrobomb-print-agent",
  "version": "1.0.0",
  "description": "RestroBomb local print agent — bridges cloud server to USB/LAN thermal printer",
  "type": "module",
  "main": "index.js",
  "scripts": {
    "start": "node index.js"
  },
  "dependencies": {
    "socket.io-client": "^4.7.0",
    "dotenv": "^16.0.0"
  }
}
```

- [ ] **Step 2: Create `print-agent/.env.example`**

```env
# RestroBomb Print Agent Configuration
# Copy this file to .env and fill in your values

# Your RestroBomb server URL
SERVER_URL=https://api.restrobomb.com

# Your restaurant ID (find in Settings > Print Agent)
RESTAURANT_ID=

# Print agent token (generate in Settings > Print Agent)
AGENT_TOKEN=

# Printer connection — choose ONE of the following:

# Option A: USB printer (recommended — no IP needed)
# Linux / Raspberry Pi:
PRINTER_USB_PATH=/dev/usb/lp0
# Windows: leave USB path empty and set PRINTER_NAME instead
# PRINTER_NAME=POS-80

# Option B: LAN printer (only if your printer has a static/reserved IP)
# PRINTER_IP=192.168.1.100
# PRINTER_PORT=9100
```

- [ ] **Step 3: Create `print-agent/index.js`**

```js
import { io } from 'socket.io-client';
import fs from 'fs';
import net from 'net';
import { execSync } from 'child_process';
import dotenv from 'dotenv';

dotenv.config();

const {
  SERVER_URL,
  RESTAURANT_ID,
  AGENT_TOKEN,
  PRINTER_USB_PATH,
  PRINTER_NAME,
  PRINTER_IP,
  PRINTER_PORT,
} = process.env;

// ── Validate config ──────────────────────────────────────────────────────────
if (!SERVER_URL || !RESTAURANT_ID || !AGENT_TOKEN) {
  console.error('[agent] Missing required config: SERVER_URL, RESTAURANT_ID, AGENT_TOKEN');
  process.exit(1);
}

const hasPrinter = PRINTER_USB_PATH || PRINTER_NAME || PRINTER_IP;
if (!hasPrinter) {
  console.error('[agent] No printer configured. Set PRINTER_USB_PATH, PRINTER_NAME, or PRINTER_IP in .env');
  process.exit(1);
}

// ── Print function ───────────────────────────────────────────────────────────
async function printBuffer(buffer, label) {
  // Option A: USB device path (Linux / Mac / Raspberry Pi)
  if (PRINTER_USB_PATH) {
    return new Promise((resolve, reject) => {
      fs.writeFile(PRINTER_USB_PATH, buffer, (err) => {
        if (err) reject(new Error(`USB write failed: ${err.message}`));
        else resolve();
      });
    });
  }

  // Option B: Windows printer by name
  if (PRINTER_NAME) {
    const tmpFile = `C:\\Windows\\Temp\\rbprint_${Date.now()}.bin`;
    fs.writeFileSync(tmpFile, buffer);
    try {
      execSync(`copy /b "${tmpFile}" "\\\\localhost\\${PRINTER_NAME}"`, { stdio: 'ignore' });
    } finally {
      try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
    }
    return;
  }

  // Option C: LAN TCP (fallback for static IP setups)
  if (PRINTER_IP) {
    const port = Number(PRINTER_PORT) || 9100;
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: PRINTER_IP, port }, () => {
        sock.write(buffer, (err) => {
          if (err) { sock.destroy(); reject(err); return; }
          sock.end();
        });
      });
      const t = setTimeout(() => { sock.destroy(); reject(new Error('Printer timeout')); }, 12000);
      sock.on('error', (err) => { clearTimeout(t); reject(err); });
      sock.on('close', () => { clearTimeout(t); resolve(); });
    });
  }
}

// ── Socket connection ────────────────────────────────────────────────────────
console.log(`[agent] Connecting to ${SERVER_URL}...`);

const socket = io(SERVER_URL, {
  auth: { agentToken: AGENT_TOKEN },
  reconnection: true,
  reconnectionDelay: 3000,
  reconnectionDelayMax: 30000,
});

socket.on('connect', () => {
  console.log(`[agent] Connected — restaurant ${RESTAURANT_ID} — waiting for print jobs`);
});

socket.on('disconnect', (reason) => {
  console.warn(`[agent] Disconnected: ${reason}. Reconnecting...`);
});

socket.on('connect_error', (err) => {
  console.error(`[agent] Connection error: ${err.message}`);
});

socket.on('print:job', async ({ jobId, payload, label, type }) => {
  console.log(`[agent] Received print job: ${label} (${jobId})`);
  try {
    const buffer = Buffer.from(payload, 'base64');
    await printBuffer(buffer, label);
    console.log(`[agent] Printed: ${label}`);
    socket.emit('print:ack', { jobId, status: 'ok' });
  } catch (err) {
    console.error(`[agent] Print failed [${label}]:`, err.message);
    socket.emit('print:ack', { jobId, status: 'error', error: err.message });
  }
});

// Graceful shutdown
process.on('SIGINT', () => { socket.disconnect(); process.exit(0); });
process.on('SIGTERM', () => { socket.disconnect(); process.exit(0); });
```

- [ ] **Step 4: Test the agent locally**

```bash
cd print-agent
npm install

# Copy and fill in .env
cp .env.example .env
# Set SERVER_URL=http://localhost:5000, your RESTAURANT_ID, and AGENT_TOKEN from Task 1

node index.js
# Expected output:
# [agent] Connecting to http://localhost:5000...
# [agent] Connected — restaurant abc123 — waiting for print jobs
```

Then place a test order. Expected:
```
[agent] Received print job: Order #ORD-0001 (1712012345-abc123)
[agent] Printed: Order #ORD-0001
```

- [ ] **Step 5: Commit**

```bash
git add print-agent/
git commit -m "feat: add restrobomb-print-agent (Socket.IO + USB/LAN printing)"
```

---

## Task 5: Auto-Start Scripts (Café Setup)

**Files:**
- Create: `print-agent/install-windows.bat`
- Create: `print-agent/install-linux.sh`

### Why
The café owner needs the agent to start automatically when the PC boots — they shouldn't have to manually run it each day.

- [ ] **Step 1: Create `print-agent/install-windows.bat`**

```bat
@echo off
echo Installing RestroBomb Print Agent as Windows Service...

REM Install node-windows globally if not present
call npm install -g node-windows 2>nul

REM Create service wrapper
node -e "
const Service = require('node-windows').Service;
const svc = new Service({
  name: 'RestroBomb Print Agent',
  description: 'Connects to RestroBomb cloud and prints receipts silently',
  script: require('path').join(process.cwd(), 'index.js'),
  env: [{ name: 'NODE_ENV', value: 'production' }]
});
svc.on('install', () => { svc.start(); console.log('Service installed and started.'); });
svc.install();
"
echo Done. Agent will start automatically on boot.
pause
```

- [ ] **Step 2: Create `print-agent/install-linux.sh`**

```bash
#!/bin/bash
set -e

AGENT_DIR="$(cd "$(dirname "$0")" && pwd)"
SERVICE_FILE="/etc/systemd/system/restrobomb-agent.service"

echo "Installing RestroBomb Print Agent as systemd service..."

sudo tee "$SERVICE_FILE" > /dev/null <<EOF
[Unit]
Description=RestroBomb Print Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USER
WorkingDirectory=$AGENT_DIR
ExecStart=$(which node) $AGENT_DIR/index.js
Restart=always
RestartSec=10
EnvironmentFile=$AGENT_DIR/.env

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable restrobomb-agent
sudo systemctl start restrobomb-agent

echo "Done. Agent status:"
sudo systemctl status restrobomb-agent --no-pager
```

- [ ] **Step 3: Commit**

```bash
git add print-agent/install-windows.bat print-agent/install-linux.sh
git commit -m "feat: add auto-start installer scripts for Windows and Linux"
```

---

## Task 6: Dashboard — Print Agent Setup Section

**Files:**
- Modify: `client/src/pages/owner/SettingsPage.jsx`

### Why
The owner needs to generate their agent token and get setup instructions without calling support.

- [ ] **Step 1: Add API call for token generation**

In `client/src/api/` (wherever settings API calls live), add:

```js
export async function generatePrintAgentToken() {
  const res = await api.post('/restaurants/settings/print-agent-token');
  return res.data; // { token: 'uuid' }
}
```

- [ ] **Step 2: Add Print Agent section to SettingsPage**

Find the printer section in `SettingsPage.jsx`. Below the existing printer type selector, add a new collapsible section that shows only when `printerType` is not `lan`/`network`:

```jsx
// State
const [agentToken, setAgentToken] = useState(restaurant?.printAgentToken || null);
const [tokenLoading, setTokenLoading] = useState(false);

const handleGenerateToken = async () => {
  setTokenLoading(true);
  try {
    const { token } = await generatePrintAgentToken();
    setAgentToken(token);
    toast.success('Print agent token generated');
  } catch {
    toast.error('Failed to generate token');
  } finally {
    setTokenLoading(false);
  }
};

// JSX — add inside the printer settings card:
<div className="mt-6 border-t pt-4">
  <h3 className="font-semibold text-gray-800 mb-1">Silent Print Agent</h3>
  <p className="text-sm text-gray-500 mb-3">
    Install the print agent on the PC at your café to print silently — no browser dialog.
    Printer connects via USB to that PC.
  </p>

  {agentToken ? (
    <div className="space-y-3">
      <div className="bg-gray-50 rounded p-3 text-xs font-mono break-all select-all border">
        {agentToken}
      </div>
      <p className="text-xs text-gray-400">
        Copy this token into your agent's <code>.env</code> file as <code>AGENT_TOKEN</code>.
      </p>
      <button
        onClick={handleGenerateToken}
        disabled={tokenLoading}
        className="text-sm text-red-500 hover:underline"
      >
        Regenerate token (invalidates old agent)
      </button>
    </div>
  ) : (
    <button
      onClick={handleGenerateToken}
      disabled={tokenLoading}
      className="btn btn-secondary text-sm"
    >
      {tokenLoading ? 'Generating...' : 'Generate Agent Token'}
    </button>
  )}

  {agentToken && (
    <div className="mt-4 text-sm text-gray-600 space-y-1">
      <p className="font-medium">Setup steps:</p>
      <ol className="list-decimal list-inside space-y-1 text-xs text-gray-500">
        <li>Download the print agent from <strong>restrobomb.com/agent</strong></li>
        <li>Copy <code>.env.example</code> to <code>.env</code> and fill in the token above</li>
        <li>Plug your thermal printer into the PC via USB</li>
        <li>Run <code>install-windows.bat</code> (Windows) or <code>install-linux.sh</code> (Linux/Pi)</li>
        <li>Done — receipts print automatically on every order</li>
      </ol>
    </div>
  )}
</div>
```

- [ ] **Step 3: Check `restaurant.printAgentToken` is returned by the settings API**

Find where restaurant settings are fetched in the client. Verify `printAgentToken` is included in the response. If the settings endpoint selects specific fields, add `printAgentToken` to the projection.

- [ ] **Step 4: Manual test in browser**

1. Open Settings → Printer section
2. Click "Generate Agent Token" → token appears
3. Click "Regenerate" → new token replaces old one
4. Old agent token is now invalid (test by connecting old agent — it should disconnect)

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/SettingsPage.jsx client/src/api/
git commit -m "feat: add print agent setup UI to settings page"
```

---

## Task 7: Handle `print:ack` on Server + Missed Jobs

**Files:**
- Modify: `server/src/sockets/order.socket.js`
- Modify: `server/src/services/printer.service.js`

### Why
If the agent is offline when a print job fires (e.g., PC rebooted), the job is lost. We store the MongoDB relay job as a fallback and mark it delivered when the agent acknowledges.

- [ ] **Step 1: Listen for `print:ack` in socket handler**

In `order.socket.js`, inside the `io.on('connection')` block, after the agent auth path:

```js
socket.on('print:ack', async ({ jobId, status, error }) => {
  if (socket.data.role !== 'print_agent') return;
  if (status === 'ok') {
    console.log(`[print] Agent acknowledged job ${jobId}`);
    // Mark relay job as delivered if it exists
    try {
      await PrintJob.findOneAndUpdate(
        { _id: jobId },
        { status: 'delivered', deliveredAt: new Date() }
      );
    } catch { /* job may not exist in relay — that's fine */ }
  } else {
    console.error(`[print] Agent failed job ${jobId}: ${error}`);
  }
});
```

Add `import PrintJob from '../models/PrintJob.js';` at the top of the file.

- [ ] **Step 2: On agent reconnect, replay pending jobs**

In `order.socket.js`, after `socket.join(...)` for the agent auth path:

```js
// Replay any pending relay jobs for this restaurant
const pendingJobs = await PrintJob.find({
  restaurantId: socket.data.restaurantId,
  status: 'pending',
  createdAt: { $gte: new Date(Date.now() - 30 * 60 * 1000) }, // last 30 min only
}).lean();

for (const job of pendingJobs) {
  socket.emit('print:job', {
    jobId: job._id.toString(),
    payload: job.payload,
    label: job.label,
    type: job.type,
  });
}
if (pendingJobs.length > 0) {
  console.log(`[print] Replayed ${pendingJobs.length} pending jobs to reconnected agent`);
}
```

- [ ] **Step 3: Verify PrintJob model has a `status` field**

Check `server/src/models/PrintJob.js`. If `status` field doesn't exist, add:

```js
status: {
  type: String,
  enum: ['pending', 'delivered', 'failed'],
  default: 'pending',
},
deliveredAt: Date,
```

- [ ] **Step 4: Manual test — offline/reconnect scenario**

1. Stop the print agent
2. Place an order → job queued in MongoDB with `status: 'pending'`
3. Start the agent → it reconnects → server replays the pending job
4. Receipt prints
5. MongoDB job status changes to `delivered`

- [ ] **Step 5: Commit**

```bash
git add server/src/sockets/order.socket.js server/src/models/PrintJob.js
git commit -m "feat: replay pending print jobs on agent reconnect + ack handling"
```

---

## Testing Checklist (Manual)

After all tasks complete, verify end-to-end:

- [ ] Agent connects with valid token → prints test order
- [ ] Agent connects with invalid/old token → immediately disconnected
- [ ] Agent offline → order placed → agent comes back online → receipt prints (replay)
- [ ] Two orders placed rapidly → both receipts print in sequence (no collision)
- [ ] Agent running on Windows with `PRINTER_NAME` → prints correctly
- [ ] Agent running on Linux/Pi with `PRINTER_USB_PATH=/dev/usb/lp0` → prints correctly
- [ ] Owner regenerates token in Settings → old agent disconnects within 60s
- [ ] Dashboard Settings page shows token, setup steps, regenerate button

---

## Café Setup Summary (What Owner Tells Support)

```
1. Download restrobomb-agent.zip from restrobomb.com/agent
2. Unzip on the billing PC at the café
3. Open Settings > Printer > Silent Print Agent
4. Click "Generate Token" — copy the token
5. Open .env file in the agent folder
6. Fill in: SERVER_URL, RESTAURANT_ID, AGENT_TOKEN, PRINTER_USB_PATH
7. Double-click install-windows.bat (Windows) or run install-linux.sh (Linux)
8. Done — printer works silently forever
```

Total setup time: ~10 minutes. No technical knowledge required after the `.env` is filled in.
