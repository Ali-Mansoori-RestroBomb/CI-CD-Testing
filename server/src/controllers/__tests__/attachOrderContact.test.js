import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import Order from '../../models/Order.js';
import { attachOrderContact } from '../public.controller.js';

let mongo;
let rid;
let orderId;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Order.deleteMany({});
  rid = new mongoose.Types.ObjectId().toString();
  const o = await Order.create({
    restaurantId: rid,
    orderType: 'counter',
    intake: 'self_qr',
    items: [{ name: 'Tea', price: 20, quantity: 1 }],
    subtotal: 20, total: 20,
    status: 'received',
  });
  orderId = o._id.toString();
});

function app() {
  const a = express();
  a.use(express.json());
  a.post('/pc/:restaurantId/orders/:orderId/contact', attachOrderContact);
  return a;
}

test('attaches phone (and name when blank) to the order', async () => {
  const res = await request(app()).post(`/pc/${rid}/orders/${orderId}/contact`).send({ phone: '9812345678', name: 'Sahil' });
  expect(res.status).toBe(200);
  const o = await Order.findById(orderId).lean();
  expect(o.customerPhone).toBe('9812345678');
  expect(o.customerName).toBe('Sahil');
});

test('rejects an invalid phone', async () => {
  const res = await request(app()).post(`/pc/${rid}/orders/${orderId}/contact`).send({ phone: '123' });
  expect(res.status).toBe(400);
  const o = await Order.findById(orderId).lean();
  expect(o.customerPhone).toBeFalsy();
});

test('404 for a missing order', async () => {
  const missing = new mongoose.Types.ObjectId().toString();
  const res = await request(app()).post(`/pc/${rid}/orders/${missing}/contact`).send({ phone: '9812345678' });
  expect(res.status).toBe(404);
});
