import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('menuImport.service', () => {
  let mongoServer, MenuItem, svc;
  const rid = new mongoose.Types.ObjectId();

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    MenuItem = (await import('../models/MenuItem.js')).default;
    svc = await import('./menuImport.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await MenuItem.deleteMany({}); });

  test('buildMenuItemPayload accepts explicit priceVariants as portion', () => {
    const { payload } = svc.buildMenuItemPayload({
      name: 'Dal', category: 'Mains', price: '180',
      priceVariants: [{ key: 'half', label: 'Half', price: 180 }, { key: 'full', label: 'Full', price: '320' }],
    }, rid);
    assert.equal(payload.variantType, 'portion');
    assert.equal(payload.price, 180);
    assert.deepEqual(payload.priceVariants, [
      { key: 'half', label: 'Half', price: 180 },
      { key: 'full', label: 'Full', price: 320 },
    ]);
  });

  test('buildMenuItemPayload reports the same errors as importCsv', () => {
    assert.deepEqual(svc.buildMenuItemPayload({ name: '', category: 'X', price: '1' }, rid), { error: 'name and category required' });
    assert.deepEqual(svc.buildMenuItemPayload({ name: 'A', category: 'X', price: 'abc' }, rid), { error: 'valid price required' });
  });

  test('importId stamps created items only; updates get a before-snapshot', async () => {
    const existing = await MenuItem.create({ restaurantId: rid, name: 'Tikka', category: 'Starters', price: 250 });
    const importId = new mongoose.Types.ObjectId();
    const a = svc.buildMenuItemPayload({ name: 'Tikka', category: 'Starters', price: '280' }, rid).payload;
    const b = svc.buildMenuItemPayload({ name: 'Naan', category: 'Breads', price: '40' }, rid).payload;

    const r = await svc.upsertMenuItemPayloads(rid, [{ payload: a }, { payload: b }], { importId, originKind: 'photo' });

    assert.equal(r.created, 1);
    assert.equal(r.updated, 1);
    const naan = await MenuItem.findOne({ name: 'Naan' }).lean();
    assert.equal(String(naan.dataOrigin.importId), String(importId));
    assert.equal(naan.dataOrigin.kind, 'photo');
    assert.deepEqual(r.createdIds.map(String), [String(naan._id)]);
    const tikka = await MenuItem.findById(existing._id).lean();
    assert.equal(tikka.dataOrigin?.importId, undefined);
    assert.equal(tikka.price, 280);
    assert.equal(String(r.updatedSnapshots[0].menuItemId), String(existing._id));
    assert.equal(r.updatedSnapshots[0].before.price, 250);
    assert.deepEqual(Object.keys(r.updatedSnapshots[0].before).sort(),
      Object.keys(svc.buildMergeUpdate(a, existing.toObject())).sort());
  });

  test('matchId updates that item even when name/category casing differs', async () => {
    const existing = await MenuItem.create({ restaurantId: rid, name: 'Paneer Tikka', category: 'Starters', price: 250 });
    const payload = svc.buildMenuItemPayload({ name: 'paneer tikka', category: 'STARTERS', price: '300' }, rid).payload;
    const r = await svc.upsertMenuItemPayloads(rid, [{ payload, matchId: existing._id }]);
    assert.equal(r.updated, 1);
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid }), 1);
    assert.equal((await MenuItem.findById(existing._id).lean()).price, 300);
  });

  test('matchId from another restaurant is ignored (falls back to create)', async () => {
    const other = await MenuItem.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'X', category: 'Y', price: 1 });
    const payload = svc.buildMenuItemPayload({ name: 'X', category: 'Y', price: '5' }, rid).payload;
    const r = await svc.upsertMenuItemPayloads(rid, [{ payload, matchId: other._id }]);
    assert.equal(r.created, 1);
    assert.equal((await MenuItem.findById(other._id).lean()).price, 1);
  });

  test('explicit priceVariants: missing key/label or a ₹0 size is refused, never "undefined"', () => {
    const row = (vs) => ({ name: 'Dal', category: 'Mains', price: '100', priceVariants: vs });
    const ok = { key: 'full', label: 'Full', price: 200 };
    assert.deepEqual(svc.buildMenuItemPayload(row([{ price: 100 }, ok]), rid), { error: 'variant key and label required' });
    assert.deepEqual(svc.buildMenuItemPayload(row([{ key: 'half', price: 100 }, ok]), rid), { error: 'variant key and label required' });
    assert.deepEqual(svc.buildMenuItemPayload(row([null, ok]), rid), { error: 'variant key and label required' });
    assert.deepEqual(svc.buildMenuItemPayload(row([{ key: 'half', label: 'Half', price: 0 }, ok]), rid), { error: 'valid price required' });
    assert.deepEqual(svc.buildMenuItemPayload(row([{ key: 'half', label: 'Half', price: null }, ok]), rid), { error: 'valid price required' });
  });

  describe('buildPhotoMergeUpdate', () => {
    const plain = (over = {}) => svc.buildMenuItemPayload({ name: 'Dal', category: 'Mains', price: '200', isveg: 'no', ...over }, rid).payload;
    const withVariants = () => svc.buildMenuItemPayload({ name: 'Dal', category: 'Mains', price: '160',
      priceVariants: [{ key: 'half', label: 'Half', price: 160 }, { key: 'full', label: 'Full', price: 300 }] }, rid).payload;
    const sized = { priceVariants: [{ key: 'half', label: 'Half', price: 150 }] };

    test('plain row on plain item: price + veg only (description only when present)', () => {
      assert.deepEqual(svc.buildPhotoMergeUpdate(plain(), {}), { isVeg: false, price: 200 });
      assert.deepEqual(svc.buildPhotoMergeUpdate(plain({ description: 'Slow' }), {}), { isVeg: false, price: 200, description: 'Slow' });
    });

    test('plain row on an item with size prices leaves price and variants alone', () => {
      assert.deepEqual(svc.buildPhotoMergeUpdate(plain(), sized), { isVeg: false });
    });

    test('row with variants writes variants, variantType and price = first variant', () => {
      const u = svc.buildPhotoMergeUpdate(withVariants(), {});
      assert.equal(u.price, 160);
      assert.equal(u.variantType, 'portion');
      assert.deepEqual(u.priceVariants.map((v) => v.price), [160, 300]);
      assert.deepEqual(svc.buildPhotoMergeUpdate(withVariants(), sized), u);
    });

    test('upsert with mergeUpdate snapshots only the keys it writes', async () => {
      const existing = await MenuItem.create({ restaurantId: rid, name: 'Dal', category: 'Mains', price: 120, prepTime: 40 });
      const r = await svc.upsertMenuItemPayloads(rid, [{ payload: plain(), matchId: existing._id }],
        { importId: new mongoose.Types.ObjectId(), originKind: 'photo', mergeUpdate: svc.buildPhotoMergeUpdate });
      assert.deepEqual(r.updatedSnapshots[0].before, { isVeg: true, price: 120 });
      const after = await MenuItem.findById(existing._id).lean();
      assert.equal(after.prepTime, 40);
      assert.equal(after.price, 200);
    });
  });
});
