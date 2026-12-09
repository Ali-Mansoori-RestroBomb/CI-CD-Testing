import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Mock the gateway status call + side-effect services (print/push) so the endpoint
// is exercised without a real gateway or printer.
const statusMock = vi.fn();
vi.mock('../../services/payment.service.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getGatewayOrderStatus: (...a) => statusMock(...a) };
});
vi.mock('../../services/printer.service.js', () => ({ printOrderReceipt: vi.fn(), PRINT_RESTAURANT_FIELDS: 'name settings' }));
vi.mock('../../services/kot.service.js', () => ({ printOrderKOT: vi.fn() }));
vi.mock('../../services/push.service.js', () => ({ sendPushForNewOrder: vi.fn().mockResolvedValue() }));

const { default: Order } = await import('../../models/Order.js');
const { confirmPaymentStatus } = await import('../payment.controller.js');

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
    status: 'payment_pending',
    payment: { method: 'phonepe', status: 'created', gatewayOrderId: 'order_ORD-1', amount: 2000 },
  });
  orderId = o._id.toString();
  statusMock.mockReset();
});

function app() {
  const a = express();
  a.use(express.json());
  a.post('/pc/:restaurantId/payments/status', confirmPaymentStatus);
  return a;
}

test('confirms a COMPLETED order → marks paid, idempotent on re-call', async () => {
  statusMock.mockResolvedValue({ state: 'COMPLETED' });
  const res1 = await request(app()).post(`/pc/${rid}/payments/status`).send({ orderId });
  expect(res1.body.status).toBe('paid');
  const o1 = await Order.findById(orderId).lean();
  expect(o1.payment.status).toBe('paid');
  expect(o1.status).toBe('received');

  const res2 = await request(app()).post(`/pc/${rid}/payments/status`).send({ orderId });
  expect(res2.body.status).toBe('paid'); // idempotent
});

test('PENDING leaves the order unpaid', async () => {
  statusMock.mockResolvedValue({ state: 'PENDING' });
  const res = await request(app()).post(`/pc/${rid}/payments/status`).send({ orderId });
  expect(res.body.status).toBe('pending');
  const o = await Order.findById(orderId).lean();
  expect(o.payment.status).not.toBe('paid');
});

test('FAILED marks payment failed', async () => {
  statusMock.mockResolvedValue({ state: 'FAILED' });
  const res = await request(app()).post(`/pc/${rid}/payments/status`).send({ orderId });
  expect(res.body.status).toBe('failed');
  const o = await Order.findById(orderId).lean();
  expect(o.payment.status).toBe('failed');
});
