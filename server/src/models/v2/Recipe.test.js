import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Recipe from './Recipe.js';

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'recipeV2Test' });
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('RecipeV2 schema', () => {
  it('(a) binds to the recipes_v2 collection', async () => {
    const { default: Recipe } = await import('./Recipe.js');
    assert.equal(Recipe.collection.collectionName, 'recipes_v2');
  });

  it('(b) accepts every scope in the spec', async () => {
    const { default: Recipe } = await import('./Recipe.js');
    const rid = new mongoose.Types.ObjectId();
    const scopes = ['item', 'option', 'category', 'bill', 'order_type', 'production'];
    for (const scope of scopes) {
      const doc = await Recipe.create({
        restaurantId: rid, scope, match: `m-${scope}`, lines: [],
      });
      assert.equal(doc.scope, scope);
    }
  });

  it('(c) rejects an unknown scope', async () => {
    const { default: Recipe } = await import('./Recipe.js');
    await assert.rejects(
      Recipe.create({
        restaurantId: new mongoose.Types.ObjectId(),
        scope: 'table',
        match: 'x',
      }),
      /scope/,
    );
  });

  it('(d) enforces one recipe per (restaurantId, scope, match)', async () => {
    const { default: Recipe } = await import('./Recipe.js');
    await Recipe.syncIndexes();
    const rid = new mongoose.Types.ObjectId();
    await Recipe.create({ restaurantId: rid, scope: 'item', match: 'dosa' });
    await assert.rejects(
      Recipe.create({ restaurantId: rid, scope: 'item', match: 'dosa' }),
      (err) => err.code === 11000,
    );
  });

  it('(e) stores lines with variants', async () => {
    const { default: Recipe } = await import('./Recipe.js');
    const rid = new mongoose.Types.ObjectId();
    const ingId = new mongoose.Types.ObjectId();
    const doc = await Recipe.create({
      restaurantId: rid,
      scope: 'item',
      match: 'masala-dosa',
      lines: [
        {
          ingredientId: ingId,
          qty: 100,
          unit: 'g',
          variants: [{ key: 'half', label: 'Half', qty: 60 }],
        },
      ],
    });
    assert.equal(doc.lines[0].qty, 100);
    assert.equal(doc.lines[0].unit, 'g');
    assert.equal(doc.lines[0].variants[0].qty, 60);
    assert.equal(doc.lines[0].variants[0].label, 'Half');
  });

  it('(f) a bill-scope recipe needs no match value', async () => {
    const { default: Recipe } = await import('./Recipe.js');
    const doc = await Recipe.create({
      restaurantId: new mongoose.Types.ObjectId(),
      scope: 'bill',
    });
    assert.equal(doc.match, '');
  });
});

describe('line conditions', () => {
  const RID = new mongoose.Types.ObjectId();
  const line = (over = {}) => ({
    ingredientId: new mongoose.Types.ObjectId(), qty: 1, unit: 'piece', ...over,
  });

  it('(cond-a) a line defaults to no condition, meaning always', async () => {
    const doc = await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(new mongoose.Types.ObjectId()),
      lines: [line()],
    });
    assert.equal(doc.lines[0].when.orderType, null);
    assert.equal(doc.lines[0].when.variantKey, null);
  });

  it('(cond-b) an order-type condition is stored', async () => {
    const doc = await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(new mongoose.Types.ObjectId()),
      lines: [line({ when: { orderType: 'counter' } })],
    });
    assert.equal(doc.lines[0].when.orderType, 'counter');
  });

  it('(cond-c) a variant condition is stored', async () => {
    const doc = await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(new mongoose.Types.ObjectId()),
      lines: [line({ when: { variantKey: 'small' } })],
    });
    assert.equal(doc.lines[0].when.variantKey, 'small');
  });

  it('(cond-d) there is no `takeaway` order type — takeaway is `counter`', async () => {
    await assert.rejects(() => Recipe.create({
      restaurantId: RID, scope: 'item', match: String(new mongoose.Types.ObjectId()),
      lines: [line({ when: { orderType: 'takeaway' } })],
    }));
  });

  it('(cond-e) a variant condition on a BILL-scoped line is refused — it could never fire', async () => {
    await assert.rejects(
      () => Recipe.create({
        restaurantId: RID, scope: 'bill', match: '',
        lines: [line({ when: { variantKey: 'small' } })],
      }),
      (err) => /variant/i.test(err.message),
    );
  });

  it('(cond-f) a variant condition on an ORDER_TYPE-scoped line is refused for the same reason', async () => {
    await assert.rejects(() => Recipe.create({
      restaurantId: RID, scope: 'order_type', match: 'delivery',
      lines: [line({ when: { variantKey: 'small' } })],
    }));
  });

  it('(cond-g) an order-type condition on an ORDER_TYPE-scoped line is refused — the rule already says it', async () => {
    await assert.rejects(() => Recipe.create({
      restaurantId: RID, scope: 'order_type', match: 'delivery',
      lines: [line({ when: { orderType: 'delivery' } })],
    }));
  });

  it('(cond-h) an order-type condition on a BILL-scoped line IS allowed — one bag, delivery only', async () => {
    const doc = await Recipe.create({
      restaurantId: RID, scope: 'bill', match: '',
      lines: [line({ when: { orderType: 'delivery' } })],
    });
    assert.equal(doc.lines[0].when.orderType, 'delivery');
    // Cleanup: (cond-i) below creates a fresh (RID, 'bill', '') under the same
    // unique index and would otherwise collide with this one.
    await Recipe.deleteOne({ _id: doc._id });
  });

  it('(cond-i) an unconditioned line on any scope is always fine', async () => {
    for (const [scope, match] of [['bill', ''], ['order_type', 'delivery'], ['item', String(new mongoose.Types.ObjectId())]]) {
      const doc = await Recipe.create({ restaurantId: RID, scope, match, lines: [line()] });
      assert.equal(doc.lines[0].when.orderType, null);
      await Recipe.deleteOne({ _id: doc._id });
    }
  });

  it('(cond-j) an order-type condition on a PRODUCTION-scoped line is refused — production is never checked against an order', async () => {
    await assert.rejects(
      () => Recipe.create({
        restaurantId: RID, scope: 'production', match: String(new mongoose.Types.ObjectId()),
        lines: [line({ when: { orderType: 'delivery' } })],
      }),
      (err) => /production/i.test(err.message),
    );
  });

  it('(cond-k) a variant condition on a PRODUCTION-scoped line is refused for the same reason', async () => {
    await assert.rejects(
      () => Recipe.create({
        restaurantId: RID, scope: 'production', match: String(new mongoose.Types.ObjectId()),
        lines: [line({ when: { variantKey: 'small' } })],
      }),
      (err) => /production/i.test(err.message),
    );
  });

  it('(cond-l) an unconditioned line on a PRODUCTION-scoped rule is still fine', async () => {
    const doc = await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(new mongoose.Types.ObjectId()),
      lines: [line()],
    });
    assert.equal(doc.lines[0].when.orderType, null);
    assert.equal(doc.lines[0].when.variantKey, null);
  });
});
