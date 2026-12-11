import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('GET /reports/gst', () => {
  let mongoServer, app, Order, Restaurant, TableSession, seedHelper;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    // Touch the imports so unused-var lints don't trip; also keep them attached.
    void Restaurant; void TableSession;
    const helpers = await import('../services/_gstReport.test.helpers.js');
    seedHelper = helpers.seedRestaurantForGstTest;
    const { getGstReport } = await import('./gstReport.controller.js');
    app = express();
    app.use(express.json());
    // Auth stub: inject req.user with the restaurantId from the URL params.
    app.get('/test/:restaurantId/reports/gst', (req, _res, next) => {
      req.user = { id: 'test-owner', role: 'owner', restaurantId: req.params.restaurantId };
      next();
    }, getGstReport);
    // Drop the sparse compound unique index that collides on (rid, null, null) for non-aggregator orders.
    await Order.init();
    try { await Order.collection.dropIndex('restaurantId_1_externalVendor_1_externalOrderId_1'); } catch (_) {}
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await mongoose.connection.db.dropDatabase();
    await Order.init();
    try { await Order.collection.dropIndex('restaurantId_1_externalVendor_1_externalOrderId_1'); } catch (_) {}
  });

  test('format=json returns expected shape', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant } = await seedHelper({ counterOrders: 2 });
    const res = await supertest(app)
      .get(`/test/${restaurant._id}/reports/gst?from=2026-04-01&to=2026-04-30&format=json`)
      .expect(200);
    assert.equal(res.body.period.from, '2026-04-01');
    assert.equal(res.body.period.to, '2026-04-30');
    assert.equal(res.body.directSales.b2c.bills, 2);
    assert.ok(res.body.aggregator);
  });

  test('format=csv returns text/csv with attachment disposition', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant } = await seedHelper({ counterOrders: 1 });
    const res = await supertest(app)
      .get(`/test/${restaurant._id}/reports/gst?from=2026-04-01&to=2026-04-30&format=csv`)
      .expect(200);
    assert.match(res.headers['content-type'], /text\/csv/);
    assert.match(res.headers['content-disposition'], /attachment; filename=gst-report-2026-04-01-to-2026-04-30\.csv/);
    assert.match(res.text, /== Summary ==/);
  });

  test('format=pdf returns application/pdf', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant } = await seedHelper({ counterOrders: 1 });
    const res = await supertest(app)
      .get(`/test/${restaurant._id}/reports/gst?from=2026-04-01&to=2026-04-30&format=pdf`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    assert.match(res.headers['content-type'], /application\/pdf/);
    assert.ok(res.body.toString('latin1').startsWith('%PDF-'));
    assert.match(res.headers['content-disposition'], /attachment; filename=gst-report-2026-04-01-to-2026-04-30\.pdf/);
  });

  test('default format (no ?format=) returns JSON', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant } = await seedHelper({ counterOrders: 1 });
    const res = await supertest(app)
      .get(`/test/${restaurant._id}/reports/gst?from=2026-04-01&to=2026-04-30`)
      .expect(200);
    assert.match(res.headers['content-type'], /application\/json/);
  });

  test('rejects from > to with 400', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant } = await seedHelper({});
    const res = await supertest(app)
      .get(`/test/${restaurant._id}/reports/gst?from=2026-05-01&to=2026-04-01&format=json`)
      .expect(400);
    assert.match(res.body.error, /from.*before.*to/i);
  });

  test('rejects period > 1 year with 400', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant } = await seedHelper({});
    const res = await supertest(app)
      .get(`/test/${restaurant._id}/reports/gst?from=2024-01-01&to=2025-12-31&format=json`)
      .expect(400);
    assert.match(res.body.error, /1 year|cannot exceed/i);
  });

  test('rejects bad from / to format with 400', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant } = await seedHelper({});
    await supertest(app)
      .get(`/test/${restaurant._id}/reports/gst?from=invalid&to=2026-04-30&format=json`)
      .expect(400);
    await supertest(app)
      .get(`/test/${restaurant._id}/reports/gst?from=2026-04-01&to=NOPE&format=json`)
      .expect(400);
  });

  test('rejects unknown format with 400', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant } = await seedHelper({});
    await supertest(app)
      .get(`/test/${restaurant._id}/reports/gst?from=2026-04-01&to=2026-04-30&format=xml`)
      .expect(400);
  });
});
