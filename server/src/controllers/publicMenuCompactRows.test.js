/**
 * getPublicMenu — flags.compactMenuRows exposure.
 *
 * The PWA cannot read Restaurant.flags directly, so the compact-row layout is
 * driven by settings.compactMenuRows in the public menu payload. Default is
 * false everywhere: a store that has never heard of the flag must keep the
 * roomy card layout.
 *
 * Run:
 *   cd server && node --test src/controllers/publicMenuCompactRows.test.js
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
const mockReq = (restaurantId) => ({ params: { restaurantId: String(restaurantId) }, query: {}, body: {} });
const next = (err) => { throw err; };

describe('getPublicMenu — compactMenuRows', () => {
  let mongoServer;
  let Restaurant, MenuItem, getPublicMenu;
  let seq = 0;

  async function makeRestaurant(flags) {
    seq += 1;
    return Restaurant.create({
      name: `Compact Test Cafe ${seq}`,
      owner: { name: 'Owner', email: `compact-${seq}-${Date.now()}@test.com`, phone: '9000000002', passwordHash: 'hash' },
      plan: { tier: 'starter', isActive: true },
      ...(flags ? { flags } : {}),
    });
  }

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    ({ getPublicMenu } = await import('./public.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  it('reports compactMenuRows false for a store that never set the flag', async () => {
    const r = await makeRestaurant(undefined);
    await MenuItem.create({ restaurantId: r._id, name: 'Fries', category: 'Sides', price: 120 });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    assert.equal(res.body.settings.compactMenuRows, false);
  });

  it('reports compactMenuRows true once the flag is on', async () => {
    const r = await makeRestaurant({ compactMenuRows: true });
    await MenuItem.create({ restaurantId: r._id, name: 'Fries', category: 'Sides', price: 120 });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    assert.equal(res.body.settings.compactMenuRows, true);
  });

  it('keeps the flag off when another flag is on', async () => {
    const r = await makeRestaurant({ offersOnMenu: true });
    await MenuItem.create({ restaurantId: r._id, name: 'Fries', category: 'Sides', price: 120 });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    assert.equal(res.body.settings.compactMenuRows, false);
  });

  it('reports categoryJumpBar false for a store that never set the flag', async () => {
    const r = await makeRestaurant(undefined);
    await MenuItem.create({ restaurantId: r._id, name: 'Fries', category: 'Sides', price: 120 });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    assert.equal(res.body.settings.categoryJumpBar, false);
  });

  it('reports categoryJumpBar true once the flag is on', async () => {
    const r = await makeRestaurant({ categoryJumpBar: true });
    await MenuItem.create({ restaurantId: r._id, name: 'Fries', category: 'Sides', price: 120 });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    assert.equal(res.body.settings.categoryJumpBar, true);
  });

  it('keeps the two menu flags independent', async () => {
    const r = await makeRestaurant({ compactMenuRows: true });
    await MenuItem.create({ restaurantId: r._id, name: 'Fries', category: 'Sides', price: 120 });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    assert.equal(res.body.settings.compactMenuRows, true);
    assert.equal(res.body.settings.categoryJumpBar, false);
  });
});
