import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function fakeFetch(payload, ok = true, status = 200) {
  return async () => ({ ok, status, json: async () => payload });
}

const PLACE_PAYLOAD = {
  displayName: { text: 'MK Demo Cafe' },
  rating: 4.4,
  userRatingCount: 132,
  reviews: [
    {
      authorAttribution: { displayName: 'Ravi K' },
      rating: 5,
      text: { text: 'Chai yahan ki best hai, must try bun maska.' },
      publishTime: '2026-07-10T10:00:00Z',
    },
    {
      authorAttribution: { displayName: 'Sneha P' },
      rating: 4,
      text: { text: 'Good place for a quick bite.' },
      publishTime: '2026-07-08T10:00:00Z',
    },
  ],
};

describe('places.service', () => {
  let mongoServer; let Restaurant; let FinderRestaurant; let svc;
  before(async () => {
    process.env.GOOGLE_PLACES_API_KEY = 'test-key';
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    FinderRestaurant = (await import('../models/FinderRestaurant.js')).default;
    svc = await import('./places.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('fetchPlaceDetails maps rating, count and reviews', async () => {
    const details = await svc.fetchPlaceDetails('ChIJx', { fetch: fakeFetch(PLACE_PAYLOAD) });
    assert.equal(details.rating, 4.4);
    assert.equal(details.reviewCount, 132);
    assert.equal(details.reviews.length, 2);
    assert.equal(details.reviews[0].author, 'Ravi K');
    assert.match(details.reviews[0].text, /bun maska/);
  });

  test('fetchPlaceDetails throws 503 when no API key', async () => {
    const saved = process.env.GOOGLE_PLACES_API_KEY;
    delete process.env.GOOGLE_PLACES_API_KEY;
    await assert.rejects(() => svc.fetchPlaceDetails('ChIJx', { fetch: fakeFetch(PLACE_PAYLOAD) }), (e) => e.status === 503);
    process.env.GOOGLE_PLACES_API_KEY = saved;
  });

  test('refreshGoogleData creates + links a hidden FinderRestaurant and stores reviews', async () => {
    const r = await Restaurant.create({
      name: 'MK Cafe',
      owner: { name: 'O', email: 'places1@test.com', phone: '9999999980', passwordHash: 'x' },
      plan: { tier: 'marketing' },
      settings: { marketing: { googlePlaceId: 'ChIJx' } },
    });
    const out = await svc.refreshGoogleData(r, { fetch: fakeFetch(PLACE_PAYLOAD) });
    assert.equal(out.refreshed, true);
    assert.equal(out.rating, 4.4);
    const finder = await FinderRestaurant.findById(out.finderRestaurantId).lean();
    assert.equal(finder.status, 'hidden');
    assert.equal(finder.sources.google.reviewCount, 132);
    assert.equal(finder.sources.google.recentReviews.length, 2);
    const updated = await Restaurant.findById(r._id).lean();
    assert.equal(String(updated.settings.marketing.finderRestaurantId), String(out.finderRestaurantId));
  });

  test('freshness guard: second refresh within 24h does not fetch', async () => {
    const r = await Restaurant.create({
      name: 'MK Cafe 2',
      owner: { name: 'O', email: 'places2@test.com', phone: '9999999981', passwordHash: 'x' },
      plan: { tier: 'marketing' },
      settings: { marketing: { googlePlaceId: 'ChIJy' } },
    });
    await svc.refreshGoogleData(r, { fetch: fakeFetch(PLACE_PAYLOAD) });
    const r2 = await Restaurant.findById(r._id);
    let fetched = false;
    const out = await svc.refreshGoogleData(r2, { fetch: async () => { fetched = true; return { ok: true, status: 200, json: async () => PLACE_PAYLOAD }; } });
    assert.equal(out.refreshed, false);
    assert.equal(fetched, false);
  });

  test('getGoogleSnapshot returns stored google data', async () => {
    const r = await Restaurant.findOne({ 'owner.email': 'places1@test.com' });
    const snap = await svc.getGoogleSnapshot(r);
    assert.equal(snap.rating, 4.4);
    assert.equal(snap.recentReviews.length, 2);
  });
});
