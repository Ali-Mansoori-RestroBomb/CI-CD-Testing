import { configExists, ensureAppDir } from './config.js';
import { startAgent, stopAgent } from './agent.js';
import { startSetupServer, stopSetupServer } from './setup-server.js';
import { startTray, killTray } from './tray.js';
import { closeAllBluetoothConnections } from './printers/bluetooth.js';
import { acquireInstanceLock } from './instanceLock.js';
import { ensureAutostart } from './autostart.js';
import open from 'open';

const SETUP_URL = 'http://localhost:19100';

function launchAgent() {
  console.log('[main] Starting print agent...');
  startAgent();

  // Best-effort, fire-and-forget: the agent must start whether or not the machine
  // lets us register a boot task.
  ensureAutostart().then((r) => {
    if (r.skipped) return;
    console.log(r.ok ? '[main] Autostart registered.' : `[main] Autostart not registered: ${r.error}`);
  });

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
  closeAllBluetoothConnections();
  stopAgent();
  stopSetupServer();
  killTray();
  process.exit(0);
}

// One agent per machine. A second copy would print every ticket a second time
// (see instanceLock.js), and the counter staff have no way to tell from the
// tray icon that one is already running.
//
// Callback rather than top-level await on purpose: installer/bundle.js emits
// CommonJS for pkg, which cannot carry a top-level await.
acquireInstanceLock((lock) => {
  if (!lock) {
    console.log('[main] Another copy of the print agent is already running.');
    console.log('[main] Use its tray icon — starting a second copy would print everything twice.');
    process.exit(0);
    return;
  }

  ensureAppDir();

  if (configExists()) {
    launchAgent();
  } else {
    launchSetup();
  }
});

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
