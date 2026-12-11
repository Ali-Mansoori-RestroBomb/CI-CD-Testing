/**
 * Public business page (<slug>.restrobomb.com) — the page Razorpay reviews.
 *   cd server && node --test src/controllers/businessPage.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function mockRes() {
  return { statusCode: 200, body: null, headers: {}, set(k, v) { this.headers[k] = v; return this; }, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } };
}
const next = (err) => { throw err; };

describe('getBusinessPage', () => {
  let mongoServer, Restaurant, MenuItem, getBusinessPage, patchMe;
  let seq = 0;

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    ({ getBusinessPage } = await import('./businessPage.controller.js'));
    ({ patchMe } = await import('./restaurant.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  async function seed(extra = {}) {
    seq += 1;
    return Restaurant.create({
      name: 'Benne Dose', slug: `benne-${seq}`, legalName: 'Benne Foods LLP',
      address: '12 MG Road', city: 'Ahmedabad', state: 'Gujarat', pincode: '380001', gstin: '24ABCDE1234F1Z5', fssai: '10720000000000',
      owner: { name: 'O', email: `secret-${seq}@owner.com`, phone: '9898989898', passwordHash: 'h' },
      plan: { tier: 'enterprise', isActive: true },
      settings: { categoryOrder: ['Dose', 'Drinks'], takeawayEnabled: true },
      ...extra,
    });
  }
  const get = async (slug) => { const res = mockRes(); await getBusinessPage({ params: { slug } }, res, next); return res; };

  it('returns the business, its menu with prices in the saved category order, and null (= standard) policies', async () => {
    const r = await seed();
    await MenuItem.create([
      { restaurantId: r._id, name: 'Masala Dose', price: 120, category: 'Dose' },
      { restaurantId: r._id, name: 'Filter Coffee', price: 40, category: 'Drinks' },
      { restaurantId: r._id, name: 'Sold out', price: 10, category: 'Drinks', isAvailable: false },
    ]);
    const { body, statusCode } = await get(r.slug.toUpperCase());
    assert.equal(statusCode, 200);
    assert.equal(body.name, 'Benne Dose');
    assert.equal(body.address, '12 MG Road, Ahmedabad, Gujarat 380001');
    assert.equal(body.gstin, '24ABCDE1234F1Z5');
    assert.equal(body.phone, '9898989898', 'owner phone (already on every bill) when none typed');
    assert.equal(body.email, null, 'login email is never published');
    assert.ok(!JSON.stringify(body).includes('secret-'), 'owner login email not anywhere in the payload');
    assert.deepEqual(body.menu.map((c) => c.category), ['Dose', 'Drinks']);
    assert.deepEqual(body.menu[1].items.map((i) => i.name), ['Filter Coffee']);
    assert.equal(body.menu[0].items[0].price, 120);
    assert.equal(body.ordersOnline, true);
    assert.deepEqual(body.policies, { terms: null, privacy: null, refund: null, delivery: null });
  });

  it('uses the owner’s own contact and policy text once saved through settings', async () => {
    const r = await seed();
    const req = { user: { restaurantId: r._id.toString(), role: 'owner' }, body: { settings: { businessPage: { contactEmail: ' hello@benne.in ', refund: '  No refunds after the food is made.  ' } } } };
    const res = mockRes();
    await patchMe(req, res, next);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const { body } = await get(r.slug);
    assert.equal(body.email, 'hello@benne.in');
    assert.equal(body.policies.refund, 'No refunds after the food is made.');
    assert.equal(body.policies.terms, null);
  });

  it('refuses a malformed contact email', async () => {
    const r = await seed();
    const res = mockRes();
    await patchMe({ user: { restaurantId: r._id.toString(), role: 'owner' }, body: { settings: { businessPage: { contactEmail: 'not an email' } } } }, res, next);
    assert.equal(res.statusCode, 400);
  });

  it('unknown or suspended store → 404', async () => {
    assert.equal((await get('nobody-here')).statusCode, 404);
    const r = await seed({ isSuspended: true });
    assert.equal((await get(r.slug)).statusCode, 404);
  });
});
