/**
 * patchSessionGuest: saving customer name + phone on a table's open session must land the
 * name on the Customer record (Customers page), not only the TableSession — the reported
 * "only the number saves, not the name" bug.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Restaurant, Table, TableSession, Customer, patchSessionGuest;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  ({ default: Table } = await import('../models/Table.js'));
  ({ default: TableSession } = await import('../models/TableSession.js'));
  ({ default: Customer } = await import('../models/Customer.js'));
  ({ patchSessionGuest } = await import('./table.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

function mockRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}
const req = (restaurantId, tableId, body) => ({
  params: { restaurantId: String(restaurantId), tableId: String(tableId) },
  user: { restaurantId: String(restaurantId), id: String(new mongoose.Types.ObjectId()), name: 'Cashier' },
  body,
  app: { get: () => null }, // no socket.io in the test
});

async function seed() {
  const restaurant = await Restaurant.create({
    name: 'T', slug: 't-' + Date.now(),
    owner: { name: 'O', email: `o-${Date.now()}@x.c`, phone: '1', passwordHash: 'h' },
  });
  const table = await Table.create({ restaurantId: restaurant._id, number: 1, token: 'tok-' + Date.now() });
  const session = await TableSession.create({ restaurantId: restaurant._id, tableId: table._id, endedAt: null });
  return { restaurant, table, session };
}

describe('patchSessionGuest → Customer', () => {
  it('saves BOTH name and phone onto the Customer record', async () => {
    const { restaurant, table } = await seed();
    const res = mockRes();
    await patchSessionGuest(req(restaurant._id, table._id, { customerName: 'Ravi Kumar', customerPhone: '9800000001' }), res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 200);

    const cust = await Customer.findOne({ restaurantId: restaurant._id, phone: '9800000001' }).lean();
    assert.ok(cust, 'a Customer record exists');
    assert.equal(cust.name, 'Ravi Kumar', 'the NAME is saved (was the bug), not just the number');
    assert.equal(cust.phone, '9800000001');
  });

  it('fills a blank name on a customer previously created by loyalty (phone-only)', async () => {
    const { restaurant, table } = await seed();
    await Customer.create({ restaurantId: restaurant._id, phone: '9800000002', name: '', loyaltyPoints: 30 });
    const res = mockRes();
    await patchSessionGuest(req(restaurant._id, table._id, { customerName: 'Sana', customerPhone: '9800000002' }), res, (e) => { if (e) throw e; });

    const cust = await Customer.findOne({ restaurantId: restaurant._id, phone: '9800000002' }).lean();
    assert.equal(cust.name, 'Sana');
    assert.equal(cust.loyaltyPoints, 30, 'loyalty points preserved');
  });
});
