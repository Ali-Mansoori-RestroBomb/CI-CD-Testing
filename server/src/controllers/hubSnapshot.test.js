// server/src/controllers/hubSnapshot.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildSnapshot, isDesignatedHub } from './hubSnapshot.controller.js';

let mongoServer, Restaurant, Staff, MenuItem, Table, restaurant;
const HUB_TOKEN = 'tok-hub';
const OTHER_TOKEN = 'tok-other';

describe('hubSnapshot — isDesignatedHub', () => {
  test('only the designated agent qualifies', () => {
    const r = { flags: { offlineHub: true }, hub: { agentId: 'a-1' }, printAgents: [{ token: 't', agentId: 'a-1' }] };
    assert.equal(isDesignatedHub(r, 't'), true);
  });

  test('a paired but undesignated agent does not', () => {
    const r = { flags: { offlineHub: true }, hub: { agentId: 'a-1' }, printAgents: [{ token: 't2', agentId: 'a-2' }] };
    assert.equal(isDesignatedHub(r, 't2'), false);
  });

  test('the flag being off disqualifies even the designated agent', () => {
    const r = { flags: { offlineHub: false }, hub: { agentId: 'a-1' }, printAgents: [{ token: 't', agentId: 'a-1' }] };
    assert.equal(isDesignatedHub(r, 't'), false);
  });

  test('no designation at all disqualifies', () => {
    const r = { flags: { offlineHub: true }, hub: { agentId: null }, printAgents: [{ token: 't', agentId: 'a-1' }] };
    assert.equal(isDesignatedHub(r, 't'), false);
  });
});

describe('hubSnapshot — buildSnapshot', () => {
  before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    ({ default: Restaurant } = await import('../models/Restaurant.js'));
    ({ default: Staff } = await import('../models/Staff.js'));
    ({ default: MenuItem } = await import('../models/MenuItem.js'));
    ({ default: Table } = await import('../models/Table.js'));
    restaurant = await Restaurant.create({
      name: 'Snapshot Test', slug: 'snap-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'owner-hash' },
      plan: { tier: 'growth', isActive: true },
      flags: { offlineHub: true },
      printAgents: [{ token: HUB_TOKEN, agentId: 'a-1', platform: 'windows', createdAt: new Date() }],
      hub: { agentId: 'a-1', port: 7180 },
    });
    await Staff.create([
      { restaurantId: restaurant._id, name: 'Cashier', email: 'c@x.com', passwordHash: 'cash-hash', role: 'cashier', isActive: true },
      { restaurantId: restaurant._id, name: 'Gone', email: 'g@x.com', passwordHash: 'gone-hash', role: 'cashier', isActive: false },
    ]);
    await MenuItem.create({
      restaurantId: restaurant._id,
      category: 'Starters',
      name: 'Paneer Tikka',
      price: 240,
      isAvailable: true,
      availabilityMode: 'auto',
      courseOrder: 1,
      stationName: 'Grill',
      imageUrl: 'https://cdn.example.com/paneer-tikka.jpg',
      modifierGroups: [
        { id: 'mg-1', name: 'Spice level', required: false, min: 0, max: 1, options: [{ id: 'opt-1', label: 'Extra spicy', priceAdjust: 0 }] },
      ],
    });
    await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 7,
      label: 'T7',
      floorOrWing: 'Ground',
      isAc: true,
      capacity: 4,
      tableType: 'dine_in',
    });
  });

  after(async () => { await mongoose.disconnect(); await mongoServer?.stop(); });

  test('carries the owner and active staff, with their hashes', async () => {
    const snap = await buildSnapshot(restaurant._id);
    const emails = snap.staff.map((s) => s.email).sort();
    assert.deepEqual(emails, ['c@x.com', 'o@x.com']);
    assert.equal(snap.staff.find((s) => s.email === 'o@x.com').role, 'owner');
    assert.ok(snap.staff.every((s) => typeof s.passwordHash === 'string' && s.passwordHash.length > 0));
  });

  test('omits deactivated staff — a sacked cashier must not be able to log in on the hub', async () => {
    const snap = await buildSnapshot(restaurant._id);
    assert.ok(!snap.staff.some((s) => s.email === 'g@x.com'));
  });

  test('never leaks the shop secrets that live on the same document', async () => {
    const snap = await buildSnapshot(restaurant._id);
    const serialised = JSON.stringify(snap);
    for (const secret of ['tokenSecret', 'printAgents', 'paymentGateway', 'integrations']) {
      assert.ok(!serialised.includes(secret), `snapshot must not carry ${secret}`);
    }
  });

  test('the version changes when the shop changes, so a stale hub is detectable', async () => {
    const a = await buildSnapshot(restaurant._id);
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { name: 'Renamed' } });
    const b = await buildSnapshot(restaurant._id);
    assert.notEqual(a.version, b.version);
  });

  test('a menu item carries the fields the POS actually reads — not a select full of typos', async () => {
    const snap = await buildSnapshot(restaurant._id);
    const item = snap.menuItems.find((m) => m.name === 'Paneer Tikka');
    assert.ok(item, 'the seeded menu item must be present');
    assert.equal(item.name, 'Paneer Tikka');
    assert.equal(item.category, 'Starters');
    assert.equal(item.price, 240);
    assert.equal(item.isAvailable, true);
    assert.equal(item.imageUrl, 'https://cdn.example.com/paneer-tikka.jpg');
  });

  test('a table carries its number and label — not a select full of typos', async () => {
    const snap = await buildSnapshot(restaurant._id);
    const table = snap.tables.find((t) => t.label === 'T7');
    assert.ok(table, 'the seeded table must be present');
    assert.equal(table.tableNumber, 7);
    assert.equal(table.label, 'T7');
  });
});
