import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Supplier, Ingredient, SupplierItem, Restaurant;
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri());
  Supplier = (await import('../Supplier.js')).default;
  Ingredient = (await import('./Ingredient.js')).default;
  SupplierItem = (await import('./SupplierItem.js')).default;
  Restaurant = (await import('../Restaurant.js')).default;
  await SupplierItem.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([Supplier, Ingredient, SupplierItem].map((m) => m.deleteMany({}))); });

const rid = () => new mongoose.Types.ObjectId();

test('supplier GSTIN is stored uppercase-trimmed and fills stateCode', async () => {
  const s = await Supplier.create({ restaurantId: rid(), name: 'Hyperpure', gstin: ' 27aaacz1234a1z5 ' });
  assert.equal(s.gstin, '27AAACZ1234A1Z5');
  assert.equal(s.stateCode, '27');
  assert.equal(s.openingBalance, 0);
});

test('an invalid GSTIN is refused; an empty one is allowed', async () => {
  await assert.rejects(Supplier.create({ restaurantId: rid(), name: 'X', gstin: '12345' }), /GSTIN is not valid/);
  const s = await Supplier.create({ restaurantId: rid(), name: 'Local sabziwala', gstin: '' });
  assert.equal(s.gstin, undefined);
});

test('ingredient GST fields validate rate and HSN', async () => {
  const base = { restaurantId: rid(), name: 'Onion', unit: 'kg' };
  const ok = await Ingredient.create({ ...base, hsnCode: '0703', gstRatePercent: 0, gstRateSource: 'hsn_default' });
  assert.deepEqual([ok.hsnCode, ok.gstRatePercent, ok.gstRateSource], ['0703', 0, 'hsn_default']);
  await assert.rejects(Ingredient.create({ ...base, gstRatePercent: 7 }), /GST rate must be one of/);
  await assert.rejects(Ingredient.create({ ...base, hsnCode: '07' }), /HSN code must be 4 to 8 digits/);
  const none = await Ingredient.create({ ...base, name: 'Lauki' });
  assert.equal(none.gstRatePercent, null);
  assert.equal(none.gstRateSource, null);
});

test('one SupplierItem per (restaurant, supplier, ingredient)', async () => {
  const r = rid(); const sup = new mongoose.Types.ObjectId(); const ing = new mongoose.Types.ObjectId();
  await SupplierItem.create({ restaurantId: r, supplierId: sup, ingredientId: ing, supplierItemName: 'Onion Nashik' });
  await assert.rejects(SupplierItem.create({ restaurantId: r, supplierId: sup, ingredientId: ing }), /duplicate key/);
  await SupplierItem.create({ restaurantId: r, supplierId: new mongoose.Types.ObjectId(), ingredientId: ing });
});

test('SupplierItem aliases are normalised (lowercase, trimmed, unique, max 20)', async () => {
  const aliases = [' Onion  NASHIK ', 'onion nashik', ...Array.from({ length: 30 }, (_, i) => `alias ${i}`)];
  const si = await SupplierItem.create({ restaurantId: rid(), supplierId: rid(), ingredientId: rid(), aliases });
  assert.equal(si.aliases[0], 'onion nashik');
  assert.equal(new Set(si.aliases).size, si.aliases.length);
  assert.equal(si.aliases.length, 20);
});

test('restaurant purchaseGstInCost defaults to true', () => {
  const r = new Restaurant({});
  assert.equal(r.settings.inventory.purchaseGstInCost, true);
});
