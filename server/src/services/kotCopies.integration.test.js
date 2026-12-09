/**
 * The ticket matrix Jalaram asked for, proven end to end.
 *
 * An order from a hall prints the WHOLE list twice — once at that hall's own
 * counter, once in the main kitchen — and a farshan line prints a third time on
 * the farshan station's slip. The duplication is the requirement.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, PrintJob, printOrderKOT;

const STATIONS = [
  { name: 'Kitchen', courseOrders: [1, 2, 3, 4, 5], chefCount: 3 },          // no printer — it is a copy target
  { name: 'Farshan', courseOrders: [], categories: ['Nasta'], chefCount: 1, printerKey: 'kot-farshan' },
];
const AREAS = [
  { name: 'Non-AC',     billPrinterKey: 'area-non-ac',     kotCopyKeys: ['area-non-ac', 'kot-kitchen'] },
  { name: 'Sweet shop', billPrinterKey: 'area-sweet-shop', kotCopyKeys: ['area-sweet-shop'] },
];

describe('KOT copies', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    ({ printOrderKOT } = await import('./kot.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Restaurant.deleteMany({}), PrintJob.deleteMany({})]); });

  const seed = (flagOn = true) => Restaurant.create({
    name: 'Jalaram', slug: 'jal-' + Date.now() + Math.random().toString(36).slice(2, 6),
    owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
    flags: { areaPrinterRouting: flagOn, kotStationRouting: true },
    settings: { printerType: 'agent', serviceAreas: AREAS, kitchen: { stations: STATIONS } },
  });

  const order = (serviceArea, withFarshan) => ({
    _id: new mongoose.Types.ObjectId(),
    orderNumber: 'ORD-0001', serviceArea, orderType: 'dine_in', tableNumber: 4, total: 500,
    items: [
      { name: 'Sev Tameta', quantity: 1, price: 180, courseOrder: 2, category: 'Punjabi Veg' },
      ...(withFarshan ? [{ name: 'Fafda', quantity: 1, price: 60, courseOrder: 5, category: 'Nasta' }] : []),
    ],
  });

  const jobs = async () => {
    const rows = await PrintJob.find({ type: 'kot' }).lean();
    return Object.fromEntries(rows.map((j) => [j.printerKey, j.label]));
  };

  test('a hall order with farshan prints three tickets', async () => {
    const r = await seed();
    await printOrderKOT(order('Non-AC', true), r.toObject(), { triggeredBy: 'auto-punch' });
    const keys = Object.keys(await jobs()).sort();
    assert.deepEqual(keys, ['area-non-ac', 'kot-farshan', 'kot-kitchen']);
  });

  test('a hall order without farshan prints two, and no stray fallback ticket', async () => {
    const r = await seed();
    await printOrderKOT(order('Non-AC', false), r.toObject(), { triggeredBy: 'auto-punch' });
    const keys = Object.keys(await jobs()).sort();
    assert.deepEqual(keys, ['area-non-ac', 'kot-kitchen'], 'the leftover `kot` ticket must be suppressed');
  });

  test('the sweet shop is standalone — one ticket, no kitchen copy', async () => {
    const r = await seed();
    await printOrderKOT(order('Sweet shop', false), r.toObject(), { triggeredBy: 'auto-punch' });
    assert.deepEqual(Object.keys(await jobs()), ['area-sweet-shop']);
  });

  test('with the flag off it behaves exactly as before — one kitchen ticket', async () => {
    const r = await seed(false);
    await printOrderKOT(order('Non-AC', true), r.toObject(), { triggeredBy: 'auto-punch' });
    const keys = Object.keys(await jobs()).sort();
    assert.deepEqual(keys, ['kot', 'kot-farshan']);
  });
});
