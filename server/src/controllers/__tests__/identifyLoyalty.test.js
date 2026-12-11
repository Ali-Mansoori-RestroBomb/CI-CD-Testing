import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Brain unavailable — identify returns null, budget allows. We only assert the
// loyaltyPoints surfaced from Mongo, independent of the brain.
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
    name: 'Loyal Cafe',
    owner: { name: 'O', email: `l-${Date.now()}-${Math.random()}@x.com`, phone: '9', passwordHash: 'h' },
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

test('returning customer payload carries loyaltyPoints', async () => {
  await Customer.create({ restaurantId: rid, phone: '7977038084', name: 'sahil', loyaltyPoints: 146 });
  const res = await request(app()).post(`/pc/${rid}/customers/identify`).send({ phone: '7977038084' });
  expect(res.status).toBe(200);
  expect(res.body.isReturning).toBe(true);
  expect(res.body.customer.loyaltyPoints).toBe(146);
});

test('new customer payload carries loyaltyPoints 0', async () => {
  const res = await request(app()).post(`/pc/${rid}/customers/identify`).send({ phone: '8888888888' });
  expect(res.status).toBe(201);
  expect(res.body.isReturning).toBe(false);
  expect(res.body.customer.loyaltyPoints).toBe(0);
});
