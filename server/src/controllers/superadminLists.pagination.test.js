import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('superadmin list endpoints share one pagination envelope', () => {
  let mongoServer, supertest;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 120000 } });
    await mongoose.connect(mongoServer.getUri());
    ({ default: supertest } = await import('supertest'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  describe('leads', () => {
    let app, Lead;

    before(async () => {
      Lead = (await import('../models/Lead.js')).default;
      const { listLeads } = await import('./lead.controller.js');
      app = express();
      app.get('/leads', (req, res, next) => { req.user = { role: 'root' }; next(); }, listLeads);
    });

    beforeEach(async () => {
      await Lead.deleteMany({});
      for (let i = 0; i < 7; i++) {
        await Lead.create({ name: `Lead ${i}`, restaurantName: `R${i}`, phone: '0000000000' });
      }
    });

    test('leads return the standard envelope', async () => {
      const res = await supertest(app).get('/leads').expect(200);
      assert.ok(Array.isArray(res.body.items));
      assert.equal(res.body.total, 7);
      assert.equal(res.body.page, 1);
      assert.equal(res.body.limit, 50);
    });

    test('leads honour page and limit', async () => {
      const res = await supertest(app).get('/leads?page=2&limit=3').expect(200);
      assert.equal(res.body.items.length, 3);
      assert.equal(res.body.total, 7);
      assert.equal(res.body.page, 2);
    });

    test('leads keep their computed enrichment fields', async () => {
      const res = await supertest(app).get('/leads?limit=1').expect(200);
      const [lead] = res.body.items;
      assert.ok('pipelineStatus' in lead);
      assert.ok('daysInStage' in lead);
      assert.ok('nextFollowUp' in lead);
    });

    test('leads default to stage-entry-first ordering, not createdAt', async () => {
      await Lead.deleteMany({});
      // Insertion order (== createdAt order) is: A, B, C. stageEnteredAt deliberately
      // contradicts that — C is created last but staged earliest, so a createdAt-only sort
      // and a stageEnteredAt sort disagree on where it lands, proving which one is in effect.
      await Lead.create({ name: 'A: old stage, mid create', restaurantName: 'A', phone: '0', stageEnteredAt: new Date('2026-01-01') });
      await Lead.create({ name: 'B: new stage, mid create', restaurantName: 'B', phone: '0', stageEnteredAt: new Date('2026-03-01') });
      await Lead.create({ name: 'C: newest create, oldest stage', restaurantName: 'C', phone: '0', stageEnteredAt: new Date('2025-06-01') });

      const res = await supertest(app).get('/leads').expect(200);
      const names = res.body.items.map((l) => l.name);
      assert.deepEqual(names, [
        'B: new stage, mid create',
        'A: old stage, mid create',
        'C: newest create, oldest stage',
      ]);
    });

    test('an explicit ?sort= overrides the stage-entry-first default', async () => {
      const res = await supertest(app).get('/leads?sort=name&limit=7').expect(200);
      const names = res.body.items.map((l) => l.name);
      assert.deepEqual(names, [...names].sort());
    });
  });

  describe('payments', () => {
    let app, Payment;

    before(async () => {
      Payment = (await import('../models/Payment.js')).default;
      const { listPayments } = await import('./superadminPayment.controller.js');
      app = express();
      app.get('/payments', (req, res, next) => { req.user = { role: 'root' }; next(); }, listPayments);
    });

    beforeEach(async () => {
      await Payment.deleteMany({});
      const restaurantId = new mongoose.Types.ObjectId();
      const recordedBy = new mongoose.Types.ObjectId();
      for (let i = 0; i < 6; i++) {
        await Payment.create({
          restaurantId,
          amount: 1000 + i * 100,
          method: 'upi',
          periodStart: new Date('2026-01-01'),
          periodEnd: new Date('2026-01-31'),
          receivedDate: new Date(2026, 0, i + 1),
          recordedBy,
          recordedByName: 'Admin',
        });
      }
    });

    test('payments return the standard envelope', async () => {
      const res = await supertest(app).get('/payments').expect(200);
      assert.ok(Array.isArray(res.body.items));
      assert.equal(res.body.total, 6);
      assert.equal(res.body.page, 1);
      assert.equal(res.body.limit, 50);
    });

    test('payments honour page and limit', async () => {
      const res = await supertest(app).get('/payments?page=2&limit=4').expect(200);
      assert.equal(res.body.items.length, 2);
      assert.equal(res.body.total, 6);
      assert.equal(res.body.page, 2);
    });

    test('sumAmount totals every matching payment, not just the returned page', async () => {
      const res = await supertest(app).get('/payments?limit=2').expect(200);
      assert.equal(res.body.items.length, 2);
      // 1000+1100+1200+1300+1400+1500 = 7500, across all 6 payments regardless of page size
      assert.equal(res.body.sumAmount, 7500);
    });
  });

  describe('alerts', () => {
    let app, Alert;

    before(async () => {
      Alert = (await import('../models/Alert.js')).default;
      const { listAlerts } = await import('./alert.controller.js');
      app = express();
      app.get('/alerts', (req, res, next) => { req.user = { role: 'root' }; next(); }, listAlerts);
    });

    beforeEach(async () => {
      await Alert.deleteMany({});
      const restaurantId = new mongoose.Types.ObjectId();
      const severities = ['warning', 'critical', 'warning', 'critical', 'warning'];
      for (let i = 0; i < severities.length; i++) {
        await Alert.create({
          type: 'no_orders',
          restaurantId,
          restaurantName: `R${i}`,
          message: `Alert ${i}`,
          severity: severities[i],
          createdAt: new Date(2026, 0, i + 1),
        });
      }
    });

    test('alerts return the standard envelope', async () => {
      const res = await supertest(app).get('/alerts').expect(200);
      assert.ok(Array.isArray(res.body.items));
      assert.equal(res.body.total, 5);
      assert.equal(res.body.page, 1);
      assert.equal(res.body.limit, 50);
    });

    test('alerts honour page and limit', async () => {
      const res = await supertest(app).get('/alerts?page=2&limit=2').expect(200);
      assert.equal(res.body.items.length, 2);
      assert.equal(res.body.total, 5);
      assert.equal(res.body.page, 2);
    });

    test('critical alerts always sort ahead of warnings', async () => {
      const res = await supertest(app).get('/alerts').expect(200);
      const severitiesInOrder = res.body.items.map((a) => a.severity);
      const firstWarningIdx = severitiesInOrder.indexOf('warning');
      const lastCriticalIdx = severitiesInOrder.lastIndexOf('critical');
      assert.ok(firstWarningIdx === -1 || lastCriticalIdx < firstWarningIdx);
    });

    test('dismissed alerts are excluded unless includeDismissed=true', async () => {
      const [toDismiss] = await Alert.find().limit(1);
      await Alert.updateOne({ _id: toDismiss._id }, { $set: { dismissedBy: new mongoose.Types.ObjectId() } });

      const excluded = await supertest(app).get('/alerts').expect(200);
      assert.equal(excluded.body.total, 4);

      const included = await supertest(app).get('/alerts?includeDismissed=true').expect(200);
      assert.equal(included.body.total, 5);
    });
  });
});
