import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('migrate-printer-types', () => {
  let mongoServer, Restaurant, runMigration;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    runMigration = (await import('./migrate-printer-types.js')).runMigration;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  async function makeWithRawPrinterType(raw) {
    const slug = 'r-' + raw + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    await Restaurant.collection.insertOne({
      name: 'Test', slug,
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + slug + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType: raw },
    });
    return slug;
  }

  test('migrates lan → agent', async () => {
    const slug = await makeWithRawPrinterType('lan');
    const result = await runMigration();
    assert.equal(result.migrated, 1);
    const r = await Restaurant.collection.findOne({ slug });
    assert.equal(r.settings.printerType, 'agent');
  });

  test('migrates usb → agent', async () => {
    const slug = await makeWithRawPrinterType('usb');
    await runMigration();
    const r = await Restaurant.collection.findOne({ slug });
    assert.equal(r.settings.printerType, 'agent');
  });

  test('migrates local → agent', async () => {
    const slug = await makeWithRawPrinterType('local');
    await runMigration();
    const r = await Restaurant.collection.findOne({ slug });
    assert.equal(r.settings.printerType, 'agent');
  });

  test('migrates network → browser_print', async () => {
    const slug = await makeWithRawPrinterType('network');
    await runMigration();
    const r = await Restaurant.collection.findOne({ slug });
    assert.equal(r.settings.printerType, 'browser_print');
  });

  test('migrates browser → bluetooth', async () => {
    const slug = await makeWithRawPrinterType('browser');
    await runMigration();
    const r = await Restaurant.collection.findOne({ slug });
    assert.equal(r.settings.printerType, 'bluetooth');
  });

  test('leaves none unchanged', async () => {
    const slug = await makeWithRawPrinterType('none');
    await runMigration();
    const r = await Restaurant.collection.findOne({ slug });
    assert.equal(r.settings.printerType, 'none');
  });

  test('flags migrated restaurants for the dashboard banner', async () => {
    await makeWithRawPrinterType('lan');
    await runMigration();
    const r = await Restaurant.collection.findOne({});
    assert.equal(r.dismissedFlags?.printerModeMigration, false);
  });

  test('idempotent — second run is a no-op', async () => {
    await makeWithRawPrinterType('lan');
    await runMigration();
    const second = await runMigration();
    assert.equal(second.migrated, 0);
  });
});
