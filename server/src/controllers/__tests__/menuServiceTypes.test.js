import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { normalizeServiceTypes, deriveTakeawayOnly } from '../../utils/serviceTypes.js';

describe('normalizeServiceTypes', () => {
  test('absent means the caller is not changing the field', () => {
    assert.deepEqual(normalizeServiceTypes(undefined), { ok: true, action: 'ignore' });
  });

  test('null clears back to unrestricted', () => {
    assert.deepEqual(normalizeServiceTypes(null), { ok: true, action: 'clear' });
  });

  test('all three is stored as unrestricted, not as a full array', () => {
    // Keeps "absent = all" true for items saved through the new UI, so the
    // invariant does not quietly become "absent OR full array".
    assert.deepEqual(
      normalizeServiceTypes(['dine_in', 'takeaway', 'delivery']),
      { ok: true, action: 'clear' }
    );
  });

  test('a real subset is kept', () => {
    assert.deepEqual(
      normalizeServiceTypes(['takeaway', 'delivery']),
      { ok: true, action: 'set', value: ['takeaway', 'delivery'] }
    );
  });

  test('order is canonical, not the order the caller sent', () => {
    assert.deepEqual(
      normalizeServiceTypes(['delivery', 'dine_in']),
      { ok: true, action: 'set', value: ['dine_in', 'delivery'] }
    );
  });

  test('duplicates are collapsed rather than rejected', () => {
    assert.deepEqual(
      normalizeServiceTypes(['takeaway', 'takeaway']),
      { ok: true, action: 'set', value: ['takeaway'] }
    );
  });

  test('an empty array is refused', () => {
    assert.deepEqual(
      normalizeServiceTypes([]),
      { ok: false, error: 'Pick at least one service type' }
    );
  });

  test('an unknown value is refused and named', () => {
    assert.deepEqual(
      normalizeServiceTypes(['dine_in', 'drive_thru']),
      { ok: false, error: 'Unknown service type: drive_thru' }
    );
  });

  test('a non-array is refused', () => {
    assert.deepEqual(
      normalizeServiceTypes('dine_in'),
      { ok: false, error: 'serviceTypes must be an array' }
    );
  });
});

describe('deriveTakeawayOnly', () => {
  test('unrestricted is not takeaway-only', () => {
    assert.equal(deriveTakeawayOnly(undefined), false);
    assert.equal(deriveTakeawayOnly([]), false);
  });

  test('anything without dine_in is takeaway-only', () => {
    assert.equal(deriveTakeawayOnly(['takeaway', 'delivery']), true);
    assert.equal(deriveTakeawayOnly(['delivery']), true);
  });

  test('anything with dine_in is not', () => {
    assert.equal(deriveTakeawayOnly(['dine_in']), false);
    assert.equal(deriveTakeawayOnly(['dine_in', 'takeaway']), false);
  });
});

describe('MenuItem.serviceTypes persistence', () => {
  let mongo;
  let MenuItem;
  const rid = () => new mongoose.Types.ObjectId();

  before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    MenuItem = (await import('../../models/MenuItem.js')).default;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongo.stop();
  });

  test('an item saved with no serviceTypes has no field at all', async () => {
    // The core no-regression guarantee: absent, not an empty or full array.
    // If Mongoose ever wrote a default here, every existing menu item would
    // gain a value and the "absent = all three" reading would break.
    const item = await MenuItem.create({
      restaurantId: rid(), name: 'Pav Bhaji', category: 'Mains', price: 120,
    });
    const raw = await mongoose.connection.db.collection('menuitems').findOne({ _id: item._id });
    assert.equal('serviceTypes' in raw, false);
  });

  test('a subset round-trips', async () => {
    const item = await MenuItem.create({
      restaurantId: rid(), name: 'Sizzler', category: 'Mains', price: 580,
      serviceTypes: ['takeaway', 'delivery'],
    });
    const found = await MenuItem.findById(item._id).lean();
    assert.deepEqual(found.serviceTypes, ['takeaway', 'delivery']);
  });

  test('an unknown value is rejected by the schema', async () => {
    await assert.rejects(
      MenuItem.create({
        restaurantId: rid(), name: 'X', category: 'Mains', price: 10,
        serviceTypes: ['drive_thru'],
      }),
      // Matches the ValidationError's own message, which names the bad path —
      // not the wrapped "MenuItem validation failed:" prefix.
      /not a valid enum value/i
    );
  });

  test('$unset actually removes the restriction', async () => {
    // The reason the controller uses $unset rather than $set: undefined —
    // Mongoose drops undefined from $set, leaving the old value in place.
    const item = await MenuItem.create({
      restaurantId: rid(), name: 'Thali', category: 'Mains', price: 200,
      serviceTypes: ['dine_in'],
    });
    await MenuItem.updateOne({ _id: item._id }, { $unset: { serviceTypes: 1 } });
    const raw = await mongoose.connection.db.collection('menuitems').findOne({ _id: item._id });
    assert.equal('serviceTypes' in raw, false);
  });
});
