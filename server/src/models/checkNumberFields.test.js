import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, TableSession;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('./Order.js'));
  ({ default: TableSession } = await import('./TableSession.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });

describe('check-number fields', () => {
  it('Order defaults roundSeq 1 and leaves checkNumber unset', async () => {
    const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderType: 'counter', items: [] });
    assert.equal(o.roundSeq, 1);
    assert.equal(o.checkNumber, undefined);
  });
  it('Order stores a check number + round seq', async () => {
    const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [], orderNumber: 'ORD-0100-2', checkNumber: 'ORD-0100', roundSeq: 2 });
    assert.equal(o.checkNumber, 'ORD-0100');
    assert.equal(o.roundSeq, 2);
  });
  it('TableSession defaults roundCount 0 + null checkNumber', async () => {
    const s = await TableSession.create({ restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId() });
    assert.equal(s.roundCount, 0);
    assert.equal(s.checkNumber, null);
  });
});
