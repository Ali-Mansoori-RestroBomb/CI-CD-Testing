/**
 * A counter sale carries no table, so the device that rang it is the only thing
 * that can say which counter it was. The owner makes that mapping here.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { listPosDevices, setPosDeviceArea } from './posDevices.controller.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); });

const seed = (devices = []) => Restaurant.create({
  name: 'Kathiyawadi',
  owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
  settings: { serviceAreas: [{ name: 'Main counter' }, { name: 'Toy shop' }] },
  offlineDevices: devices,
});

function call(fn, { rid, params = {}, body = {} }) {
  const req = { user: { restaurantId: rid }, params, body };
  let payload, status = 200;
  const res = { status(c) { status = c; return this; }, json(p) { payload = p; return this; } };
  return fn(req, res, (e) => { if (e) throw e; }).then(() => ({ status, payload }));
}

test('lists every registered device', async () => {
  const r = await seed([
    { deviceId: 'pc-1', label: 'A', areaName: 'Main counter' },
    { deviceId: 'pc-2', label: 'B' },
  ]);
  const { payload } = await call(listPosDevices, { rid: r._id.toString() });
  assert.equal(payload.devices.length, 2);
  assert.equal(payload.devices[0].areaName, 'Main counter');
  assert.equal(payload.devices[1].areaName, undefined);
});

test('never leaks the device list of another outlet', async () => {
  await seed([{ deviceId: 'other-pc', label: 'A' }]);
  const mine = await seed([{ deviceId: 'pc-1', label: 'A' }]);
  const { payload } = await call(listPosDevices, { rid: mine._id.toString() });
  assert.deepEqual(payload.devices.map((d) => d.deviceId), ['pc-1']);
});

test('assigns an area to a device', async () => {
  const r = await seed([{ deviceId: 'pc-1', label: 'A' }]);
  const { payload } = await call(setPosDeviceArea, {
    rid: r._id.toString(), params: { deviceId: 'pc-1' }, body: { areaName: 'Toy shop' },
  });
  assert.equal(payload.devices[0].areaName, 'Toy shop');
  const doc = await Restaurant.findById(r._id).lean();
  assert.equal(doc.offlineDevices[0].areaName, 'Toy shop');
});

test('clearing the area sends the device back to the global printers', async () => {
  const r = await seed([{ deviceId: 'pc-1', label: 'A', areaName: 'Toy shop' }]);
  await call(setPosDeviceArea, { rid: r._id.toString(), params: { deviceId: 'pc-1' }, body: { areaName: '' } });
  const doc = await Restaurant.findById(r._id).lean();
  assert.equal(doc.offlineDevices[0].areaName, undefined);
});

test('refuses an area the outlet has not defined', async () => {
  // A typo here routes a whole counter's bills nowhere, silently.
  const r = await seed([{ deviceId: 'pc-1', label: 'A' }]);
  const { status } = await call(setPosDeviceArea, {
    rid: r._id.toString(), params: { deviceId: 'pc-1' }, body: { areaName: 'Nonexistent' },
  });
  assert.equal(status, 400);
});

test('404s for a device that was never registered', async () => {
  const r = await seed([]);
  const { status } = await call(setPosDeviceArea, {
    rid: r._id.toString(), params: { deviceId: 'ghost' }, body: { areaName: 'Toy shop' },
  });
  assert.equal(status, 404);
});
