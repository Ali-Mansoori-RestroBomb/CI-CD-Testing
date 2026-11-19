/**
 * The kiosk quotes auto-applied preset charges ("Packaging 10%" on takeaway) on
 * its cart, so the public menu must carry them — only the ones that apply by
 * themselves, and only what the cart needs to compute them.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
  };
}

describe('getPublicMenu — autoCharges', () => {
  let mongoServer, Restaurant, MenuItem, getPublicMenu;

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    ({ getPublicMenu } = await import('./public.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  async function menuFor(charges) {
    const r = await Restaurant.create({
      name: 'Charges Cafe',
      owner: { name: 'O', email: `c-${Date.now()}-${Math.random()}@t.com`, phone: '9000000001', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { charges },
    });
    await MenuItem.create({ restaurantId: r._id, name: 'Latte', category: 'Coffee', price: 200 });
    const res = mockRes();
    await getPublicMenu({ params: { restaurantId: String(r._id) }, query: {}, body: {} }, res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    return res.body;
  }

  it('carries enabled auto-apply presets with just name/type/value/autoApplyTo', async () => {
    const body = await menuFor([
      { name: 'Packaging', type: 'percent', value: 10, autoApplyTo: 'takeaway', enabled: true },
      { name: 'Bag', type: 'flat', value: 5, autoApplyTo: 'none', enabled: true },
      { name: 'Old', type: 'flat', value: 9, autoApplyTo: 'all', enabled: false },
    ]);
    assert.deepEqual(body.autoCharges, [{ name: 'Packaging', type: 'percent', value: 10, autoApplyTo: 'takeaway' }]);
  });

  it('a slab preset carries its slabs so the kiosk can price it', async () => {
    const slabs = [{ upTo: 100, amount: 10 }, { upTo: 2000, amount: 100 }];
    const body = await menuFor([{ name: 'Packaging', type: 'slab', value: 0, slabs, autoApplyTo: 'takeaway', enabled: true }]);
    assert.deepEqual(body.autoCharges, [{ name: 'Packaging', type: 'slab', value: 0, autoApplyTo: 'takeaway', slabs }]);
  });

  it('is an empty list when the outlet has none', async () => {
    const body = await menuFor([]);
    assert.deepEqual(body.autoCharges, []);
  });
});
