import { configExists, ensureAppDir } from './config.js';
import { startAgent, stopAgent } from './agent.js';
import { startSetupServer, stopSetupServer } from './setup-server.js';
import { startTray, killTray } from './tray.js';
import { closeAllBluetoothConnections } from './printers/bluetooth.js';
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
  closeAllBluetoothConnections();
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
