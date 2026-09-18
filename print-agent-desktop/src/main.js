import { configExists, ensureAppDir, readConfig, getAppDir } from './config.js';
import { startAgent, stopAgent } from './agent.js';
import { startSetupServer, stopSetupServer } from './setup-server.js';
import { startTray, killTray } from './tray.js';
import { closeAllBluetoothConnections } from './printers/bluetooth.js';
import { acquireInstanceLock } from './instanceLock.js';
import { ensureAutostart } from './autostart.js';
import { startHub, stopHub } from './hub/lifecycle.js';
import path from 'node:path';
import { createRequire } from 'node:module';
import open from 'open';

const pkg = createRequire(import.meta.url)('../package.json');

const SETUP_URL = 'http://localhost:19100';

// The agent's whole reason to exist is printing. Dying silently on an unexpected
// throw — a socket handler, a hub-role write, anything nobody anticipated — is the
// worst outcome available to it: no crash dialog on a headless counter PC, just a
// vanished tray icon and every ticket after it un-printed until someone notices.
// Log and keep going instead.
process.on('uncaughtException', (err) => {
  console.error('[main] Uncaught exception (agent stays alive):', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[main] Unhandled rejection (agent stays alive):', reason);
});

function launchAgent() {
  // The version and the server it will talk to, on the FIRST line, before anything can
  // fail. On 2026-09-04 a counter PC at Jalaram was failing every bundle download and
  // there was no way to tell from the screen — or from the cloud — whether it was
  // running the build that fixed exactly that, because both builds reported 1.2.0 and
  // nothing printed the URL being used. Diagnosing it took a day; this line would have
  // taken a second.
  const cfgNow = readConfig();
  console.log(`[main] RestroBomb Print Agent v${pkg.version} — server ${cfgNow.serverUrl}`);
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
  //
  // stopHub() runs unconditionally, before the enabled check, because launchAgent()
  // is re-entrant: it fires again on every settings save (see setup-server.js's
  // onComplete callback), and a save that just turned the hub OFF still has to tear
  // the previous server + refresh interval down, not merely skip starting a new one.
  // startHub() is idempotent on its own (it calls stopHub() first), but relying on
  // that alone here would leave a hub running with no way to stop it once disabled.
  stopHub();
  const cfg = readConfig();
  if (cfg.hub?.enabled) {
    // Start serving FIRST, then fetch. A hub with a bundle from the last deploy is
    // useful immediately; one that waits for a download is useless for as long as the
    // download takes, and the download is exactly what fails during an outage.
    // See hub/lifecycle.js for why the refresh cadence is gated on the bind
    // succeeding, and why a re-entrant call here can't stack a second interval.
    startHub({
      port: cfg.hub.port || 7180,
      bundleDir: path.join(getAppDir(), 'bundle'),
      agentToken: cfg.agentToken,
      serverUrl: cfg.serverUrl,
    });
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
  stopHub();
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
