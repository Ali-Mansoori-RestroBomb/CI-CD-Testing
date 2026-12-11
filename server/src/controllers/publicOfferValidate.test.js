/**
 * TDD: publicOfferValidate — server-side test for GET #4
 *
 * Run: cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test src/controllers/publicOfferValidate.test.js
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';

// The controller we are about to create
import { validateOffer } from './public.controller.js';
import Offer from '../models/Offer.js';

let mongod;
let app;

const RID = new mongoose.Types.ObjectId();
const ITEM_ID = new mongoose.Types.ObjectId();

const VALID_ITEMS = [{ menuItemId: ITEM_ID.toString(), quantity: 2, price: 150 }];
const VALID_SUBTOTAL = 300;

function makeApp() {
  const a = express();
  a.use(express.json());
  a.post('/public/restaurants/:restaurantId/offers/validate', validateOffer);
  return a;
}

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY },
  });
  await mongoose.connect(mongod.getUri());
  app = makeApp();
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Offer.deleteMany({});
});

describe('POST /public/restaurants/:restaurantId/offers/validate', () => {
  it('returns ok:true with discountAmount + label for a valid percentage code', async () => {
    const now = new Date();
    await Offer.create({
      restaurantId: RID,
      label: '10% off',
      type: 'percentage',
      value: 10,
      code: 'SAVE10',
      startAt: new Date(now.getTime() - 1000),
      endAt: new Date(now.getTime() + 86400000),
      isActive: true,
    });

    const { default: request } = await import('supertest');
    const res = await request(app)
      .post(`/public/restaurants/${RID}/offers/validate`)
      .send({ code: 'SAVE10', items: VALID_ITEMS, subtotal: VALID_SUBTOTAL });

    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.label, '10% off');
    assert.ok(res.body.discountAmount > 0, 'discountAmount should be > 0');
    assert.equal(res.body.discountAmount, 30); // 10% of 300
  });

  it('returns 400 for a wrong/nonexistent code', async () => {
    const { default: request } = await import('supertest');
    const res = await request(app)
      .post(`/public/restaurants/${RID}/offers/validate`)
      .send({ code: 'BADCODE', items: VALID_ITEMS, subtotal: VALID_SUBTOTAL });

    assert.equal(res.status, 400);
    assert.ok(res.body.error, 'should have error field');
    assert.match(res.body.error, /invalid or expired/i);
  });

  it('returns 400 for an expired code', async () => {
    const past = new Date(Date.now() - 86400000);
    await Offer.create({
      restaurantId: RID,
      label: 'Expired Deal',
      type: 'fixed',
      value: 50,
      code: 'EXPIRED50',
      startAt: new Date(past.getTime() - 1000),
      endAt: past,
      isActive: true,
    });

    const { default: request } = await import('supertest');
    const res = await request(app)
      .post(`/public/restaurants/${RID}/offers/validate`)
      .send({ code: 'EXPIRED50', items: VALID_ITEMS, subtotal: VALID_SUBTOTAL });

    assert.equal(res.status, 400);
    assert.match(res.body.error, /invalid or expired/i);
  });

  it('returns 400 when subtotal is below minOrderAmount', async () => {
    const now = new Date();
    await Offer.create({
      restaurantId: RID,
      label: 'Min 500',
      type: 'fixed',
      value: 100,
      code: 'BIG500',
      startAt: new Date(now.getTime() - 1000),
      endAt: new Date(now.getTime() + 86400000),
      minOrderAmount: 500,
      isActive: true,
    });

    const { default: request } = await import('supertest');
    const res = await request(app)
      .post(`/public/restaurants/${RID}/offers/validate`)
      .send({ code: 'BIG500', items: VALID_ITEMS, subtotal: 300 }); // 300 < 500

    assert.equal(res.status, 400);
    assert.match(res.body.error, /minimum order of ₹500/i);
  });
});
