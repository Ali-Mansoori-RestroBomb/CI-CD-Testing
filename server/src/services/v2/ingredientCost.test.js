import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, Recipe, StockLog, ledger, toUsableCost, loadCostBook, costsAt, applyStockChange;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'ingredientCostTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  Recipe = (await import('../../models/v2/Recipe.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  ledger = await import('./stockLedger.service.js');
  applyStockChange = ledger.applyStockChange;
  const mod = await import('./ingredientCost.js');
  toUsableCost = mod.toUsableCost;
  loadCostBook = mod.loadCostBook;
  costsAt = mod.costsAt;
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Ingredient.deleteMany({});
  await Recipe.deleteMany({});
  await StockLog.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();
const OTHER = new mongoose.Types.ObjectId();

/** The invariant is the spine — assert it after every mutation, in every test. */
async function assertInvariant() {
  const result = await ledger.verifyLedgerInvariant(RID);
  assert.equal(result.ok, true, `ledger drift: ${JSON.stringify(result.mismatches)}`);
}

describe('toUsableCost', () => {
  it('(a) divides by yield', () => {
    assert.equal(toUsableCost(85, 85), 100);
    assert.equal(toUsableCost(40, 100), 40);
    assert.equal(toUsableCost(40, undefined), 40);
    // R1: 0 / missing / non-numeric yieldPercent all mean 100, not a divide-by-near-zero.
    assert.equal(toUsableCost(40, 0), 40);
    // A genuine sub-1% yield clamps to 1%, never Infinity.
    assert.equal(toUsableCost(40, 0.5), 4000);
  });
});

describe('loadCostBook', () => {
  it('(b) a bought ingredient costs cost × 100 ÷ yield per usable unit', async () => {
    const onion = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', cost: 34, yieldPercent: 85 });
    const book = await loadCostBook(RID);
    assert.equal(book.usableCost(String(onion._id)), 40);
    assert.equal(book.isMissing(String(onion._id)), false);
  });

  it('(c) a mix with no cost is costed from its production recipe', async () => {
    const flour = await Ingredient.create({ restaurantId: RID, name: 'Flour', unit: 'kg', cost: 40 });
    const oil = await Ingredient.create({ restaurantId: RID, name: 'Oil', unit: 'litre', cost: 150 });
    const batter = await Ingredient.create({ restaurantId: RID, name: 'Batter', unit: 'kg', kind: 'made', cost: 0 });
    await Recipe.create({
      restaurantId: RID,
      scope: 'production',
      match: String(batter._id),
      yield: 2,
      lines: [{ ingredientId: flour._id, qty: 1, unit: 'kg' }, { ingredientId: oil._id, qty: 200, unit: 'ml' }],
    });
    const book = await loadCostBook(RID);
    // (1 × 40 + 0.2 × 150) ÷ 2 = 35 per kg of batter
    assert.equal(book.usableCost(String(batter._id)), 35);
  });

  it('(d) a mix with no recipe uses its own cost; with neither it is marked missing', async () => {
    const a = await Ingredient.create({ restaurantId: RID, name: 'Chutney', unit: 'kg', kind: 'made', cost: 120 });
    const b = await Ingredient.create({ restaurantId: RID, name: 'Gravy', unit: 'kg', kind: 'made', cost: 0 });
    const book = await loadCostBook(RID);
    assert.equal(book.usableCost(String(a._id)), 120);
    assert.equal(book.usableCost(String(b._id)), 0);
    assert.equal(book.isMissing(String(b._id)), true);
  });

  it('(e) a mix that contains itself does not hang and is costed from what it can resolve', async () => {
    const x = await Ingredient.create({ restaurantId: RID, name: 'X', unit: 'kg', kind: 'made', cost: 0 });
    const salt = await Ingredient.create({ restaurantId: RID, name: 'Salt', unit: 'kg', cost: 20 });
    await Recipe.create({
      restaurantId: RID,
      scope: 'production',
      match: String(x._id),
      yield: 1,
      lines: [{ ingredientId: x._id, qty: 1, unit: 'kg' }, { ingredientId: salt._id, qty: 1, unit: 'kg' }],
    });
    const book = await loadCostBook(RID);
    assert.equal(book.usableCost(String(x._id)), 20);
  });

  it("(f) another outlet's ingredients never enter the book", async () => {
    const other = await Ingredient.create({ restaurantId: OTHER, name: 'Theirs', unit: 'kg', cost: 999 });
    const book = await loadCostBook(RID);
    assert.equal(book.usableCost(String(other._id)), 0);
  });
});

describe('costsAt', () => {
  it('(g) uses the latest stamped row before the date, not one after it', async () => {
    const rice = await Ingredient.create({ restaurantId: RID, name: 'Rice', unit: 'kg', cost: 40 });
    await applyStockChange(RID, [{ ingredientId: rice._id, delta: 10, unitCost: 40 }], { type: 'purchase', referenceType: 'manual' });
    const mid = new Date();
    await new Promise((r) => setTimeout(r, 5));
    await applyStockChange(RID, [{ ingredientId: rice._id, delta: 10, unitCost: 48 }], { type: 'purchase', referenceType: 'manual' });
    assert.equal((await costsAt(RID, [String(rice._id)], mid)).get(String(rice._id)), 40);
    assert.equal((await costsAt(RID, [String(rice._id)], new Date())).get(String(rice._id)), 48);
    await assertInvariant();
  });

  it('(h) with no stamped row falls back to costHistory, then to current cost', async () => {
    const t0 = new Date('2026-01-10T00:00:00Z');
    const a = await Ingredient.create({
      restaurantId: RID,
      name: 'Dal',
      unit: 'kg',
      cost: 90,
      costHistory: [
        { cost: 80, at: new Date('2026-01-01T00:00:00Z'), source: 'edit' },
        { cost: 90, at: new Date('2026-01-20T00:00:00Z'), source: 'edit' },
      ],
    });
    const b = await Ingredient.create({ restaurantId: RID, name: 'Ghee', unit: 'kg', cost: 600 });
    const m = await costsAt(RID, [String(a._id), String(b._id)], t0);
    assert.equal(m.get(String(a._id)), 80);
    assert.equal(m.get(String(b._id)), 600);
  });

  // Fix round 1, ⚠️→fix: costsAt must use whichever of (stamped ledger row,
  // costHistory entry) is actually newer, not always prefer the ledger row —
  // an ingredient that moved at cost 0 and was priced later via an edit must
  // read the edit's price.
  it('(i) a costHistory edit newer than the stamped ledger row wins; a later stamped row wins back', async () => {
    const day1 = new Date('2026-02-01T00:00:00Z');
    const day2 = new Date('2026-02-02T00:00:00Z');
    const day3 = new Date('2026-02-03T00:00:00Z');
    const day4 = new Date('2026-02-04T00:00:00Z');
    const day5 = new Date('2026-02-05T00:00:00Z');

    const ing = await Ingredient.create({
      restaurantId: RID,
      name: 'Mystery Meat',
      unit: 'kg',
      cost: 0,
      costHistory: [{ cost: 50, at: day2, source: 'edit' }],
    });
    await applyStockChange(RID, [{ ingredientId: ing._id, delta: 5, unitCost: 0 }], { type: 'purchase', referenceType: 'manual' });
    const stampedZero = await StockLog.findOne({ ingredientId: ing._id, unitCost: 0 });
    await StockLog.collection.updateOne({ _id: stampedZero._id }, { $set: { createdAt: day1 } });

    assert.equal(
      (await costsAt(RID, [String(ing._id)], day3)).get(String(ing._id)),
      50,
      'the costHistory edit (day2) is newer than the stamped row (day1, cost 0), and wins',
    );

    await applyStockChange(RID, [{ ingredientId: ing._id, delta: 5, unitCost: 55 }], { type: 'purchase', referenceType: 'manual' });
    const stampedLater = await StockLog.findOne({ ingredientId: ing._id, unitCost: 55 });
    await StockLog.collection.updateOne({ _id: stampedLater._id }, { $set: { createdAt: day4 } });

    assert.equal(
      (await costsAt(RID, [String(ing._id)], day5)).get(String(ing._id)),
      55,
      'a stamped purchase (day4) newer than the edit (day2) wins back',
    );
    await assertInvariant();
  });

  // Fix round 1, minor #3: an explicit unitCost: null means "stamped but the
  // price is unknown" — the same as absent, not a literal 0.
  it('(j) a row with unitCost: null is treated as unstamped, not a literal 0', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Null Priced', unit: 'kg', cost: 77 });
    await StockLog.create({ restaurantId: RID, ingredientId: ing._id, type: 'purchase', quantity: 5, unitCost: null });

    const at = new Date(Date.now() + 1000);
    const m = await costsAt(RID, [String(ing._id)], at);
    assert.equal(m.get(String(ing._id)), 77, 'unitCost: null is not a stamped price; falls back to the ingredient cost');
  });
});
