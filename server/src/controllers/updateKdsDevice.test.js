// PATCH /restaurants/me/kds-devices/:deviceId — which board a paired screen renders.
//
// Set AFTER pairing rather than during it, so the pairing state machine is
// untouched: a screen is claimed exactly as it always was, then pointed at a board.
// That also means an owner can repurpose a screen already on the wall without
// re-pairing it.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { updateKdsDevice, getKdsDevices } from './restaurant.controller.js';

let mongo, restaurant;
before(async () => { mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

beforeEach(async () => {
  await Restaurant.deleteMany({});
  restaurant = await Restaurant.create({
    name: 'Counter', slug: 'counter-' + Date.now(),
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9999999999', passwordHash: 'h' },
    kdsDevices: [
      { token: 'tok-a', deviceId: 'dev-a', deviceLabel: 'Kitchen TV', platform: 'android_tv' },
      { token: 'tok-b', deviceId: 'dev-b', deviceLabel: 'Counter TV', platform: 'android_tv' },
    ],
  });
});

/** Call a controller with a minimal express double. */
async function call(fn, { params = {}, body = {}, restaurantId } = {}) {
  const req = { user: { restaurantId: restaurantId ?? restaurant._id.toString() }, params, body };
  let statusCode = 200, payload;
  const res = { status(c) { statusCode = c; return this; }, json(p) { payload = p; return this; } };
  await fn(req, res, (e) => { if (e) throw e; });
  return { statusCode, payload };
}

const deviceRow = async (deviceId) =>
  (await Restaurant.findById(restaurant._id).lean()).kdsDevices.find((d) => d.deviceId === deviceId);

describe('switching a screen between boards', () => {
  test('points a screen at the pickup board', async () => {
    const { statusCode } = await call(updateKdsDevice, { params: { deviceId: 'dev-b' }, body: { screen: 'pickup' } });
    assert.equal(statusCode, 200);
    assert.equal((await deviceRow('dev-b')).screen, 'pickup');
  });

  test('and back to the kitchen board', async () => {
    await call(updateKdsDevice, { params: { deviceId: 'dev-b' }, body: { screen: 'pickup' } });
    await call(updateKdsDevice, { params: { deviceId: 'dev-b' }, body: { screen: 'kitchen' } });
    assert.equal((await deviceRow('dev-b')).screen, 'kitchen');
  });

  test('leaves every other screen alone', async () => {
    await call(updateKdsDevice, { params: { deviceId: 'dev-b' }, body: { screen: 'pickup' } });
    assert.equal((await deviceRow('dev-a')).screen, 'kitchen', 'the kitchen TV was repurposed by accident');
  });

  test('a new device defaults to the kitchen board', async () => {
    assert.equal((await deviceRow('dev-a')).screen, 'kitchen');
  });
});

describe('it refuses what it cannot honour', () => {
  for (const screen of ['board', '', null, 42, true, 'KITCHEN']) {
    test(`rejects screen = ${JSON.stringify(screen)}`, async () => {
      const { statusCode } = await call(updateKdsDevice, { params: { deviceId: 'dev-a' }, body: { screen } });
      assert.equal(statusCode, 400);
      assert.equal((await deviceRow('dev-a')).screen, 'kitchen', 'nothing should have been written');
    });
  }

  test('404s on a device this restaurant does not have', async () => {
    const { statusCode } = await call(updateKdsDevice, { params: { deviceId: 'nope' }, body: { screen: 'pickup' } });
    assert.equal(statusCode, 404);
  });

  test('cannot reach into another restaurant', async () => {
    const other = await Restaurant.create({
      name: 'Other', slug: 'other-' + Date.now(),
      owner: { name: 'O', email: `x${Date.now()}@x.com`, phone: '8888888888', passwordHash: 'h' },
      kdsDevices: [{ token: 'tok-x', deviceId: 'dev-x', deviceLabel: 'Theirs', platform: 'android_tv' }],
    });
    const { statusCode } = await call(updateKdsDevice, {
      params: { deviceId: 'dev-x' }, body: { screen: 'pickup' },
    });
    assert.equal(statusCode, 404, 'scoped by the caller\'s own restaurant');
    const theirs = (await Restaurant.findById(other._id).lean()).kdsDevices[0];
    assert.equal(theirs.screen, 'kitchen', 'another outlet\'s screen was modified');
  });
});

describe('the device list reports the choice', () => {
  test('so the settings screen can show which board each one renders', async () => {
    await call(updateKdsDevice, { params: { deviceId: 'dev-b' }, body: { screen: 'pickup' } });
    const { payload } = await call(getKdsDevices);
    const byId = Object.fromEntries(payload.devices.map((d) => [d.deviceId, d.screen]));
    assert.equal(byId['dev-a'], 'kitchen');
    assert.equal(byId['dev-b'], 'pickup');
  });

  test('a row with no screen field still reports kitchen', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $unset: { 'kdsDevices.$[].screen': '' } });
    const { payload } = await call(getKdsDevices);
    assert.ok(payload.devices.every((d) => d.screen === 'kitchen'));
  });
});
