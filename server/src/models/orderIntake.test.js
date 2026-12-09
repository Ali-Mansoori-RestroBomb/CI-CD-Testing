import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Order from './Order.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

const base = () => ({
  restaurantId: new mongoose.Types.ObjectId(),
  orderType: 'counter',
  items: [{ name: 'Tea', price: 20, quantity: 1 }],
  subtotal: 20, total: 20,
});

describe('Order.intake', () => {
  it('defaults to pos', () => {
    const o = new Order(base());
    assert.equal(o.intake, 'pos');
  });
  it('accepts self_qr', () => {
    const o = new Order({ ...base(), intake: 'self_qr' });
    assert.equal(o.intake, 'self_qr');
  });
  it('rejects an out-of-enum intake', async () => {
    const o = new Order({ ...base(), intake: 'telepathy' });
    await assert.rejects(() => o.validate());
  });
});
