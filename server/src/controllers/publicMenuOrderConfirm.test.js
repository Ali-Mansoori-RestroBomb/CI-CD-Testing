/**
 * getPublicMenu — flags.pwaOrderConfirm exposure (9 Teas #14, 2026-10-23).
 *
 * The customer app shows a "confirm your order" sheet before placing an order
 * only when the store has flags.pwaOrderConfirm. The PWA reads it as
 * settings.pwaOrderConfirm in the public menu payload. The menu query selects
 * fields explicitly, so a flag missing from that .select() silently never
 * arrives — this pins it. Default false: one-tap ordering everywhere else.
 *
 * Run:
 *   cd server && node --test src/controllers/publicMenuOrderConfirm.test.js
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

describe('getPublicMenu — pwaOrderConfirm', () => {
  let mongoServer;
  let Restaurant, MenuItem, getPublicMenu;
  let seq = 0;

  async function makeRestaurant(flags) {
    seq += 1;
    return Restaurant.create({
      name: `Confirm Test Cafe ${seq}`,
      owner: { name: 'Owner', email: `confirm-${seq}-${Date.now()}@test.com`, phone: '9000000002', passwordHash: 'hash' },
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

  it('reports pwaOrderConfirm false for a store that never set the flag', async () => {
    const r = await makeRestaurant(undefined);
    await MenuItem.create({ restaurantId: r._id, name: 'Chai', category: 'Tea', price: 20 });
    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);
    assert.equal(res.body.settings.pwaOrderConfirm, false);
  });

  it('reports pwaOrderConfirm true once the flag is on', async () => {
    const r = await makeRestaurant({ pwaOrderConfirm: true });
    await MenuItem.create({ restaurantId: r._id, name: 'Chai', category: 'Tea', price: 20 });
    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);
    assert.equal(res.body.settings.pwaOrderConfirm, true);
  });

  // flags.pwaGeofence (9 Teas #15): the app only asks for the phone's location
  // when the store runs the check.
  it('reports pwaGeofence false by default and true once the flag is on', async () => {
    const off = await makeRestaurant(undefined);
    await MenuItem.create({ restaurantId: off._id, name: 'Chai', category: 'Tea', price: 20 });
    const resOff = mockRes();
    await getPublicMenu(mockReq(off._id), resOff, next);
    assert.equal(resOff.body.settings.pwaGeofence, false);

    const on = await makeRestaurant({ pwaGeofence: true });
    await MenuItem.create({ restaurantId: on._id, name: 'Chai', category: 'Tea', price: 20 });
    const resOn = mockRes();
    await getPublicMenu(mockReq(on._id), resOn, next);
    assert.equal(resOn.body.settings.pwaGeofence, true);
  });
});
