import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, seed;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'seedCadenceTest' });
  Ingredient = (await import('../models/v2/Ingredient.js')).default;
  StockLog = (await import('../models/v2/StockLog.js')).default;
  seed = await import('./seed-count-cadence.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Ingredient.deleteMany({});
  await StockLog.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();
const NOW = new Date('2026-08-11T12:00:00.000Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

async function ingredientConsuming(name, cost, unitsPer30Days, extra = {}) {
  const ing = await Ingredient.create({ restaurantId: RID, name, unit: 'kg', cost, ...extra });
  if (unitsPer30Days > 0) {
    await StockLog.create({
      restaurantId: RID, ingredientId: ing._id, type: 'consumption',
      quantity: -unitsPer30Days, createdAt: daysAgo(5),
    });
  }
  return ing;
}

describe('scoreIngredients', () => {
  it('(a) scores on money MOVING, not money sitting on the shelf', async () => {
    await ingredientConsuming('Paneer', 300, 20);   // 6000
    await ingredientConsuming('Rice', 60, 10);      // 600
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    const byName = Object.fromEntries(rows.map((r) => [r.name, r.score]));
    assert.equal(byName.Paneer, 6000);
    assert.equal(byName.Rice, 600);
  });

  it('(b) consumption older than 30 days does not count', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Cloves', unit: 'kg', cost: 1000 });
    await StockLog.create({
      restaurantId: RID, ingredientId: ing._id, type: 'consumption',
      quantity: -5, createdAt: daysAgo(45),
    });
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    assert.equal(rows.find((r) => r.name === 'Cloves').score, 0);
  });

  it('(c) only consumption counts — purchases and waste do not inflate the score', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Oil', unit: 'litre', cost: 100 });
    await StockLog.create([
      { restaurantId: RID, ingredientId: ing._id, type: 'purchase', quantity: 50, createdAt: daysAgo(3) },
      { restaurantId: RID, ingredientId: ing._id, type: 'waste', quantity: -8, createdAt: daysAgo(3) },
    ]);
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    assert.equal(rows.find((r) => r.name === 'Oil').score, 0);
  });

  it('(d) the top 20% become daily, the next 30% weekly, the rest monthly', async () => {
    // Ten ingredients, scores 1000 down to 100.
    for (let i = 10; i >= 1; i -= 1) {
      await ingredientConsuming(`I${String(i).padStart(2, '0')}`, 100, i);
    }
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    const cadence = Object.fromEntries(rows.map((r) => [r.name, r.cadence]));
    assert.equal(cadence.I10, 'daily');
    assert.equal(cadence.I09, 'daily');
    assert.equal(cadence.I08, 'weekly');
    assert.equal(cadence.I06, 'weekly');
    assert.equal(cadence.I05, 'monthly');
    assert.equal(cadence.I01, 'monthly');
  });

  it('(e) a zero score is monthly however few ingredients exist', async () => {
    await ingredientConsuming('Dormant', 500, 0);
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    assert.equal(rows[0].cadence, 'monthly');
  });

  it('(f) packaging is monthly whatever it scores, and does not dilute a real candidate\'s rank', async () => {
    await ingredientConsuming('Carry bag', 5, 4000, { isPackaging: true }); // score 20000
    await ingredientConsuming('Paneer', 300, 1); // score 300
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    assert.equal(rows.find((r) => r.name === 'Carry bag').cadence, 'monthly');
    // Carry bag can never land daily/weekly (it's packaging), so it must not
    // occupy a percentile slot that would otherwise go to Paneer — the only
    // genuine candidate in the pool.
    assert.equal(rows.find((r) => r.name === 'Paneer').cadence, 'daily');
  });

  it('(g) never is NEVER assigned by the heuristic — it is an operator opt-out', async () => {
    for (let i = 1; i <= 10; i += 1) await ingredientConsuming(`I${i}`, 10, i);
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    assert.equal(rows.some((r) => r.cadence === 'never'), false);
  });

  it('(h) another restaurant\'s ingredients are not scored', async () => {
    await Ingredient.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', cost: 10 });
    await ingredientConsuming('Ours', 10, 1);
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    assert.deepEqual(rows.map((r) => r.name), ['Ours']);
  });
});

describe('seedCadence', () => {
  it('(i) dry run changes nothing', async () => {
    await ingredientConsuming('Paneer', 300, 20, { countCadence: 'weekly' });
    const result = await seed.seedCadence(RID, { apply: false, now: NOW });
    assert.equal(result.scanned, 1);
    assert.equal((await Ingredient.findOne({ name: 'Paneer' }).lean()).countCadence, 'weekly');
  });

  it('(j) apply writes the cadence', async () => {
    await ingredientConsuming('Paneer', 300, 20, { countCadence: 'monthly' });
    const result = await seed.seedCadence(RID, { apply: true, now: NOW });
    assert.equal(result.changed, 1);
    assert.equal((await Ingredient.findOne({ name: 'Paneer' }).lean()).countCadence, 'daily');
  });

  it('(k) an operator\'s explicit `never` is left alone', async () => {
    await ingredientConsuming('Paneer', 300, 20, { countCadence: 'never' });
    await seed.seedCadence(RID, { apply: true, now: NOW });
    assert.equal((await Ingredient.findOne({ name: 'Paneer' }).lean()).countCadence, 'never');
  });

  it('(l) it does not touch stock', async () => {
    const ing = await ingredientConsuming('Paneer', 300, 20);
    const before = (await Ingredient.findById(ing._id).lean()).stock;
    await seed.seedCadence(RID, { apply: true, now: NOW });
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, before);
  });
});
