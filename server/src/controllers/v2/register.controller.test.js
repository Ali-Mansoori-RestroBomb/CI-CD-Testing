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

/**
 * "Today" in Asia/Kolkata — the fallback timezone `timeZoneFor` resolves to
 * for every test in this file that never creates its own Restaurant document
 * (i.e. almost all of them). getRegister refuses to CREATE a register for any
 * `:date` that is not the outlet's current business day (Finding 6,
 * whole-slice review), so `mockReq`'s default date is computed fresh on every
 * call — via the real, possibly-mocked `Date` — rather than a literal that
 * would eventually be "yesterday" and fail that gate. Tests that mock the
 * clock (`t.mock.timers.enable(...)`) get this same computation resolved
 * against their mocked instant, since `new Date()` is what they patched.
 * Tests that care about a SPECIFIC date unrelated to "today" pass an explicit
 * `params.date` override, exactly as before.
 */
function todayInKolkata() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

function mockRes() {
  return {
    body: null, statusCode: 200,
    status(c) { this.statusCode = c; return this; },
    json(p) { this.body = p; return this; },
  };
}
const mockReq = (over = {}) => ({
  params: { restaurantId: String(RID), date: todayInKolkata(), ...(over.params || {}) },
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

  it('(n) an order punched between the opening snapshot and the register\'s own creation is not lost as a phantom variance', async () => {
    // Finding 5, whole-slice review: `opening` came from dueIngredients()'s
    // stock read; `since` was `doc.createdAt`, set by the LATER upsert. An
    // order landing in that gap reduces stock AFTER `opening` was already
    // captured (so `opening` misses it) but its StockLog row's createdAt
    // sits BEFORE the old `since` (so `theoretical` missed it too) — a
    // red-band variance exactly equal to the order, demanding a written
    // reason for stock that was correctly accounted for.
    //
    // Mocking `findOneAndUpdate` (the upsert that creates the document)
    // reproduces exactly that gap: the order is applied AFTER
    // dueIngredients has already resolved (so `opening` is captured first,
    // pre-order — matching the real code's ordering) but BEFORE the upsert
    // sets whatever timestamp `since` is measured from. Under the fix,
    // `openedAt` is captured even earlier than that — before dueIngredients
    // runs at all — so the order's createdAt is always after it, and the
    // order is correctly picked up by `theoretical` instead of falling
    // through the gap.
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });

    const originalFOAU = DailyStock.findOneAndUpdate.bind(DailyStock);
    const spy = mock.method(DailyStock, 'findOneAndUpdate', async (...args) => {
      await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -3 }], { type: 'consumption', referenceType: 'order' });
      return originalFOAU(...args);
    });

    let res;
    try {
      res = mockRes();
      await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
    } finally {
      spy.mock.restore();
    }

    assert.equal(res.body.rows[0].opening, 10, 'opening is the pre-order stock, as read');
    assert.equal(res.body.rows[0].theoretical, 3, 'the order must land inside `since`, not before it');
    assert.equal(res.body.rows[0].expected, 7, 'opening - theoretical, no phantom gap');
    assert.equal(res.body.rows[0].counted, null, 'not yet counted — no variance to speak of at all');
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 7);
    await assertInvariant();
  });

  it('(o) a :date that is not the outlet\'s current business day is refused, and no phantom register is created for it', async (t) => {
    // Finding 6, whole-slice review: the client derives its guess for `:date`
    // from the DEVICE's clock, which a laptop on the wrong region or an
    // owner reviewing from another timezone gets wrong. parseRegisterDate
    // only checks the STRING is a real calendar date — it has no bounds — so
    // a mismatched guess used to silently open a SECOND register, seeded
    // with today's due list and today's stock, filed under the wrong date.
    const FIXED_NOW = new Date('2026-08-11T10:00:00.000Z'); // 15:30 IST — "today" (Asia/Kolkata, the fallback zone with no Restaurant doc) is 2026-08-11
    t.mock.timers.enable({ apis: ['Date'], now: FIXED_NOW });

    await make({ name: 'Paneer', countCadence: 'daily' });

    const res = mockRes();
    await ctrl.getRegister(mockReq({ params: { date: '2026-08-10' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.equal(await DailyStock.countDocuments({ restaurantId: RID }), 0, 'no register may be created for a date that is not today');

    const res2 = mockRes();
    await ctrl.getRegister(mockReq({ params: { date: '2026-08-11' } }), res2, (e) => { throw e; });
    assert.equal(res2.statusCode, 200);
    assert.equal(await DailyStock.countDocuments({ restaurantId: RID }), 1, 'today\'s own date opens normally');
  });
  describe('I1: opening today closes the outlet\'s older drafts first', () => {
    const FIXED_NOW = new Date('2026-08-11T10:00:00.000Z'); // 15:30 IST on the 11th
    const yesterdayDraft = (fields) => DailyStock.create({
      restaurantId: RID, date: new Date('2026-08-10T00:00:00Z'), openedAt: new Date('2026-08-10T03:00:00Z'), ...fields,
    });

    it('a counted yesterday is auto-closed and today\'s opening includes its correction', async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: FIXED_NOW });
      const milk = await make({ name: 'Milk', countCadence: 'daily' });
      await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
      const countedAt = new Date('2026-08-10T12:00:00Z');
      const y = await yesterdayDraft({
        entries: [{ ingredientId: milk._id, unit: 'kg', opening: 10, counted: 7, countedAt, purchasesAtCount: 0, theoreticalAtCount: 0, stockAtCount: 10, varianceReason: 'wastage' }],
      });

      const res = mockRes();
      await ctrl.getRegister(mockReq({ params: { date: '2026-08-11' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      const closed = await DailyStock.findById(y._id).lean();
      assert.equal(closed.status, 'submitted');
      assert.ok(closed.autoClosedAt);
      const row = res.body.rows.find((r) => r.ingredientId === String(milk._id));
      assert.ok(row, 'Milk (counted yesterday) is still due today');
      assert.equal(row.opening, 7, 'today opens on the corrected stock');
      assert.equal((await Ingredient.findById(milk._id).lean()).stock, 7);
      await assertInvariant();
    });

    it('an empty yesterday is marked missed', async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: FIXED_NOW });
      const milk = await make({ name: 'Milk', countCadence: 'daily' });
      const y = await yesterdayDraft({ entries: [{ ingredientId: milk._id, unit: 'kg', opening: 0 }] });
      const res = mockRes();
      await ctrl.getRegister(mockReq({ params: { date: '2026-08-11' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal((await DailyStock.findById(y._id).lean()).status, 'missed');
      assert.equal(await StockLog.countDocuments({ referenceType: 'daily_stock' }), 0);
    });

    it('an owner-reopened yesterday is left draft', async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: FIXED_NOW });
      const milk = await make({ name: 'Milk', countCadence: 'daily' });
      const y = await yesterdayDraft({
        entries: [{ ingredientId: milk._id, unit: 'kg', opening: 10, counted: 7 }],
        submissions: [{ submitId: new mongoose.Types.ObjectId(), at: new Date('2026-08-10T20:00:00Z'), reversedAt: new Date('2026-08-11T05:00:00Z') }],
      });
      const res = mockRes();
      await ctrl.getRegister(mockReq({ params: { date: '2026-08-11' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal((await DailyStock.findById(y._id).lean()).status, 'draft');
      assert.equal(await StockLog.countDocuments({ referenceType: 'daily_stock' }), 0);
    });

    it('a failure closing yesterday is logged and does not fail today\'s GET', async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: FIXED_NOW });
      const milk = await make({ name: 'Milk', countCadence: 'daily' });
      await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
      const y = await yesterdayDraft({
        entries: [{ ingredientId: milk._id, unit: 'kg', opening: 10, counted: 7, countedAt: new Date('2026-08-10T12:00:00Z'), purchasesAtCount: 0, theoreticalAtCount: 0, stockAtCount: 10 }],
      });
      const errLog = t.mock.method(console, 'error', () => {});
      t.mock.method(StockLog, 'insertMany', async () => { throw new Error('boom'); });
      const res = mockRes();
      await ctrl.getRegister(mockReq({ params: { date: '2026-08-11' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.status, 'draft');
      assert.equal((await DailyStock.findById(y._id).lean()).status, 'draft', 'the claim was released');
      assert.ok(errLog.mock.calls.some((c) => String(c.arguments[0]).includes('2026-08-10')), 'the failure is logged');
    });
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

  it('(l) a submit landing between the read and the write is not silently overwritten — 409, not a stale save', async () => {
    // Finding 2, whole-slice review: patchRegister used to check
    // `doc.status === 'submitted'` against a document it had already read,
    // then call `doc.save()` unconditionally. A debounced save landing in
    // the instant submitRegister claims the register would sail straight
    // through that stale in-memory check and overwrite the just-closed
    // register with the losing count. The fix guards the WRITE itself with
    // `status: 'draft'` in the same findOneAndUpdate, so this has to be
    // proven with the read seeing 'draft' while the actual write finds
    // 'submitted' — a genuine race, not just "already closed when the
    // request arrived" (that case is covered by test (h), and still 400s).
    const ing = await openRegisterWith(10);

    const originalFindOne = DailyStock.findOne.bind(DailyStock);
    const findOneSpy = mock.method(DailyStock, 'findOne', async (...args) => {
      const doc = await originalFindOne(...args);
      // The "concurrent submit" landing in the gap: flip status directly in
      // the DB, exactly as submitRegister's atomic claim would, without
      // touching the in-memory `doc` patchRegister is about to use — that
      // stale in-memory copy is what would let a read-then-save
      // implementation sail straight through.
      if (doc) await DailyStock.updateOne({ _id: doc._id }, { $set: { status: 'submitted' } });
      return doc;
    });

    const res = mockRes();
    try {
      await ctrl.patchRegister(
        mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 4 }] } }),
        res, (e) => { throw e; },
      );
    } finally {
      findOneSpy.mock.restore();
    }

    assert.equal(res.statusCode, 409);
    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.status, 'submitted', 'still submitted — the race, not this patch, closed it');
    assert.equal(doc.entries[0].counted, null, 'the stale count from the losing patch must not land on the closed register');
    await assertInvariant();
  });

  it('(m) a matched row whose update carries none of counted/varianceReason/varianceNote is a harmless no-op, not a 500', async () => {
    // The atomic rewrite for Finding 2 builds one arrayFilters entry per row
    // that has something to $set. A row that matches a real ingredient but
    // supplies none of the three recognised fields must not mint an
    // arrayFilters identifier with nothing referencing it — MongoDB itself
    // rejects that shape.
    const ing = await openRegisterWith(10);
    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id) }] } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.rows[0].counted, null);
    await assertInvariant();
  });

  it('(n) a saved count snapshots the time and the expected-stock inputs at that moment', async () => {
    const ing = await make({ name: 'Milk', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -2 }], { type: 'consumption', referenceType: 'order' });

    const res = mockRes();
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 7.5 }] } }), res, (e) => { throw e; });

    const entry = (await DailyStock.findOne({ restaurantId: RID }).lean()).entries[0];
    assert.ok(entry.countedAt instanceof Date, 'countedAt stamped');
    assert.equal(entry.purchasesAtCount, 0);
    assert.equal(entry.theoreticalAtCount, 2);
    assert.equal(entry.stockAtCount, 8, 'the live Ingredient.stock at count time, used by closeRegister');
    assert.equal(res.body.rows[0].expected, 8);
    assert.equal(res.body.rows[0].countedAt !== null, true);
    await assertInvariant();
  });

  it('(o) the variance stays pinned to the count, not to sales made after it', async () => {
    const ing = await make({ name: 'Milk', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -2 }], { type: 'consumption', referenceType: 'order' });
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 7.5 }] } }), mockRes(), (e) => { throw e; });

    // Six more sold after the count.
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -6 }], { type: 'consumption', referenceType: 'order' });
    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.rows[0].expected, 8, 'expected is the figure at count time');
    assert.equal(res.body.rows[0].variance, 0.5, 'usage 2.5 against theoretical 2');
  });

  it('(c2) editing a count re-takes the snapshot; clearing it clears the snapshot', async () => {
    const ing = await make({ name: 'Milk', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    const put = (counted) => ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted }] } }), mockRes(), (e) => { throw e; });

    await put(9);
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -3 }], { type: 'consumption', referenceType: 'order' });
    await put(6.8);
    let entry = (await DailyStock.findOne({ restaurantId: RID }).lean()).entries[0];
    assert.equal(entry.theoreticalAtCount, 3, 're-taken at the second save');
    assert.equal(entry.stockAtCount, 7, 're-taken at the second save (10 purchased - 3 consumed)');

    await put(null);
    entry = (await DailyStock.findOne({ restaurantId: RID }).lean()).entries[0];
    assert.equal(entry.countedAt, null);
    assert.equal(entry.purchasesAtCount, null);
    assert.equal(entry.theoreticalAtCount, null);
    assert.equal(entry.stockAtCount, null);
  });

  it('(p) a client may not send the system reason not_explained', async () => {
    const ing = await make({ name: 'Milk', countCadence: 'daily' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(ing._id), varianceReason: 'not_explained' }] } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(q) the body names the auto-close time from businessDayStart', async () => {
    await makeRestaurant({ settings: { timezone: 'Asia/Kolkata', businessDayStart: '04:30' } });
    await make({ name: 'Milk', countCadence: 'daily' });
    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.autoCloseTime, '05:30');
    assert.equal(res.body.autoClosedAt, null);
    assert.equal(res.body.autoSummary, null);
  });
});

describe('autoCloseMinutes', () => {
  it('defaults to 03:00, and to businessDayStart + 1h when that is later', async () => {
    const { autoCloseMinutes, formatClock } = await import('../../services/v2/registerBody.js');
    assert.equal(formatClock(autoCloseMinutes('00:00')), '03:00');
    assert.equal(formatClock(autoCloseMinutes(undefined)), '03:00');
    assert.equal(formatClock(autoCloseMinutes('01:30')), '03:00');
    assert.equal(formatClock(autoCloseMinutes('04:30')), '05:30');
    assert.equal(formatClock(autoCloseMinutes('23:30')), '23:59', 'never rolls past the day');
    assert.equal(formatClock(autoCloseMinutes('garbage')), '03:00');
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
    // Finding 9, whole-slice review: the brief's original version of this
    // test counted exactly the current stock (openWith(10,5) leaves stock at
    // 5, then count(ing, 5)) — a zero delta, so applyStockChange writes
    // nothing and an implementation that omitted the call entirely would
    // still pass. openWith(100, 50) leaves stock at 50; counting 49 is a
    // real, non-zero -1 delta that stays green (2% off, under the 3%
    // amber threshold) so no reason is needed. The zero-delta case is its
    // own dedicated test — (c) below.
    const ing = await openWith(100, 50);
    await count(ing, 49);

    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });

    assert.equal(res.body.ok, true);
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 49);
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
    // Finding 3, whole-slice review: the claim must sit AFTER this gate. A
    // "claim early" refactor would leave `status: 'submitted'` here with no
    // submissions entry — patch would then refuse ("reopen it first") and
    // reopen would refuse ("Nothing to reverse"), permanently bricking the
    // register, with every OTHER assertion in this test still green.
    assert.equal(
      (await DailyStock.findOne({ restaurantId: RID })).status, 'draft',
      'a refused submit must not have moved the register out of draft',
    );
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
    // Finding 3, whole-slice review — same reasoning as test (d): the claim
    // must sit after the reason gate too, or a refusal here would brick the
    // register exactly as a refusal for an uncounted row would.
    assert.equal(
      (await DailyStock.findOne({ restaurantId: RID })).status, 'draft',
      'a refused submit must not have moved the register out of draft',
    );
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

  it('(l) if freezing the closed figures fails AFTER stock has already moved, the claim is NOT released — the submission stays discoverable for reopen', async () => {
    // Finding 4, whole-slice review: submitRegister used to record the
    // submission on the document (doc.submissions.push + doc.save()) AFTER
    // applyStockChange had already succeeded. If that later save failed, the
    // catch released status back to 'draft' while ledger rows for this
    // submitId already existed — orphaned, since nothing on the document
    // named them. The fix pushes the submission atomically with the claim,
    // BEFORE any stock moves, so a failure at THIS later point (freezing the
    // display figures / stamping lastCountedAt) must leave the submission
    // recorded rather than release it — releasing now would reopen exactly
    // the hole this reordering exists to close.
    // count(ing, 5) (matching the shelf exactly) is deliberately NOT used
    // here: a zero delta means applyStockChange writes no ledger row at all
    // (see test (c) above), which would leave nothing for a mocked
    // StockLog.insertMany / a reopen to act on and defeat the whole point of
    // this test. 4.9 is a real, non-zero -0.1 delta that stays green (2%
    // off, under the 3% amber threshold) so no reason is needed.
    const ing = await openWith(10, 5);
    await count(ing, 4.9);

    const saveSpy = mock.method(DailyStock.prototype, 'save', async () => {
      throw new Error('simulated freeze-figures failure');
    });
    try {
      await assert.rejects(
        () => ctrl.submitRegister(mockReq(), mockRes(), (e) => { throw e; }),
        /simulated freeze-figures failure/,
      );
    } finally {
      saveSpy.mock.restore();
    }

    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.status, 'submitted', 'the claim must NOT be released — stock already moved');
    assert.equal(doc.submissions.length, 1, 'the submission must stay recorded, or reopen could never find it');
    assert.equal(doc.submissions[0].reversedAt, null);

    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 4.9, 'the count was applied despite the later failure');
    await assertInvariant();

    // Prove the submission is not just present but USABLE: a genuine reopen
    // can find it and reverse it, back to the PRE-submit figure (5) — reopen
    // reverses only this submission's own delta, not the original opening.
    const res = mockRes();
    await ctrl.reopenRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 5, 'reopen reverses the orphan-proof submission');
    await assertInvariant();
  });

  it('(m) if applyStockChange itself fails, BEFORE anything moves, the claim (status AND the submission entry) is fully released so a retry starts clean', async () => {
    const ing = await openWith(10, 5);
    await count(ing, 4.9);   // a real delta — see the note on test (l)

    const insertSpy = mock.method(StockLog, 'insertMany', async () => {
      throw new Error('simulated ledger write failure');
    });
    try {
      await assert.rejects(
        () => ctrl.submitRegister(mockReq(), mockRes(), (e) => { throw e; }),
        /simulated ledger write failure/,
      );
    } finally {
      insertSpy.mock.restore();
    }

    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.status, 'draft', 'released back to draft — nothing moved');
    assert.equal(doc.submissions.length, 0, 'the claimed-but-unused submission entry must not linger');
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 5, 'stock untouched');
    await assertInvariant();

    // A retry now completes normally.
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 4.9);
    const doc2 = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc2.submissions.length, 1, 'exactly one generation — the failed attempt did not leave a fork');
    await assertInvariant();
  });

  it('(n) an owner may close with rows uncounted when allowUncounted is sent', async () => {
    const a = await make({ name: 'Atta', countCadence: 'daily' });
    const b = await make({ name: 'Butter', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: a._id, delta: 5 }, { ingredientId: b._id, delta: 3 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(a._id), counted: 5 }] } }), mockRes(), (e) => { throw e; });

    const res = mockRes();
    await ctrl.submitRegister(mockReq({ body: { allowUncounted: true } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.uncounted, 1);
    assert.equal((await DailyStock.findOne({ restaurantId: RID }).lean()).status, 'submitted');
    await assertInvariant();
  });

  it('(o) without allowUncounted the old refusal stands', async () => {
    const a = await make({ name: 'Atta', countCadence: 'daily' });
    await make({ name: 'Butter', countCadence: 'daily' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(a._id), counted: 0 }] } }), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Still to count: Butter/);
  });

  it('(p) a cashier sending allowUncounted is still refused', async () => {
    const a = await make({ name: 'Atta', countCadence: 'daily' });
    await make({ name: 'Butter', countCadence: 'daily' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(a._id), counted: 0 }] } }), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.submitRegister(mockReq({ role: 'cashier', body: { allowUncounted: true } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(q) nothing counted at all cannot be closed by hand, even with allowUncounted', async () => {
    await make({ name: 'Atta', countCadence: 'daily' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.submitRegister(mockReq({ body: { allowUncounted: true } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error, 'Count at least one item before closing the day');
  });

  it('(r) a manager may close partially; a missing reason still blocks', async () => {
    const a = await make({ name: 'Atta', countCadence: 'daily' });
    await make({ name: 'Butter', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: a._id, delta: 5 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(a._id), counted: 1 }] } }), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.submitRegister(mockReq({ role: 'manager', body: { allowUncounted: true } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /A reason is needed for: Atta/);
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

  it('(l) spec §7.7 / I2: reopening an auto-closed day reverses exactly its rows, clears the auto-close state, and the next sweep leaves it draft', async () => {
    const { closeMissedRegisters } = await import('../../services/v2/closeMissedRegisters.js');
    const milk = await make({ name: 'Milk', countCadence: 'daily' });
    const rice = await make({ name: 'Rice', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }, { ingredientId: rice._id, delta: 10 }], { type: 'purchase' });
    const openedAt = new Date('2026-08-14T03:00:00Z');
    const doc = await DailyStock.create({
      restaurantId: RID, date: new Date('2026-08-14T00:00:00Z'), openedAt,
      entries: [
        { ingredientId: milk._id, unit: 'kg', opening: 10, counted: 4, countedAt: openedAt, purchasesAtCount: 0, theoreticalAtCount: 0, stockAtCount: 10 },
        { ingredientId: rice._id, unit: 'kg', opening: 10, counted: 5, countedAt: openedAt, purchasesAtCount: 0, theoreticalAtCount: 0, stockAtCount: 10, varianceReason: 'wastage' },
      ],
    });
    const now = new Date('2026-08-16T00:40:00Z');
    assert.equal((await closeMissedRegisters({ now })).autoClosed, 1);
    let after = await DailyStock.findById(doc._id).lean();
    assert.ok(after.autoClosedAt);
    assert.equal(after.entries[0].varianceReason, 'not_explained');
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 4);

    const res = mockRes();
    await ctrl.reopenRegister(mockReq({ params: { date: '2026-08-14' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.reversed, 2);
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 10);
    assert.equal((await Ingredient.findById(rice._id).lean()).stock, 10);
    after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.status, 'draft');
    assert.equal(after.autoClosedAt ?? null, null);
    assert.equal(after.autoSummary ?? null, null);
    assert.equal(after.entries[0].varianceReason ?? null, null, 'the system reason is cleared so the reason picker comes back');
    assert.equal(after.entries[1].varianceReason, 'wastage', 'a reason a person picked survives');
    await assertInvariant();

    const again = await closeMissedRegisters({ now });
    assert.equal(again.closed, 0);
    assert.equal((await DailyStock.findById(doc._id).lean()).status, 'draft', 'an owner-reopened day is not auto-closed again');
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 10);
    await assertInvariant();
  });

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
