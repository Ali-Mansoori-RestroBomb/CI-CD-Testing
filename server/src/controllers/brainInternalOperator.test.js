import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
function mockRes(){return{statusCode:200,body:null,status(c){this.statusCode=c;return this;},json(b){this.body=b;return this;}};}
const mockReq = (params, body) => ({ params, body, app: { get: () => null }, get: () => 'secret' });

describe('brain-internal operator: add-stock', () => {
  let mongod, Ingredient, StockLog, Restaurant, ctrl, r, ing;
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY='a'.repeat(64); process.env.BRAIN_INTERNAL_SECRET='secret';
    mongod = await MongoMemoryServer.create({instance:{launchTimeout:60000}}); await mongoose.connect(mongod.getUri());
    Ingredient=(await import('../models/Ingredient.js')).default;
    StockLog=(await import('../models/StockLog.js')).default;
    Restaurant=(await import('../models/Restaurant.js')).default;
    ctrl=await import('./brain.internal.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Ingredient.deleteMany({}), StockLog.deleteMany({}), Restaurant.deleteMany({})]);
    r = await Restaurant.create({ name:'C', slug:'c-'+Date.now(), owner:{name:'O',email:'o@x.c',phone:'1',passwordHash:'h'}, plan:{tier:'growth',isActive:true} });
    ing = await Ingredient.create({ restaurantId:r._id, name:'Onion', unit:'kg', currentStock:5, minimumStock:10 });
  });

  test('adds stock and writes a purchase StockLog', async () => {
    const res = mockRes();
    await ctrl.addIngredientStock(mockReq({ restaurantId:String(r._id), ingredientId:String(ing._id) }, { quantity: 20, note:'via chat' }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.before, 5); assert.equal(res.body.after, 25); assert.equal(res.body.unit, 'kg');
    const fresh = await Ingredient.findById(ing._id).lean();
    assert.equal(fresh.currentStock, 25);
    const logs = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.equal(logs.length, 1); assert.equal(logs[0].type, 'purchase'); assert.equal(logs[0].quantity, 20);
  });

  test('rejects non-positive quantity', async () => {
    const res = mockRes();
    await ctrl.addIngredientStock(mockReq({ restaurantId:String(r._id), ingredientId:String(ing._id) }, { quantity: 0 }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 400);
  });

  test('404 for unknown ingredient', async () => {
    const res = mockRes();
    await ctrl.addIngredientStock(mockReq({ restaurantId:String(r._id), ingredientId:String(new mongoose.Types.ObjectId()) }, { quantity: 5 }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 404);
  });
});

describe('brain-internal operator: waste', () => {
  let mongod, Ingredient, StockLog, Restaurant, ctrl, r, ing;
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY='a'.repeat(64); process.env.BRAIN_INTERNAL_SECRET='secret';
    mongod = await MongoMemoryServer.create({instance:{launchTimeout:60000}}); await mongoose.connect(mongod.getUri());
    Ingredient=(await import('../models/Ingredient.js')).default;
    StockLog=(await import('../models/StockLog.js')).default;
    Restaurant=(await import('../models/Restaurant.js')).default;
    ctrl=await import('./brain.internal.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Ingredient.deleteMany({}), StockLog.deleteMany({}), Restaurant.deleteMany({})]);
    r = await Restaurant.create({ name:'C', slug:'c-'+Date.now(), owner:{name:'O',email:'o@x.c',phone:'1',passwordHash:'h'}, plan:{tier:'growth',isActive:true} });
    ing = await Ingredient.create({ restaurantId:r._id, name:'Onion', unit:'kg', currentStock:5, minimumStock:10 });
  });

  test('logs waste and reduces stock with a waste StockLog', async () => {
    const res = mockRes();
    await ctrl.logIngredientWaste(mockReq({ restaurantId:String(r._id), ingredientId:String(ing._id) }, { quantity: 2, note:'spoiled' }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.before, 5); assert.equal(res.body.after, 3);
    const fresh = await Ingredient.findById(ing._id).lean();
    assert.equal(fresh.currentStock, 3);
    const logs = await StockLog.find({ ingredientId: ing._id, type:'waste' }).lean();
    assert.equal(logs.length, 1);
  });
});

describe('brain-internal operator: create offer', () => {
  let mongod, Restaurant, ctrl, r;
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY='a'.repeat(64); process.env.BRAIN_INTERNAL_SECRET='secret';
    mongod = await MongoMemoryServer.create({instance:{launchTimeout:60000}}); await mongoose.connect(mongod.getUri());
    Restaurant=(await import('../models/Restaurant.js')).default;
    ctrl=await import('./brain.internal.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Restaurant.deleteMany({});
    r = await Restaurant.create({ name:'C', slug:'c-'+Date.now(), owner:{name:'O',email:'o@x.c',phone:'1',passwordHash:'h'}, plan:{tier:'growth',isActive:true} });
  });

  test('creates a percentage offer', async () => {
    let Offer = (await import('../models/Offer.js')).default;
    const res = mockRes();
    await ctrl.createChatOffer(mockReq({ restaurantId:String(r._id) },
      { label:'Happy Hour', offer_type:'percentage', value:20, duration_minutes:120 }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 200); assert.ok(res.body.offer_id);
    const o = await Offer.findById(res.body.offer_id).lean();
    assert.equal(o.type, 'percentage'); assert.equal(o.value, 20); assert.equal(o.isActive, true);
  });
  test('rejects bad offer_type/value', async () => {
    const res = mockRes();
    await ctrl.createChatOffer(mockReq({ restaurantId:String(r._id) }, { label:'x', offer_type:'percentage' }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 400);
  });
  test('converts daily window hours to minutes-from-midnight', async () => {
    let Offer = (await import('../models/Offer.js')).default;
    const res = mockRes();
    await ctrl.createChatOffer(mockReq({ restaurantId:String(r._id) },
      { label:'Happy Hour', offer_type:'percentage', value:20, daily_start:16, daily_end:18 }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 200);
    const o = await Offer.findById(res.body.offer_id).lean();
    assert.equal(o.dailyWindow.start, 960);  // 16:00 = 960 min
    assert.equal(o.dailyWindow.end, 1080);   // 18:00 = 1080 min
  });
});

describe('brain-internal operator: create ingredient', () => {
  let mongod2, Ingredient, Restaurant, ctrl, r;
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY='a'.repeat(64); process.env.BRAIN_INTERNAL_SECRET='secret';
    mongod2 = await MongoMemoryServer.create({instance:{launchTimeout:60000}}); await mongoose.connect(mongod2.getUri());
    Ingredient=(await import('../models/Ingredient.js')).default;
    Restaurant=(await import('../models/Restaurant.js')).default;
    ctrl=await import('./brain.internal.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod2.stop(); });
  beforeEach(async () => {
    await Promise.all([Ingredient.deleteMany({}), Restaurant.deleteMany({})]);
    r = await Restaurant.create({ name:'C', slug:'c-'+Date.now(), owner:{name:'O',email:'o@x.c',phone:'1',passwordHash:'h'}, plan:{tier:'growth',isActive:true} });
    await Ingredient.create({ restaurantId:r._id, name:'Onion', unit:'kg', currentStock:5 });
  });
  const rq = (body) => ({ params:{ restaurantId:String(r._id) }, body, app:{get:()=>null}, get:()=>'secret' });
  const rs = () => ({ statusCode:200, body:null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} });

  test('creates a new ingredient with par + initial stock', async () => {
    const res = rs();
    await ctrl.createIngredient(rq({ name:'Garlic', unit:'kg', minimum_stock:3, initial_stock:8 }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 200); assert.ok(res.body.ingredient_id);
    const ing = await Ingredient.findById(res.body.ingredient_id).lean();
    assert.equal(ing.name, 'Garlic'); assert.equal(ing.minimumStock, 3); assert.equal(ing.currentStock, 8);
  });
  test('rejects duplicate (409, case-insensitive)', async () => {
    const res = rs();
    await ctrl.createIngredient(rq({ name:'onion', unit:'kg' }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 409);
  });
  test('rejects missing unit (400)', async () => {
    const res = rs();
    await ctrl.createIngredient(rq({ name:'X' }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 400);
  });
});

describe('brain-internal operator: v2 outlets (S10)', () => {
  let mongod3, Ingredient, StockLog, Restaurant, IngredientV2, StockLogV2, ctrl, verifyLedgerInvariant, __clearFlagCache;
  const fail = (e) => { throw e; };
  const mockResV2 = () => ({ statusCode:200, body:null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} });

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY='a'.repeat(64); process.env.BRAIN_INTERNAL_SECRET='secret';
    mongod3 = await MongoMemoryServer.create({instance:{launchTimeout:60000}}); await mongoose.connect(mongod3.getUri());
    Ingredient=(await import('../models/Ingredient.js')).default;
    StockLog=(await import('../models/StockLog.js')).default;
    Restaurant=(await import('../models/Restaurant.js')).default;
    IngredientV2=(await import('../models/v2/Ingredient.js')).default;
    StockLogV2=(await import('../models/v2/StockLog.js')).default;
    ({ verifyLedgerInvariant } = await import('../services/v2/stockLedger.service.js'));
    ({ __clearFlagCache } = await import('../services/v2/inventoryFlag.js'));
    ctrl=await import('./brain.internal.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod3.stop(); });
  beforeEach(async () => {
    await Promise.all([
      Ingredient.deleteMany({}), StockLog.deleteMany({}), Restaurant.deleteMany({}),
      IngredientV2.deleteMany({}), StockLogV2.deleteMany({}),
    ]);
    __clearFlagCache();
  });

  async function v2Restaurant() {
    return Restaurant.create({
      name: 'V2 Outlet', slug: 'v2-' + Date.now() + '-' + Math.random().toString(36).slice(2),
      owner: { name:'O', email:`o-${Date.now()}-${Math.random()}@x.c`, phone:'1', passwordHash:'h' },
      plan: { tier:'growth', isActive:true },
      flags: { inventoryV2: true },
    });
  }

  test('(S10a) add-stock on a v2 outlet writes the v2 ledger', async () => {
    const r = await v2Restaurant(); const rid = r._id;
    const ing = await IngredientV2.create({ restaurantId: rid, name: 'Paneer', unit: 'kg', cost: 300 });
    const res = mockResV2();
    await ctrl.addIngredientStock({ params: { restaurantId: String(rid), ingredientId: String(ing._id) }, body: { quantity: 2 }, app:{get:()=>null}, get:()=>'secret' }, res, fail);
    assert.deepEqual(res.body, { name: 'Paneer', unit: 'kg', before: 0, after: 2 });
    assert.equal((await IngredientV2.findById(ing._id)).stock, 2);
    assert.equal(await StockLog.countDocuments({ restaurantId: rid }), 0); // legacy untouched
    assert.equal((await verifyLedgerInvariant(rid)).ok, true);
  });

  test('(S10b) a legacy id is mapped through legacyId', async () => {
    const r = await v2Restaurant(); const rid = r._id;
    const legacyId = new mongoose.Types.ObjectId();
    const ing = await IngredientV2.create({ restaurantId: rid, name: 'Oil', unit: 'litre', cost: 150, legacyId });
    const res = mockResV2();
    await ctrl.addIngredientStock({ params: { restaurantId: String(rid), ingredientId: String(legacyId) }, body: { quantity: 1 }, app:{get:()=>null}, get:()=>'secret' }, res, fail);
    assert.equal(res.body.after, 1);
    assert.equal((await IngredientV2.findById(ing._id)).stock, 1);
    assert.equal((await verifyLedgerInvariant(rid)).ok, true);
  });

  test('(S10c) waste on v2 records reason other and a negative row', async () => {
    const r = await v2Restaurant(); const rid = r._id;
    const { createIngredient: createIngredientV2 } = await import('../services/v2/stockLedger.service.js');
    const ing = await createIngredientV2(rid, { name: 'Tomato', unit: 'kg', cost: 40, stock: 5 });
    const res = mockResV2();
    await ctrl.logIngredientWaste({ params: { restaurantId: String(rid), ingredientId: String(ing._id) }, body: { quantity: 2, note: 'spoiled' }, app:{get:()=>null}, get:()=>'secret' }, res, fail);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { name: 'Tomato', unit: 'kg', before: 5, after: 3 });
    assert.equal((await IngredientV2.findById(ing._id)).stock, 3);
    const logs = await StockLogV2.find({ ingredientId: ing._id, type: 'waste' }).lean();
    assert.equal(logs.length, 1);
    assert.equal(logs[0].reason, 'other');
    assert.equal(logs[0].quantity, -2);
    assert.equal(await StockLog.countDocuments({ restaurantId: rid }), 0); // legacy untouched
    assert.equal((await verifyLedgerInvariant(rid)).ok, true);
  });

  test('(S10d) create on v2 makes an IngredientV2 with par', async () => {
    const r = await v2Restaurant(); const rid = r._id;
    const res = mockResV2();
    await ctrl.createIngredient({ params: { restaurantId: String(rid) }, body: { name: 'Salt', unit: 'kg', minimum_stock: 3 }, app:{get:()=>null}, get:()=>'secret' }, res, fail);
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.ingredient_id);
    assert.equal(res.body.name, 'Salt'); assert.equal(res.body.unit, 'kg');
    assert.equal(res.body.minimumStock, 3); assert.equal(res.body.currentStock, 0);
    const doc = await IngredientV2.findById(res.body.ingredient_id).lean();
    assert.equal(doc.par, 3); assert.equal(doc.stock, 0);
    assert.equal(await Ingredient.countDocuments({ restaurantId: rid })
, 0); // legacy untouched
    assert.equal((await verifyLedgerInvariant(rid)).ok, true);

    const dupRes = mockResV2();
    await ctrl.createIngredient({ params: { restaurantId: String(rid) }, body: { name: 'salt', unit: 'kg' }, app:{get:()=>null}, get:()=>'secret' }, dupRes, fail);
    assert.equal(dupRes.statusCode, 409);
  });

  test('(S10e) unknown id on v2 → 404', async () => {
    const r = await v2Restaurant(); const rid = r._id;
    const res = mockResV2();
    await ctrl.addIngredientStock({ params: { restaurantId: String(rid), ingredientId: String(new mongoose.Types.ObjectId()) }, body: { quantity: 5 }, app:{get:()=>null}, get:()=>'secret' }, res, fail);
    assert.equal(res.statusCode, 404);

    const res2 = mockResV2();
    await ctrl.logIngredientWaste({ params: { restaurantId: String(rid), ingredientId: String(new mongoose.Types.ObjectId()) }, body: { quantity: 1 }, app:{get:()=>null}, get:()=>'secret' }, res2, fail);
    assert.equal(res2.statusCode, 404);
  });
});

describe('brain-internal: dish costs (S11, Task 14)', () => {
  let mongod4, Restaurant, Recipe, IngredientV2, RecipeV2, ctrl, __clearFlagCache;
  const fail = (e) => { throw e; };
  const mockResDC = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
  const reqDC = (restaurantId) => ({ params: { restaurantId: String(restaurantId) }, app: { get: () => null }, get: () => 'secret' });

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64); process.env.BRAIN_INTERNAL_SECRET = 'secret';
    mongod4 = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mongod4.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Recipe = (await import('../models/Recipe.js')).default;
    IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
    RecipeV2 = (await import('../models/v2/Recipe.js')).default;
    ({ __clearFlagCache } = await import('../services/v2/inventoryFlag.js'));
    ctrl = await import('./brain.internal.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod4.stop(); });
  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Recipe.deleteMany({}),
      IngredientV2.deleteMany({}), RecipeV2.deleteMany({}),
    ]);
    __clearFlagCache();
  });

  async function v2Restaurant() {
    return Restaurant.create({
      name: 'V2 Outlet', slug: 'v2dc-' + Date.now() + '-' + Math.random().toString(36).slice(2),
      owner: { name: 'O', email: `o-${Date.now()}-${Math.random()}@x.c`, phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      flags: { inventoryV2: true },
    });
  }

  async function legacyRestaurant() {
    return Restaurant.create({
      name: 'Legacy Outlet', slug: 'legdc-' + Date.now() + '-' + Math.random().toString(36).slice(2),
      owner: { name: 'O', email: `o-${Date.now()}-${Math.random()}@x.c`, phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
    });
  }

  test('(S11a) v2 outlet: item-scope recipe of 0.2kg at ₹100/kg (yield 100) costs 20; a dish with no recipe is absent', async () => {
    const r = await v2Restaurant(); const rid = r._id;
    const menuItemId = new mongoose.Types.ObjectId();
    const noRecipeMenuItemId = new mongoose.Types.ObjectId();
    const ing = await IngredientV2.create({ restaurantId: rid, name: 'Flour', unit: 'kg', cost: 100 });
    await RecipeV2.create({ restaurantId: rid, scope: 'item', match: String(menuItemId), lines: [{ ingredientId: ing._id, qty: 0.2, unit: 'kg' }] });

    const res = mockResDC();
    await ctrl.getDishCosts(reqDC(rid), res, fail);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.costs[String(menuItemId)], 20);
    assert.equal(Object.prototype.hasOwnProperty.call(res.body.costs, String(noRecipeMenuItemId)), false);
    assert.equal(Object.keys(res.body.costs).length, 1);
  });

  test('(S11b) legacy outlet: Recipe.calculatedCost is read as-is, unaffected by v2 branch', async () => {
    const r = await legacyRestaurant(); const rid = r._id;
    const menuItemId = new mongoose.Types.ObjectId();
    const ingId = new mongoose.Types.ObjectId();
    await Recipe.create({ restaurantId: rid, menuItemId, ingredients: [{ ingredientId: ingId, quantity: 1 }], calculatedCost: 15 });

    const res = mockResDC();
    await ctrl.getDishCosts(reqDC(rid), res, fail);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.costs[String(menuItemId)], 15);
    assert.equal(Object.keys(res.body.costs).length, 1);
  });

  test('(S11c) legacy outlet: a zero-cost recipe is excluded (only cost > 0 survives)', async () => {
    const r = await legacyRestaurant(); const rid = r._id;
    const menuItemId = new mongoose.Types.ObjectId();
    const ingId = new mongoose.Types.ObjectId();
    await Recipe.create({ restaurantId: rid, menuItemId, ingredients: [{ ingredientId: ingId, quantity: 1 }], calculatedCost: 0 });

    const res = mockResDC();
    await ctrl.getDishCosts(reqDC(rid), res, fail);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.costs, {});
  });

  test('(S11d) route: dish-costs is registered on the internal router, behind router-wide requireBrainInternal', async () => {
    const router = (await import('../routes/brain.internal.routes.js')).default;
    const authLayerIndex = router.stack.findIndex((l) => !l.route && l.handle === ctrl.requireBrainInternal);
    const routeLayerIndex = router.stack.findIndex((l) => l.route && l.route.path === '/restaurants/:restaurantId/dish-costs');
    assert.notEqual(authLayerIndex, -1, 'requireBrainInternal not mounted on the router');
    assert.notEqual(routeLayerIndex, -1, 'dish-costs route not registered');
    assert.ok(authLayerIndex < routeLayerIndex, 'auth middleware must be mounted before the route');
    assert.equal(router.stack[routeLayerIndex].route.methods.get, true);
  });
});
