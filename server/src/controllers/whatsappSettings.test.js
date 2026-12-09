import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('whatsappSettings.controller', () => {
  let mongod, Restaurant, WhatsappOptIn, WhatsappInstance, sessionManager, ctrl;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    WhatsappOptIn = (await import('../models/WhatsappOptIn.js')).default;
    WhatsappInstance = (await import('../models/WhatsappInstance.js')).default;
    ({ sessionManager } = await import('../services/whatsapp/sessionManager.js'));
    ctrl = await import('./whatsappSettings.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Restaurant.deleteMany({}); await WhatsappOptIn.deleteMany({}); await WhatsappInstance.deleteMany({});
  });

  function res() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
  const mkRestaurant = () => Restaurant.create({ name: 'R', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
  const req = (rid, body = {}) => ({ user: { restaurantId: rid.toString() }, body, params: {} });

  test('updateSettings toggles ebill/pulse flags', async () => {
    const r = await mkRestaurant();
    const rs = res();
    await ctrl.updateSettings(req(r._id, { ebillEnabled: true, pulseEnabled: true }), rs, (e) => { if (e) throw e; });
    assert.equal(rs.body.whatsapp.ebillEnabled, true);
    assert.equal(rs.body.whatsapp.pulseEnabled, true);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.settings.whatsapp.ebillEnabled, true);
  });

  test('updateSettings patches the ebill message templates', async () => {
    const r = await mkRestaurant();
    const rs = res();
    await ctrl.updateSettings(
      req(r._id, {
        ebillMessageTemplate: 'Thanks {name}! Bill {invoiceNumber} — {link}',
        ebillSafeModeTemplate: '{name} says hi, bill {invoiceNumber}',
      }),
      rs,
      (e) => { if (e) throw e; },
    );
    assert.equal(rs.body.whatsapp.ebillMessageTemplate, 'Thanks {name}! Bill {invoiceNumber} — {link}');
    assert.equal(rs.body.whatsapp.ebillSafeModeTemplate, '{name} says hi, bill {invoiceNumber}');
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.settings.whatsapp.ebillMessageTemplate, 'Thanks {name}! Bill {invoiceNumber} — {link}');
  });

  test('updateSettings ignores non-string template values', async () => {
    const r = await mkRestaurant();
    const rs = res();
    await ctrl.updateSettings(req(r._id, { ebillMessageTemplate: 123 }), rs, (e) => { if (e) throw e; });
    assert.equal(rs.body.whatsapp.ebillMessageTemplate, '');
  });

  test('setConsentHandler records opt-in; rejects bad status', async () => {
    const r = await mkRestaurant();
    const ok = res();
    await ctrl.setConsentHandler(req(r._id, { phone: '9876543210', status: 'in' }), ok, (e) => { if (e) throw e; });
    assert.equal(ok.body.ok, true);
    assert.equal(await WhatsappOptIn.countDocuments({ restaurantId: r._id, status: 'in' }), 1);
    const bad = res();
    await ctrl.setConsentHandler(req(r._id, { phone: '9876543210', status: 'maybe' }), bad, (e) => { if (e) throw e; });
    assert.equal(bad.code, 400);
  });

  test('linkNumber persists instanceKey + starts a session; getQr returns the QR', async () => {
    const r = await mkRestaurant();
    let fake;
    sessionManager.configure({ socketFactory: () => {
      fake = new EventEmitter();
      fake.ev = { on: (e, cb) => fake.on(e, cb) };
      fake.sendMessage = async () => ({}); fake.logout = async () => {};
      return fake;
    } });
    const linkRes = res();
    await ctrl.linkNumber(req(r._id), linkRes, (e) => { if (e) throw e; });
    assert.equal(linkRes.code, 202);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.integrations.whatsapp.instanceKey, `restaurant_${r._id}`);

    fake.emit('connection.update', { qr: 'QRDATA' });
    await new Promise((res2) => sessionManager.once('qr', res2));
    const qrRes = res();
    await ctrl.getQr(req(r._id), qrRes, (e) => { if (e) throw e; });
    assert.equal(qrRes.body.qr, 'QRDATA');
    assert.equal(qrRes.body.status, 'qr');
  });

  test('getStatus reflects the stored instance status', async () => {
    const r = await mkRestaurant();
    await WhatsappInstance.create({ instanceKey: `restaurant_${r._id}`, purpose: 'restaurant', status: 'connected' });
    const rs = res();
    await ctrl.getStatus(req(r._id), rs, (e) => { if (e) throw e; });
    assert.equal(rs.body.status, 'connected');
  });

  // BUG-013 (bug tracker): "Adding custom text to send E-Bills but still going
  // Default message only, also e-bill should to send invoices or bills url".
  // Not a bug in the template/save path (both were already correct) — a
  // number still in its 14-day post-link safe mode ALWAYS sends the safe-mode
  // text with no link, by anti-ban design (ebillDelivery.js), and the owner
  // had no way to know that from the Settings screen. getStatus now says so.
  test('getStatus reports safe-mode remaining days for a freshly linked number', async () => {
    const r = await mkRestaurant();
    const linkedAt = new Date(Date.now() - 3 * 86400000); // linked 3 days ago
    await WhatsappInstance.create({ instanceKey: `restaurant_${r._id}`, purpose: 'restaurant', status: 'connected', linkedAt });
    const rs = res();
    await ctrl.getStatus(req(r._id), rs, (e) => { if (e) throw e; });
    assert.equal(rs.body.safeMode, true);
    assert.equal(rs.body.safeModeDaysLeft, 11);
  });

  test('getStatus reports safe mode off once past the warm-up window', async () => {
    const r = await mkRestaurant();
    const linkedAt = new Date(Date.now() - 30 * 86400000);
    await WhatsappInstance.create({ instanceKey: `restaurant_${r._id}`, purpose: 'restaurant', status: 'connected', linkedAt });
    const rs = res();
    await ctrl.getStatus(req(r._id), rs, (e) => { if (e) throw e; });
    assert.equal(rs.body.safeMode, false);
    assert.equal(rs.body.safeModeDaysLeft, 0);
  });

  test('getStatus reports safe mode on with no linkedAt yet (never scanned)', async () => {
    const r = await mkRestaurant();
    await WhatsappInstance.create({ instanceKey: `restaurant_${r._id}`, purpose: 'restaurant', status: 'connecting' });
    const rs = res();
    await ctrl.getStatus(req(r._id), rs, (e) => { if (e) throw e; });
    assert.equal(rs.body.safeMode, true);
  });
});
