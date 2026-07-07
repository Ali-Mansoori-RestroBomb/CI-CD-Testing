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
