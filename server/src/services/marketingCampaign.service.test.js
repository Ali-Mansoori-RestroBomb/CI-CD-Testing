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
