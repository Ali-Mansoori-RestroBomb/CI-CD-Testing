import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, Recipe, ctrl, ledger;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'ingredientControllerTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  Recipe = (await import('../../models/v2/Recipe.js')).default;
  ctrl = await import('./ingredient.controller.js');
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
const mockReq = (over = {}) => ({
  params: { restaurantId: String(RID), ...(over.params || {}) },
  query: {},
  body: over.body || {},
  user: { restaurantId: String(RID), id: String(USER) },
});

async function assertInvariant() {
  const result = await ledger.verifyLedgerInvariant(RID);
  assert.equal(result.ok, true, `ledger drift: ${JSON.stringify(result.mismatches)}`);
}

describe('createIngredientHandler', () => {
  it('(a) an opening balance arrives as a ledger row, not a bare stock figure', async () => {
    const res = mockRes();
    await ctrl.createIngredientHandler(
      mockReq({ body: { name: 'Paneer', unit: 'kg', stock: 5 } }), res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 201);

    const doc = await Ingredient.findById(res.body._id).lean();
    assert.equal(doc.stock, 5);
    const rows = await StockLog.find({ ingredientId: doc._id }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].referenceType, 'opening_balance');
    await assertInvariant();
  });

  it('(b) no opening balance means no ledger row', async () => {
    const res = mockRes();
    await ctrl.createIngredientHandler(
      mockReq({ body: { name: 'Salt', unit: 'kg' } }), res, (e) => { throw e; },
    );
    assert.equal(await StockLog.countDocuments({}), 0);
    await assertInvariant();
  });

  it('(c) name and unit are required', async () => {
    for (const body of [{ unit: 'kg' }, { name: 'Paneer' }]) {
      const res = mockRes();
      await ctrl.createIngredientHandler(mockReq({ body }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400);
    }
  });

  it('(d) the new v2 fields default when not supplied', async () => {
    const res = mockRes();
    await ctrl.createIngredientHandler(
      mockReq({ body: { name: 'Onion', unit: 'kg' } }), res, (e) => { throw e; },
    );
    const doc = await Ingredient.findById(res.body._id).lean();
    assert.equal(doc.yieldPercent, 100);
    assert.equal(doc.location, 'unassigned');
    assert.equal(doc.countCadence, 'weekly');
    assert.equal(doc.kind, 'bought');
  });

  it('(e) restaurantId in the body cannot redirect the write', async () => {
    const foreign = new mongoose.Types.ObjectId();
    const res = mockRes();
    await ctrl.createIngredientHandler(
      mockReq({ body: { name: 'Paneer', unit: 'kg', restaurantId: String(foreign) } }),
      res, (e) => { throw e; },
    );
    const doc = await Ingredient.findById(res.body._id).lean();
    assert.equal(String(doc.restaurantId), String(RID));
  });

  // Added per code-review Finding C on Task 6: a negative cost previously
  // parsed via `Number(req.body?.cost) || 0` and, being a non-zero truthy
  // number, persisted straight into the new document — the one handler of
  // the three where the bad value actually reached the database instead of
  // just being silently dropped.
  it('(q) a negative cost is refused', async () => {
    const res = mockRes();
    await ctrl.createIngredientHandler(
      mockReq({ body: { name: 'Paneer', unit: 'kg', cost: -10 } }), res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 400);
    assert.equal(await Ingredient.countDocuments({}), 0, 'no document should be created on a refused request');
  });
});

describe('updateIngredient', () => {
  it('(u1) refuses a real unit change once a recipe uses the ingredient — quantities would be misread', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Rice', unit: 'kg' });
    await Recipe.create({ restaurantId: RID, scope: 'item', match: 'dish', lines: [{ ingredientId: ing._id, qty: 0.2, unit: 'kg' }] });
    for (const unit of ['g', 'piece']) {
      const res = mockRes();
      await ctrl.updateIngredient(mockReq({ params: { ingredientId: String(ing._id) }, body: { unit } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400, unit);
    }
    assert.equal((await Ingredient.findById(ing._id).lean()).unit, 'kg');
  });

  it('(u2) a spelling change, or any change on an unused ingredient, is allowed', async () => {
    const used = await Ingredient.create({ restaurantId: RID, name: 'Rice', unit: 'kg' });
    await Recipe.create({ restaurantId: RID, scope: 'item', match: 'dish', lines: [{ ingredientId: used._id, qty: 0.2 }] });
    const unused = await Ingredient.create({ restaurantId: RID, name: 'Salt', unit: 'kg' });
    const r1 = mockRes();
    await ctrl.updateIngredient(mockReq({ params: { ingredientId: String(used._id) }, body: { unit: 'Kgs' } }), r1, (e) => { throw e; });
    assert.equal(r1.statusCode, 200);
    const r2 = mockRes();
    await ctrl.updateIngredient(mockReq({ params: { ingredientId: String(unused._id) }, body: { unit: 'g' } }), r2, (e) => { throw e; });
    assert.equal(r2.statusCode, 200);
    assert.equal((await Ingredient.findById(unused._id).lean()).unit, 'g');
  });

  it('(f) the three new v2 fields are editable', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
    const res = mockRes();
    await ctrl.updateIngredient(
      mockReq({
        params: { ingredientId: String(ing._id) },
        body: { yieldPercent: 85, location: 'dry-store', countCadence: 'monthly' },
      }), res, (e) => { throw e; },
    );
    const doc = await Ingredient.findById(ing._id).lean();
    assert.equal(doc.yieldPercent, 85);
    assert.equal(doc.location, 'dry-store');
    assert.equal(doc.countCadence, 'monthly');
  });

  it('(g) stock is NOT editable here — it moves only through the ledger', async () => {
    const ing = await ledger.createIngredient(RID, { name: 'Paneer', unit: 'kg', stock: 5 });
    const res = mockRes();
    await ctrl.updateIngredient(
      mockReq({ params: { ingredientId: String(ing._id) }, body: { stock: 999 } }),
      res, (e) => { throw e; },
    );
    const doc = await Ingredient.findById(ing._id).lean();
    assert.equal(doc.stock, 5, 'stock must be unreachable from the details form');
    await assertInvariant();
  });

  it('(h) a cost change from the details form appends a history row', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Paneer', unit: 'kg', cost: 300 });
    await ctrl.updateIngredient(
      mockReq({ params: { ingredientId: String(ing._id) }, body: { cost: 350 } }),
      mockRes(), (e) => { throw e; },
    );
    const doc = await Ingredient.findById(ing._id).lean();
    assert.equal(doc.cost, 350);
    assert.equal(doc.costHistory.length, 1);
    assert.equal(doc.costHistory[0].source, 'edit');
  });

  // (r)-(t) added per code-review Finding A/C on Task 6. The block above only
  // tested "cost changed → one row" — mirroring the equivalent, already-
  // established pattern in stockActions.controller.test.js's addStock suite
  // (tests (e) and (g) there) so a regression here (dropping the equality
  // guard, or flipping the slice sign so it keeps the oldest fifty instead of
  // the newest) would be caught the same way it would be for addStock.
  it('(r) an unchanged cost writes no history row', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Paneer', unit: 'kg', cost: 300 });
    await ctrl.updateIngredient(
      mockReq({ params: { ingredientId: String(ing._id) }, body: { cost: 300 } }),
      mockRes(), (e) => { throw e; },
    );
    const doc = await Ingredient.findById(ing._id).lean();
    assert.equal((doc.costHistory || []).length, 0);
  });

  it('(s) the cost history keeps only the 50 most recent rows, oldest and newest', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Paneer', unit: 'kg', cost: 0 });
    for (let i = 1; i <= 55; i += 1) {
      await ctrl.updateIngredient(
        mockReq({ params: { ingredientId: String(ing._id) }, body: { cost: i } }),
        mockRes(), (e) => { throw e; },
      );
    }
    const doc = await Ingredient.findById(ing._id).lean();
    assert.equal(doc.costHistory.length, 50);
    assert.equal(doc.costHistory.at(-1).cost, 55, 'the newest row survives');
    // Requested in review: also pin down the oldest surviving row, not only
    // the newest. Verified empirically (a throwaway script against this same
    // mongodb-memory-server setup, pushing 1..55 with $slice: 50 vs -50) that
    // `$slice: 50` (positive — keep the FIRST 50) yields first=1, last=50,
    // while `$slice: -50` (keep the LAST 50, the correct behaviour) yields
    // first=6, last=55. Asserting the newest alone (55 vs 50) already catches
    // a flipped sign; asserting the oldest as well additionally pins down the
    // exact window kept (pushes 6..55, not 1..50 or some other 50-row slice
    // that happens to still end in 55) rather than only its upper edge.
    assert.equal(doc.costHistory[0].cost, 6, 'the oldest surviving row must be the 6th push, not the 1st');
  });

  it('(t) a negative cost is refused', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Paneer', unit: 'kg', cost: 300 });
    const res = mockRes();
    await ctrl.updateIngredient(
      mockReq({ params: { ingredientId: String(ing._id) }, body: { cost: -10 } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 400);
    const doc = await Ingredient.findById(ing._id).lean();
    assert.equal(doc.cost, 300, 'cost must be unchanged');
    assert.equal((doc.costHistory || []).length, 0);
  });

  it('(i) an out-of-range yieldPercent is refused', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
    for (const yieldPercent of [0, 101, -5]) {
      const res = mockRes();
      await ctrl.updateIngredient(
        mockReq({ params: { ingredientId: String(ing._id) }, body: { yieldPercent } }),
        res, (e) => { throw e; },
      );
      assert.equal(res.statusCode, 400, `yieldPercent ${yieldPercent} should be refused`);
    }
  });

  it('(j) an unknown countCadence is refused', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
    const res = mockRes();
    await ctrl.updateIngredient(
      mockReq({ params: { ingredientId: String(ing._id) }, body: { countCadence: 'hourly' } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 400);
  });

  // Task 13: the details sheet's "None" option must send `null`, not `''` —
  // `''` cast to the ObjectId `supplierId` field throws (updateIngredient
  // sets `set[key] = b[key]` unvalidated for this key).
  it('(u) supplierId: null clears an existing supplier', async () => {
    const supplierId = new mongoose.Types.ObjectId();
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', supplierId });
    const res = mockRes();
    await ctrl.updateIngredient(
      mockReq({ params: { ingredientId: String(ing._id) }, body: { supplierId: null } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 200);
    const doc = await Ingredient.findById(ing._id).lean();
    assert.equal(doc.supplierId, null);
  });

  it('(k) another restaurant\'s ingredient is not found', async () => {
    const other = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg',
    });
    const res = mockRes();
    await ctrl.updateIngredient(
      mockReq({ params: { ingredientId: String(other._id) }, body: { location: 'bar' } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 404);
  });
});

describe('deleteIngredient', () => {
  it('(l) an ingredient used by a recipe is soft-deleted, not removed', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Paneer', unit: 'kg' });
    await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(new mongoose.Types.ObjectId()),
      lines: [{ ingredientId: ing._id, qty: 0.2, unit: 'kg' }],
    });

    const res = mockRes();
    await ctrl.deleteIngredient(
      mockReq({ params: { ingredientId: String(ing._id) } }), res, (e) => { throw e; },
    );
    assert.equal(res.body.softDeleted, true);
    const doc = await Ingredient.findById(ing._id).lean();
    assert.ok(doc, 'the document must survive');
    assert.equal(doc.isActive, false);
  });

  it('(m) an ingredient with ledger history is soft-deleted', async () => {
    const ing = await ledger.createIngredient(RID, { name: 'Rice', unit: 'kg', stock: 3 });
    const res = mockRes();
    await ctrl.deleteIngredient(
      mockReq({ params: { ingredientId: String(ing._id) } }), res, (e) => { throw e; },
    );
    assert.equal(res.body.softDeleted, true);
    assert.equal((await Ingredient.findById(ing._id).lean()).isActive, false);
    await assertInvariant();
  });

  it('(n) an unreferenced, never-stocked ingredient is hard-deleted', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Typo', unit: 'kg' });
    const res = mockRes();
    await ctrl.deleteIngredient(
      mockReq({ params: { ingredientId: String(ing._id) } }), res, (e) => { throw e; },
    );
    assert.equal(res.body.softDeleted, false);
    assert.equal(await Ingredient.findById(ing._id).lean(), null);
  });

  it('(o) a mix with a production recipe of its own is soft-deleted', async () => {
    const mix = await Ingredient.create({ restaurantId: RID, name: 'Sambar', unit: 'litre', kind: 'made' });
    const dal = await Ingredient.create({ restaurantId: RID, name: 'Dal', unit: 'kg' });
    await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(mix._id), yield: 4,
      lines: [{ ingredientId: dal._id, qty: 0.5, unit: 'kg' }],
    });

    const res = mockRes();
    await ctrl.deleteIngredient(
      mockReq({ params: { ingredientId: String(mix._id) } }), res, (e) => { throw e; },
    );
    assert.equal(res.body.softDeleted, true);
    assert.ok(await Ingredient.findById(mix._id).lean());
  });

  // (p) is not in the brief. The dispatch instructions for this task call out
  // that cross-tenant coverage has been missed twice before and require a
  // cross-tenant test for both edit AND delete; the brief's `updateIngredient`
  // suite has one ((k)) but its `deleteIngredient` suite does not. Added here
  // per that instruction, not the brief.
  it('(p) another restaurant\'s ingredient is not found for delete', async () => {
    const other = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg',
    });
    const res = mockRes();
    await ctrl.deleteIngredient(
      mockReq({ params: { ingredientId: String(other._id) } }), res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 404);
    assert.ok(await Ingredient.findById(other._id).lean(), 'must not touch another restaurant\'s row');
  });
});

describe('acceptSuggestedPar / acceptAllSuggestedPars (S13)', () => {
  const mk = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });
  const fail = (e) => { throw e; };

  it('(a) copies suggestedPar into par', async () => {
    const ing = await mk({ name: 'Paneer', par: 2, suggestedPar: 6 });
    const res = mockRes();
    await ctrl.acceptSuggestedPar(mockReq({ params: { ingredientId: String(ing._id) } }), res, fail);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { ok: true, par: 6 });
    assert.equal((await Ingredient.findById(ing._id).lean()).par, 6);
  });

  it('(b) 400s when there is no suggestion, and leaves par alone', async () => {
    const ing = await mk({ name: 'Salt', par: 1 });
    const res = mockRes();
    await ctrl.acceptSuggestedPar(mockReq({ params: { ingredientId: String(ing._id) } }), res, fail);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error, 'No suggestion available for this ingredient');
    assert.equal((await Ingredient.findById(ing._id).lean()).par, 1);
  });

  it('(c) uses the DB value at write time, never a value from the body', async () => {
    const ing = await mk({ name: 'Rice', par: 0, suggestedPar: 4 });
    // The nightly job re-ran after the screen loaded.
    await Ingredient.updateOne({ _id: ing._id }, { $set: { suggestedPar: 9 } });
    const res = mockRes();
    await ctrl.acceptSuggestedPar(
      mockReq({ params: { ingredientId: String(ing._id) }, body: { par: 4, suggestedPar: 4 } }), res, fail);
    assert.equal(res.body.par, 9);
    assert.equal((await Ingredient.findById(ing._id).lean()).par, 9);
  });

  it('(d) 404s for an inactive ingredient', async () => {
    const ing = await mk({ name: 'Old', par: 0, suggestedPar: 3, isActive: false });
    const res = mockRes();
    await ctrl.acceptSuggestedPar(mockReq({ params: { ingredientId: String(ing._id) } }), res, fail);
    assert.equal(res.statusCode, 404);
    assert.equal((await Ingredient.findById(ing._id).lean()).par, 0);
  });

  it("(e) 404s for another restaurant's ingredient and leaves it untouched", async () => {
    const other = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', par: 0, suggestedPar: 5,
    });
    const res = mockRes();
    await ctrl.acceptSuggestedPar(mockReq({ params: { ingredientId: String(other._id) } }), res, fail);
    assert.equal(res.statusCode, 404);
    assert.equal((await Ingredient.findById(other._id).lean()).par, 0);
  });

  it('(f) bulk sets par on every active unset ingredient that has a suggestion', async () => {
    const a = await mk({ name: 'A', par: 0, suggestedPar: 3 });
    const b = await mk({ name: 'B', par: 0, suggestedPar: 7 });
    const c = await mk({ name: 'C', par: 0 }); // no suggestion
    const res = mockRes();
    await ctrl.acceptAllSuggestedPars(mockReq(), res, fail);
    assert.deepEqual(res.body, { accepted: 2 });
    assert.equal((await Ingredient.findById(a._id).lean()).par, 3);
    assert.equal((await Ingredient.findById(b._id).lean()).par, 7);
    assert.equal((await Ingredient.findById(c._id).lean()).par, 0);
  });

  it('(g) bulk never overwrites a par the owner set, unless onlyUnset is false', async () => {
    const owned = await mk({ name: 'Owned', par: 2, suggestedPar: 8 });
    let res = mockRes();
    await ctrl.acceptAllSuggestedPars(mockReq(), res, fail);
    assert.deepEqual(res.body, { accepted: 0 });
    assert.equal((await Ingredient.findById(owned._id).lean()).par, 2);

    res = mockRes();
    await ctrl.acceptAllSuggestedPars(mockReq({ body: { onlyUnset: false } }), res, fail);
    assert.deepEqual(res.body, { accepted: 1 });
    assert.equal((await Ingredient.findById(owned._id).lean()).par, 8);
  });

  it("(h) bulk skips inactive ingredients and other restaurants' rows", async () => {
    const gone = await mk({ name: 'Gone', par: 0, suggestedPar: 3, isActive: false });
    const theirs = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', par: 0, suggestedPar: 5,
    });
    const res = mockRes();
    await ctrl.acceptAllSuggestedPars(mockReq(), res, fail);
    assert.deepEqual(res.body, { accepted: 0 });
    assert.equal((await Ingredient.findById(gone._id).lean()).par, 0);
    assert.equal((await Ingredient.findById(theirs._id).lean()).par, 0);
  });
});
