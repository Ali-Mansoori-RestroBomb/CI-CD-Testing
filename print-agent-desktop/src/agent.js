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
