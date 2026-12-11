import { agentEvents } from './agent.js';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const _require = createRequire(import.meta.url);
const _systray = _require('systray2');
const SysTray = _systray.default || _systray;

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
    copyDir: true,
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
