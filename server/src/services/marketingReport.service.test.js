import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('marketingReport.service', () => {
  let mongoServer; let svc; let Restaurant; let MarketingScan; let rid; let restaurant;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MarketingScan = (await import('../models/MarketingScan.js')).default;
    svc = await import('./marketingReport.service.js');

    restaurant = await Restaurant.create({
      name: 'MK Report Cafe',
      owner: { name: 'O', email: 'mk-report@test.com', phone: '9999999960', passwordHash: 'x' },
      plan: { tier: 'marketing', isActive: true },
    });
    rid = restaurant._id;
    await MarketingScan.create({ restaurantId: rid, surface: 'review', phone: '9876500011' });
    await MarketingScan.create({ restaurantId: rid, surface: 'menu' });
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('buildWeeklyReportData aggregates the 7d window', async () => {
    const data = await svc.buildWeeklyReportData(rid);
    assert.equal(data.scans, 2);
    assert.equal(typeof data.reviews, 'number');
    assert.equal(typeof data.customers, 'number');
  });

  test('formatWeeklyReport produces readable WhatsApp text', async () => {
    const data = await svc.buildWeeklyReportData(rid);
    const text = svc.formatWeeklyReport(restaurant, data);
    assert.match(text, /MK Report Cafe/);
    assert.match(text, /2/); // scans
    assert.match(text, /\*.*\*/); // whatsapp bold markers
  });

  test('sendWeeklyMarketingReports sends only to active marketing-tier owners', async () => {
    await Restaurant.create({
      name: 'Growth Place',
      owner: { name: 'G', email: 'growth@test.com', phone: '9999999961', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true },
    });
    const sent = [];
    const out = await svc.sendWeeklyMarketingReports({ send: async (args) => { sent.push(args); return { status: 'sent' }; } });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, '9999999960');
    assert.equal(out.sent, 1);
  });

  test('detectNewLowStarReviews finds only NEW low ratings', () => {
    const prev = [{ author: 'A', text: 'meh food', rating: 2 }];
    const next = [
      { author: 'A', text: 'meh food', rating: 2 },
      { author: 'B', text: 'cold chai, slow service', rating: 1 },
      { author: 'C', text: 'superb!', rating: 5 },
    ];
    const found = svc.detectNewLowStarReviews(prev, next);
    assert.equal(found.length, 1);
    assert.equal(found[0].author, 'B');
  });

  test('computeGoogleHealth scores + fixes from snapshot', async () => {
    const health = await svc.computeGoogleHealth(restaurant, {
      snapshot: {
        fetchedAt: new Date(),
        photosCount: 4, hasHours: true, hasPhone: true, hasWebsite: false, hasSummary: false,
        rating: 4.2, reviewCount: 34,
      },
      pushed30d: 5,
    });
    // photos 8 + hours 10 + phone 10 + website 0 + summary 0 + rating 12 + reviews 8 + velocity 6 = 54
    assert.equal(health.score, 54);
    assert.equal(health.fixes.length, 3);
    assert.match(health.fixes[0], /photos/i);
  });

  test('computeGoogleHealth null without snapshot', async () => {
    const health = await svc.computeGoogleHealth(restaurant, { snapshot: null });
    assert.equal(health, null);
  });

  test('sendLowStarAlert delivers via injected sender', async () => {
    const sent = [];
    await svc.sendLowStarAlert(restaurant, { author: 'B', text: 'cold chai', rating: 1 }, { send: async (a) => { sent.push(a); return { status: 'sent' }; } });
    assert.equal(sent.length, 1);
    assert.match(sent[0].payload.text, /cold chai/);
  });
});
