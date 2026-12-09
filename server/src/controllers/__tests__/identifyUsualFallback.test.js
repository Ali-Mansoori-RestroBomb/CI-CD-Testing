import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Brain unavailable (dev): identify returns null, budget allows — the Mongo
// fallback must still surface the customer's last order for "Your usual".
vi.mock('../../services/brainClient.js', () => ({ brain: { identify: vi.fn().mockResolvedValue(null) } }));
vi.mock('../../services/brainBudget.js', () => ({ checkAndIncrementBrainBudget: vi.fn().mockResolvedValue({ allowed: true }) }));

const { default: Restaurant } = await import('../../models/Restaurant.js');
const { default: Customer } = await import('../../models/Customer.js');
const { default: Order } = await import('../../models/Order.js');
const { identifyCustomer } = await import('../public.controller.js');

let mongo;
let rid;

beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), Customer.deleteMany({}), Order.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Usual Cafe',
    owner: { name: 'O', email: `u-${Date.now()}-${Math.random()}@x.com`, phone: '9', passwordHash: 'h' },
    plan: { tier: 'custom', isActive: true, featureOverrides: { repeatCustomer: true } },
  });
  rid = r._id.toString();
});

function app() {
  const a = express();
  a.use(express.json());
  a.post('/pc/:restaurantId/customers/identify', identifyCustomer);
  return a;
}

test('falls back to Mongo last order when the brain has no history', async () => {
  await Customer.create({ restaurantId: rid, phone: '7977038084', name: 'sahil' });
  const menuItemId = new mongoose.Types.ObjectId();
  await Order.create({
    restaurantId: rid, orderType: 'counter', intake: 'self_qr',
    customerPhone: '7977038084',
    items: [{ menuItemId, name: 'Omelette', price: 100, quantity: 2 }],
    subtotal: 200, total: 200, status: 'served',
  });

  const res = await request(app()).post(`/pc/${rid}/customers/identify`).send({ phone: '7977038084' });
  expect(res.status).toBe(200);
  expect(res.body.brain?.last_order_items?.length).toBe(1);
  expect(res.body.brain.last_order_items[0]).toMatchObject({ name: 'Omelette', quantity: 2 });
  expect(res.body.brain.last_order_items[0].menuItemId).toBe(menuItemId.toString());
});

test('no fallback items when the customer has no orders', async () => {
  await Customer.create({ restaurantId: rid, phone: '7977038084', name: 'sahil' });
  const res = await request(app()).post(`/pc/${rid}/customers/identify`).send({ phone: '7977038084' });
  expect(res.body.brain?.last_order_items?.length ?? 0).toBe(0);
});
