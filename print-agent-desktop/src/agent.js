import { io } from 'socket.io-client';
import { routeAndPrint } from './printerRouter.js';
import { readConfigWithPrinters, writeConfig, getAppDir } from './config.js';
import { getAgentId } from './agentId.js';
import { getLanAddresses } from './lanAddress.js';
import { startHub, stopHub, standDown, isHubRunning } from './hub/lifecycle.js';
import { readSnapshot, deleteSnapshot } from './hub/snapshotStore.js';
import { readLocalVersion } from './bundleStore.js';
import { readOpLogHoldings } from './hub/opLog.js';
import { EventEmitter } from 'events';
import { createRequire } from 'module';
import path from 'node:path';
// CI-CD Trigger for CMS
const require = createRequire(import.meta.url);
const pkg = require('../package.json');

export const agentEvents = new EventEmitter();

const HEARTBEAT_MS = 30 * 1000;

let socket = null;
let heartbeatTimer = null;

/**
 * @param {object} s socket.io client (or fake with emit)
 * @param {string} agentId
 * @param {{ bundleDir?: string }} [deps] — `bundleDir` is injectable for tests;
 *   production callers omit it and get the real bundle dir (same one
 *   applyHubRole() below passes to startHub(), and the same one snapshot.json
 *   actually lives in — see hub/lifecycle.js's syncSnapshot() call).
 */
export function sendHello(s, agentId, deps = {}) {
  const bundleDir = deps.bundleDir ?? path.join(getAppDir(), 'bundle');
  // Only meaningful when this device is (or recently was) the hub — readSnapshot
  // returns null for every other agent, and this reports null/null right along
  // with it. Read on every hello (including the 30s heartbeat re-send) so an owner
  // checking Settings WHILE ONLINE sees a live answer, not just whatever was true
  // at the last reconnect — see hubDesignation.controller.js's shape().
  const snapshot = readSnapshot(bundleDir);
  // What this machine is still holding, read off `oplog.jsonl` rather than off a
  // running hub — deliberately, because the case that matters is a DEMOTED machine
  // where there is no hub left to ask. If the owner moves the role while undrained
  // ops sit in that file, this is the only channel that tells them the shift's
  // takings are still on the old counter PC (Important #6). Reported by every agent,
  // hub or not: a plain print agent simply has no such file and reports 0/0.
  const holdings = readOpLogHoldings({ dir: bundleDir });
  s.emit('agent:hello', {
    agentId,
    version: pkg.version,
    printerKeys: Object.keys(readConfigWithPrinters().printers || {}),
    // Cached by every dashboard while online, so a tablet already knows where the
    // hub lives by the time it cannot ask.
    lanAddresses: getLanAddresses(),
    snapshotVersion: snapshot?.version || null,
    snapshotAt: snapshot?.generatedAt || null,
    // Which dashboard build this machine can actually SERVE during an outage, or null
    // if it holds none. Reported because a hub with no bundle is indistinguishable
    // from a healthy one everywhere else: Jalaram's sat broken for weeks while the
    // cloud showed a connected agent with a fresh snapshot, and the only way to learn
    // the truth was to read the counter PC's own console. A hub that cannot serve the
    // page cannot do the one job it exists for, so that fact belongs where the owner
    // and we can see it.
    bundleVersion: readLocalVersion(bundleDir),
    undrainedOps: holdings.undrained,
    deadLetteredOps: holdings.deadLettered,
  });
}

export function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

/**
 * Arm a periodic agent:hello heartbeat so the server keeps treating this agent
 * as connected (server marks an agent stale after 90s of silence — see
 * AGENT_STALE_MS in restaurant.controller.js). The socket staying open is NOT
 * enough; lastSeenAt only advances on agent:hello.
 * Idempotent: clears any existing timer before arming a new one, so reconnects
 * never stack duplicate intervals.
 * @param {object} s — socket.io client (or fake with emit)
 * @param {string} agentId
 * @param {{ intervalMs?: number, send?: function }} [opts] — injectable for tests
 */
export function startHeartbeat(s, agentId, opts = {}) {
  const intervalMs = opts.intervalMs ?? HEARTBEAT_MS;
  const send = opts.send ?? sendHello;
  stopHeartbeat();
  heartbeatTimer = setInterval(() => send(s, agentId), intervalMs);
  return heartbeatTimer;
}

/**
 * Apply a `hub:role` push from the server: the CLOUD is authoritative on whether this
 * machine is the shop's offline hub, and on what port — see
 * server/src/sockets/order.socket.js's agent:hello handler, which emits this on every
 * hello (connect AND the 30s heartbeat re-send), so a revoked role or a changed port
 * reach the agent within one heartbeat, not just on reconnect.
 *
 * Change detection FIRST: if the role is identical to what's already cached (same
 * `enabled`, same resolved `port`) AND the hub is already in the state that implies
 * (running when enabled, stopped when disabled), this is a no-op — no config write, no
 * restart. Without this, re-asserting the SAME role every 30s heartbeat would restart
 * the hub every 30s: startHub() calls stopHub() as its first act, closing and
 * rebinding the LAN listener (a connection-refused window for any tablet mid-request)
 * and destroying the hourly bundle-refresh timer before it can ever fire.
 *
 * Only on an actual transition do the two real actions happen, in this order:
 *  1. Persist it via writeConfig — so the role survives a power cut with no network to
 *     ask, which is the entire point of caching it (config.js's `hub` field). Whatever
 *     port the server sent is what gets written, so Restaurant.hub.port and
 *     cfg.hub.port can never drift apart.
 *  2. Apply it through hub/lifecycle.js's startHub()/stopHub(). Both are idempotent
 *     and generation-guarded (hubLifecycle.test.js): a re-entrant startHub() tears
 *     down the previous server + refresh interval before starting a new pair, and a
 *     failed bind schedules no refresh — so a role that DID change (or a hub that
 *     should be running but isn't, e.g. after a failed bind) still converges safely.
 *
 * The whole body is wrapped in try/catch: this runs unconditionally in a socket
 * handler, in a process with no top-level crash handler for the socket path,
 * for EVERY agent on EVERY heartbeat, including ones whose role is `enabled: false`.
 * writeConfig() does mkdirSync + writeFileSync, either of which can throw EPERM/EBUSY
 * on a Windows counter PC — a transient failure here must never kill the agent
 * process, or printing stops for that restaurant until someone notices. Matches
 * handlePrintJob's error handling just below.
 *
 * @param {{ enabled?: boolean, port?: number }} payload
 * @param {{ readConfig?: function, writeConfig?: function, start?: function, stop?: function, isRunning?: function }} [deps] injectable for tests
 */
export function applyHubRole(payload, deps = {}) {
  try {
    const { enabled, port } = payload || {};
    const doReadConfig = deps.readConfig ?? readConfigWithPrinters;
    const doWriteConfig = deps.writeConfig ?? writeConfig;
    const start = deps.start ?? startHub;
    // standDown, not stopHub: this is the demotion path that actually fires in
    // practice (see the comment on the else branch below), and a bare stop cancelled
    // the refresh interval — the only thing that ever drained — while undrained ops
    // sat in oplog.jsonl. standDown attempts the delivery first and reports what is
    // left. It is async and never rejects; nothing here waits on it, because a
    // socket handler must not block on a network round trip.
    const stop = deps.stop ?? standDown;
    const running = deps.isRunning ?? isHubRunning;
    const doDeleteSnapshot = deps.deleteSnapshot ?? deleteSnapshot;

    const current = doReadConfig();
    // The server's port wins outright — a malformed/absent one falls back to whatever
    // was last cached (or the 7180 default), never to a client-side guess.
    const resolvedPort = Number(port) || current.hub?.port || 7180;
    const desiredEnabled = !!enabled;
    const roleUnchanged = !!current.hub?.enabled === desiredEnabled && current.hub?.port === resolvedPort;
    const hubInDesiredState = running() === desiredEnabled;

    if (roleUnchanged && hubInDesiredState) {
      return;
    }

    doWriteConfig({ hub: { ...current.hub, enabled: desiredEnabled, port: resolvedPort } });

    if (desiredEnabled) {
      start({
        port: resolvedPort,
        bundleDir: path.join(getAppDir(), 'bundle'),
        agentToken: current.agentToken,
        serverUrl: current.serverUrl,
      });
    } else {
      // A promise from standDown is possible here; it never rejects, but a stray
      // unhandled rejection in this process would be a crash the printing fleet
      // cannot afford, so it is caught explicitly rather than left to chance.
      Promise.resolve(stop()).catch((e) => console.error('[agent] stand-down failed:', e.message));
      // High #5, corrected by the second review pass: THIS is the demotion path
      // that actually fires in practice, not the snapshot endpoint's own 403.
      // The server re-emits hub:role on EVERY agent:hello — including the 30s
      // heartbeat re-send, not just reconnects — so a role loss (owner moves the
      // hub, flags.offlineHub goes off, the plan drops offlineMode) reaches this
      // branch within one heartbeat. lifecycle.js's syncSnapshot() 403 branch
      // only wins in the narrow window where the socket happens to be down when
      // the hourly bundle-refresh timer fires — and stop() just cancelled that
      // timer, so on this path it can never fire again at all. Deleting here,
      // not just in the 403 branch, is what actually protects the roster: a
      // credential (bcrypt hashes for the whole shop) outliving its entitlement
      // by staying on a demoted machine is worse than a hub needing to re-sync
      // before the next outage.
      doDeleteSnapshot(path.join(getAppDir(), 'bundle'));
    }
  } catch (err) {
    console.error('[agent] applyHubRole failed:', err.message);
  }
}

/**
 * Handle one inbound print:job. Exported for unit testing.
 * @param {object} socket — socket.io client (or fake with emit method)
 * @param {{ jobId: string, printerKey?: string, payload: string, label?: string, type?: string }} job
 * @param {{ agentId: string, route?: function }} ctx
 */
export async function handlePrintJob(socket, job, ctx) {
  const { jobId, printerKey, payload, label, type } = job || {};
  const route = ctx?.route ?? routeAndPrint;
  const agentId = ctx?.agentId;
  try {
    const buffer = Buffer.from(payload, 'base64');
    // `type` matters: it is what sends an unconfigured station's ticket to the
    // kitchen fallback rather than the counter's bill printer.
    const result = await route({ printerKey: printerKey || 'bill', escposBytes: buffer, type });
    const ack = { jobId, status: 'ok', agentId };
    if (result?.rerouted) {
      ack.rerouted = true;
      ack.printedOnKey = result.printerKey;
      console.warn(`[agent] "${result.requestedKey}" is not set up here — printed on "${result.printerKey}"`);
    }
    socket.emit('print:ack', ack);
    agentEvents.emit?.('status', 'connected', `Printed: ${label || jobId}`);
  } catch (err) {
    console.error(`[agent] print failed [${label || jobId}]:`, err.message);
    socket.emit('print:ack', { jobId, status: 'fail', error: err.message, agentId });
    agentEvents.emit?.('status', 'connected', `Print failed: ${err.message}`);
  }
}

export function startAgent() {
  const config = readConfigWithPrinters();
  if (!config.agentToken) {
    agentEvents.emit('status', 'error', 'No agent token configured');
    return;
  }

  const url = config.serverUrl.replace(/\/$/, '');
  const agentId = getAgentId();
  console.log('[agent] Connecting to ' + url + '... (agentId=' + agentId + ')');
  agentEvents.emit('status', 'connecting', 'Connecting to ' + url);

  socket = io(url, {
    auth: { agentToken: config.agentToken },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 30000,
  });

  socket.on('connect', () => {
    console.log('[agent] Connected — sending agent:hello');
    agentEvents.emit('status', 'connected', 'Connected to RestroBomb');
    sendHello(socket, agentId);
    // Keep lastSeenAt fresh: re-send hello every HEARTBEAT_MS (< server's 90s
    // stale window). Without this the dashboard flips us to "offline" ~90s after
    // connect even though the socket is still open.
    startHeartbeat(socket, agentId);
  });

  socket.on('disconnect', (reason) => {
    console.warn('[agent] Disconnected: ' + reason);
    stopHeartbeat();
    agentEvents.emit('status', 'disconnected', 'Disconnected: ' + reason);
  });

  socket.on('connect_error', (err) => {
    console.error('[agent] Connection error: ' + err.message);
    agentEvents.emit('status', 'error', 'Connection error: ' + err.message);
  });

  socket.on('print:job', (job) => handlePrintJob(socket, job, { agentId }));
  socket.on('hub:role', (payload) => applyHubRole(payload));

  return socket;
}

export function stopAgent() {
  stopHeartbeat();
  if (socket) { socket.disconnect(); socket = null; }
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
    const cleanup = (result) => { testSocket.disconnect(); resolve(result); };
    testSocket.on('connect', () => cleanup(true));
    testSocket.on('connect_error', () => cleanup(false));
    setTimeout(() => cleanup(false), 10000);
  });
}
