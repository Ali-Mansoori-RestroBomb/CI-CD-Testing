# Printer Relay Desktop Installer — Design Spec

## Problem

The current print agent (`print-agent/index.js`) requires Node.js installed, `npm install`, manual `.env` configuration, and running `install-windows.bat`. This is too technical for non-tech restaurant owners. When the RestroBomb team can't visit a restaurant in person, there's no way to set up the printer relay remotely.

## Goal

A standalone Windows `.exe` installer that any restaurant owner can download, install, and configure without technical knowledge. One-time setup: install → paste token → pick printer → done. Runs silently in the background forever after.

## Scope

- Windows-only standalone installer (covers ~95% of Indian restaurant PCs)
- Wraps existing WebSocket print agent protocol (no backend changes)
- Supports all printer types: USB, LAN (port 9100), Bluetooth/any Windows-installed printer
- Local browser-based setup wizard (one-time)
- System tray background service with auto-start on boot
- Small enhancement to Dashboard Settings UI (download link + simplified instructions)

---

## Architecture

### Technology

- **Runtime:** Node.js bundled via `pkg` into a single `print-agent.exe` (~40-50MB)
- **Setup UI:** Single HTML page served on `localhost:19100`, opens in default browser
- **System tray:** `systray2` or similar lightweight native tray library
- **Installer:** Inno Setup — produces `RestroBombPrintAgent-Setup.exe` (~20-25MB compressed)
- **No new backend changes** — uses existing Socket.IO agent protocol, `printAgentToken`, `print:job`/`print:ack` events

### Setup Flow

1. Owner downloads `RestroBombPrintAgent-Setup.exe` from Dashboard Settings
2. Runs installer → installs to `C:\Program Files\RestroBomb Print Agent\`
3. App launches → opens `http://localhost:19100` in default browser
4. Setup wizard page:
   - "Paste your Agent Token" text field
   - "Detect Printers" button → scans for available printers
   - Dropdown: "Select your printer" (shows detected printers with type labels)
   - "Test Print" button → sends a test receipt
   - "Save & Start" → validates token with server, saves config, closes setup, starts agent
5. App registers as Windows service (auto-starts on boot)
6. System tray icon appears (right-click for status/settings/quit)

### Runtime Flow

1. On boot → Windows service starts `print-agent.exe`
2. Reads config from `%APPDATA%\RestroBomb Print Agent\config.json`
3. Connects to server via Socket.IO with `agentToken`
4. Receives `print:job` events → decodes base64 ESC/POS → prints to configured printer
5. Emits `print:ack` (success/failure) back to server
6. Auto-reconnects with exponential backoff (1s → 2s → 4s → max 30s)
7. System tray shows connection status (green/red/yellow)

---

## File Structure

```
print-agent-desktop/
├── src/
│   ├── main.js              # Entry point: config check → start agent or setup server
│   ├── agent.js              # WebSocket agent (Socket.IO, print:job/print:ack)
│   ├── printer.js            # Printer detection + printing (Windows/LAN)
│   ├── setup-server.js       # Express on localhost:19100 for setup wizard
│   ├── tray.js               # System tray icon + menu
│   └── config.js             # Read/write config from AppData JSON
├── setup-ui/
│   └── index.html            # Single-page setup wizard (inline CSS/JS)
├── assets/
│   └── icon.ico              # Tray + installer icon
├── installer/
│   ├── build.js              # pkg build + Inno Setup compile script
│   └── installer.iss         # Inno Setup script
├── package.json
└── README.md
```

---

## Components

### `config.js` — Config Manager

- Path: `%APPDATA%\RestroBomb Print Agent\config.json`
- On first run: no config → starts setup server
- On subsequent runs: config exists → starts agent directly

```json
{
  "serverUrl": "https://api.restrobomb.com",
  "agentToken": "uuid-from-dashboard",
  "printer": {
    "type": "windows",
    "name": "EPSON TM-T82",
    "ip": null,
    "port": 9100
  }
}
```

- `printer.type`: `"windows"` (print via Windows printer name) or `"lan"` (raw TCP to ip:port)

### `printer.js` — Unified Printer Interface

**`detectPrinters()`** → returns `[{ name, type, address }]`:
- Runs `wmic printer list brief` (or PowerShell `Get-Printer`) → parses all Windows-installed printers (covers USB, Bluetooth, any driver-installed printer)
- Scans local subnet on port 9100 (200ms timeout per IP, /24 scan) → catches raw LAN thermal printers not installed as Windows printers
- Each result: `{ name: "EPSON TM-T82", type: "windows", address: "EPSON TM-T82" }` or `{ name: "LAN Printer (192.168.1.50)", type: "lan", address: "192.168.1.50" }`

**`printBuffer(config, buffer)`** → routes by `config.type`:
- `"windows"` → writes buffer to temp file, prints via `copy /b tempfile \\.\{printerName}` (raw print) or PowerShell raw port
- `"lan"` → TCP socket to `ip:port`, write buffer, close (same as existing `sendEscPosToLan`)

**`testPrint(config)`** → sends a short ESC/POS test receipt: "RestroBomb Print Agent — Test OK ✓" with cut command

### `agent.js` — WebSocket Print Agent

- Evolved from existing `print-agent/index.js` (same Socket.IO protocol)
- Connects to server with `{ agentToken }` auth
- Joins restaurant room automatically (server-side handles this)
- Listens for `print:job` → decodes base64 payload → calls `printBuffer()`
- Emits `print:ack` with `{ jobId, status: 'ok'|'error', error: msg }`
- Auto-reconnect: exponential backoff 1s → 2s → 4s → max 30s
- Emits internal events for tray status updates (connected/disconnected/printing)

### `setup-server.js` — Local Setup Wizard

- Express server bound to `127.0.0.1:19100` only (not exposed to network)
- Serves `setup-ui/index.html` at root
- API endpoints:
  - `GET /api/printers` → calls `detectPrinters()`, returns JSON array
  - `POST /api/test-print` → body `{ type, name, ip, port }`, calls `testPrint()`, returns success/error
  - `POST /api/save` → body `{ agentToken, printer }`, validates token by trial Socket.IO connect to server, saves config.json, responds with success, then shuts down Express and starts agent
  - `GET /api/status` → returns `{ configured: bool, connected: bool, printer: string }`

### `setup-ui/index.html` — Setup Wizard Page

Single HTML file with inline CSS and JS (no build step, no dependencies).

- Clean, simple form styled with basic CSS (RestroBomb brand colors)
- Sections:
  1. **Token:** Text input + "Paste your token from Dashboard Settings"
  2. **Printer:** "Detect Printers" button → shows spinner → populates dropdown. Manual entry toggle for IP fallback.
  3. **Test:** "Test Print" button → shows success checkmark or error message
  4. **Save:** "Save & Start" button → validates, saves, shows "Connected! You can close this tab." message
- All API calls to `localhost:19100/api/*`

### `tray.js` — System Tray

- Icon with status color: green (connected), red (disconnected), yellow (printing)
- Right-click menu:
  - Status line: "Connected to RestroBomb" or "Disconnected — reconnecting..."
  - "Open Settings" → restarts setup server on :19100, opens browser
  - "Restart Agent" → reconnects WebSocket
  - "Quit" → stops service

### `main.js` — Entry Point

```
1. Initialize config (ensure AppData dir exists)
2. If config.json missing or no agentToken:
   → Start setup server on :19100
   → Open default browser to http://localhost:19100
   → Wait for setup completion (setup-server calls back)
3. If config.json exists:
   → Start agent (connect to server, listen for print jobs)
   → Start tray icon
4. Handle SIGINT/SIGTERM → graceful shutdown
```

---

## Installer

**Tool:** Inno Setup (free, produces single `.exe` installer)

**Installer behavior:**
1. Wizard: Welcome → Install Location (default `C:\Program Files\RestroBomb Print Agent`) → Install → Finish
2. Copies `print-agent.exe` + `icon.ico` to install directory
3. Creates Start Menu shortcut: "RestroBomb Print Agent"
4. Registers Windows service via `sc create RestroBombPrintAgent binPath= "..." start= auto`
5. Starts service immediately
6. Adds entry to "Add/Remove Programs"

**Uninstaller:**
- Stops + removes Windows service
- Deletes install directory
- Removes Start Menu shortcut
- Optionally removes AppData config (prompt user)

**Build pipeline:**
```bash
cd print-agent-desktop
npm run build:exe      # pkg → print-agent.exe
npm run build:setup    # Inno Setup → RestroBombPrintAgent-Setup.exe
```

---

## Dashboard Integration

**Changes to `client/src/pages/owner/SettingsPage.jsx`:**

After the existing "Generate agent token" button and token display, add:
- "Download Print Agent for Windows" button → links to hosted installer exe
- Simplified 3-step instructions:
  1. "Download and install the Print Agent on your restaurant PC"
  2. "Paste this token when the setup wizard opens"
  3. "Select your printer and click Test Print"
- Remove/collapse the old technical instructions (npm, .env, install-linux.sh)

**No backend changes.** The exe speaks the same Socket.IO protocol as the existing agent.

---

## Files Changed

| File | Change |
|------|--------|
| `print-agent-desktop/` (entire directory) | New — all source, UI, installer config |
| `client/src/pages/owner/SettingsPage.jsx` | Modify — add download button + simplified instructions |

**No changes to:** server, models, controllers, routes, sockets, or any other existing code.

---

## Out of Scope (v1)

- Auto-updates (manual reinstall for now)
- Mac/Linux installers
- Multiple printer support (one printer per agent; can run multiple agents if needed)
- Print queue management UI in the desktop app
- Printer status monitoring (paper out, offline, etc.)
