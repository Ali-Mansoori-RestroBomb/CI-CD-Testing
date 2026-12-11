import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, IngredientV2, RecipeV2, StockLogV2, MenuItem, InventoryAlert, ledger, mod;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'orderStockTest' });
  IngredientV2 = (await import('../../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../../models/v2/Recipe.js')).default;
  StockLogV2 = (await import('../../models/v2/StockLog.js')).default;
  MenuItem = (await import('../../models/MenuItem.js')).default;
  InventoryAlert = (await import('../../models/InventoryAlert.js')).default;
  ledger = await import('./stockLedger.service.js');
  mod = await import('./orderStock.service.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    IngredientV2.deleteMany({}), RecipeV2.deleteMany({}), StockLogV2.deleteMany({}),
    MenuItem.deleteMany({}), InventoryAlert.deleteMany({}),
  ]);
});

async function seedDosa(stockKg = 5) {
  const batter = await ledger.createIngredient(RID, { name: 'Batter', unit: 'kg', stock: stockKg });
  const mi = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains' });
  await RecipeV2.create({
    restaurantId: RID, scope: 'item', match: String(mi._id),
    lines: [{ ingredientId: batter._id, qty: 100, unit: 'g' }],
  });
  return { batter, mi };
}

describe('applyOrderStock', () => {
  it('(a) deducts, writes consumption rows, and preserves the invariant', async () => {
    const { batter, mi } = await seedDosa(5);
    const order = { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 3 }] };

    const res = await mod.applyOrderStock(order, RID, {});
    assert.equal(res.applied, 1);

    const fresh = await IngredientV2.findById(batter._id).lean();
    assert.equal(fresh.stock, 4.7, '5kg minus 300g');

    const rows = await StockLogV2.find({ ingredientId: batter._id, type: 'consumption' }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].quantity, -0.3);
    assert.equal(String(rows[0].referenceId), String(order._id));

    const inv = await ledger.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));
  });

  it('(b) restore is the exact inverse', async () => {
    const { batter, mi } = await seedDosa(5);
    const order = { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 3 }] };

    await mod.applyOrderStock(order, RID, {});
    await mod.restoreOrderStock(order, RID, {});

    const fresh = await IngredientV2.findById(batter._id).lean();
    assert.equal(fresh.stock, 5);
    const inv = await ledger.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true);
  });

  it('(c) an order touching nothing is a clean no-op', async () => {
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Untracked', price: 10, category: 'Misc' });
    const res = await mod.applyOrderStock(
      { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1 }] },
      RID, {},
    );
    assert.equal(res.applied, 0);
    assert.equal(res.alerted, false);
  });

  it('(d) an unresolvable line raises an alert instead of vanishing', async () => {
    await seedDosa(5);
    const res = await mod.applyOrderStock(
      { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ name: 'Mystery', quantity: 1 }] },
      RID, {},
    );
    assert.equal(res.unresolved.length, 1);
    assert.equal(res.alerted, true);

    const alerts = await InventoryAlert.find({ restaurantId: RID, alertType: 'stock_apply_failed' }).lean();
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].suggestedAction, /Mystery/);
  });

  it('(e) a thrown failure raises an alert AND rethrows — callers decide', async () => {
    const { mi } = await seedDosa(5);
    const order = { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1 }] };

    // An invalid referenceType makes applyStockChange throw before writing.
    await assert.rejects(
      mod.applyOrderStock(order, RID, { referenceType: 'not_a_real_reference' }),
      /referenceType/,
    );

    const alerts = await InventoryAlert.find({ restaurantId: RID, alertType: 'stock_apply_failed' }).lean();
    assert.equal(alerts.length, 1, 'the failure must be visible to the owner, not just thrown');
    const inv = await ledger.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true, 'a failed apply must leave stock consistent');
  });

  it('(f) deducting is scoped to one restaurant', async () => {
    const { batter, mi } = await seedDosa(5);
    const otherRid = new mongoose.Types.ObjectId();
    const res = await mod.applyOrderStock(
      { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1 }] },
      otherRid, {},
    );
    assert.equal(res.applied, 0);
    const fresh = await IngredientV2.findById(batter._id).lean();
    assert.equal(fresh.stock, 5);
  });
});
