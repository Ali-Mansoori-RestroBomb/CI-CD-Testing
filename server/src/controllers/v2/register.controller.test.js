import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, DailyStock, Restaurant, ctrl, ledger;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'registerControllerTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  DailyStock = (await import('../../models/v2/DailyStock.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  ctrl = await import('./register.controller.js');
  ledger = await import('../../services/v2/stockLedger.service.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    Ingredient.deleteMany({}), StockLog.deleteMany({}),
    DailyStock.deleteMany({}), Restaurant.deleteMany({}),
  ]);
});

const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

function mockRes() {
  return {
    body: null, statusCode: 200,
    status(c) { this.statusCode = c; return this; },
    json(p) { this.body = p; return this; },
  };
}
const mockReq = (over = {}) => ({
  params: { restaurantId: String(RID), date: '2026-08-11', ...(over.params || {}) },
  query: over.query || {},
  body: over.body || {},
  user: { restaurantId: String(RID), id: String(USER), role: over.role || 'owner' },
});

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });

/** A minimal, schema-valid Restaurant doc — `owner.*` are required fields we don't otherwise care about. */
const makeRestaurant = (fields = {}) => Restaurant.create({
  _id: RID,
  name: 'Test Outlet',
  owner: { name: 'Owner', email: `owner-${RID}@example.com`, phone: '9999999999', passwordHash: 'x' },
  ...fields,
});

async function assertInvariant() {
  const r = await ledger.verifyLedgerInvariant(RID);
  assert.equal(r.ok, true, `ledger drift: ${JSON.stringify(r.mismatches)}`);
}

describe('getRegister', () => {
  it('(a) creates the register on first call and snapshots opening from live stock', async () => {
    const ing = await make({ name: 'Paneer', countCadence: 'daily', location: 'walk-in' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 12 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });

    assert.equal(res.body.status, 'draft');
    assert.equal(res.body.rows.length, 1);
    assert.equal(res.body.rows[0].opening, 12);
    assert.equal(res.body.rows[0].counted, null);
    assert.equal(await DailyStock.countDocuments({ restaurantId: RID }), 1);
    await assertInvariant();
  });

  it('(b) a second call returns the same register, not a new one', async () => {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 12 }], { type: 'purchase' });

    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    assert.equal(await DailyStock.countDocuments({ restaurantId: RID }), 1);
  });

  it('(c) opening does not move when stock changes after the register was opened', async () => {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 12 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });

    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });
    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });

    assert.equal(res.body.rows[0].opening, 12, 'opening is a snapshot, not a live read');
    assert.equal(res.body.rows[0].purchases, 5);
    await assertInvariant();
  });

  it('(d) theoretical is the consumption since opening, as a positive number', async () => {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 12 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });

    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -4.5 }], { type: 'consumption', referenceType: 'order' });
    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });

    assert.equal(res.body.rows[0].theoretical, 4.5);
    assert.equal(res.body.rows[0].expected, 7.5, 'opening + purchases - theoretical');
    await assertInvariant();
  });

  it('(e) waste and adjustments are in NEITHER purchases nor theoretical', async () => {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 12 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });

    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -1 }], { type: 'waste', referenceType: 'waste_log' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -2 }], { type: 'adjustment', referenceType: 'stock_take' });

    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.rows[0].theoretical, 0);
    assert.equal(res.body.rows[0].purchases, 0);
    await assertInvariant();
  });

  it('(f) only ingredients due today appear, and the summary names the rest', async () => {
    await make({ name: 'Paneer', countCadence: 'daily' });
    await make({ name: 'Rice', countCadence: 'never' });
    await make({ name: 'Salt', countCadence: 'never' });

    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
    assert.deepEqual(res.body.rows.map((r) => r.name), ['Paneer']);
    assert.equal(res.body.summary.due, 1);
    assert.equal(res.body.summary.total, 3);
  });

  it('(g) rows are grouped by location, in location then name order', async () => {
    await make({ name: 'Yoghurt', countCadence: 'daily', location: 'walk-in' });
    await make({ name: 'Atta', countCadence: 'daily', location: 'dry-store' });
    await make({ name: 'Butter', countCadence: 'daily', location: 'walk-in' });

    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
    assert.deepEqual(res.body.rows.map((r) => r.name), ['Atta', 'Butter', 'Yoghurt']);
    assert.deepEqual(res.body.locations, ['dry-store', 'walk-in']);
  });

  it('(h) a counted row carries its variance and band back', async () => {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -5 }], { type: 'consumption', referenceType: 'order' });

    const doc = await DailyStock.findOne({ restaurantId: RID });
    doc.entries[0].counted = 4;   // used 6 against a theoretical 5 → +20%
    await doc.save();

    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.rows[0].variance, 1);
    assert.equal(res.body.rows[0].variancePercent, 20);
    assert.equal(res.body.rows[0].band, 'red');
  });

  it('(i) another restaurant\'s register is refused', async () => {
    const req = mockReq({ params: { restaurantId: String(new mongoose.Types.ObjectId()), date: '2026-08-11' } });
    let caught = null;
    await ctrl.getRegister(req, mockRes(), (e) => { caught = e; });
    assert.equal(caught?.status, 403);
  });

  it('(j) a malformed date is refused', async () => {
    const res = mockRes();
    await ctrl.getRegister(mockReq({ params: { date: 'yesterday' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(k) resolves the OUTLET\'s own settings.timezone for "due today" — not countDue\'s Asia/Kolkata default', async (t) => {
    // countDue.js's `dueIngredients` only DEFAULTS timeZone to 'Asia/Kolkata' when the
    // caller omits it; it never reads Restaurant itself. That guarantee is only as
    // good as this controller's own call site actually resolving
    // restaurant.settings.timezone and passing it through. This test is built to
    // fail if getRegister silently relies on countDue's default instead.
    //
    // FIXED_NOW = 2026-08-11T10:00:00.000Z. For that instant:
    //   - Asia/Kolkata (the default)   "today" starts 2026-08-10T18:30:00.000Z
    //   - America/New_York (the outlet) "today" starts 2026-08-11T04:00:00.000Z
    // (verified against dateRangeInTZ directly — see task-4-report.md).
    // `straddle`, the midpoint of that 9.5h gap, sits on OPPOSITE sides of the
    // two boundaries, so the two timezones disagree on whether this ingredient
    // is due — the only way a bug in timezone resolution can be caught here
    // rather than coincidentally passing either way.
    const FIXED_NOW = new Date('2026-08-11T10:00:00.000Z');
    t.mock.timers.enable({ apis: ['Date'], now: FIXED_NOW });

    const TZ_OUTLET = 'America/New_York';
    await makeRestaurant({ settings: { timezone: TZ_OUTLET } });

    const straddle = new Date('2026-08-10T23:15:00.000Z');
    await make({ name: 'Paneer', countCadence: 'daily', lastCountedAt: straddle });

    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });

    const names = res.body.rows.map((r) => r.name);
    assert.deepEqual(
      names, ['Paneer'],
      'Paneer is due under America/New_York (its own outlet zone) but NOT due under the ' +
      'Asia/Kolkata default — seeing it confirms getRegister resolved settings.timezone',
    );
  });
});
