import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, Recipe, ctrl, ledger;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'produceTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  Recipe = (await import('../../models/v2/Recipe.js')).default;
  ctrl = await import('./stockActions.controller.js');
  ledger = await import('../../services/v2/stockLedger.service.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Ingredient.deleteMany({});
  await StockLog.deleteMany({});
  await Recipe.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}
const mockReq = (ingredientId, body = {}) => ({
  params: { restaurantId: String(RID), ingredientId: String(ingredientId) },
  query: {},
  body,
  user: { restaurantId: String(RID), id: String(USER) },
});

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });

async function stockUp(ing, qty) {
  await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: qty }], { type: 'purchase' });
}

async function assertInvariant() {
  const result = await ledger.verifyLedgerInvariant(RID);
  assert.equal(result.ok, true, `ledger drift: ${JSON.stringify(result.mismatches)}`);
}

/** Sambar: one batch yields 4 litre, consuming 0.5 kg dal and 0.2 kg tamarind. */
async function setupSambar() {
  const sambar = await make({ name: 'Sambar', unit: 'litre', kind: 'made', stock: 0 });
  const dal = await make({ name: 'Toor dal', unit: 'kg', stock: 0 });
  const tamarind = await make({ name: 'Tamarind', unit: 'kg', stock: 0 });
  await Recipe.create({
    restaurantId: RID,
    scope: 'production',
    match: String(sambar._id),
    yield: 4,
    lines: [
      { ingredientId: dal._id, qty: 0.5, unit: 'kg' },
      { ingredientId: tamarind._id, qty: 0.2, unit: 'kg' },
    ],
  });
  return { sambar, dal, tamarind };
}

describe('produceStock', () => {
  it('(a) one batch consumes each input once and produces the yield', async () => {
    const { sambar, dal, tamarind } = await setupSambar();
    await stockUp(dal, 5);
    await stockUp(tamarind, 1);

    const res = mockRes();
    await ctrl.produceStock(mockReq(sambar._id, { batches: 1 }), res, (e) => { throw e; });

    assert.equal(res.body.produced, 4);
    assert.equal((await Ingredient.findById(sambar._id).lean()).stock, 4);
    assert.equal((await Ingredient.findById(dal._id).lean()).stock, 4.5);
    assert.equal((await Ingredient.findById(tamarind._id).lean()).stock, 0.8);
    await assertInvariant();
  });

  it('(b) three batches scale every line and the yield', async () => {
    const { sambar, dal, tamarind } = await setupSambar();
    await stockUp(dal, 5);
    await stockUp(tamarind, 1);

    const res = mockRes();
    await ctrl.produceStock(mockReq(sambar._id, { batches: 3 }), res, (e) => { throw e; });

    assert.equal(res.body.produced, 12);
    assert.equal((await Ingredient.findById(dal._id).lean()).stock, 3.5);
    assert.equal((await Ingredient.findById(tamarind._id).lean()).stock, 0.4);
    await assertInvariant();
  });

  it('(c) inputs write consumption rows and the output writes a production row', async () => {
    const { sambar, dal, tamarind } = await setupSambar();
    await stockUp(dal, 5);
    await stockUp(tamarind, 1);
    await ctrl.produceStock(mockReq(sambar._id, { batches: 1 }), mockRes(), (e) => { throw e; });

    const consumed = await StockLog.find({ restaurantId: RID, type: 'consumption' }).lean();
    assert.equal(consumed.length, 2);
    assert.ok(consumed.every((r) => r.referenceType === 'preparation'));

    const produced = await StockLog.find({ restaurantId: RID, type: 'production' }).lean();
    assert.equal(produced.length, 1);
    assert.equal(produced[0].quantity, 4);
    assert.equal(String(produced[0].ingredientId), String(sambar._id));
    await assertInvariant();
  });

  it('(d) too little of one input refuses the whole batch and moves nothing', async () => {
    const { sambar, dal, tamarind } = await setupSambar();
    await stockUp(dal, 5);
    await stockUp(tamarind, 0.1);   // needs 0.2

    const res = mockRes();
    await ctrl.produceStock(mockReq(sambar._id, { batches: 1 }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Tamarind/);
    assert.equal((await Ingredient.findById(dal._id).lean()).stock, 5, 'nothing may move on a refusal');
    assert.equal((await Ingredient.findById(sambar._id).lean()).stock, 0);
    await assertInvariant();
  });

  it('(e) an ingredient with no production recipe is refused', async () => {
    const plain = await make({ name: 'Paneer', stock: 0 });
    const res = mockRes();
    await ctrl.produceStock(mockReq(plain._id, { batches: 1 }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /recipe/i);
  });

  it('(f) zero, negative, non-numeric and fractional batch counts are refused', async () => {
    const { sambar, dal, tamarind } = await setupSambar();
    await stockUp(dal, 5);
    await stockUp(tamarind, 1);
    for (const batches of [0, -2, 'two', 0.4, 1.5]) {
      const res = mockRes();
      await ctrl.produceStock(mockReq(sambar._id, { batches }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400, `batches ${batches} should be refused`);
    }
    await assertInvariant();
  });

  it('(j) a fractional batch count is refused before anything moves, even when it would round a tiny recipe line to zero consumption', async () => {
    // Regression guard: applyStockChange rounds each delta to 3 decimals and
    // drops any entry that rounds to 0 (Finding 4). Before batches was required
    // to be a whole number, 0.4 batches against a 0.001 kg recipe line needed
    // 0.0004 kg — round3(0.0004) === 0 — so consumption would silently vanish
    // while the output still got produced. batches must be an integer so this
    // case can never reach the ledger at all.
    const mix = await make({ name: 'Garnish mix', unit: 'kg', kind: 'made', stock: 0 });
    const dust = await make({ name: 'Chilli dust', unit: 'kg', stock: 0 });
    await stockUp(dust, 1);
    await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(mix._id), yield: 1,
      lines: [{ ingredientId: dust._id, qty: 0.001, unit: 'kg' }],
    });

    const res = mockRes();
    await ctrl.produceStock(mockReq(mix._id, { batches: 0.4 }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /batches/i);
    assert.equal((await Ingredient.findById(dust._id).lean()).stock, 1, 'nothing may move on a refusal');
    assert.equal((await Ingredient.findById(mix._id).lean()).stock, 0, 'no output may be produced on a refusal');
    assert.equal(await StockLog.countDocuments({ restaurantId: RID }), 1,
      'only the setup stock-up wrote a log; produce must not have written anything');
    await assertInvariant();
  });

  it('(g) a line whose unit differs from its ingredient unit is converted', async () => {
    const mix = await make({ name: 'Masala', unit: 'kg', kind: 'made', stock: 0 });
    const chilli = await make({ name: 'Chilli powder', unit: 'kg', stock: 0 });
    await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(mix._id), yield: 1,
      lines: [{ ingredientId: chilli._id, qty: 300, unit: 'g' }],
    });
    await stockUp(chilli, 1);

    await ctrl.produceStock(mockReq(mix._id, { batches: 2 }), mockRes(), (e) => { throw e; });
    assert.equal((await Ingredient.findById(chilli._id).lean()).stock, 0.4);
    await assertInvariant();
  });

  it('(i) another restaurant\'s ingredient is not found', async () => {
    const other = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', kind: 'made', stock: 0,
    });
    const res = mockRes();
    await ctrl.produceStock(mockReq(other._id, { batches: 1 }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 404);
  });
});

describe('previewProduce', () => {
  it('(h) reports per-batch need, what is available, and what is short', async () => {
    const { sambar, dal, tamarind } = await setupSambar();
    await stockUp(dal, 5);
    await stockUp(tamarind, 0.1);

    const res = mockRes();
    await ctrl.previewProduce(mockReq(sambar._id), res, (e) => { throw e; });

    assert.equal(res.body.yield, 4);
    const byName = Object.fromEntries(res.body.lines.map((l) => [l.name, l]));
    assert.equal(byName['Toor dal'].perBatch, 0.5);
    assert.equal(byName['Toor dal'].available, 5);
    assert.equal(byName['Tamarind'].short, true);
    assert.equal(byName['Toor dal'].short, false);
    await assertInvariant();
  });

  it('(i) another restaurant\'s ingredient is not found', async () => {
    const other = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', kind: 'made', stock: 0,
    });
    const res = mockRes();
    await ctrl.previewProduce(mockReq(other._id), res, (e) => { throw e; });
    assert.equal(res.statusCode, 404);
  });
});
