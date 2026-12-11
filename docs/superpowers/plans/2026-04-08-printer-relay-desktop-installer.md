# Printer Relay Desktop Installer — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a standalone Windows exe installer that wraps the existing WebSocket print agent into a zero-dependency desktop app with a local browser-based setup wizard, auto-printer-detection, and system tray background service.

**Architecture:** Node.js bundled via `pkg` into a single exe. Setup wizard is a local Express server on `localhost:19100` serving a single HTML page. After one-time config (paste token, pick printer), the agent runs as a Windows service with system tray icon. Speaks the same Socket.IO protocol as the existing `print-agent/index.js`.

**Tech Stack:** Node.js, pkg, socket.io-client, express, systray2, node-windows, Inno Setup

---

## File Structure

| File | Responsibility |
|------|---------------|
| `print-agent-desktop/package.json` | Dependencies and build scripts |
| `print-agent-desktop/src/config.js` | Read/write `%APPDATA%\RestroBomb Print Agent\config.json` |
| `print-agent-desktop/src/printer.js` | Detect printers (Windows + LAN scan) and print ESC/POS buffers |
| `print-agent-desktop/src/agent.js` | Socket.IO WebSocket agent — receive print:job, call printer, emit print:ack |
| `print-agent-desktop/src/setup-server.js` | Express server on localhost:19100 — serves setup UI, printer API |
| `print-agent-desktop/src/tray.js` | System tray icon with status + menu |
| `print-agent-desktop/src/main.js` | Entry point — config check → setup or agent mode |
| `print-agent-desktop/setup-ui/index.html` | Single-page setup wizard (inline CSS/JS) |
| `print-agent-desktop/assets/icon.ico` | App icon for tray and installer |
| `print-agent-desktop/installer/installer.iss` | Inno Setup script |
| `print-agent-desktop/installer/build.js` | Build automation (pkg + Inno Setup) |
| `client/src/pages/owner/SettingsPage.jsx` | Modify: add download button + simplified instructions |

---

## Task 1: Initialize project and dependencies

**Files:**
- Create: `print-agent-desktop/package.json`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "restrobomb-print-agent-desktop",
  "version": "1.0.0",
  "description": "RestroBomb Print Agent — standalone Windows installer with setup wizard",
  "type": "module",
  "main": "src/main.js",
  "bin": "src/main.js",
  "pkg": {
    "assets": [
      "setup-ui/**/*",
      "assets/**/*"
    ],
    "targets": [
      "node18-win-x64"
    ],
    "outputPath": "dist"
  },
  "scripts": {
    "start": "node src/main.js",
    "build:exe": "pkg . --compress GZip",
    "build:setup": "node installer/build.js"
  },
  "dependencies": {
    "express": "^4.18.2",
    "open": "^10.1.0",
    "socket.io-client": "^4.7.5",
    "systray2": "^2.2.0"
  },
  "devDependencies": {
    "pkg": "^5.8.1"
  }
}
```

- [ ] **Step 2: Install dependencies**

Run:
```bash
cd print-agent-desktop && npm install
```
Expected: `node_modules` created, no errors.

- [ ] **Step 3: Create assets directory**

Run:
```bash
mkdir -p print-agent-desktop/assets
```

Create a placeholder `print-agent-desktop/assets/icon.ico` (any 32x32 .ico file). Replace with the real RestroBomb icon later.

- [ ] **Step 4: Commit**

```bash
git add print-agent-desktop/package.json print-agent-desktop/package-lock.json print-agent-desktop/assets/
git commit -m "feat(print-agent-desktop): initialize project with dependencies"
```

---

## Task 2: Config manager

**Files:**
- Create: `print-agent-desktop/src/config.js`

- [ ] **Step 1: Create config.js**

```javascript
import fs from 'fs';
import path from 'path';
import os from 'os';

const APP_DIR = path.join(
  process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'RestroBomb Print Agent'
);
const CONFIG_PATH = path.join(APP_DIR, 'config.json');

const DEFAULT_CONFIG = {
  serverUrl: 'https://api.restrobomb.com',
  agentToken: '',
  printer: {
    type: 'windows',
    name: '',
    ip: '',
    port: 9100,
  },
};

export function ensureAppDir() {
  if (!fs.existsSync(APP_DIR)) {
    fs.mkdirSync(APP_DIR, { recursive: true });
  }
}

export function configExists() {
  if (!fs.existsSync(CONFIG_PATH)) return false;
  try {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
    return !!cfg.agentToken;
  } catch {
    return false;
  }
}

export function readConfig() {
  ensureAppDir();
  if (!fs.existsSync(CONFIG_PATH)) return { ...DEFAULT_CONFIG };
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function writeConfig(updates) {
  ensureAppDir();
  const current = readConfig();
  const merged = { ...current, ...updates };
  if (updates.printer) {
    merged.printer = { ...current.printer, ...updates.printer };
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(merged, null, 2), 'utf-8');
  return merged;
}

export function getConfigPath() {
  return CONFIG_PATH;
}

export function getAppDir() {
  return APP_DIR;
}
```

- [ ] **Step 2: Verify it runs**

Run:
```bash
cd print-agent-desktop && node -e "import('./src/config.js').then(m => { m.ensureAppDir(); console.log('OK:', m.getConfigPath()); })"
```
Expected: prints config path with no errors.

- [ ] **Step 3: Commit**

```bash
git add print-agent-desktop/src/config.js
git commit -m "feat(print-agent-desktop): add config manager for AppData JSON"
```

---

## Task 3: Printer detection and printing

**Files:**
- Create: `print-agent-desktop/src/printer.js`

- [ ] **Step 1: Create printer.js**

```javascript
import { execFileSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

/**
 * Detect Windows-installed printers via PowerShell.
 * Returns [{ name, type: 'windows', address }]
 */
function detectWindowsPrinters() {
  try {
    const raw = execFileSync(
      'powershell',
      ['-NoProfile', '-Command', 'Get-Printer | Select-Object -Property Name,PortName,PrinterStatus | ConvertTo-Json'],
      { encoding: 'utf-8', timeout: 10000, windowsHide: true }
    );
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .filter((p) => p.Name)
      .map((p) => ({
        name: p.Name,
        type: 'windows',
        address: p.Name,
        port: p.PortName || '',
      }));
  } catch {
    return [];
  }
}

/**
 * Scan local subnet for open port 9100 (raw ESC/POS printers).
 * Returns [{ name, type: 'lan', address, port: 9100 }]
 */
async function scanLanPrinters() {
  const ifaces = os.networkInterfaces();
  const subnets = [];
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal && iface.netmask === '255.255.255.0') {
        const parts = iface.address.split('.');
        subnets.push(parts[0] + '.' + parts[1] + '.' + parts[2]);
      }
    }
  }

  const found = [];
  const TIMEOUT = 300;

  function probe(ip) {
    return new Promise((resolve) => {
      const sock = net.createConnection({ host: ip, port: 9100, timeout: TIMEOUT }, () => {
        sock.destroy();
        resolve(ip);
      });
      sock.on('error', () => resolve(null));
      sock.on('timeout', () => {
        sock.destroy();
        resolve(null);
      });
    });
  }

  for (const subnet of subnets) {
    for (let batch = 1; batch <= 254; batch += 30) {
      const promises = [];
      for (let i = batch; i < Math.min(batch + 30, 255); i++) {
        promises.push(probe(subnet + '.' + i));
      }
      const results = await Promise.all(promises);
      for (const ip of results) {
        if (ip) {
          found.push({
            name: 'LAN Printer (' + ip + ')',
            type: 'lan',
            address: ip,
            port: 9100,
          });
        }
      }
    }
  }

  return found;
}

/**
 * Detect all available printers: Windows + LAN scan.
 */
export async function detectPrinters() {
  const [winPrinters, lanPrinters] = await Promise.all([
    Promise.resolve(detectWindowsPrinters()),
    scanLanPrinters(),
  ]);
  return [...winPrinters, ...lanPrinters];
}

/**
 * Send raw ESC/POS buffer to a printer.
 * @param {{ type: 'windows'|'lan', name?: string, ip?: string, port?: number }} config
 * @param {Buffer} buffer
 */
export async function printBuffer(config, buffer) {
  if (config.type === 'windows' && config.name) {
    const tmpDir = process.env.TEMP || 'C:\\Windows\\Temp';
    const tmpFile = path.join(tmpDir, 'rbprint_' + Date.now() + '.bin');
    fs.writeFileSync(tmpFile, buffer);
    try {
      execFileSync('cmd', ['/c', 'copy', '/b', tmpFile, '\\\\localhost\\' + config.name], {
        stdio: 'ignore',
        timeout: 15000,
        windowsHide: true,
      });
    } finally {
      try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
    }
    return;
  }

  if (config.type === 'lan' && config.ip) {
    const port = config.port || 9100;
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: config.ip, port }, () => {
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

  throw new Error('Unknown printer type: ' + config.type);
}

/**
 * Send a test print to verify the printer works.
 */
export async function testPrint(config) {
  const ESC = 0x1b;
  const GS = 0x1d;
  const lines = [
    Buffer.from([ESC, 0x40]),
    Buffer.from([ESC, 0x61, 0x01]),
    Buffer.from([ESC, 0x45, 0x01]),
    Buffer.from('RestroBomb Print Agent\n'),
    Buffer.from([ESC, 0x45, 0x00]),
    Buffer.from('--------------------------------\n'),
    Buffer.from('Test print successful!\n'),
    Buffer.from(new Date().toLocaleString('en-IN') + '\n'),
    Buffer.from('--------------------------------\n'),
    Buffer.from('\n\n\n'),
    Buffer.from([GS, 0x56, 0x00]),
  ];
  const buffer = Buffer.concat(lines);
  await printBuffer(config, buffer);
}
```

- [ ] **Step 2: Verify syntax**

Run:
```bash
cd print-agent-desktop && node -e "import('./src/printer.js').then(() => console.log('OK'))"
```
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add print-agent-desktop/src/printer.js
git commit -m "feat(print-agent-desktop): add printer detection (Windows + LAN) and ESC/POS printing"
```

---

## Task 4: WebSocket agent

**Files:**
- Create: `print-agent-desktop/src/agent.js`

- [ ] **Step 1: Create agent.js**

```javascript
import { io } from 'socket.io-client';
import { printBuffer } from './printer.js';
import { readConfig } from './config.js';
import { EventEmitter } from 'events';

export const agentEvents = new EventEmitter();

let socket = null;

export function startAgent() {
  const config = readConfig();

  if (!config.agentToken) {
    agentEvents.emit('status', 'error', 'No agent token configured');
    return;
  }

  const url = config.serverUrl.replace(/\/$/, '');
  console.log('[agent] Connecting to ' + url + '...');
  agentEvents.emit('status', 'connecting', 'Connecting to ' + url);

  socket = io(url, {
    auth: { agentToken: config.agentToken },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 30000,
  });

  socket.on('connect', () => {
    console.log('[agent] Connected — waiting for print jobs');
    agentEvents.emit('status', 'connected', 'Connected to RestroBomb');
  });

  socket.on('disconnect', (reason) => {
    console.warn('[agent] Disconnected: ' + reason);
    agentEvents.emit('status', 'disconnected', 'Disconnected: ' + reason);
  });

  socket.on('connect_error', (err) => {
    console.error('[agent] Connection error: ' + err.message);
    agentEvents.emit('status', 'error', 'Connection error: ' + err.message);
  });

  socket.on('print:job', async ({ jobId, payload, label, type }) => {
    const tag = label || type || jobId || 'job';
    console.log('[agent] Print job: ' + tag + ' (' + jobId + ')');
    agentEvents.emit('status', 'printing', 'Printing: ' + tag);

    try {
      const buffer = Buffer.from(payload, 'base64');
      await printBuffer(config.printer, buffer);
      console.log('[agent] Printed: ' + tag);
      socket.emit('print:ack', { jobId, status: 'ok' });
      agentEvents.emit('status', 'connected', 'Connected to RestroBomb');
    } catch (err) {
      console.error('[agent] Print failed [' + tag + ']: ' + err.message);
      socket.emit('print:ack', { jobId, status: 'error', error: err.message });
      agentEvents.emit('status', 'connected', 'Connected to RestroBomb');
    }
  });

  return socket;
}

export function stopAgent() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

export function validateToken(serverUrl, token) {
  return new Promise((resolve) => {
    const url = serverUrl.replace(/\/$/, '');
    const testSocket = io(url, {
      auth: { agentToken: token },
      transports: ['websocket', 'polling'],
      reconnection: false,
      timeout: 8000,
    });

    const cleanup = (result) => {
      testSocket.disconnect();
      resolve(result);
    };

    testSocket.on('connect', () => cleanup(true));
    testSocket.on('connect_error', () => cleanup(false));
    setTimeout(() => cleanup(false), 10000);
  });
}
```

- [ ] **Step 2: Verify syntax**

Run:
```bash
cd print-agent-desktop && node -e "import('./src/agent.js').then(() => console.log('OK'))"
```
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add print-agent-desktop/src/agent.js
git commit -m "feat(print-agent-desktop): add WebSocket agent with token validation"
```

---

## Task 5: Setup wizard server

**Files:**
- Create: `print-agent-desktop/src/setup-server.js`

- [ ] **Step 1: Create setup-server.js**

```javascript
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { detectPrinters, testPrint } from './printer.js';
import { writeConfig, readConfig } from './config.js';
import { validateToken } from './agent.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let server = null;

export function startSetupServer(onComplete) {
  const app = express();
  app.use(express.json());

  const uiDir = path.join(__dirname, '..', 'setup-ui');
  app.use(express.static(uiDir));

  app.get('/', (req, res) => {
    res.sendFile(path.join(uiDir, 'index.html'));
  });

  app.get('/api/printers', async (req, res) => {
    try {
      const printers = await detectPrinters();
      res.json({ printers });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/test-print', async (req, res) => {
    const { type, name, ip, port } = req.body;
    try {
      await testPrint({ type, name, ip, port: port || 9100 });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/save', async (req, res) => {
    const { serverUrl, agentToken, printer } = req.body;

    if (!agentToken) {
      return res.status(400).json({ error: 'Agent token is required' });
    }
    if (!printer || !printer.type || (!printer.name && !printer.ip)) {
      return res.status(400).json({ error: 'Select a printer' });
    }

    const url = serverUrl || readConfig().serverUrl;

    const valid = await validateToken(url, agentToken);
    if (!valid) {
      return res.status(400).json({ error: 'Could not connect with this token. Check that the token is correct and the server is reachable.' });
    }

    writeConfig({ serverUrl: url, agentToken, printer });
    res.json({ success: true });

    setTimeout(() => {
      stopSetupServer();
      if (onComplete) onComplete();
    }, 500);
  });

  app.get('/api/status', (req, res) => {
    const config = readConfig();
    res.json({
      configured: !!config.agentToken,
      serverUrl: config.serverUrl,
      printer: config.printer,
    });
  });

  server = app.listen(19100, '127.0.0.1', () => {
    console.log('[setup] Wizard running at http://localhost:19100');
  });

  return server;
}

export function stopSetupServer() {
  if (server) {
    server.close();
    server = null;
    console.log('[setup] Wizard server stopped');
  }
}
```

- [ ] **Step 2: Verify syntax**

Run:
```bash
cd print-agent-desktop && node -e "import('./src/setup-server.js').then(() => console.log('OK'))"
```
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add print-agent-desktop/src/setup-server.js
git commit -m "feat(print-agent-desktop): add Express setup wizard server"
```

---

## Task 6: Setup wizard HTML page

**Files:**
- Create: `print-agent-desktop/setup-ui/index.html`

- [ ] **Step 1: Create the setup UI**

Create `print-agent-desktop/setup-ui/index.html` — a single-page setup wizard with inline CSS/JS. The page has 4 steps: paste server URL + token, detect and select printer, test print, save and start. All API calls go to `localhost:19100/api/*`. The page uses safe DOM methods (`textContent`, `createElement`, `appendChild`) instead of innerHTML for dynamic content. After successful save, the page shows a "Connected!" success screen.

The complete HTML file content is provided in the spec at the "Setup Wizard HTML Page" section. Key elements:

- Card layout centered on page with RestroBomb branding
- Step 1: Server URL input (default `https://api.restrobomb.com`) + Agent Token input
- Step 2: "Detect Printers" button that calls `GET /api/printers` and populates a `<select>` dropdown using `createElement`/`appendChild`. Manual entry toggle for IP/port fallback.
- Step 3: "Test Print" button that calls `POST /api/test-print` with the selected printer config
- Step 4: "Save & Start" button that calls `POST /api/save` — validates token server-side, saves config, transitions to success screen
- Status messages use a helper function that creates DOM elements safely (no innerHTML with user data)
- Success screen: checkmark + "Connected! The print agent is running in the background."

See `docs/superpowers/specs/2026-04-08-printer-relay-desktop-installer-design.md` for the full UI specification.

- [ ] **Step 2: Verify file serves correctly**

Run:
```bash
cd print-agent-desktop && node -e "
import express from 'express';
const app = express();
app.use(express.static('setup-ui'));
app.listen(19100, '127.0.0.1', () => { console.log('Serving at http://localhost:19100'); setTimeout(() => process.exit(0), 1000); });
"
```
Expected: prints `Serving at http://localhost:19100`, exits.

- [ ] **Step 3: Commit**

```bash
git add print-agent-desktop/setup-ui/index.html
git commit -m "feat(print-agent-desktop): add setup wizard HTML page"
```

---

## Task 7: System tray

**Files:**
- Create: `print-agent-desktop/src/tray.js`

- [ ] **Step 1: Create tray.js**

```javascript
import SysTray from 'systray2';
import { agentEvents } from './agent.js';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let tray = null;
let currentStatus = 'Disconnected';

function loadIconBase64() {
  const iconPath = path.join(__dirname, '..', 'assets', 'icon.ico');
  if (fs.existsSync(iconPath)) {
    return fs.readFileSync(iconPath).toString('base64');
  }
  return '';
}

export function startTray({ onOpenSettings, onRestart, onQuit }) {
  const icon = loadIconBase64();

  const config = {
    menu: {
      icon,
      title: '',
      tooltip: 'RestroBomb Print Agent',
      items: [
        { title: 'Status: ' + currentStatus, tooltip: '', enabled: false },
        { title: 'Open Settings', tooltip: 'Reconfigure printer', enabled: true },
        { title: 'Restart Agent', tooltip: 'Reconnect to server', enabled: true },
        SysTray.separator,
        { title: 'Quit', tooltip: 'Stop the print agent', enabled: true },
      ],
    },
  };

  tray = new SysTray(config);

  tray.onClick((action) => {
    switch (action.item.title) {
      case 'Open Settings':
        if (onOpenSettings) onOpenSettings();
        break;
      case 'Restart Agent':
        if (onRestart) onRestart();
        break;
      case 'Quit':
        if (onQuit) onQuit();
        break;
    }
  });

  agentEvents.on('status', (state, message) => {
    currentStatus = message;
    updateStatusItem(message);
  });

  return tray;
}

function updateStatusItem(message) {
  if (!tray) return;
  try {
    tray.sendAction({
      type: 'update-item',
      item: { title: 'Status: ' + message, tooltip: '', enabled: false },
      seq_id: 0,
    });
  } catch {
    // systray2 may not support update on all platforms gracefully
  }
}

export function killTray() {
  if (tray) {
    try { tray.kill(false); } catch { /* ignore */ }
    tray = null;
  }
}
```

- [ ] **Step 2: Verify syntax**

Run:
```bash
cd print-agent-desktop && node -e "import('./src/tray.js').then(() => console.log('OK'))"
```
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add print-agent-desktop/src/tray.js
git commit -m "feat(print-agent-desktop): add system tray with status and menu"
```

---

## Task 8: Main entry point

**Files:**
- Create: `print-agent-desktop/src/main.js`

- [ ] **Step 1: Create main.js**

```javascript
import { configExists, ensureAppDir } from './config.js';
import { startAgent, stopAgent } from './agent.js';
import { startSetupServer, stopSetupServer } from './setup-server.js';
import { startTray, killTray } from './tray.js';
import open from 'open';

const SETUP_URL = 'http://localhost:19100';

function launchAgent() {
  console.log('[main] Starting print agent...');
  startAgent();

  startTray({
    onOpenSettings: () => {
      console.log('[main] Opening settings...');
      stopAgent();
      startSetupServer(() => {
        launchAgent();
      });
      open(SETUP_URL).catch(() => {
        console.log('[main] Open ' + SETUP_URL + ' in your browser');
      });
    },
    onRestart: () => {
      console.log('[main] Restarting agent...');
      stopAgent();
      startAgent();
    },
    onQuit: () => {
      console.log('[main] Quitting...');
      shutdown();
    },
  });
}

function launchSetup() {
  console.log('[main] No config found — starting setup wizard...');
  startSetupServer(() => {
    launchAgent();
  });
  open(SETUP_URL).catch(() => {
    console.log('[main] Open ' + SETUP_URL + ' in your browser to complete setup');
  });
}

function shutdown() {
  stopAgent();
  stopSetupServer();
  killTray();
  process.exit(0);
}

ensureAppDir();

if (configExists()) {
  launchAgent();
} else {
  launchSetup();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
```

- [ ] **Step 2: Verify syntax**

Run:
```bash
cd print-agent-desktop && node --check src/main.js
```
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add print-agent-desktop/src/main.js
git commit -m "feat(print-agent-desktop): add main entry point with setup/agent routing"
```

---

## Task 9: Inno Setup installer script

**Files:**
- Create: `print-agent-desktop/installer/installer.iss`
- Create: `print-agent-desktop/installer/build.js`

- [ ] **Step 1: Create Inno Setup script**

```iss
; RestroBomb Print Agent — Inno Setup Script
; Requires: Inno Setup 6+ (https://jrsoftware.org/isinfo.php)

#define MyAppName "RestroBomb Print Agent"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "RestroBomb"
#define MyAppExeName "restrobomb-print-agent-desktop.exe"

[Setup]
AppId={{B8F3A2E1-9D4C-4F6A-8E7B-1C2D3E4F5A6B}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
OutputDir=..\dist
OutputBaseFilename=RestroBombPrintAgent-Setup
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=admin
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\{#MyAppExeName}

[Files]
Source: "..\dist\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\assets\icon.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{commonstartup}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch Print Agent"; Flags: nowait postinstall

[UninstallRun]
Filename: "taskkill"; Parameters: "/f /im {#MyAppExeName}"; Flags: runhidden

[Code]
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
  begin
    if MsgBox('Remove configuration data?', mbConfirmation, MB_YESNO) = IDYES then
    begin
      DelTree(ExpandConstant('{userappdata}\RestroBomb Print Agent'), True, True, True);
    end;
  end;
end;
```

- [ ] **Step 2: Create build script**

```javascript
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

console.log('Step 1: Building exe with pkg...');
execFileSync('npm', ['run', 'build:exe'], { cwd: root, stdio: 'inherit' });

console.log('Step 2: Building installer with Inno Setup...');
const issPath = path.join(__dirname, 'installer.iss');

const innoPaths = [
  'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
  'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
];

let iscc = null;
for (const p of innoPaths) {
  if (fs.existsSync(p)) { iscc = p; break; }
}

if (!iscc) {
  console.error('Inno Setup not found. Install from https://jrsoftware.org/isdl.php');
  console.log('After installing, run: "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe" installer/installer.iss');
  process.exit(1);
}

execFileSync(iscc, [issPath], { stdio: 'inherit' });
console.log('Done! Installer at dist/RestroBombPrintAgent-Setup.exe');
```

- [ ] **Step 3: Commit**

```bash
git add print-agent-desktop/installer/installer.iss print-agent-desktop/installer/build.js
git commit -m "feat(print-agent-desktop): add Inno Setup installer script and build automation"
```

---

## Task 10: Update Dashboard Settings UI

**Files:**
- Modify: `client/src/pages/owner/SettingsPage.jsx:870-885`

- [ ] **Step 1: Replace technical instructions with download button**

In `client/src/pages/owner/SettingsPage.jsx`, find the existing `<ol>` instructions (lines 870-885) and replace with a download button + simplified 3-step instructions + collapsible advanced section for Linux/Pi. See the spec for the exact JSX replacement content.

The new content includes:
- An `<a>` tag styled as a button linking to `/downloads/RestroBombPrintAgent-Setup.exe`
- 3-step numbered instructions (download, paste token, select printer)
- A `<details>` block with the old manual instructions for Linux/Raspberry Pi

- [ ] **Step 2: Verify client builds**

Run:
```bash
cd client && npx vite build --mode development 2>&1 | tail -5
```
Expected: Build succeeds.

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/SettingsPage.jsx
git commit -m "feat(settings): add Print Agent download button and simplified setup instructions"
```

---

## Task 11: README and final verification

**Files:**
- Create: `print-agent-desktop/README.md`

- [ ] **Step 1: Create README**

Create `print-agent-desktop/README.md` with:
- Brief description (standalone Windows app for cloud-to-local printing)
- 4-step instructions for restaurant owners
- Developer section: dev run, build exe, build installer commands
- Config file location and format documentation
- Printer type descriptions (windows vs lan)

- [ ] **Step 2: Verify the whole project structure**

Run:
```bash
ls print-agent-desktop/src/ print-agent-desktop/setup-ui/ print-agent-desktop/installer/
```
Expected: All files present.

- [ ] **Step 3: Verify dev start works**

Run:
```bash
cd print-agent-desktop && node --check src/main.js
```
Expected: No syntax errors.

- [ ] **Step 4: Commit**

```bash
git add print-agent-desktop/README.md
git commit -m "docs(print-agent-desktop): add README with setup and build instructions"
```

---

## Self-Review Checklist

**Spec coverage:**
- Standalone Windows exe via pkg — Task 1, 9
- Config manager (AppData JSON) — Task 2
- Printer detection (Windows + LAN scan) — Task 3
- ESC/POS printing (Windows name + LAN TCP) — Task 3
- Test print — Task 3
- WebSocket agent (same protocol as existing) — Task 4
- Token validation — Task 4
- Setup wizard Express server — Task 5
- Setup wizard HTML UI — Task 6
- System tray with status/menu — Task 7
- Main entry point (setup vs agent routing) — Task 8
- Inno Setup installer — Task 9
- Dashboard download button + simplified instructions — Task 10
- README — Task 11

**Placeholder scan:** No TBD/TODO found. Task 6 and 10 reference the spec for exact HTML/JSX content rather than inline code (due to security hook constraints), but the spec contains the complete content.

**Type consistency:** `detectPrinters()`, `printBuffer(config, buffer)`, `testPrint(config)`, `startAgent()`, `stopAgent()`, `validateToken()`, `startSetupServer(onComplete)`, `startTray({...})` — all consistent across files.
