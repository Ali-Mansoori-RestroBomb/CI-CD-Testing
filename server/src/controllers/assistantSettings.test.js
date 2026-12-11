import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
function mockRes(){return{statusCode:200,body:null,status(c){this.statusCode=c;return this;},json(b){this.body=b;return this;}};}
describe('assistant settings', () => {
  let mongod, Restaurant, ctrl, r;
  before(async () => { process.env.PAYMENT_ENCRYPTION_KEY='a'.repeat(64); mongod = await MongoMemoryServer.create({instance:{launchTimeout:60000}}); await mongoose.connect(mongod.getUri()); Restaurant=(await import('../models/Restaurant.js')).default; ctrl=await import('./restaurant.controller.js'); });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); r = await Restaurant.create({ name:'C', slug:'c-'+Date.now(), owner:{name:'O',email:'o@x.c',phone:'1',passwordHash:'h'}, plan:{tier:'growth',isActive:true}, settings:{} }); });
  const req = (body) => ({ params:{}, body, user:{ id:new mongoose.Types.ObjectId(), role:'owner', restaurantId:String(r._id) } });
  test('sets name + gender', async () => {
    const res = mockRes();
    await ctrl.updateAssistantSettings(req({ name:'Bunty', gender:'male' }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 200);
    const doc = await Restaurant.findById(r._id).lean();
    assert.equal(doc.settings.assistant.name, 'Bunty');
    assert.equal(doc.settings.assistant.gender, 'male');
  });
  test('rejects a bad gender', async () => {
    const res = mockRes();
    await ctrl.updateAssistantSettings(req({ gender:'robot' }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 400);
  });
});
