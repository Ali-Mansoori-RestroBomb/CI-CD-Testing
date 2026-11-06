import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const DAY = 24 * 60 * 60 * 1000;

describe('marketingCampaign.service', () => {
  let mongoServer; let svc; let Restaurant; let MarketingScan; let WhatsappOptIn; let MarketingBroadcast; let Voucher; let rid; let restaurant;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MarketingScan = (await import('../models/MarketingScan.js')).default;
    WhatsappOptIn = (await import('../models/WhatsappOptIn.js')).default;
    MarketingBroadcast = (await import('../models/MarketingBroadcast.js')).default;
    Voucher = (await import('../models/Voucher.js')).default;
    await Voucher.syncIndexes();
    svc = await import('./marketingCampaign.service.js');

    restaurant = await Restaurant.create({
      name: 'MK Campaign Cafe',
      owner: { name: 'O', email: 'mk-campaign@test.com', phone: '9999999950', passwordHash: 'x' },
      plan: { tier: 'marketing', isActive: true },
      settings: { marketing: { winback: { enabled: true, days: 30, offerText: '10% off — we miss you!' } } },
    });
    rid = restaurant._id;

    const now = Date.now();
    const seed = async (phone, scans, lastAgoDays, optedIn = true) => {
      for (let i = 0; i < scans; i++) {
        const doc = await MarketingScan.create({ restaurantId: rid, phone, surface: 'review' });
        const created = new Date(now - (i === 0 ? lastAgoDays * DAY : (lastAgoDays + 5 + i) * DAY));
        await MarketingScan.collection.updateOne({ _id: doc._id }, { $set: { createdAt: created } });
      }
      if (optedIn) await WhatsappOptIn.create({ restaurantId: rid, phone, status: 'in', source: 't' });
    };

    await seed('9000000001', 4, 2);        // regular, recent
    await seed('9000000002', 1, 3);        // casual, recent
    await seed('9000000003', 2, 40);       // lapsed
    await seed('9000000004', 5, 45);       // regular AND lapsed
    await seed('9000000005', 3, 1, false); // regular but NOT opted in
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('resolveAudience: all = opted-in only', async () => {
    const all = await svc.resolveAudience(rid, 'all');
    const phones = all.map((r) => r.phone).sort();
    assert.deepEqual(phones, ['9000000001', '9000000002', '9000000003', '9000000004']);
  });

  test('resolveAudience: regulars = 3+ scans, opted in', async () => {
    const phones = (await svc.resolveAudience(rid, 'regulars')).map((r) => r.phone).sort();
    assert.deepEqual(phones, ['9000000001', '9000000004']);
  });

  test('resolveAudience: lapsed = last scan >30d', async () => {
    const phones = (await svc.resolveAudience(rid, 'lapsed')).map((r) => r.phone).sort();
    assert.deepEqual(phones, ['9000000003', '9000000004']);
  });

  test('audienceCounts shape', async () => {
    const c = await svc.audienceCounts(rid);
    assert.deepEqual(c, { all: 4, regulars: 2, lapsed: 2 });
  });

  // A POS store's customers never touch the Kit QRs: they order, and opt in at
  // settle/Fast POS (stored 91-prefixed). Its audience must come from orders.
  test('POS store: audience counts opted-in diners, visits come from orders', async () => {
    const pos = await Restaurant.create({
      name: 'POS Cafe',
      owner: { name: 'O', email: 'pos-campaign@test.com', phone: '9999999951', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true },
    });
    const Order = (await import('../models/Order.js')).default;
    const order = (phone, agoDays, status = 'served') => Order.collection.insertOne({
      restaurantId: pos._id, customerPhone: phone, status, createdAt: new Date(Date.now() - agoDays * DAY),
    });
    const optIn = (phone, status = 'in') => WhatsappOptIn.create({ restaurantId: pos._id, phone, status, source: 'settle_ebill' });

    for (const d of [1, 3, 6]) await order('9100000001', d);           // regular: 3 visit days
    await order('9100000002', 40);                                     // lapsed
    await order('9100000003', 2); await order('9100000003', 2);        // 2 orders, ONE visit day
    for (let i = 0; i < 4; i++) await order('9100000005', i + 1, 'cancelled'); // cancelled ≠ visit
    await order('9100000006', 1); await order('9100000006', 2); await order('9100000006', 3); // never opted in
    for (const p of ['919100000001', '919100000002', '919100000003', '919100000004', '919100000005']) await optIn(p);

    assert.deepEqual(await svc.audienceCounts(pos._id), { all: 5, regulars: 1, lapsed: 1 });
    const regulars = await svc.resolveAudience(pos._id, 'regulars');
    assert.deepEqual(regulars.map((r) => r.phone), ['919100000001']);
  });

  test('one person in both phone forms counts once; an opt-out in either form wins', async () => {
    const mixed = await Restaurant.create({
      name: 'Mixed Cafe',
      owner: { name: 'O', email: 'mixed-campaign@test.com', phone: '9999999952', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true },
    });
    for (let i = 0; i < 3; i++) await MarketingScan.create({ restaurantId: mixed._id, phone: '9200000001', surface: 'review' });
    await WhatsappOptIn.create({ restaurantId: mixed._id, phone: '9200000001', status: 'in', source: 'marketing_kit' });
    await WhatsappOptIn.create({ restaurantId: mixed._id, phone: '919200000001', status: 'in', source: 'fast_pos' });
    await WhatsappOptIn.create({ restaurantId: mixed._id, phone: '9200000002', status: 'in', source: 'marketing_kit' });
    await WhatsappOptIn.create({ restaurantId: mixed._id, phone: '919200000002', status: 'out', source: 'stop_keyword' });

    assert.deepEqual(await svc.audienceCounts(mixed._id), { all: 1, regulars: 1, lapsed: 0 });
  });

  // WhatsApp consent is opt-OUT (consent.service isOptedIn): a customer on the
  // Customers page is messageable unless they said STOP. "Everyone" must match.
  test('Everyone = every customer on the Customers page, minus opt-outs', async () => {
    const crm = await Restaurant.create({
      name: 'CRM Cafe',
      owner: { name: 'O', email: 'crm-campaign@test.com', phone: '9999999953', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true },
    });
    const Customer = (await import('../models/Customer.js')).default;
    const cust = (phone, lastAgoDays) => Customer.collection.insertOne({
      restaurantId: crm._id, phone, name: 'C', orderCount: 1, lastSeenAt: new Date(Date.now() - lastAgoDays * DAY),
    });
    await cust('9300000001', 2);                 // no consent record → messageable
    await cust('919300000002', 50);              // no consent record, last seen 50d ago → lapsed
    await cust('9300000003', 1);                 // opted out (91-form record) → excluded
    await cust('919300000004', 1);               // also explicit opt-in (bare form) → counted once
    await cust('', 1);                           // no usable phone → excluded
    await WhatsappOptIn.create({ restaurantId: crm._id, phone: '919300000003', status: 'out', source: 'stop_keyword' });
    await WhatsappOptIn.create({ restaurantId: crm._id, phone: '9300000004', status: 'in', source: 'marketing_kit' });
    await WhatsappOptIn.create({ restaurantId: crm._id, phone: '9300000009', status: 'in', source: 'marketing_kit' }); // opted in, not a Customer yet

    assert.deepEqual(await svc.audienceCounts(crm._id), { all: 4, regulars: 0, lapsed: 1 });
    const lapsed = await svc.resolveAudience(crm._id, 'lapsed');
    assert.deepEqual(lapsed.map((r) => r.phone), ['919300000002']);
  });

  test('generateBroadcastDraft uses injected claude', async () => {
    const claude = { messages: { create: async () => ({ content: [{ type: 'text', text: 'Namaste! Weekend pe 20% off — aa jao!' }] }) } };
    const msg = await svc.generateBroadcastDraft(
      { restaurantName: 'MK Campaign Cafe', goal: 'weekend crowd', offerText: '20% off momos' },
      { claude }
    );
    assert.match(msg, /20% off/);
  });

  test('runBroadcast sends to targeted audience and finishes done', async () => {
    const b = await MarketingBroadcast.create({
      restaurantId: rid, audience: 'regulars', message: 'Test offer!', counts: { targeted: 2 },
    });
    const sent = [];
    await svc.runBroadcast(b._id, { send: async (args) => { sent.push(args.to); return { status: 'sent' }; } });
    const fresh = await MarketingBroadcast.findById(b._id).lean();
    assert.equal(fresh.status, 'done');
    assert.equal(fresh.counts.sent, 2);
    assert.deepEqual(sent.sort(), ['9000000001', '9000000004']);
  });

  test('runWinbackSweep vouchers + messages lapsed customers once', async () => {
    const sent = [];
    const out = await svc.runWinbackSweep({
      send: async (args) => { sent.push(args.to); return { status: 'sent' }; },
      isConnected: async () => true,
    });
    assert.equal(out.vouchers, 2); // 9000000003 + 9000000004
    assert.equal(sent.length, 2);
    const v = await Voucher.findOne({ restaurantId: rid, phone: '9000000003', source: 'winback' });
    assert.ok(v);
    assert.match(sent.find((s) => s === '9000000003'), /9000000003/);

    // Second sweep: 45-day guard skips everyone
    const again = await svc.runWinbackSweep({ send: async () => ({ status: 'sent' }), isConnected: async () => true });
    assert.equal(again.vouchers, 0);
  });
});
