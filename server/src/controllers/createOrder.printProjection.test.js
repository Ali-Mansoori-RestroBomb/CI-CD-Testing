// Kiosk / QR / customer-app bills printed without the logo and mobile number
// (Benne Podi Ahmedabad, ORD-0022): createOrder read the restaurant with a
// narrow hand-written projection, while the receipt builder needs every field
// in PRINT_RESTAURANT_FIELDS. Pin that the two can never drift apart again, and
// that the merged projection is one Mongo accepts (no parent/child collision).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, CREATE_ORDER_RESTAURANT_FIELDS, PRINT_RESTAURANT_FIELDS;

before(async () => {
  process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ CREATE_ORDER_RESTAURANT_FIELDS } = await import('./order.controller.js'));
  ({ PRINT_RESTAURANT_FIELDS } = await import('../services/printer.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

test('createOrder fetches every field the printed bill reads', () => {
  const have = new Set(CREATE_ORDER_RESTAURANT_FIELDS.split(' '));
  for (const f of PRINT_RESTAURANT_FIELDS.split(' ').filter(Boolean)) {
    const covered = have.has(f) || [...have].some((p) => f.startsWith(`${p}.`));
    assert.ok(covered, `createOrder's restaurant projection is missing "${f}" — it would vanish from kiosk/QR bills`);
  }
  for (const f of ['paymentConfig', 'plan', 'location']) assert.ok(have.has(f), `createOrder needs ${f}`);
});

test('the projection is valid and returns logo + owner phone', async () => {
  const r = await Restaurant.create({
    name: 'Bennepodi', slug: `bp-${Date.now()}`,
    owner: { name: 'O', email: `o-${Date.now()}@x.com`, phone: '7016774985', passwordHash: 'h' },
    plan: { tier: 'starter', isActive: true },
    logo: 'https://cdn/logo.png', logoPrint: { escpos: 'AAAA', width: 8, height: 1 },
    paymentConfig: { upiId: 'bp@upi' },
  });
  const got = await Restaurant.findById(r._id).select(CREATE_ORDER_RESTAURANT_FIELDS).lean();
  assert.equal(got.owner.phone, '7016774985');
  assert.equal(got.logo, 'https://cdn/logo.png');
  assert.equal(got.logoPrint.escpos, 'AAAA');
  assert.equal(got.paymentConfig.upiId, 'bp@upi');
});
