import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('KDS device model', () => {
  let mongod, Restaurant, PairingSession;
  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('./Restaurant.js')).default;
    PairingSession = (await import('./PairingSession.js')).default;
    await Restaurant.syncIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  test('a pairing session defaults to print_agent so existing pairings are untouched', async () => {
    const s = await PairingSession.create({
      restaurantId: new mongoose.Types.ObjectId(), shortCode: 'ABC234',
      agentToken: 't', expiresAt: new Date(Date.now() + 60000),
    });
    assert.equal(s.deviceKind, 'print_agent');
  });

  test('a pairing session can be marked as a kitchen screen', async () => {
    const s = await PairingSession.create({
      restaurantId: new mongoose.Types.ObjectId(), shortCode: 'ABC235',
      agentToken: 't', deviceKind: 'kds', expiresAt: new Date(Date.now() + 60000),
    });
    assert.equal(s.deviceKind, 'kds');
  });

  test('a restaurant holds paired kitchen screens separately from print agents', async () => {
    const r = await Restaurant.create({
      name: 'KDS Cafe', slug: 'kds-' + Date.now(), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      kdsDevices: [{ token: 'tok-1', deviceId: 'dev-1', deviceLabel: 'Kitchen TV', platform: 'android_tv', version: '1.0.0' }],
    });
    assert.equal(r.kdsDevices.length, 1);
    assert.equal(r.kdsDevices[0].deviceId, 'dev-1');
    assert.equal(r.printAgents.length, 0, 'must not land in printAgents');
  });

  test('kdsDevices.token is uniquely indexed across restaurants — a cloned/duplicated token fails loudly at write time', async () => {
    await Restaurant.create({
      name: 'Outlet A', slug: 'kds-unique-a-' + Date.now(), orderType: 'delivery',
      owner: { name: 'O', email: `oa${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      kdsDevices: [{ token: 'shared-tok', deviceId: 'dev-a', platform: 'android_tv' }],
    });
    // Simulates a restaurant doc cloned for a demo/chain-branch seed, carrying
    // its kdsDevices array along — the exact scenario a non-unique index would
    // let through as a silent cross-tenant auth breach.
    await assert.rejects(
      Restaurant.create({
        name: 'Outlet B', slug: 'kds-unique-b-' + Date.now(), orderType: 'delivery',
        owner: { name: 'O2', email: `ob${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
        kdsDevices: [{ token: 'shared-tok', deviceId: 'dev-b', platform: 'android_tv' }],
      }),
      /E11000|duplicate key/,
    );
  });

  test('deviceId is required on a kdsDevices entry', async () => {
    await assert.rejects(
      Restaurant.create({
        name: 'No Device Id', slug: 'kds-nodev-' + Date.now(), orderType: 'delivery',
        owner: { name: 'O', email: `nd${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
        kdsDevices: [{ token: 'tok-nodev', platform: 'android_tv' }],
      }),
      /deviceId/,
    );
  });
});
