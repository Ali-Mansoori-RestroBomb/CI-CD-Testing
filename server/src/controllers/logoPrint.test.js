// GET /restaurants/me shipped logoPrint (~55 KB at stores with a receipt logo) on
// every dashboard and POS load. It now carries only a flag; the logo itself is
// fetched from /me/logo-print by the two screens that draw it.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, getMe, getLogoPrint;

describe('logoPrint moved off /restaurants/me', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ getMe, getLogoPrint } = await import('./restaurant.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  function res() {
    return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  }
  const LOGO = { dataUrl: 'data:image/png;base64,' + 'A'.repeat(4000), escpos: 'B'.repeat(2000), width: 384, height: 96 };
  async function seed(logoPrint) {
    return Restaurant.create({
      name: 'Logo Cafe',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
      ...(logoPrint ? { logoPrint } : {}),
    });
  }

  test('getMe omits logoPrint and reports hasLogoPrint: true', async () => {
    const r = await seed(LOGO);
    const out = res();
    await getMe({ user: { restaurantId: String(r._id) } }, out, (e) => { if (e) throw e; });
    assert.equal(out.code, 200);
    assert.equal('logoPrint' in out.body, false);
    assert.equal(out.body.hasLogoPrint, true);
  });

  test('getMe reports hasLogoPrint: false when there is no logo', async () => {
    const r = await seed(null);
    const out = res();
    await getMe({ user: { restaurantId: String(r._id) } }, out, (e) => { if (e) throw e; });
    assert.equal(out.body.hasLogoPrint, false);
  });

  test('getLogoPrint returns the stored logo', async () => {
    const r = await seed(LOGO);
    const out = res();
    await getLogoPrint({ user: { restaurantId: String(r._id) } }, out, (e) => { if (e) throw e; });
    assert.equal(out.body.logoPrint.dataUrl, LOGO.dataUrl);
    assert.equal(out.body.logoPrint.escpos, LOGO.escpos);
  });

  test('getLogoPrint returns null when there is no logo', async () => {
    const r = await seed(null);
    const out = res();
    await getLogoPrint({ user: { restaurantId: String(r._id) } }, out, (e) => { if (e) throw e; });
    assert.equal(out.body.logoPrint, null);
  });
});
