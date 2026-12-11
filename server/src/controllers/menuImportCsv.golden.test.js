process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Golden behaviour of importCsv. menuImport.service.js (Task 5) must keep every
// assertion here green without editing this file.
describe('importCsv golden', () => {
  let mongoServer, MenuItem, importCsv;
  const rid = new mongoose.Types.ObjectId();

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    MenuItem = (await import('../models/MenuItem.js')).default;
    ({ importCsv } = await import('./menu.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await MenuItem.deleteMany({}); });

  async function run(csv, mode = 'merge') {
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: rid }, body: { csv, mode }, query: {} };
    let body, error;
    const res = { json: (b) => { body = b; }, status() { return this; } };
    await importCsv(req, res, (e) => { error = e; });
    return { body, error };
  }

  const HEADER = 'name,category,price,price_small,price_medium,price_large,isveg,spice_level,description';

  test('plain-price row creates one item with that price and no variants', async () => {
    const { body, error } = await run(`${HEADER}\nPaneer Tikka,Starters,280,,,,yes,medium,Smoky`);
    assert.equal(error, undefined);
    assert.deepEqual(body, { created: 1, updated: 0, errors: [] });
    const item = await MenuItem.findOne({ restaurantId: rid, name: 'Paneer Tikka' }).lean();
    assert.equal(item.price, 280);
    assert.equal(item.priceVariants, undefined);
    assert.equal(item.variantType, undefined);
    assert.equal(item.isVeg, true);
    assert.equal(item.spiceLevel, 'medium');
    assert.equal(item.description, 'Smoky');
    assert.equal(item.category, 'Starters');
  });

  test('S/M/L row becomes three portion variants priced from small', async () => {
    const { body } = await run(`${HEADER}\nCold Coffee,Drinks,120,120,150,180,veg,,`);
    assert.deepEqual(body, { created: 1, updated: 0, errors: [] });
    const item = await MenuItem.findOne({ restaurantId: rid, name: 'Cold Coffee' }).lean();
    assert.equal(item.price, 120);
    assert.equal(item.variantType, 'portion');
    assert.deepEqual(item.priceVariants.map((v) => [v.key, v.price]), [['small', 120], ['medium', 150], ['large', 180]]);
  });

  test('invalid rows are reported, not thrown', async () => {
    const { body } = await run(`${HEADER}\nBroken,Starters,abc,,,,,,\n,Mains,100,,,,,,`);
    assert.deepEqual(body, {
      created: 0, updated: 0,
      errors: [{ row: 2, message: 'valid price required' }, { row: 3, message: 'name and category required' }],
    });
  });

  test('isveg no → non-veg', async () => {
    await run(`${HEADER}\nChicken 65,Starters,320,,,,no,hot,`);
    const item = await MenuItem.findOne({ restaurantId: rid, name: 'Chicken 65' }).lean();
    assert.equal(item.isVeg, false);
  });

  test('merge updates the item matched by exact name + category', async () => {
    await MenuItem.create({ restaurantId: rid, name: 'Paneer Tikka', category: 'Starters', price: 250 });
    const { body } = await run(`${HEADER}\nPaneer Tikka,Starters,280,,,,yes,,`);
    assert.deepEqual(body, { created: 0, updated: 1, errors: [] });
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid }), 1);
    assert.equal((await MenuItem.findOne({ restaurantId: rid }).lean()).price, 280);
  });

  test('replace mode deletes existing items then imports', async () => {
    await MenuItem.create({ restaurantId: rid, name: 'Old A', category: 'Starters', price: 100 });
    await MenuItem.create({ restaurantId: rid, name: 'Old B', category: 'Mains', price: 200 });
    const { body } = await run(`${HEADER}\nPaneer Tikka,Starters,280,,,,yes,,`, 'replace');
    assert.deepEqual(body, { created: 1, updated: 0, errors: [] });
    const items = await MenuItem.find({ restaurantId: rid }).lean();
    assert.equal(items.length, 1);
    assert.equal(items[0].name, 'Paneer Tikka');
  });

  test('partial size columns (small+medium only) become a plain item', async () => {
    const { body } = await run(`${HEADER}\nTea,Drinks,30,30,40,,yes,,`);
    assert.deepEqual(body, { created: 1, updated: 0, errors: [] });
    const item = await MenuItem.findOne({ restaurantId: rid, name: 'Tea' }).lean();
    assert.equal(item.price, 30);
    assert.equal(item.priceVariants, undefined);
    assert.equal(item.variantType, undefined);
  });

  // KNOWN BUG, deliberately not fixed in #56: AC/Non-AC rows set
  // variantType 'zone', which MenuItem's enum rejects. Pinned so a fix is a
  // deliberate edit of this test, not an accident.
  test('KNOWN BUG: AC/Non-AC row fails validation (variantType zone)', async () => {
    const { error } = await run('name,category,price,price_ac,price_non_ac\nDal,Mains,260,300,260');
    assert.equal(error?.name, 'ValidationError');
    assert.ok(error.errors.variantType);
  });
});
