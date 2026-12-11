import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const stubLLM = (json) => ({ messages: { create: async () => ({ content: [{ type: 'text', text: JSON.stringify(json) }] }) } });
const throwLLM = { messages: { create: async () => { throw new Error('llm down'); } } };

describe('menuIntelligenceReport.service', () => {
  let mongod, Restaurant, MenuItem, Order, Report, svc;
  let restaurant, a, b;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    Report = (await import('../models/MenuIntelligenceReport.js')).default;
    svc = await import('./menuIntelligenceReport.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant, MenuItem, Order, Report].map((M) => M.deleteMany({})));
    restaurant = await Restaurant.create({
      name: 'Cafe', slug: 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true }, segment: 'cafe', settings: {},
    });
    a = await MenuItem.create({ restaurantId: restaurant._id, name: 'Cappuccino', price: 120, category: 'Hot Beverage', isAvailable: true });
    b = await MenuItem.create({ restaurantId: restaurant._id, name: 'Brownie', price: 90, category: 'Dessert', isAvailable: true });
    const mk = (...ids) => Order.create({ restaurantId: restaurant._id, orderType: 'dine_in', status: 'served',
      items: ids.map((it) => ({ menuItemId: it._id, name: it.name, price: it.price, quantity: 1 })) });
    for (let i = 0; i < 5; i++) await mk(a, b);   // strong co-occurrence
    for (let i = 0; i < 4; i++) await mk(a);       // a solo
  });

  test('buildBehavioralReport produces behavioral payload + uses injected LLM', async () => {
    const llm = stubLLM({ headline: 'Bundle winners', narrative: 'Cappuccino pairs with Brownie.',
      actions: [{ type: 'create_combo', title: 'Combo', rationale: 'x', itemIds: [String(a._id), String(b._id)], partnerItemId: null, suggestedPrice: 180, impact: 'high' }] });
    const payload = await svc.buildBehavioralReport(restaurant._id, restaurant, { llmClient: llm });
    assert.ok(payload.boughtTogether.length >= 1);
    assert.equal(payload.ai.headline, 'Bundle winners');
    assert.equal(payload.ai.actions[0].type, 'create_combo');
    assert.ok(payload.categoryMix.length >= 1);
  });

  test('LLM failure → templated fallback, never throws', async () => {
    const payload = await svc.buildBehavioralReport(restaurant._id, restaurant, { llmClient: throwLLM });
    assert.ok(payload.ai.headline && typeof payload.ai.headline === 'string');
    assert.ok(Array.isArray(payload.ai.actions));
  });

  test('AI actions referencing unknown items are dropped (anti-hallucination)', async () => {
    const llm = stubLLM({ headline: 'h', narrative: 'n',
      actions: [{ type: 'set_pairing', title: 't', rationale: 'r', itemIds: ['deadbeefdeadbeefdeadbeef'], partnerItemId: null, suggestedPrice: 0, impact: 'low' }] });
    const payload = await svc.buildBehavioralReport(restaurant._id, restaurant, { llmClient: llm });
    assert.equal(payload.ai.actions.length, 0);
  });

  test('getOrComputeReport persists + serves the SAME stored payload within 24h', async () => {
    const llm = stubLLM({ headline: 'first', narrative: 'n', actions: [] });
    const r1 = await svc.getOrComputeReport(restaurant._id, restaurant, { llmClient: llm });
    assert.equal(r1.fresh, true);
    const stored = await Report.findOne({ restaurantId: restaurant._id });
    assert.ok(stored);
    // second call: even with a DIFFERENT llm, it must NOT recompute (returns stored)
    const r2 = await svc.getOrComputeReport(restaurant._id, restaurant, { llmClient: stubLLM({ headline: 'second', narrative: 'n', actions: [] }) });
    assert.equal(r2.fresh, false);
    assert.equal(r2.payload.ai.headline, 'first');   // deterministic
  });

  test('refresh=true recomputes even when a fresh report exists', async () => {
    await svc.getOrComputeReport(restaurant._id, restaurant, { llmClient: stubLLM({ headline: 'first', narrative: 'n', actions: [] }) });
    const r = await svc.getOrComputeReport(restaurant._id, restaurant, { refresh: true, llmClient: stubLLM({ headline: 'second', narrative: 'n', actions: [] }) });
    assert.equal(r.fresh, true);
    assert.equal(r.payload.ai.headline, 'second');
  });
});
