import { describe, it, before, after, beforeEach, mock } from 'node:test';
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

  it('(l) a calendar-invalid date (Feb 30) is refused, not silently rolled over to March 2', async () => {
    // new Date('2026-02-30T00:00:00.000Z') does not come back Invalid — it
    // rolls over to 2026-03-02, which would otherwise resolve to a DIFFERENT,
    // valid register instead of being refused. This is the case that catches
    // the rollover rather than merely a regex-shaped-but-real date.
    const res = mockRes();
    await ctrl.getRegister(mockReq({ params: { date: '2026-02-30' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(m) two concurrent first-GETs for the same date do not race — both succeed on the SAME register, and exactly one is created', async () => {
    // Sequential calls (test (b)) cannot catch this: `if (!doc) { ... }` is a
    // check-then-act against a unique {restaurantId, date} index. Fired truly
    // concurrently via Promise.all, both requests reach the check while `doc`
    // is still null and both attempt to open the register at once — a plain
    // `.create()` would let the loser's insert throw an unhandled E11000
    // straight to `next(err)` rather than transparently returning the register
    // the winner just opened.
    await make({ name: 'Paneer', countCadence: 'daily', location: 'walk-in' });
    await make({ name: 'Rice', countCadence: 'daily', location: 'dry-store' });

    const fire = async () => {
      const res = mockRes();
      await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
      return res;
    };
    const [res1, res2] = await Promise.all([fire(), fire()]);

    assert.ok(Array.isArray(res1.body?.rows), 'first caller must get a 200 with rows, not an unhandled error');
    assert.ok(Array.isArray(res2.body?.rows), 'second caller must get a 200 with rows, not an unhandled error');
    assert.equal(await DailyStock.countDocuments({ restaurantId: RID }), 1, 'exactly one register must exist');

    const ids1 = res1.body.rows.map((r) => r.ingredientId).sort();
    const ids2 = res2.body.rows.map((r) => r.ingredientId).sort();
    assert.deepEqual(ids1, ids2, 'both callers must see the SAME register, not two different ones');
    await assertInvariant();
  });
});

describe('patchRegister', () => {
  async function openRegisterWith(stock = 10) {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: stock }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    return ing;
  }

  it('(a) saves a count and returns the recomputed band, without moving stock', async () => {
    const ing = await openRegisterWith(10);
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -5 }], { type: 'consumption', referenceType: 'order' });
    const before = (await Ingredient.findById(ing._id).lean()).stock;

    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 4 }] } }),
      res, (e) => { throw e; },
    );

    assert.equal(res.body.rows[0].counted, 4);
    assert.equal(res.body.rows[0].band, 'red');
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, before, 'a patch must not move stock');
    await assertInvariant();
  });

  it('(b) writes NO ledger row — this is the per-keystroke bug the slice removes', async () => {
    const ing = await openRegisterWith(10);
    const before = await StockLog.countDocuments({ restaurantId: RID });

    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 9 }] } }),
      mockRes(), (e) => { throw e; },
    );
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 9.5 }] } }),
      mockRes(), (e) => { throw e; },
    );

    assert.equal(await StockLog.countDocuments({ restaurantId: RID }), before);
    await assertInvariant();
  });

  it('(c) a null count clears the entry, and is not the same as zero', async () => {
    const ing = await openRegisterWith(10);
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 0 }] } }),
      mockRes(), (e) => { throw e; },
    );
    let doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.entries[0].counted, 0);

    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: null }] } }),
      mockRes(), (e) => { throw e; },
    );
    doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.entries[0].counted, null);
    assert.equal(doc.entries[0].band, null);
    await assertInvariant();
  });

  it('(d) the reason and note are saved', async () => {
    const ing = await openRegisterWith(10);
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 2, varianceReason: 'theft', varianceNote: 'back door open' }] } }),
      mockRes(), (e) => { throw e; },
    );
    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.entries[0].varianceReason, 'theft');
    assert.equal(doc.entries[0].varianceNote, 'back door open');
    await assertInvariant();
  });

  it('(e) an unknown variance reason is refused before anything is written', async () => {
    const ing = await openRegisterWith(10);
    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 2, varianceReason: 'cooking_error' }] } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 400);
    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.entries[0].counted, null, 'nothing may be saved on a rejected patch');
    await assertInvariant();
  });

  it('(f) a negative count is refused', async () => {
    const ing = await openRegisterWith(10);
    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: -1 }] } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 400);
    await assertInvariant();
  });

  it('(g) an ingredient that is not on this register is ignored, not an error', async () => {
    await openRegisterWith(10);
    const stranger = await make({ name: 'Rice', countCadence: 'never' });
    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(stranger._id), counted: 3 }] } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.rows.length, 1);
    await assertInvariant();
  });

  it('(h) a submitted register refuses edits until it is reopened', async () => {
    await openRegisterWith(10);
    await DailyStock.updateOne({ restaurantId: RID }, { $set: { status: 'submitted' } });
    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ body: { entries: [] } }), res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /reopen/i);
    await assertInvariant();
  });

  it('(i) a register that does not exist yet is a 404, not a silent create', async () => {
    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ params: { date: '2026-08-09' }, body: { entries: [] } }), res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 404);
  });

  it('(j) an over-length variance note is refused with a clean 400, not a 500 from Mongoose', async () => {
    const ing = await openRegisterWith(10);
    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 2, varianceNote: 'x'.repeat(201) }] } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 400);
    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.entries[0].counted, null, 'nothing may be saved on a rejected patch');
    await assertInvariant();
  });

  it('(k) a garbage payload for an ingredient not on this register does not 400 a valid patch to a real row', async () => {
    const ing = await openRegisterWith(10);
    const stranger = await make({ name: 'Rice', countCadence: 'never' });
    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({
        body: {
          entries: [
            { ingredientId: String(ing._id), counted: 3 },
            { ingredientId: String(stranger._id), counted: -999, varianceReason: 'not_a_real_reason' },
          ],
        },
      }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.rows[0].counted, 3, 'the real row is saved even though the stranger row is garbage');
    await assertInvariant();
  });
});

describe('submitRegister', () => {
  async function openWith(stock, consumed) {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: stock }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    if (consumed) {
      await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -consumed }], { type: 'consumption', referenceType: 'order' });
    }
    return ing;
  }
  const count = (ing, counted, extra = {}) => ctrl.patchRegister(
    mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted, ...extra }] } }),
    mockRes(), (e) => { throw e; },
  );

  it('(a) applies each count once and closes the register', async () => {
    const ing = await openWith(10, 5);
    await count(ing, 5);

    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });

    assert.equal(res.body.ok, true);
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 5);
    assert.equal((await DailyStock.findOne({ restaurantId: RID })).status, 'submitted');
    await assertInvariant();
  });

  it('(b) writes exactly ONE ledger row per counted ingredient, tagged with the submit id', async () => {
    // DEVIATION FROM BRIEF: openWith(10, 5) + count(ing, 4) is a 20% variance
    // (opening 10, theoretical usage 5, counted 4 -> actualUsage 6, variance 1,
    // variancePercent 20) — red, per variance.js's own thresholds (verified via
    // computeVariance directly). Without a varianceReason, submitRegister's own
    // reason-gate (required by this same brief's "reason only on amber/red"
    // constraint, and exercised by tests (f)/(g) below) correctly refuses the
    // submit, so nothing is ever written — not a bug in the handler. Supplying
    // a reason here is the minimal fix: it preserves this test's actual intent
    // (one row, correctly tagged) without touching the counted figures or
    // weakening the gate.
    const ing = await openWith(10, 5);
    await count(ing, 4, { varianceReason: 'measurement_error' });
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });

    const rows = await StockLog.find({ restaurantId: RID, referenceType: 'daily_stock' }).lean();
    assert.equal(rows.length, 1);
    assert.equal(String(rows[0].referenceId), String(res.body.submitId));
    assert.equal(rows[0].type, 'adjustment');
    await assertInvariant();
  });

  it('(c) a count matching the shelf writes no row, and is still a valid close', async () => {
    const ing = await openWith(10, 5);
    await count(ing, 5);   // stock is already 5
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });

    assert.equal(res.statusCode, 200);
    assert.equal(await StockLog.countDocuments({ restaurantId: RID, referenceType: 'daily_stock' }), 0);
    assert.equal((await DailyStock.findOne({ restaurantId: RID })).status, 'submitted');
    await assertInvariant();
  });

  it('(d) an uncounted row blocks the close and names what is missing', async () => {
    await openWith(10, 5);
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /count/i);
  });

  it('(e) a green variance needs no reason — the legacy 0.01 tolerance demanded one', async () => {
    const ing = await openWith(100, 50);
    await count(ing, 49.5);   // 1% off
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    await assertInvariant();
  });

  it('(f) an amber variance without a reason is refused', async () => {
    const ing = await openWith(100, 50);
    await count(ing, 48);   // 4% off
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /reason/i);
  });

  it('(g) an amber variance WITH a reason closes', async () => {
    const ing = await openWith(100, 50);
    await count(ing, 48, { varianceReason: 'measurement_error' });
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.amber, 1);
    await assertInvariant();
  });

  it('(h) submitting stamps lastCountedAt, so the cadence stops asking', async () => {
    const ing = await openWith(10, 5);
    await count(ing, 5);
    await ctrl.submitRegister(mockReq(), mockRes(), (e) => { throw e; });
    const after = await Ingredient.findById(ing._id).lean();
    assert.ok(after.lastCountedAt instanceof Date);
    await assertInvariant();
  });

  it('(i) an already-submitted register cannot be submitted twice', async () => {
    const ing = await openWith(10, 5);
    await count(ing, 5);
    await ctrl.submitRegister(mockReq(), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    await assertInvariant();
  });

  it('(j) the submission is recorded, unreversed', async () => {
    // Same deviation as (b) above: this scenario is a 20% (red) variance, so a
    // varianceReason is required for the submit to succeed at all. Unlike (b),
    // this one actually moves stock (counted 4 against a shelf of 5), so the
    // invariant check applies here per the standing rule — added even though
    // the brief's own version of this test omitted it.
    const ing = await openWith(10, 5);
    await count(ing, 4, { varianceReason: 'measurement_error' });
    await ctrl.submitRegister(mockReq(), mockRes(), (e) => { throw e; });
    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.submissions.length, 1);
    assert.equal(doc.submissions[0].reversedAt, null);
    await assertInvariant();
  });

  it('(k) two concurrent submits do not both close the register — one wins, the other 409s', async () => {
    // Same shape as reopenRegister's (j): sequential awaits could never
    // collide here, since the first submit's claim would already have
    // flipped status away from 'draft' before the second even reads the
    // doc. Promise.all fires both requests before either has committed
    // anything, so both pass the uncounted/reason gates and both reach the
    // atomic claim while status is still 'draft' — only one findOneAndUpdate
    // can win it. This is the concurrent-submit guard deferred from Task 6,
    // closed by the same claim that also narrows the reopen-vs-submit window.
    const ing = await openWith(10, 5);
    await count(ing, 4, { varianceReason: 'measurement_error' });

    const fire = async () => {
      const res = mockRes();
      await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
      return res;
    };
    const [res1, res2] = await Promise.all([fire(), fire()]);

    const statuses = [res1.statusCode, res2.statusCode].sort();
    assert.deepEqual(statuses, [200, 409], 'exactly one caller closes the register, the other is refused');

    assert.equal(
      (await Ingredient.findById(ing._id).lean()).stock, 4,
      'the count was applied exactly once, not twice',
    );

    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.status, 'submitted');
    assert.equal(doc.submissions.length, 1, 'exactly one generation was recorded, not two');
    await assertInvariant();
  });
});

describe('reopenRegister', () => {
  async function submittedRegister() {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -5 }], { type: 'consumption', referenceType: 'order' });
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 4, varianceReason: 'wastage' }] } }),
      mockRes(), (e) => { throw e; },
    );
    await ctrl.submitRegister(mockReq(), mockRes(), (e) => { throw e; });
    return ing;
  }

  it('(a) puts stock back exactly where it was before the close', async () => {
    const ing = await submittedRegister();
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 4);

    const res = mockRes();
    await ctrl.reopenRegister(mockReq(), res, (e) => { throw e; });

    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 5, 'back to the pre-submit figure');
    assert.equal((await DailyStock.findOne({ restaurantId: RID })).status, 'draft');
    await assertInvariant();
  });

  it('(b) DELETES NOTHING — the ledger is append-only', async () => {
    const ing = await submittedRegister();
    const before = await StockLog.countDocuments({ restaurantId: RID });

    await ctrl.reopenRegister(mockReq(), mockRes(), (e) => { throw e; });

    const after = await StockLog.countDocuments({ restaurantId: RID });
    assert.equal(after, before + 1, 'a compensating row is ADDED, none removed');
    await assertInvariant();
  });

  it('(c) does not recompute stock from the whole ledger', async () => {
    // A pre-existing row that the register never touched. Legacy reopen would
    // fold this into a full recomputation; this one must ignore it entirely.
    const other = await make({ name: 'Rice', countCadence: 'never' });
    await ledger.applyStockChange(RID, [{ ingredientId: other._id, delta: 99 }], { type: 'purchase' });
    const ing = await submittedRegister();

    // Movement AFTER the submit, BEFORE the reopen — the case that actually
    // discriminates. Stock is 4 (post-submit) going into this. A correct
    // reopen writes a compensating +1 on top of whatever stock is NOW
    // (4 + 7 = 11), landing on 12. A "whole-ledger recompute" — summing every
    // row for the ingredient instead of writing a new compensating row, the
    // shape you would get by bolting "don't delete" onto legacy's algorithm
    // without otherwise fixing it — would instead sum 10 - 5 - 1 + 7 = 11: the
    // original, un-reversed -1 counted once and never offset. Without this
    // +7, test (a) alone cannot tell these two algorithms apart, because both
    // happen to land on 5 when nothing moves in between.
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 7 }], { type: 'purchase' });

    await ctrl.reopenRegister(mockReq(), mockRes(), (e) => { throw e; });
    assert.equal((await Ingredient.findById(other._id).lean()).stock, 99, 'an untouched ingredient must not move');
    assert.equal(
      (await Ingredient.findById(ing._id).lean()).stock, 12,
      'a compensating row on top of later movement (12), not a whole-ledger resum (11)',
    );
    await assertInvariant();
  });

  it('(d) the counts survive the reopen, so the operator corrects rather than retypes', async () => {
    await submittedRegister();
    await ctrl.reopenRegister(mockReq(), mockRes(), (e) => { throw e; });
    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.entries[0].counted, 4);
    await assertInvariant();
  });

  it('(e) the submission is marked reversed', async () => {
    await submittedRegister();
    await ctrl.reopenRegister(mockReq(), mockRes(), (e) => { throw e; });
    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.ok(doc.submissions[0].reversedAt instanceof Date);
    await assertInvariant();
  });

  it('(f) submit, reopen, submit, reopen — each reverses only its own generation', async () => {
    const ing = await submittedRegister();
    await ctrl.reopenRegister(mockReq(), mockRes(), (e) => { throw e; });

    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 3, varianceReason: 'wastage' }] } }),
      mockRes(), (e) => { throw e; },
    );
    await ctrl.submitRegister(mockReq(), mockRes(), (e) => { throw e; });
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 3);

    await ctrl.reopenRegister(mockReq(), mockRes(), (e) => { throw e; });
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 5, 'not double-reversed');

    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.submissions.length, 2);
    assert.ok(doc.submissions.every((s) => s.reversedAt instanceof Date));
    await assertInvariant();
  });

  it('(g) reopening a draft register is refused', async () => {
    await make({ name: 'Paneer', countCadence: 'daily' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.reopenRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(h) only an owner may reopen', async () => {
    await submittedRegister();
    const res = mockRes();
    await ctrl.reopenRegister(mockReq({ role: 'manager' }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 403);
    await assertInvariant();
  });

  it('(i) the role check runs before anything else, so a non-owner learns nothing', async () => {
    const res = mockRes();
    await ctrl.reopenRegister(
      mockReq({ role: 'cashier', params: { date: '2026-08-09' } }), res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 403, 'not the 404 an owner would get for a missing register');
  });

  it('(j) two concurrent reopens do not double-reverse — one wins, the other 409s', async () => {
    // Unlike (h)/(i), this has to be a genuine race: two check-then-act calls
    // fired sequentially would never collide, since the first would already
    // have stamped reversedAt before the second even reads the doc. Promise.all
    // fires both requests before either has committed anything, so both reach
    // the atomic claim while the submission is still unreversed — only one
    // findOneAndUpdate can win it.
    const ing = await submittedRegister();

    const fire = async () => {
      const res = mockRes();
      await ctrl.reopenRegister(mockReq(), res, (e) => { throw e; });
      return res;
    };
    const [res1, res2] = await Promise.all([fire(), fire()]);

    const statuses = [res1.statusCode, res2.statusCode].sort();
    assert.deepEqual(statuses, [200, 409], 'exactly one caller wins the claim, the other is refused');

    assert.equal(
      (await Ingredient.findById(ing._id).lean()).stock, 5,
      'reversed exactly once, not twice — a double-reversal would land on 6',
    );

    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.status, 'draft');
    assert.equal(doc.submissions.length, 1);
    assert.ok(doc.submissions[0].reversedAt instanceof Date);

    await assertInvariant();
  });

  it('(k) if the reversal fails after the claim, the claim is released so a retry can complete it', async () => {
    // StockLog.insertMany is a plain static method on a Mongoose model, so
    // mock.method() can intercept it directly — same pattern as
    // stockMutator.service.test.js. It is the first write applyStockChange
    // makes (ledger before stock cache), and it runs after every row has
    // already passed validateSync, so failing it here simulates the
    // "writes nothing" case the release-on-failure comment in
    // reopenRegister actually promises.
    const ing = await submittedRegister();
    const priorStock = (await Ingredient.findById(ing._id).lean()).stock;
    assert.equal(priorStock, 4);

    const insertSpy = mock.method(StockLog, 'insertMany', async () => {
      throw new Error('simulated ledger write failure');
    });
    try {
      await assert.rejects(
        () => ctrl.reopenRegister(mockReq(), mockRes(), (e) => { throw e; }),
        /simulated ledger write failure/,
      );

      const doc = await DailyStock.findOne({ restaurantId: RID });
      assert.equal(doc.status, 'submitted', 'the claim is handed back, not left stranded');
      assert.equal(doc.submissions[0].reversedAt, null, 'the submission is unclaimed again');
      assert.equal(
        (await Ingredient.findById(ing._id).lean()).stock, priorStock,
        'a failed reversal must not move stock at all',
      );
      await assertInvariant();
    } finally {
      insertSpy.mock.restore();
    }

    // The mock is restored — a real retry must now complete the reversal
    // exactly as if the failed attempt had never happened.
    const res = mockRes();
    await ctrl.reopenRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 5, 'the retry completes the reversal');

    const doc2 = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc2.status, 'draft');
    assert.equal(doc2.submissions.length, 1, 'still one generation — the failed attempt did not fork a second one');
    assert.ok(doc2.submissions[0].reversedAt instanceof Date);
    await assertInvariant();
  });
});
