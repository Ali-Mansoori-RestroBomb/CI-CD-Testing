import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  await import('../models/Restaurant.js');
  await import('../models/MenuItem.js');
  await import('../models/Order.js');
  await import('../models/AggregatorAlert.js');
});

after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

beforeEach(async () => {
  for (const coll of Object.values(mongoose.connection.collections)) {
    await coll.deleteMany({});
  }
});

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

async function seedOrder(status) {
  const Order = mongoose.model('Order');
  return Order.create({
    restaurantId: new mongoose.Types.ObjectId(),
    orderType: 'delivery',
    source: 'swiggy',
    externalVendor: 'swiggy',
    externalOrderId: 'SW-STATUS-1',
    status,
    items: [{ name: 'X', price: 100, quantity: 1 }],
    subtotal: 100,
    total: 100,
  });
}

describe('aggregator.webhook.controller.receiveStatusUpdate', () => {
  it('returns {ok:true, reason:"noop"} when order is already in the mapped state', async () => {
    const { receiveStatusUpdate } = await import('./aggregator.webhook.controller.js');
    await seedOrder('delivered');

    const req = { body: { vendor: 'swiggy', orderId: 'SW-STATUS-1', status: 'delivered' } };
    const res = makeRes();
    await receiveStatusUpdate(req, res);

    assert.deepEqual(res.body, { ok: true, reason: 'noop' });
  });

  it('returns {ok:false, reason:"terminal_state"} when order is already terminal and mapped differs', async () => {
    const { receiveStatusUpdate } = await import('./aggregator.webhook.controller.js');
    // Order is already cancelled on our side; upstream now says delivered.
    await seedOrder('cancelled');

    const req = { body: { vendor: 'swiggy', orderId: 'SW-STATUS-1', status: 'delivered' } };
    const res = makeRes();
    await receiveStatusUpdate(req, res);

    assert.deepEqual(res.body, { ok: false, reason: 'terminal_state' });
  });

  it('returns {ok:false, reason:"internal_error"} when the DB throws', async () => {
    const { receiveStatusUpdate } = await import('./aggregator.webhook.controller.js');
    const Order = mongoose.model('Order');
    const original = Order.findOne;
    Order.findOne = () => {
      throw new Error('boom');
    };
    try {
      const req = { body: { vendor: 'swiggy', orderId: 'SW-STATUS-1', status: 'delivered' } };
      const res = makeRes();
      await receiveStatusUpdate(req, res);

      assert.deepEqual(res.body, { ok: false, reason: 'internal_error' });
    } finally {
      Order.findOne = original;
    }
  });
});
