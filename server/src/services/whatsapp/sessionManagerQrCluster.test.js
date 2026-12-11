/**
 * BUG-012 (bug tracker): "Link Whatsapp" stuck showing "Starting" forever —
 * the QR code never appears.
 *
 * Root cause: the app runs PM2 cluster mode (multiple Node processes). `link()`
 * persists `status` to MongoDB (shared across every worker) via `_setStatus`,
 * but the actual QR STRING was kept ONLY in `this.lastQr`, an in-process Map —
 * never written to Mongo. Whichever worker happened to handle POST
 * /whatsapp/link generates the QR in ITS OWN memory; the browser's polling GET
 * /whatsapp/qr requests get load-balanced across every worker, and any worker
 * other than the one that generated it sees `status: 'qr'` (correct, from
 * Mongo) but `qr: null` (wrong — its own Map never saw this instanceKey), so
 * the client's `{qr ? <QRCodeSVG> : 'Starting…'}` render stays on "Starting…"
 * on every poll that lands elsewhere — most of them.
 *
 * Simulated here by clearing sessionManager's in-memory `lastQr` Map after the
 * QR is generated — standing in for "a different cluster worker asks".
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import { EventEmitter } from 'node:events';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import WhatsappInstance from '../../models/WhatsappInstance.js';
import { sessionManager } from './sessionManager.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await WhatsappInstance.deleteMany({});
  sessionManager.removeAllListeners('qr');
  sessionManager.removeAllListeners('status');
});

function makeFake() {
  const sock = new EventEmitter();
  sock.ev = { on: (e, cb) => sock.on(e, cb) };
  sock.sendMessage = async () => ({ key: {} });
  sock.logout = async () => {};
  return sock;
}

function waitFor(event, match = () => true) {
  return new Promise((resolve) => {
    const on = (e) => { if (match(e)) { sessionManager.off(event, on); resolve(e); } };
    sessionManager.on(event, on);
  });
}

test('a worker process with no in-memory QR still finds it — it must come from Mongo, not the local Map', async () => {
  let fake;
  sessionManager.configure({ socketFactory: () => (fake = makeFake()) });
  const qrP = waitFor('qr');
  await sessionManager.link('platform');
  fake.emit('connection.update', { qr: 'QRDATA-CLUSTER' });
  await qrP;

  // Stand in for "a different cluster worker": this process's own memory of
  // the QR is gone, but the QR was generated on THIS process moments ago —
  // exactly what a sibling worker's Map looks like the whole time.
  sessionManager.lastQr.delete('platform');

  const qr = await sessionManager.getQr('platform');
  assert.equal(qr, 'QRDATA-CLUSTER', 'the QR must be readable from a process that never generated it');
});

test('the QR is cleared (on every worker) once the number connects', async () => {
  let fake;
  sessionManager.configure({ socketFactory: () => (fake = makeFake()) });
  const qrP = waitFor('qr');
  await sessionManager.link('platform');
  fake.emit('connection.update', { qr: 'QRDATA-2' });
  await qrP;

  const connectedP = waitFor('status', (s) => s.status === 'connected');
  fake.emit('connection.update', { connection: 'open' });
  await connectedP;

  sessionManager.lastQr.delete('platform'); // same "different worker" stand-in
  assert.equal(await sessionManager.getQr('platform'), null);
});
