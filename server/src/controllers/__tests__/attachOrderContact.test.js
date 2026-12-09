import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import Order from '../../models/Order.js';
import Customer from '../../models/Customer.js';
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
  await Customer.deleteMany({});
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

// Kiosk / QR contact never reached the Customers page (Benne Podi Ahmedabad:
// 61 kiosk phone numbers, 0 customers). It now creates/enriches the Customer.
test('saves the customer and links the order', async () => {
  await request(app()).post(`/pc/${rid}/orders/${orderId}/contact`).send({ phone: '9812345678', name: 'Sahil' });
  const c = await Customer.findOne({ restaurantId: rid, phone: '9812345678' }).lean();
  expect(c).toBeTruthy();
  expect(c.name).toBe('Sahil');
  expect(c.orderCount).toBe(1);
  expect(c.totalSpend).toBe(20);
  const o = await Order.findById(orderId).lean();
  expect(String(o.customerId)).toBe(String(c._id));
});

test('a returning customer is counted again and keeps their stored name', async () => {
  await Customer.create({ restaurantId: rid, phone: '9812345678', name: 'Sahil Shah', orderCount: 3, totalSpend: 300 });
  await request(app()).post(`/pc/${rid}/orders/${orderId}/contact`).send({ phone: '9812345678', name: 'S' });
  const c = await Customer.findOne({ restaurantId: rid, phone: '9812345678' }).lean();
  expect(c.name).toBe('Sahil Shah');
  expect(c.orderCount).toBe(4);
  expect(await Customer.countDocuments({ restaurantId: rid })).toBe(1);
});
