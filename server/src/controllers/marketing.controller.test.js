import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
    setHeader(k, v) { this.headers[k] = v; },
    send(d) { this.body = d; return this; },
  };
}
function mockReq({ params = {}, body = {}, query = {}, rid, role = 'owner' } = {}) {
  return {
    params: { restaurantId: rid, ...params },
    body,
    query,
    user: { id: 'u1', role, name: 'Owner Om', restaurantId: rid },
  };
}
const boom = (e) => { throw e; };

describe('marketing.controller (owner)', () => {
  let mongoServer; let ctrl; let Restaurant; let Voucher; let MarketingScan; let MarketingReview; let Lead; let rid;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Voucher = (await import('../models/Voucher.js')).default;
    MarketingScan = (await import('../models/MarketingScan.js')).default;
    MarketingReview = (await import('../models/MarketingReview.js')).default;
    Lead = (await import('../models/Lead.js')).default;
    ctrl = await import('./marketing.controller.js');
    ctrl._setReplyGenForTests(async () => ['Shukriya! Fir aana zaroor.', 'Thank you so much, see you again soon.']);

    const r = await Restaurant.create({
      name: 'MK Owner Cafe',
      owner: { name: 'O', email: 'mk-owner@test.com', phone: '9999999970', passwordHash: 'x' },
      plan: { tier: 'marketing', isActive: true },
      settings: { marketing: { instagramHandle: 'mkcafe', googleReviewUrl: 'https://g.page/r/x/review' } },
    });
    rid = r._id.toString();

    await MarketingScan.create({ restaurantId: rid, surface: 'review', phone: '9876500001' });
    await MarketingScan.create({ restaurantId: rid, surface: 'menu' });
    await MarketingReview.create({
      restaurantId: rid, aspects: ['food'], variants: ['A', 'B'], selectedText: 'A',
      googleOffered: true, googleClicked: true, ymdIST: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
      name: 'Asha', phone: '9876500001',
    });
  });
  after(async () => {
    const { _closeRedisForTests } = await import('../services/claudeBudget.js');
    await _closeRedisForTests();
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  test('getStats returns today/totals blocks', async () => {
    const res = mockRes();
    await ctrl.getStats(mockReq({ rid }), res, boom);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.today.scans, 2);
    assert.equal(res.body.today.reviews, 1);
    assert.equal(res.body.today.googleClicks, 1);
    assert.equal(res.body.totals.vouchersIssued, 0);
  });

  test('listReviews returns internal feed', async () => {
    const res = mockRes();
    await ctrl.listReviews(mockReq({ rid }), res, boom);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.total, 1);
    assert.equal(res.body.reviews[0].selectedText, 'A');
  });

  test('replyDraft returns two drafts via injected generator', async () => {
    const res = mockRes();
    await ctrl.replyDraft(mockReq({ rid, body: { reviewText: 'Great chai!', rating: 5, authorName: 'Ravi' } }), res, boom);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.replies.length, 2);
  });

  test('replyDraft 400 without reviewText', async () => {
    const res = mockRes();
    await ctrl.replyDraft(mockReq({ rid, body: {} }), res, boom);
    assert.equal(res.statusCode, 400);
  });

  test('voucher lookup + redeem + double-redeem 409', async () => {
    const { issueVoucher } = await import('../services/voucher.service.js');
    const v = await issueVoucher({ restaurantId: rid, phone: '9876500001', source: 'follow', rewardText: 'Free cookie' });

    const look = mockRes();
    await ctrl.lookupVoucher(mockReq({ rid, params: { code: `${v.code.slice(0, 3)}-${v.code.slice(3)}` } }), look, boom);
    assert.equal(look.statusCode, 200);
    assert.equal(look.body.voucher.rewardText, 'Free cookie');

    const redeem = mockRes();
    await ctrl.redeemVoucher(mockReq({ rid, params: { code: v.code } }), redeem, boom);
    assert.equal(redeem.statusCode, 200);
    assert.equal(redeem.body.voucher.status, 'used');

    const again = mockRes();
    await ctrl.redeemVoucher(mockReq({ rid, params: { code: v.code } }), again, boom);
    assert.equal(again.statusCode, 409);
  });

  test('patchSettings whitelists keys', async () => {
    const res = mockRes();
    await ctrl.patchSettings(
      mockReq({ rid, body: { instagramHandle: '@newhandle', dailyGoogleTarget: 12, plan: { tier: 'pro' }, hack: true } }),
      res, boom
    );
    assert.equal(res.statusCode, 200);
    const r = await Restaurant.findById(rid).lean();
    assert.equal(r.settings.marketing.instagramHandle, 'newhandle'); // leading @ stripped
    assert.equal(r.settings.marketing.dailyGoogleTarget, 12);
    assert.equal(r.plan.tier, 'marketing'); // not clobbered
  });

  test('putSpecial sets and clears', async () => {
    const res = mockRes();
    await ctrl.putSpecial(mockReq({ rid, body: { text: 'Momos + chai combo 149' } }), res, boom);
    assert.equal(res.statusCode, 200);
    let r = await Restaurant.findById(rid).lean();
    assert.equal(r.settings.marketing.todaySpecial.text, 'Momos + chai combo 149');

    await ctrl.putSpecial(mockReq({ rid, body: { text: '' } }), mockRes(), boom);
    r = await Restaurant.findById(rid).lean();
    assert.equal(r.settings.marketing.todaySpecial.text, '');
  });

  test('broadcast draft via seam + create with connected instance', async () => {
    const runs = [];
    ctrl._setCampaignForTests({
      draft: async () => 'Namaste! Aaj 20% off — aa jao!',
      isConnected: async () => true,
      run: async (id) => { runs.push(String(id)); },
    });
    const MarketingScan = (await import('../models/MarketingScan.js')).default;
    const WhatsappOptIn = (await import('../models/WhatsappOptIn.js')).default;
    await MarketingScan.create({ restaurantId: rid, phone: '9111100001', surface: 'review' });
    await WhatsappOptIn.findOneAndUpdate(
      { restaurantId: rid, phone: '9111100001' },
      { $set: { status: 'in', source: 't' } },
      { upsert: true }
    );

    const draft = mockRes();
    await ctrl.draftBroadcast(mockReq({ rid, body: { goal: 'weekend', offerText: '20% off' } }), draft, boom);
    assert.equal(draft.statusCode, 200);
    assert.match(draft.body.message, /20% off/);

    const create = mockRes();
    await ctrl.createBroadcast(mockReq({ rid, body: { audience: 'all', message: 'Aaj 20% off!' } }), create, boom);
    assert.equal(create.statusCode, 202);
    assert.equal(create.body.targeted, 1);
    assert.equal(runs.length, 1);

    const list = mockRes();
    await ctrl.listBroadcasts(mockReq({ rid }), list, boom);
    assert.equal(list.statusCode, 200);
    assert.equal(list.body.broadcasts.length, 1);
    assert.equal(list.body.monthUsed, 1);
    assert.equal(list.body.whatsappConnected, true);
  });

  test('createBroadcast 409 when WhatsApp not connected', async () => {
    ctrl._setCampaignForTests({ isConnected: async () => false });
    const res = mockRes();
    await ctrl.createBroadcast(mockReq({ rid, body: { audience: 'all', message: 'Hello!' } }), res, boom);
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.code, 'whatsapp_not_connected');
    ctrl._setCampaignForTests({ isConnected: async () => true, run: async () => {} });
  });

  test('patchSettings accepts winback object with clamping', async () => {
    const res = mockRes();
    await ctrl.patchSettings(
      mockReq({ rid, body: { winback: { enabled: true, days: 500, offerText: 'Chai on us!' } } }),
      res, boom
    );
    assert.equal(res.statusCode, 200);
    const r = await Restaurant.findById(rid).lean();
    assert.equal(r.settings.marketing.winback.enabled, true);
    assert.equal(r.settings.marketing.winback.days, 120); // clamped
    assert.equal(r.settings.marketing.winback.offerText, 'Chai on us!');
  });

  test('content plan: generate via seam, fetch, mark posted', async () => {
    const MenuItem = (await import('../models/MenuItem.js')).default;
    await MenuItem.create({ restaurantId: rid, name: 'Adrak Chai', category: 'Chai', price: 49 });
    ctrl._setCalendarGenForTests(async () => Array.from({ length: 12 }, (_, i) => ({
      week: Math.floor(i / 3) + 1, dishName: `D${i}`, caption: `C${i}`, shotInstruction: 'S', hashtags: ['a'], bestTime: 'Tue 1 PM', posted: false,
    })));

    const gen = mockRes();
    await ctrl.generateContentPlan(mockReq({ rid }), gen, boom);
    assert.equal(gen.statusCode, 200);
    assert.equal(gen.body.plan.posts.length, 12);

    const get = mockRes();
    await ctrl.getContentPlan(mockReq({ rid }), get, boom);
    assert.equal(get.body.plan.posts.length, 12);

    const mark = mockRes();
    await ctrl.markPostDone(mockReq({ rid, params: { index: '2' }, body: { posted: true } }), mark, boom);
    assert.equal(mark.statusCode, 200);
    const after1 = mockRes();
    await ctrl.getContentPlan(mockReq({ rid }), after1, boom);
    assert.equal(after1.body.plan.posts[2].posted, true);
  });

  test('upgradeRequest creates a Lead', async () => {
    const res = mockRes();
    await ctrl.upgradeRequest(mockReq({ rid, body: { interest: 'POS + billing', note: 'call after 5pm' } }), res, boom);
    assert.equal(res.statusCode, 201);
    const lead = await Lead.findOne({ referredBy: rid }).lean();
    assert.equal(lead.source, 'upgrade_request');
    assert.match(lead.notes, /POS \+ billing/);
  });
});
