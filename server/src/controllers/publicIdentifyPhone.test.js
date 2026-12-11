/**
 * identifyCustomer must not save a Customer for a half-typed phone.
 *
 * The customer app called identify on every keystroke, and the server created a
 * Customer for each prefix ("0", "08", "085", ...). 9 Teas Cafe had 335 such
 * records out of 725 on its Customers page (2026-11-05).
 *
 * Run: cd server && node --test src/controllers/publicIdentifyPhone.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';

import { identifyCustomer } from './public.controller.js';
import Restaurant from '../models/Restaurant.js';
import Customer from '../models/Customer.js';

let mongod;
let app;
let rid;

before(async () => {
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  const r = await Restaurant.create({
    name: 'Identify Cafe',
    owner: { name: 'O', email: 'identify-phone@test.com', phone: '9999999960', passwordHash: 'x' },
    plan: { tier: 'starter', isActive: true }, // no repeatCustomer → no brain call
  });
  rid = r._id.toString();
  app = express();
  app.use(express.json());
  app.post('/public/restaurants/:restaurantId/customers/identify', identifyCustomer);
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

const identify = (phone) => request(app).post(`/public/restaurants/${rid}/customers/identify`).send({ phone, name: '' });

describe('identifyCustomer phone validation', () => {
  it('rejects every half-typed prefix and saves no Customer', async () => {
    for (const p of ['0', '08', '085', '1', '12', '123', '766534124', '79772761']) {
      const res = await identify(p);
      assert.equal(res.status, 400, `phone ${p} should be rejected`);
    }
    assert.equal(await Customer.countDocuments({ restaurantId: rid }), 0);
  });

  it('rejects a 10-digit number that is not a mobile (starts 0-5)', async () => {
    const res = await identify('1234567890');
    assert.equal(res.status, 400);
    assert.equal(await Customer.countDocuments({ restaurantId: rid }), 0);
  });

  it('still creates a Customer for a real mobile, in any accepted input form', async () => {
    for (const p of ['9876543210', '+91 98765 43211', '09876543212']) {
      const res = await identify(p);
      assert.ok([200, 201].includes(res.status), `phone ${p} should be accepted (got ${res.status})`);
    }
    assert.equal(await Customer.countDocuments({ restaurantId: rid }), 3);
  });
});
