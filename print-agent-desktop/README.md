# RestroBomb Print Agent — Desktop

Standalone Windows application for cloud-to-local receipt printing. Receives print jobs from the RestroBomb server via WebSocket and sends them to a connected thermal printer.

## For Restaurant Owners

1. Download `RestroBombPrintAgent-Setup.exe` from your Dashboard Settings
2. Run the installer — follow the wizard
3. When the setup page opens, paste your Agent Token (from Dashboard → Settings → Printer Relay)
4. Click "Detect Printers", select your printer, and click "Test Print"
5. Click "Save & Start" — done! The agent runs in the background and starts automatically on boot

**Supported printers:** USB, LAN (port 9100), Bluetooth — any printer installed on Windows.

## For Developers

### Run in development

```bash
npm install
npm start
```

### Build standalone exe

```bash
npm run build:exe
# Output: dist/restrobomb-print-agent-desktop.exe
```

### Build Windows installer

Requires [Inno Setup 6](https://jrsoftware.org/isdl.php) installed on Windows.

```bash
npm run build:setup
# Output: dist/RestroBombPrintAgent-Setup.exe
```

## Config

Config is stored at `%APPDATA%\RestroBomb Print Agent\config.json`:

```json
{
  "serverUrl": "https://api.restrobomb.com",
  "agentToken": "uuid-from-dashboard",
  "printer": {
    "type": "windows",
    "name": "EPSON TM-T82",
    "ip": "",
    "port": 9100
  }
}
```

**Printer types:**
- `windows` — prints via Windows printer name (USB, Bluetooth, any driver-installed printer)
- `lan` — sends raw ESC/POS data to IP:port via TCP (network thermal printers)
