import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, Recipe, DailyStock, Restaurant, report;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'varianceReportTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  DailyStock = (await import('../../models/v2/DailyStock.js')).default;
  Recipe = (await import('../../models/v2/Recipe.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  report = await import('./varianceReport.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Ingredient.deleteMany({});
  await DailyStock.deleteMany({});
  await Recipe.deleteMany({});
  await Restaurant.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', cost: 10, ...fields });

function makeRestaurant(overrides = {}) {
  return Restaurant.create({
    name: 'Outlet',
    owner: { name: 'O', email: `owner-${Date.now()}-${Math.random()}@example.com`, phone: '9999999999', passwordHash: 'x' },
    ...overrides,
  });
}

/** date: 'YYYY-MM-DD' UTC-midnight, matching parseRegisterDate. */
function makeRegister(rid, date, entries, status = 'submitted') {
  return DailyStock.create({
    restaurantId: rid,
    date: new Date(`${date}T00:00:00Z`),
    status,
    entries,
  });
}

describe('buildVarianceReport', () => {
  it('(a) two submitted days for one ingredient aggregate theoretical/actual/variance/band/days/value', async () => {
    const rice = await make({ name: 'Rice', cost: 10 });
    await makeRegister(RID, '2026-09-01', [
      { ingredientId: rice._id, opening: 10, purchases: 5, theoretical: 4, counted: 10.8, band: 'red' },
    ]);
    await makeRegister(RID, '2026-09-02', [
      { ingredientId: rice._id, opening: 10.8, purchases: 0, theoretical: 4, counted: 6.6, band: 'red' },
    ]);

    const { rows, registers, totals } = await report.buildVarianceReport(RID, { from: '2026-09-01', to: '2026-09-02' });

    assert.equal(registers, 2);
    const row = rows.find((r) => r.name === 'Rice');
    assert.equal(row.theoretical, 8);
    assert.equal(row.actualUsage, 8.4);
    assert.equal(row.variance, 0.4);
    assert.equal(row.variancePercent, 5);
    assert.equal(row.band, 'red');
    assert.equal(row.days, 2);
    assert.equal(row.varianceValue, 4); // 0.4 * cost(10)
    assert.equal(totals.varianceValue, 4);
    assert.equal(totals.red, 1);
    assert.equal(totals.amber, 0);
    assert.equal(totals.green, 0);
  });

  it('(b) an uncounted entry (counted: null) is skipped and does not add to days', async () => {
    const dal = await make({ name: 'Dal', cost: 5 });
    await makeRegister(RID, '2026-09-01', [
      { ingredientId: dal._id, opening: 10, purchases: 0, theoretical: 2, counted: 8, band: 'green' },
    ]);
    await makeRegister(RID, '2026-09-02', [
      { ingredientId: dal._id, opening: 8, purchases: 0, theoretical: 2, counted: null, band: null },
    ]);

    const { rows } = await report.buildVarianceReport(RID, { from: '2026-09-01', to: '2026-09-02' });
    const row = rows.find((r) => r.name === 'Dal');
    assert.equal(row.days, 1);
    assert.equal(row.theoretical, 2);
    assert.equal(row.actualUsage, 2);
  });

  it('(c) a draft or missed register is ignored; dates outside [from, to] are ignored (inclusive both ends)', async () => {
    const flour = await make({ name: 'Flour', cost: 8 });
    await makeRegister(RID, '2026-09-01', [
      { ingredientId: flour._id, opening: 10, purchases: 0, theoretical: 2, counted: 8, band: 'green' },
    ], 'draft');
    await makeRegister(RID, '2026-09-02', [
      { ingredientId: flour._id, opening: 10, purchases: 0, theoretical: 2, counted: 8, band: 'green' },
    ], 'missed');
    await makeRegister(RID, '2026-08-31', [
      { ingredientId: flour._id, opening: 10, purchases: 0, theoretical: 2, counted: 8, band: 'green' },
    ]); // before `from`
    await makeRegister(RID, '2026-09-06', [
      { ingredientId: flour._id, opening: 10, purchases: 0, theoretical: 2, counted: 8, band: 'green' },
    ]); // after `to`
    await makeRegister(RID, '2026-09-03', [
      { ingredientId: flour._id, opening: 10, purchases: 0, theoretical: 2, counted: 8, band: 'green' },
    ]); // == from (inclusive)
    await makeRegister(RID, '2026-09-05', [
      { ingredientId: flour._id, opening: 8, purchases: 0, theoretical: 2, counted: 6, band: 'green' },
    ]); // == to (inclusive)

    const { rows, registers } = await report.buildVarianceReport(RID, { from: '2026-09-03', to: '2026-09-05' });
    assert.equal(registers, 2);
    const row = rows.find((r) => r.name === 'Flour');
    assert.equal(row.days, 2);
  });

  it('(d) theoretical 0 with nonzero actual usage is a null percent, red band; both zero is green', async () => {
    const salt = await make({ name: 'Salt', cost: 1 });
    const sugar = await make({ name: 'Sugar', cost: 1 });
    await makeRegister(RID, '2026-09-01', [
      { ingredientId: salt._id, opening: 0.2, purchases: 0, theoretical: 0, counted: 0, band: 'red' },
      { ingredientId: sugar._id, opening: 0, purchases: 0, theoretical: 0, counted: 0, band: 'green' },
    ]);

    const { rows } = await report.buildVarianceReport(RID, { from: '2026-09-01', to: '2026-09-01' });
    const saltRow = rows.find((r) => r.name === 'Salt');
    assert.equal(saltRow.variancePercent, null);
    assert.equal(saltRow.band, 'red');

    const sugarRow = rows.find((r) => r.name === 'Sugar');
    assert.equal(sugarRow.theoretical, 0);
    assert.equal(sugarRow.actualUsage, 0);
    assert.equal(sugarRow.band, 'green');
  });

  it('(e) amberDays/redDays count the stored per-day band', async () => {
    const oil = await make({ name: 'Oil', cost: 2 });
    await makeRegister(RID, '2026-09-01', [
      { ingredientId: oil._id, opening: 1, purchases: 0, theoretical: 1, counted: 0, band: 'amber' },
    ]);
    await makeRegister(RID, '2026-09-02', [
      { ingredientId: oil._id, opening: 1, purchases: 0, theoretical: 1, counted: 0, band: 'red' },
    ]);
    await makeRegister(RID, '2026-09-03', [
      { ingredientId: oil._id, opening: 1, purchases: 0, theoretical: 1, counted: 0, band: 'green' },
    ]);

    const { rows } = await report.buildVarianceReport(RID, { from: '2026-09-01', to: '2026-09-03' });
    const row = rows.find((r) => r.name === 'Oil');
    assert.equal(row.amberDays, 1);
    assert.equal(row.redDays, 1);
    assert.equal(row.days, 3);
  });

  it('(f) rows sort red -> amber -> green, then by |varianceValue| descending', async () => {
    const redSmall = await make({ name: 'RedSmall', cost: 1 }); // variance 0.1 -> value 0.1
    const redBig = await make({ name: 'RedBig', cost: 100 }); // variance 4 -> value 400
    const amber = await make({ name: 'Amber', cost: 50 }); // variance 0.03 -> value 1.5
    const green = await make({ name: 'Green', cost: 1 }); // both zero
    await makeRegister(RID, '2026-09-01', [
      { ingredientId: redSmall._id, opening: 1.1, purchases: 0, theoretical: 1, counted: 0, band: 'red' },
      { ingredientId: redBig._id, opening: 5, purchases: 0, theoretical: 1, counted: 0, band: 'red' },
      { ingredientId: amber._id, opening: 1.03, purchases: 0, theoretical: 1, counted: 0, band: 'amber' },
      { ingredientId: green._id, opening: 0, purchases: 0, theoretical: 0, counted: 0, band: 'green' },
    ]);

    const { rows } = await report.buildVarianceReport(RID, { from: '2026-09-01', to: '2026-09-01' });
    const names = rows.map((r) => r.name);
    const redSmallIdx = names.indexOf('RedSmall');
    const redBigIdx = names.indexOf('RedBig');
    const amberIdx = names.indexOf('Amber');
    const greenIdx = names.indexOf('Green');

    assert.ok(redBigIdx < redSmallIdx, 'within red, larger |varianceValue| first');
    assert.ok(redSmallIdx < amberIdx, 'red before amber');
    assert.ok(amberIdx < greenIdx, 'amber before green');
  });

  it('(g) another outlet\'s registers never appear', async () => {
    const otherRid = new mongoose.Types.ObjectId();
    const otherIng = await Ingredient.create({ restaurantId: otherRid, name: 'Other', unit: 'kg', cost: 5 });
    await makeRegister(otherRid, '2026-09-01', [
      { ingredientId: otherIng._id, opening: 1, purchases: 0, theoretical: 1, counted: 0, band: 'red' },
    ]);

    const mine = await make({ name: 'Mine', cost: 5 });
    await makeRegister(RID, '2026-09-01', [
      { ingredientId: mine._id, opening: 1, purchases: 0, theoretical: 1, counted: 0, band: 'green' },
    ]);

    const { rows, registers } = await report.buildVarianceReport(RID, { from: '2026-09-01', to: '2026-09-01' });
    assert.equal(registers, 1);
    assert.equal(rows.some((r) => r.name === 'Other'), false);
  });

  it('validates the date range via validateYmdRange', async () => {
    await assert.rejects(
      () => report.buildVarianceReport(RID, { from: '2026-09-05', to: '2026-09-01' }),
      (err) => err.status === 400,
    );
  });
  it('(I1) a mix with no own cost is valued at its recipe raw cost', async () => {
    const flour = await make({ name: 'Flour', cost: 40 });
    const oil = await make({ name: 'Oil', unit: 'litre', cost: 150 });
    const batter = await make({ name: 'Batter', kind: 'made', cost: 0, yieldPercent: 50 });
    await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(batter._id), yield: 2,
      lines: [{ ingredientId: flour._id, qty: 1, unit: 'kg' }, { ingredientId: oil._id, qty: 200, unit: 'ml' }],
    });
    await makeRegister(RID, '2026-09-01', [
      { ingredientId: batter._id, opening: 10, purchases: 0, theoretical: 4, counted: 5.6, band: 'red' },
    ]);

    const { rows } = await report.buildVarianceReport(RID, { from: '2026-09-01', to: '2026-09-01' });
    const row = rows.find((r) => r.name === 'Batter');
    assert.equal(row.variance, 0.4);
    assert.equal(row.varianceValue, 14); // 0.4 x 35 raw
  });

  it('(M7) values at the outlet business-day end, not UTC midnight of to+1', async () => {
    const r = await makeRestaurant({ settings: { timezone: 'Asia/Kolkata', businessDayStart: '00:00' } });
    const rid = r._id;
    // 40 until 01:30 IST on 2 Sep (= 20:00Z on 1 Sep), then 50
    const dal = await Ingredient.create({
      restaurantId: rid, name: 'Dal', unit: 'kg', cost: 50,
      costHistory: [
        { cost: 40, at: new Date('2026-08-01T00:00:00Z'), source: 'edit' },
        { cost: 50, at: new Date('2026-09-01T20:00:00Z'), source: 'edit' },
      ],
    });
    await makeRegister(rid, '2026-09-01', [
      { ingredientId: dal._id, opening: 10, purchases: 0, theoretical: 4, counted: 5, band: 'red' },
    ]);
    const rep = await report.buildVarianceReport(rid, { from: '2026-09-01', to: '2026-09-01' });
    const row = rep.rows.find((x) => x.name === 'Dal');
    assert.equal(row.varianceValue, round2(row.variance * 40));
    assert.equal(rep.timezone, 'Asia/Kolkata');
  });

  it('(M7b) business-day start shifts the valuation instant', async () => {
    const r = await makeRestaurant({ settings: { timezone: 'Asia/Kolkata', businessDayStart: '05:00' } });
    const rid = r._id;
    // business day 1 Sep ends 05:00 IST 2 Sep = 23:30Z 1 Sep -> the 20:00Z edit is inside -> 50
    const dal = await Ingredient.create({
      restaurantId: rid, name: 'Dal', unit: 'kg', cost: 50,
      costHistory: [
        { cost: 40, at: new Date('2026-08-01T00:00:00Z'), source: 'edit' },
        { cost: 50, at: new Date('2026-09-01T20:00:00Z'), source: 'edit' },
      ],
    });
    await makeRegister(rid, '2026-09-01', [
      { ingredientId: dal._id, opening: 10, purchases: 0, theoretical: 4, counted: 5, band: 'red' },
    ]);
    const rep = await report.buildVarianceReport(rid, { from: '2026-09-01', to: '2026-09-01' });
    const row = rep.rows.find((x) => x.name === 'Dal');
    assert.equal(row.varianceValue, round2(row.variance * 50));
    assert.equal(rep.timezone, 'Asia/Kolkata');
  });

  it('(M7c) invalid range is still a 400', async () => {
    await assert.rejects(
      () => report.buildVarianceReport(RID, { from: '2026-13-01', to: '2026-13-02' }),
      (e) => e.status === 400,
    );
  });
});
