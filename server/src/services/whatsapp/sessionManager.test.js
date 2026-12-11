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

// Fake Baileys socket: ev.on('connection.update', cb); we drive updates manually.
function makeFake() {
  const sent = [];
  const sock = new EventEmitter();
  sock.ev = { on: (e, cb) => sock.on(e, cb) };
  sock.sendMessage = async (jid, content) => { sent.push({ jid, content }); return { key: {} }; };
  sock.logout = async () => {};
  sock.__sent = sent;
  return sock;
}

// Resolve when a matching event fires (deterministic, no fixed sleeps).
function waitFor(event, match = () => true) {
  return new Promise((resolve) => {
    const on = (e) => { if (match(e)) { sessionManager.off(event, on); resolve(e); } };
    sessionManager.on(event, on);
  });
}

test('emits qr and sets status qr', async () => {
  let fake;
  sessionManager.configure({ socketFactory: () => (fake = makeFake()) });
  const qrP = waitFor('qr');
  await sessionManager.link('platform');
  fake.emit('connection.update', { qr: 'QRDATA' });
  const e = await qrP;
  assert.equal(e.qr, 'QRDATA');
  assert.equal((await sessionManager.getStatus('platform')).status, 'qr');
});

test('open → connected; sendRaw uses the socket', async () => {
  let fake;
  sessionManager.configure({ socketFactory: () => (fake = makeFake()) });
  const connectedP = waitFor('status', (s) => s.status === 'connected');
  await sessionManager.link('platform');
  fake.emit('connection.update', { connection: 'open' });
  await connectedP;
  assert.equal((await sessionManager.getStatus('platform')).status, 'connected');
  const r = await sessionManager.sendRaw('platform', '9199@s.whatsapp.net', { text: 'hi' });
  assert.equal(r.ok, true);
  assert.equal(fake.__sent[0].content.text, 'hi');
});

test('sendRaw on an unknown instance returns ok:false, does not throw', async () => {
  const r = await sessionManager.sendRaw('missing', 'x', { text: 'y' });
  assert.equal(r.ok, false);
});
