/**
 * The end the operator sees: a bill from AC Hall 1 prints on AC Hall 1's printer,
 * its leftovers print there too, and the food still prints where it is cooked.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, PrintJob, printOrderReceipt, printOrderKOT;

const AREAS = [
  { name: 'AC Hall 1', billPrinterKey: 'area-ac-hall-1', kotFallbackKey: 'area-ac-hall-1' },
  { name: 'Main counter' },
];
const STATIONS = [
  { name: 'Kitchen', courseOrders: [2, 3], chefCount: 2, printerKey: 'kot-kitchen' },
];

describe('area printing, end to end', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    ({ printOrderReceipt } = await import('./printer.service.js'));
    ({ printOrderKOT } = await import('./kot.service.js'));
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Restaurant.deleteMany({}), PrintJob.deleteMany({})]); });

  const seed = (flagOn) => Restaurant.create({
    name: 'Kathiyawadi',
    owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
    flags: { areaPrinterRouting: flagOn, kotStationRouting: true },
    settings: { printerType: 'agent', serviceAreas: AREAS, kitchen: { stations: STATIONS } },
  });

  const order = (serviceArea) => ({
    _id: new mongoose.Types.ObjectId(),
    orderNumber: 'ORD-0001',
    serviceArea,
    orderType: 'dine_in',
    tableNumber: 7,
    total: 500,
    items: [
      { name: 'Sev Tameta', quantity: 1, price: 180, courseOrder: 2 },
      { name: 'Bisleri', quantity: 1, price: 20, courseOrder: 5 },
    ],
  });

  const keysOf = async (type) =>
    (await PrintJob.find(type ? { type } : {}).lean()).map((j) => j.printerKey).sort();

  test('the bill goes to the ordering area\'s printer', async () => {
    const r = await seed(true);
    await printOrderReceipt(order('AC Hall 1'), r.toObject());
    assert.deepEqual(await keysOf('receipt'), ['area-ac-hall-1']);
  });

  test('an area with no bill printer still bills on the global printer', async () => {
    const r = await seed(true);
    await printOrderReceipt(order('Main counter'), r.toObject());
    assert.deepEqual(await keysOf('receipt'), ['bill']);
  });

  test('with the flag off the bill goes to the global printer', async () => {
    const r = await seed(false);
    await printOrderReceipt(order('AC Hall 1'), r.toObject());
    assert.deepEqual(await keysOf('receipt'), ['bill']);
  });

  test('cooked food prints at its station, leftovers at the area', async () => {
    const r = await seed(true);
    await printOrderKOT(order('AC Hall 1'), r.toObject(), { triggeredBy: 'auto-punch' });
    assert.deepEqual(await keysOf('kot'), ['area-ac-hall-1', 'kot-kitchen']);
  });

  test('with the flag off the leftovers go to the main kitchen ticket', async () => {
    const r = await seed(false);
    await printOrderKOT(order('AC Hall 1'), r.toObject(), { triggeredBy: 'auto-punch' });
    assert.deepEqual(await keysOf('kot'), ['kot', 'kot-kitchen']);
  });

  test('an order with no area behaves exactly as today', async () => {
    const r = await seed(true);
    await printOrderReceipt(order(undefined), r.toObject());
    await printOrderKOT(order(undefined), r.toObject(), { triggeredBy: 'auto-punch' });
    assert.deepEqual(await keysOf('receipt'), ['bill']);
    assert.deepEqual(await keysOf('kot'), ['kot', 'kot-kitchen']);
  });
});
