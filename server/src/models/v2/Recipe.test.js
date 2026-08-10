import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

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
