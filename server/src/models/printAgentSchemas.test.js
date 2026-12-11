import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Print agent schema deltas', () => {
  let mongoServer, Restaurant, PrintJob;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('./Restaurant.js')).default;
    PrintJob = (await import('./PrintJob.js')).default;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), PrintJob.deleteMany({})]);
  });

  test('Restaurant.printers Map round-trips entries', async () => {
    const r = await Restaurant.create({
      name: 'Test',
      slug: 'test-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printers: {
        bill: { printerKey: 'bill', label: 'Counter Munbyn', transport: 'usb' },
        kot: { printerKey: 'kot', label: 'Kitchen MUNBYN-P3', transport: 'bluetooth' },
      },
    });
    const reloaded = await Restaurant.findById(r._id).lean();
    assert.equal(reloaded.printers.bill.label, 'Counter Munbyn');
    assert.equal(reloaded.printers.bill.transport, 'usb');
    assert.equal(reloaded.printers.kot.transport, 'bluetooth');
  });

  test('Restaurant.printAgentStatus persists and reads back', async () => {
    const r = await Restaurant.create({
      name: 'Test',
      slug: 'test-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgentStatus: {
        agentId: 'abc-123',
        version: '1.2.0',
        printerKeys: ['bill', 'kot'],
        lastSeenAt: new Date(),
      },
    });
    const reloaded = await Restaurant.findById(r._id).lean();
    assert.equal(reloaded.printAgentStatus.agentId, 'abc-123');
    assert.equal(reloaded.printAgentStatus.version, '1.2.0');
    assert.deepEqual(reloaded.printAgentStatus.printerKeys, ['bill', 'kot']);
    assert.ok(reloaded.printAgentStatus.lastSeenAt instanceof Date);
  });

  test('Restaurant.settings.printerType accepts new values agent/bluetooth/browser_print', async () => {
    for (const pt of ['none', 'agent', 'bluetooth', 'browser_print']) {
      const r = await Restaurant.create({
        name: 'Test', slug: 'test-' + pt + Date.now(),
        orderType: 'delivery',
        owner: { name: 'O', email: `o-${pt}@x.com`, phone: '0000000000', passwordHash: 'h' },
        plan: { tier: 'starter', isActive: true },
        settings: { printerType: pt },
      });
      assert.equal(r.settings.printerType, pt);
    }
  });

  test('Restaurant.settings.printerType rejects old values lan/usb/local/network/browser', async () => {
    for (const pt of ['lan', 'usb', 'local', 'network', 'browser']) {
      await assert.rejects(
        async () => await Restaurant.create({
          name: 'Test', slug: 'rej-' + pt + Date.now(),
          orderType: 'delivery',
          owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
          plan: { tier: 'starter', isActive: true },
          settings: { printerType: pt },
        }),
        /printerType/i,
      );
    }
  });

  test('PrintJob.printerKey defaults to "bill"', async () => {
    const j = await PrintJob.create({
      restaurantId: new mongoose.Types.ObjectId(),
      payload: 'eHl6',
      label: 'test',
    });
    assert.equal(j.printerKey, 'bill');
  });

  test('PrintJob.agentAcked subdoc accepts ack data', async () => {
    const j = await PrintJob.create({
      restaurantId: new mongoose.Types.ObjectId(),
      printerKey: 'kot',
      payload: 'eHl6',
      label: 'test',
      agentAcked: {
        agentId: 'abc-123',
        status: 'printed',
        ackedAt: new Date(),
      },
    });
    const reloaded = await PrintJob.findById(j._id).lean();
    assert.equal(reloaded.agentAcked.status, 'printed');
    assert.equal(reloaded.agentAcked.agentId, 'abc-123');
  });
});
