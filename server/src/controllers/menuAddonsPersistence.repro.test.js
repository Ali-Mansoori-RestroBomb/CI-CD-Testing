/**
 * Reproduction test: user reports "add-ons section changes don't save" — PATCH
 * looks successful (no error, other fields on the same save persist fine), but
 * reopening the item shows the OLD modifierGroups. Isolate whether
 * updateItem (menu.controller.js) actually persists modifierGroups to Mongo,
 * calling the controller directly (same pattern as menuZonePersistence.test.js)
 * so HTTP/axios serialization is not a confounding variable.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let MenuItem;
let updateItem;

function mockRes() {
  const r = {
    _status: 200,
    _json: undefined,
    status(code) { r._status = code; return r; },
    json(data) { r._json = data; return r; },
  };
  return r;
}

function mockReq(restaurantId, body, params = {}) {
  return {
    params: { restaurantId: String(restaurantId), ...params },
    user: { restaurantId },
    body,
  };
}

describe('menu add-ons (modifierGroups) persistence via updateItem', () => {
  let mongoServer;
  let Restaurant;
  let restaurantId;

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60_000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    ({ updateItem } = await import('./menu.controller.js'));

    const r = await Restaurant.create({
      name: 'Addons Repro',
      owner: { name: 'Owner', email: `addons-${Date.now()}@test.com`, phone: '9000000002', passwordHash: 'hash' },
      plan: { tier: 'growth', isActive: true },
    });
    restaurantId = r._id;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  it('adding a NEW add-on group to an item with none persists after save', async () => {
    const plain = await MenuItem.create({
      restaurantId, name: 'Vada Pav', category: 'Snacks', price: 25,
    });

    // Exact shape MenuItemDrawer.jsx builds (lines 392-425) for a new group.
    const body = {
      name: 'Vada Pav', // other field, changed at the same time — mirrors the user's report
      modifierGroups: [
        {
          id: 'g_1_abc123',
          name: 'Extras',
          required: false,
          min: 0,
          max: 2,
          options: [
            { id: 'opt_0', label: 'Extra Chutney', priceAdjust: 10 },
            { id: 'opt_1', label: 'Extra Fry', priceAdjust: 15 },
          ],
        },
      ],
    };
    const req = mockReq(restaurantId, body, { itemId: String(plain._id) });
    const res = mockRes();
    await updateItem(req, res, (err) => { throw err; });

    assert.equal(res._status, 200, 'expected 200, got ' + res._status + ' body=' + JSON.stringify(res._json));
    // Response body (what the drawer would optimistically trust)
    assert.ok(Array.isArray(res._json.modifierGroups) && res._json.modifierGroups.length === 1,
      'response should echo the saved modifierGroups');

    // Independent re-fetch — the thing that actually matters (what reopening the drawer would show)
    const saved = await MenuItem.findById(plain._id).lean();
    assert.ok(Array.isArray(saved.modifierGroups), 'modifierGroups must be persisted to Mongo, got: ' + JSON.stringify(saved.modifierGroups));
    assert.equal(saved.modifierGroups.length, 1, 'expected 1 group persisted');
    assert.equal(saved.modifierGroups[0].name, 'Extras');
    assert.equal(saved.modifierGroups[0].options.length, 2);
    assert.equal(saved.modifierGroups[0].options[0].label, 'Extra Chutney');
    assert.equal(saved.modifierGroups[0].options[0].priceAdjust, 10);
  });

  it('editing an EXISTING add-on option label/price persists after save', async () => {
    const withGroup = await MenuItem.create({
      restaurantId, name: 'Misal Pav', category: 'Snacks', price: 40,
      modifierGroups: [{
        id: 'g_existing', name: 'Spice level', required: true, min: 1, max: 1,
        options: [{ id: 'opt_mild', label: 'Mild', priceAdjust: 0 }],
      }],
    });

    const body = {
      modifierGroups: [{
        id: 'g_existing',
        name: 'Spice level',
        required: true,
        min: 1,
        max: 1,
        options: [{ id: 'opt_mild', label: 'Extra Mild', priceAdjust: 5 }], // edited label + price
      }],
    };
    const req = mockReq(restaurantId, body, { itemId: String(withGroup._id) });
    const res = mockRes();
    await updateItem(req, res, (err) => { throw err; });

    assert.equal(res._status, 200);
    const saved = await MenuItem.findById(withGroup._id).lean();
    assert.equal(saved.modifierGroups[0].options[0].label, 'Extra Mild',
      'edited option label must persist, got: ' + JSON.stringify(saved.modifierGroups));
    assert.equal(saved.modifierGroups[0].options[0].priceAdjust, 5);
  });

  it('removing all add-on groups (client now sends []) actually clears them', async () => {
    // The other half of the fix: MenuItemDrawer.jsx used to collapse an empty
    // modifierGroups array to `undefined` before sending, which JSON.stringify
    // drops from the request body — so updateItem never saw the field and left
    // the old groups in place. The client fix now sends modifierGroups: []
    // explicitly; this confirms the server correctly clears on that input.
    const withGroup = await MenuItem.create({
      restaurantId, name: 'Cold Coffee', category: 'Beverages', price: 90,
      modifierGroups: [{
        id: 'g_extra', name: 'Extra', required: false, min: 0, max: 2,
        options: [{ id: 'opt_choco', label: 'Extra Chocolate', priceAdjust: 15 }],
      }],
    });

    const req = mockReq(restaurantId, { modifierGroups: [] }, { itemId: String(withGroup._id) });
    const res = mockRes();
    await updateItem(req, res, (err) => { throw err; });

    assert.equal(res._status, 200);
    const saved = await MenuItem.findById(withGroup._id).lean();
    assert.ok(!saved.modifierGroups || saved.modifierGroups.length === 0,
      'modifierGroups must be cleared, got: ' + JSON.stringify(saved.modifierGroups));
  });
});
