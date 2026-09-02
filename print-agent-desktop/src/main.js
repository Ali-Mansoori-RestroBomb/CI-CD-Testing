import { configExists, ensureAppDir, readConfig, getAppDir } from './config.js';
import { startAgent, stopAgent } from './agent.js';
import { startSetupServer, stopSetupServer } from './setup-server.js';
import { startTray, killTray } from './tray.js';
import { closeAllBluetoothConnections } from './printers/bluetooth.js';
import { acquireInstanceLock } from './instanceLock.js';
import { ensureAutostart } from './autostart.js';
import { startHubServer } from './hub/server.js';
import { syncBundle } from './bundleStore.js';
import path from 'node:path';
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

  // The hub role is cached in config so the machine can still take it after a power
  // cut, when the cloud cannot be asked. Failing to bind must never stop printing.
  const cfg = readConfig();
  if (cfg.hub?.enabled) {
    const bundleDir = path.join(getAppDir(), 'bundle');

    // Start serving FIRST, then fetch. A hub with a bundle from the last deploy is
    // useful immediately; one that waits for a download is useless for as long as the
    // download takes, and the download is exactly what fails during an outage.
    startHubServer({
      port: cfg.hub.port || 7180,
      bundleDir,
      info: () => ({ hubId: cfg.agentToken ? 'agent' : null, cloudReachable: null }),
    })
      .then((h) => console.log(`[main] Hub serving on 0.0.0.0:${h.port}`))
      .catch((e) => console.log(`[main] Hub failed to start: ${e.message}`));

    const refreshBundle = () => syncBundle({ serverUrl: cfg.serverUrl, dir: bundleDir })
      .then((r) => {
        if (r.error) console.log(`[main] Bundle not refreshed: ${r.error} (holding ${r.version || 'nothing'})`);
        else if (r.skipped) console.log(`[main] Bundle up to date at ${r.version}`);
        else console.log(`[main] Bundle updated to ${r.version} (${r.downloaded} files)`);
      })
      .catch((e) => console.log(`[main] Bundle refresh failed: ${e.message}`));

    refreshBundle();
    // Hourly. The bundle only changes on a deploy, and a hub that checks constantly
    // is load on an already-strained cluster for no benefit.
    setInterval(refreshBundle, 60 * 60 * 1000).unref?.();
  }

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
