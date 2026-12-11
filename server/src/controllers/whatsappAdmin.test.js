import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('whatsappAdmin.controller (superadmin platform)', () => {
  let mongod, WhatsappSendLog, WhatsappInstance, sessionManager, ctrl;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    WhatsappSendLog = (await import('../models/WhatsappSendLog.js')).default;
    WhatsappInstance = (await import('../models/WhatsappInstance.js')).default;
    ({ sessionManager } = await import('../services/whatsapp/sessionManager.js'));
    ctrl = await import('./whatsappAdmin.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await WhatsappSendLog.deleteMany({}); await WhatsappInstance.deleteMany({}); });

  function res() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
  const req = () => ({ user: { role: 'superadmin' } });

  test('getStats aggregates pulse (platform text) and e-bill (document) sends', async () => {
    await WhatsappInstance.create({ instanceKey: 'platform', purpose: 'platform', status: 'connected' });
    await WhatsappInstance.create({ instanceKey: 'restaurant_1', purpose: 'restaurant', status: 'connected' });
    await WhatsappSendLog.create([
      { instanceKey: 'platform', to: '1', kind: 'text', status: 'sent' },
      { instanceKey: 'platform', to: '2', kind: 'text', status: 'sent' },
      { instanceKey: 'platform', to: '3', kind: 'text', status: 'failed' },
      { instanceKey: 'restaurant_1', to: '9', kind: 'document', status: 'sent' },
      { instanceKey: 'restaurant_1', to: '9', kind: 'document', status: 'blocked', reason: 'not_opted_in' },
    ]);
    const rs = res();
    await ctrl.getStats(req(), rs, (e) => { if (e) throw e; });
    assert.equal(rs.body.platform.status, 'connected');
    assert.equal(rs.body.platform.pulseSent, 2);
    assert.equal(rs.body.platform.pulseFailed, 1);
    assert.equal(rs.body.ebill.sent, 1);
    assert.equal(rs.body.ebill.failed, 1);
    assert.equal(rs.body.restaurants.connected, 1);
    assert.equal(rs.body.recent.length, 5);
  });

  test('getPlatformStatus reads the platform instance', async () => {
    await WhatsappInstance.create({ instanceKey: 'platform', purpose: 'platform', status: 'connected' });
    const rs = res();
    await ctrl.getPlatformStatus(req(), rs, (e) => { if (e) throw e; });
    assert.equal(rs.body.status, 'connected');
  });

  test('linkPlatform starts a session for instanceKey "platform"; qr flows through', async () => {
    let fake;
    sessionManager.configure({ socketFactory: () => {
      fake = new EventEmitter();
      fake.ev = { on: (e, cb) => fake.on(e, cb) };
      fake.sendMessage = async () => ({}); fake.logout = async () => {};
      return fake;
    } });
    const linkRes = res();
    await ctrl.linkPlatform(req(), linkRes, (e) => { if (e) throw e; });
    assert.equal(linkRes.code, 202);
    const qrP = new Promise((r) => sessionManager.once('qr', r)); // register BEFORE emit (no race)
    fake.emit('connection.update', { qr: 'PLATQR' });
    await qrP;
    const qrRes = res();
    await ctrl.getPlatformQr(req(), qrRes, (e) => { if (e) throw e; });
    assert.equal(qrRes.body.qr, 'PLATQR');
  });
});
