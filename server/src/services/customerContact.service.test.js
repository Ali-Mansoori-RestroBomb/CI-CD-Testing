import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Customer, upsertCustomerContact;
const rid = new mongoose.Types.ObjectId();

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Customer } = await import('../models/Customer.js'));
  ({ upsertCustomerContact } = await import('./customerContact.service.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Customer.deleteMany({}); });

describe('upsertCustomerContact', () => {
  it('creates a customer with the name + phone', async () => {
    const c = await upsertCustomerContact(rid, { phone: '9800000001', name: 'Ravi Kumar' });
    assert.equal(c.phone, '9800000001');
    assert.equal(c.name, 'Ravi Kumar');
    const inDb = await Customer.findOne({ restaurantId: rid, phone: '9800000001' }).lean();
    assert.equal(inDb.name, 'Ravi Kumar', 'name persisted (the reported bug)');
  });

  it('fills a BLANK name on a customer created earlier by loyalty (phone-only)', async () => {
    await Customer.create({ restaurantId: rid, phone: '9800000002', name: '', loyaltyPoints: 24 });
    const c = await upsertCustomerContact(rid, { phone: '9800000002', name: 'Now Named' });
    assert.equal(c.name, 'Now Named');
    assert.equal(c.loyaltyPoints, 24, 'existing loyalty points preserved');
  });

  it('never clobbers an existing real name', async () => {
    await Customer.create({ restaurantId: rid, phone: '9800000003', name: 'Existing Name' });
    const c = await upsertCustomerContact(rid, { phone: '9800000003', name: 'Different Name' });
    assert.equal(c.name, 'Existing Name');
  });

  it('does not touch order counters / spend', async () => {
    await Customer.create({ restaurantId: rid, phone: '9800000004', name: '', orderCount: 5, totalSpend: 999 });
    const c = await upsertCustomerContact(rid, { phone: '9800000004', name: 'X' });
    assert.equal(c.orderCount, 5);
    assert.equal(c.totalSpend, 999);
  });

  it('returns null when there is no phone', async () => {
    assert.equal(await upsertCustomerContact(rid, { name: 'No Phone' }), null);
    assert.equal(await Customer.countDocuments({}), 0);
  });

  it('is idempotent — a second save with the same name changes nothing material', async () => {
    await upsertCustomerContact(rid, { phone: '9800000005', name: 'Anu' });
    const c2 = await upsertCustomerContact(rid, { phone: '9800000005', name: 'Anu' });
    assert.equal(c2.name, 'Anu');
    assert.equal(await Customer.countDocuments({ restaurantId: rid, phone: '9800000005' }), 1);
  });
});
