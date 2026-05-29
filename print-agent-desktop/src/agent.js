import { io } from 'socket.io-client';
import { routeAndPrint } from './printerRouter.js';
import { readConfigWithPrinters } from './config.js';
import { getAgentId } from './agentId.js';
import { EventEmitter } from 'events';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const pkg = require('../package.json');

export const agentEvents = new EventEmitter();

const HEARTBEAT_MS = 30 * 1000;

let socket = null;
let heartbeatTimer = null;

function sendHello(s, agentId) {
  s.emit('agent:hello', {
    agentId,
    version: pkg.version,
    printerKeys: Object.keys(readConfigWithPrinters().printers || {}),
  });
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

/**
 * Handle one inbound print:job. Exported for unit testing.
 * @param {object} socket — socket.io client (or fake with emit method)
 * @param {{ jobId: string, printerKey?: string, payload: string, label?: string, type?: string }} job
 * @param {{ agentId: string, route?: function }} ctx
 */
export async function handlePrintJob(socket, job, ctx) {
  const { jobId, printerKey, payload, label } = job || {};
  const route = ctx?.route ?? routeAndPrint;
  const agentId = ctx?.agentId;
  try {
    const buffer = Buffer.from(payload, 'base64');
    await route({ printerKey: printerKey || 'bill', escposBytes: buffer });
    socket.emit('print:ack', { jobId, status: 'ok', agentId });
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
    socket.emit('agent:hello', {
      agentId,
      version: pkg.version,
      printerKeys: Object.keys(readConfigWithPrinters().printers || {}),
    });
  });

  socket.on('disconnect', (reason) => {
    console.warn('[agent] Disconnected: ' + reason);
    agentEvents.emit('status', 'disconnected', 'Disconnected: ' + reason);
  });

  socket.on('connect_error', (err) => {
    console.error('[agent] Connection error: ' + err.message);
    agentEvents.emit('status', 'error', 'Connection error: ' + err.message);
  });

  socket.on('print:job', (job) => handlePrintJob(socket, job, { agentId }));

  return socket;
}

export function stopAgent() {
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
