/**
 * Settings → Upsell: one main switch + one per place (customer app, kiosk, Fast
 * POS, Flash POS). Before this the POS never read the main switch at all, so
 * "Upsell off" still prompted (tester on Sip & Kush, 2026-10-05).
 *
 *   cd server && node --test src/controllers/upsellSurfaces.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function mockRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } };
}
const next = (err) => { throw err; };

describe('upsell main + per-place switches', () => {
  let mongoServer, Restaurant, MenuItem, pub;
  let seq = 0;

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    pub = await import('./public.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  async function seed(upsell) {
    seq += 1;
    const r = await Restaurant.create({
      name: `Upsell Cafe ${seq}`,
      owner: { name: 'O', email: `up-${seq}-${Date.now()}@t.com`, phone: '9000000003', passwordHash: 'h' },
      plan: { tier: 'enterprise', isActive: true },
      settings: { upsell },
    });
    const tea = await MenuItem.create({ restaurantId: r._id, name: 'Tea', category: 'Drinks', price: 30 });
    const bun = await MenuItem.create({ restaurantId: r._id, name: 'Bun', category: 'Snacks', price: 40 });
    await Restaurant.updateOne({ _id: r._id }, { $set: { 'settings.upsell.customPairings': [{ triggerItemId: tea._id, suggestItemId: bun._id }] } });
    return { r, tea, bun };
  }

  const pairings = async (r, tea, surface) => {
    const res = mockRes();
    await pub.getUpsellPairings({ params: { restaurantId: String(r._id) }, query: { itemId: String(tea._id), surface } }, res, next);
    return res.body;
  };
  const checkout = async (r, tea, surface) => {
    const res = mockRes();
    await pub.getUpsellCheckout({ params: { restaurantId: String(r._id) }, query: { cartItemIds: String(tea._id), surface } }, res, next);
    return res.body;
  };
  const menuUpsell = async (r) => {
    const res = mockRes();
    await pub.getPublicMenu({ params: { restaurantId: String(r._id) }, query: {}, body: {} }, res, next);
    return res.body.upsell;
  };

  it('main switch off: no pairings, no checkout suggestions, no upsell config for the app', async () => {
    const { r, tea } = await seed({ enabled: false });
    for (const s of ['fastPos', 'flashPos', 'pwa', undefined]) assert.deepEqual(await pairings(r, tea, s), [], String(s));
    assert.deepEqual(await checkout(r, tea, 'kiosk'), []);
    assert.equal(await menuUpsell(r), undefined);
  });

  it('main on: every place gets suggestions by default', async () => {
    const { r, tea, bun } = await seed({ enabled: true });
    const p = await pairings(r, tea, 'flashPos');
    assert.ok(p.some((x) => String(x.menuItemId ?? x._id) === String(bun._id)), JSON.stringify(p));
    assert.ok((await checkout(r, tea, 'kiosk')).length > 0);
    assert.equal((await menuUpsell(r))?.enabled, true);
  });

  it('a place switched off gets nothing while the others still do', async () => {
    const { r, tea } = await seed({ enabled: true, surfaces: { flashPos: false, pwa: false } });
    assert.deepEqual(await pairings(r, tea, 'flashPos'), []);
    assert.ok((await pairings(r, tea, 'fastPos')).length > 0);
    assert.equal(await menuUpsell(r), undefined, 'customer app off');
    assert.ok((await checkout(r, tea, 'kiosk')).length > 0);
  });
});
