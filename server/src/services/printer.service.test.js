import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bufDoubleHeight, bufInverse } from './printer.service.js';

test('bufDoubleHeight(true) emits ESC ! 0x10', () => {
  assert.deepEqual([...bufDoubleHeight(true)], [0x1B, 0x21, 0x10]);
});

test('bufDoubleHeight(false) emits ESC ! 0x00', () => {
  assert.deepEqual([...bufDoubleHeight(false)], [0x1B, 0x21, 0x00]);
});

test('bufInverse(true) emits GS B 0x01', () => {
  assert.deepEqual([...bufInverse(true)], [0x1D, 0x42, 0x01]);
});

test('bufInverse(false) emits GS B 0x00', () => {
  assert.deepEqual([...bufInverse(false)], [0x1D, 0x42, 0x00]);
});

import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('printOrderReceipt — always queues with printerKey=bill', () => {
  let mongoServer, Restaurant, PrintJob, printOrderReceipt;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    process.env.PRINT_MODE = 'relay';
    printOrderReceipt = (await import('./printer.service.js')).printOrderReceipt;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), PrintJob.deleteMany({})]);
  });

  async function makeRestaurant(printerType = 'agent') {
    return await Restaurant.create({
      name: 'T', slug: 'r-' + printerType + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType },
    });
  }

  test('printerType=agent → queues a PrintJob with printerKey=bill', async () => {
    const r = await makeRestaurant('agent');
    await printOrderReceipt(
      { _id: new mongoose.Types.ObjectId(), orderNumber: 'ORD-0001', items: [], total: 0 },
      r
    );
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].printerKey, 'bill');
    assert.equal(jobs[0].type, 'receipt');
  });

  test('printerType=bluetooth → still queues (gate dropped)', async () => {
    const r = await makeRestaurant('bluetooth');
    await printOrderReceipt(
      { _id: new mongoose.Types.ObjectId(), orderNumber: 'ORD-0002', items: [], total: 0 },
      r
    );
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
  });

  test('printerType=browser_print → still queues (gate dropped)', async () => {
    const r = await makeRestaurant('browser_print');
    await printOrderReceipt(
      { _id: new mongoose.Types.ObjectId(), orderNumber: 'ORD-0003', items: [], total: 0 },
      r
    );
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
  });

  test('printerType=none → does NOT queue (no printer configured)', async () => {
    const r = await makeRestaurant('none');
    await printOrderReceipt(
      { _id: new mongoose.Types.ObjectId(), orderNumber: 'ORD-0004', items: [], total: 0 },
      r
    );
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 0);
  });
});

describe('queuePrintJob — printerKey + emit', () => {
  let mongoServer2, PrintJob2, queuePrintJob2;

  before(async () => {
    if (mongoose.connection.readyState === 0) {
      mongoServer2 = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
      await mongoose.connect(mongoServer2.getUri());
    }
    PrintJob2 = (await import('../models/PrintJob.js')).default;
    process.env.PRINT_MODE = 'relay';
    queuePrintJob2 = (await import('./printer.service.js')).queuePrintJob;
  });

  after(async () => {
    if (mongoServer2) {
      await mongoose.disconnect();
      await mongoServer2.stop();
    }
  });

  beforeEach(async () => {
    await PrintJob2.deleteMany({});
    process.env.PRINT_MODE = 'relay';
  });

  test('persists printerKey on the PrintJob doc', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const buf = Buffer.from('test');
    await queuePrintJob2(restaurantId, buf, { type: 'kot', printerKey: 'tandoor', label: 'Test KOT' });
    const job = await PrintJob2.findOne({ restaurantId });
    assert.equal(job.printerKey, 'tandoor');
    assert.equal(job.type, 'kot');
    assert.equal(job.label, 'Test KOT');
  });

  test('defaults printerKey to "bill" when omitted', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const buf = Buffer.from('test');
    await queuePrintJob2(restaurantId, buf, { type: 'receipt', label: 'Test bill' });
    const job = await PrintJob2.findOne({ restaurantId });
    assert.equal(job.printerKey, 'bill');
  });
});
