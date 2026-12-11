/**
 * Marking an item "no GST" — packaged goods sold at a printed MRP.
 *
 * A sealed bottle of Coca-Cola already has tax inside its MRP. Adding the outlet's 5%
 * on top charges the customer twice, and the restaurant cannot legally keep it.
 *
 * `MenuItem.taxExempt` has existed since the beginning, is snapshotted onto the order
 * line at punch time and is honoured all the way through billingMath, the printed bill,
 * the settle screen and the offline hub. But it was absent from createItem and from
 * updateItem's allowlist, so no owner could ever set it: across 416 items at Jalaram
 * exactly one was exempt, and that one had been written straight into the database by
 * hand. A whole finished feature nothing could reach.
 *
 * These tests cover the two ends: that the flag now persists, and that setting it
 * actually changes what the customer is charged.
 *
 * Run: cd server && node --test src/controllers/menuTaxExempt.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function mockRes() {
  const r = {
    _status: 200, _json: undefined,
    status(c) { r._status = c; return r; },
    json(d) { r._json = d; return r; },
  };
  return r;
}
const mockReq = (restaurantId, body, params = {}) => ({
  params: { restaurantId: String(restaurantId), ...params },
  user: { restaurantId },
  body,
});
const boom = (err) => { if (err) throw err; };

describe('menu item taxExempt — an owner can finally set it', () => {
  let mongoServer, Restaurant, MenuItem, createItem, updateItem, restaurantId;

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60_000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    ({ createItem, updateItem } = await import('./menu.controller.js'));
    const r = await Restaurant.create({
      name: 'Tax Exempt Test',
      owner: { name: 'O', email: `tax-${Date.now()}@test.com`, phone: '9000000001', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      settings: { gstRatePercent: 5 },
    });
    restaurantId = r._id;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  it('createItem persists taxExempt: true', async () => {
    const res = mockRes();
    await createItem(mockReq(restaurantId, {
      category: 'Coldrinks', name: '750Ml Coldrinks', price: 35, taxExempt: true,
    }), res, boom);
    assert.equal(res._status, 201);

    // Read back from the database, not from the response: the response is the
    // in-memory document and would look right even if the field never persisted.
    const saved = await MenuItem.findById(res._json._id).lean();
    assert.equal(saved.taxExempt, true);
  });

  it('createItem defaults to taxed when the flag is absent — the safe direction', async () => {
    // Silently exempting an item would under-charge tax the restaurant still owes.
    const res = mockRes();
    await createItem(mockReq(restaurantId, {
      category: 'Punjabi Paneer', name: 'Paneer Tikka', price: 240,
    }), res, boom);
    const saved = await MenuItem.findById(res._json._id).lean();
    assert.equal(saved.taxExempt, false);
  });

  it('updateItem can turn it ON for an item that already exists', async () => {
    // The real case: 416 items already on the menu, and the cold drinks among them
    // need fixing without being recreated.
    const item = await MenuItem.create({
      restaurantId, category: 'Coldrinks', name: 'Red Bull', price: 125,
    });
    assert.equal(item.taxExempt, false);

    const res = mockRes();
    await updateItem(mockReq(restaurantId, { taxExempt: true }, { itemId: String(item._id) }), res, boom);

    const saved = await MenuItem.findById(item._id).lean();
    assert.equal(saved.taxExempt, true, 'without taxExempt in the allowlist this is silently dropped');
  });

  it('updateItem can turn it OFF again', async () => {
    // A one-way switch would be its own trap: an item wrongly marked exempt could
    // never be corrected from the UI.
    const item = await MenuItem.create({
      restaurantId, category: 'Coldrinks', name: 'Wrongly exempt', price: 50, taxExempt: true,
    });
    const res = mockRes();
    await updateItem(mockReq(restaurantId, { taxExempt: false }, { itemId: String(item._id) }), res, boom);
    const saved = await MenuItem.findById(item._id).lean();
    assert.equal(saved.taxExempt, false);
  });

  it('an update that does not mention taxExempt leaves it alone', async () => {
    // Editing a price must not quietly re-tax a bottle.
    const item = await MenuItem.create({
      restaurantId, category: 'Coldrinks', name: '200 ML Coldrinks', price: 10, taxExempt: true,
    });
    const res = mockRes();
    await updateItem(mockReq(restaurantId, { price: 12 }, { itemId: String(item._id) }), res, boom);
    const saved = await MenuItem.findById(item._id).lean();
    assert.equal(saved.price, 12);
    assert.equal(saved.taxExempt, true);
  });
});

describe('what the customer is actually charged', () => {
  // The point of the flag. Hand-computed from the documented arithmetic, never read
  // back from the implementation.
  let computeBill;
  before(async () => { ({ computeBill } = await import('../shared/billingMath.js')); });

  it('a ₹35 bottle at 5% GST is billed ₹35, not ₹36.75', async () => {
    const bill = computeBill({
      items: [{ name: '750Ml Coldrinks', qty: 1, unitPrice: 35, taxExempt: true }],
      gstRatePercent: 5,
    });
    assert.equal(bill.gstAmount, 0, 'a bottle at MRP must attract no second tax');
    assert.equal(bill.grandTotal, 35);
  });

  it('the same bottle WITHOUT the flag is taxed — proving the flag is what does it', async () => {
    const bill = computeBill({
      items: [{ name: '750Ml Coldrinks', qty: 1, unitPrice: 35 }],
      gstRatePercent: 5,
    });
    assert.ok(bill.gstAmount > 0, 'positive control: 5% of 35 is 1.75');
    assert.equal(bill.grandTotal, 37, '35 + 1.75 = 36.75, rounded to the rupee');
  });

  it('a mixed bill taxes only the kitchen items', async () => {
    // 240 paneer (taxed) + 35 bottle (exempt). 5% of 240 = 12. Total 240+35+12 = 287.
    const bill = computeBill({
      items: [
        { name: 'Paneer Tikka', qty: 1, unitPrice: 240 },
        { name: '750Ml Coldrinks', qty: 1, unitPrice: 35, taxExempt: true },
      ],
      gstRatePercent: 5,
    });
    assert.equal(bill.gstAmount, 12, 'tax base is 240, not 275');
    assert.equal(bill.grandTotal, 287);
  });

  it('quantity scales the exemption — 4 bottles are still untaxed', async () => {
    const bill = computeBill({
      items: [{ name: '200 ML Coldrinks', qty: 4, unitPrice: 10, taxExempt: true }],
      gstRatePercent: 5,
    });
    assert.equal(bill.gstAmount, 0);
    assert.equal(bill.grandTotal, 40);
  });
});
