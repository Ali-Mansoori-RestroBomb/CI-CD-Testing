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
  let mongoServer; let Restaurant; let FinderRestaurant; let ChotuNote; let svc;
  before(async () => {
    process.env.GOOGLE_PLACES_API_KEY = 'test-key';
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ChotuNote = (await import('../models/ChotuNote.js')).default;
    await ChotuNote.createIndexes();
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

  test('Review Radar: detects one new low-star review and does not duplicate it', async () => {
    const r = await Restaurant.create({
      name: 'Review Radar Test Cafe',
      owner: {
        name: 'Test Owner',
        email: 'review-radar@test.com',
        phone: '9999999982',
        passwordHash: 'x',
      },
      flags: { chotuNotes: true },
      plan: { tier: 'growth', isActive: true },
      settings: {
        timezone: 'Asia/Kolkata',
        marketing: { googlePlaceId: 'ChIJ-review-radar-test' },
      },
    });

    const lowStarPayload = {
      ...PLACE_PAYLOAD,
      reviews: [
        ...PLACE_PAYLOAD.reviews,
        {
          authorAttribution: { displayName: 'Test Reviewer' },
          rating: 1,
          text: { text: 'Very poor experience. Needs improvement.' },
          publishTime: '2026-10-28T10:00:00Z',
        },
      ],
    };

    let fetchCount = 0;
    const fetch = async () => {
      fetchCount += 1;
      const payload = fetchCount === 1 ? PLACE_PAYLOAD : lowStarPayload;
      return { ok: true, status: 200, json: async () => payload };
    };

    const now = new Date('2026-10-28T12:00:00Z');

    // First refresh establishes the baseline reviews.
    await svc.refreshGoogleData(r, { fetch, now: () => now });

    assert.equal(
      await ChotuNote.countDocuments({ restaurantId: r._id, topic: 'review_radar' }),
      0,
    );

    // Second refresh discovers the new one-star review.
    await svc.refreshGoogleData(r, {
      fetch,
      now: () => now,
      maxAgeMs: 0,
    });

    let alerts = await ChotuNote.find({
      restaurantId: r._id,
      topic: 'review_radar',
      source: 'review_radar',
    }).lean();

    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].kind, 'alert');
    assert.equal(alerts[0].role, 'owner');
    assert.equal(String(alerts[0].staffId), String(r._id));
    assert.equal(alerts[0].severity, 'attention');
    assert.equal(alerts[0].screen, 'marketing-reviews');
    assert.equal(
  alerts[0].deepLink,
  '/marketing-kit/reviews?reviewAuthor=Test%20Reviewer&reviewRating=1&reviewPublishedAt=2026-10-28T10%3A00%3A00.000Z',
);
    assert.match(alerts[0].body, /Very poor experience/);

    // Third refresh sees the same review again; it must not create another note.
    await svc.refreshGoogleData(r, {
      fetch,
      now: () => now,
      maxAgeMs: 0,
    });

    alerts = await ChotuNote.find({
      restaurantId: r._id,
      topic: 'review_radar',
      source: 'review_radar',
    }).lean();

    assert.equal(fetchCount, 3);
    assert.equal(alerts.length, 1);
  });

  test('a store not on Chotu full keeps the Marketing Kit alert and gets no note', async () => {
    const r = await Restaurant.create({
      name: 'No Chotu Cafe', slug: 'no-chotu-cafe',
      owner: { name: 'O', email: 'no-chotu@test.com', phone: '9999999983', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true },
      settings: { timezone: 'Asia/Kolkata', marketing: { googlePlaceId: 'ChIJ-no-chotu' } },
    });
    const sent = [];
    const review = {
      authorAttribution: { displayName: 'Angry' }, rating: 3,
      text: { text: 'Cold chai.' }, publishTime: '2026-10-28T10:00:00Z',
    };
    await svc.refreshGoogleData(r, {
      fetch: fakeFetch({ ...PLACE_PAYLOAD, reviews: [review] }),
      now: () => new Date('2026-10-28T12:00:00Z'),
      alertDeps: { send: async (m) => { sent.push(m); return { status: 'queued' }; } },
    });
    assert.equal(sent.length, 1);
    assert.match(sent[0].payload.text, /Cold chai/);
    assert.equal(await ChotuNote.countDocuments({ restaurantId: r._id }), 0);
  });

  test('a low-star review older than a week is not announced as new', async () => {
    const r = await Restaurant.create({
      name: 'Old Review Cafe', slug: 'old-review-cafe',
      owner: { name: 'O', email: 'old-review@test.com', phone: '9999999984', passwordHash: 'x' },
      flags: { chotuNotes: true },
      plan: { tier: 'growth', isActive: true },
      settings: { timezone: 'Asia/Kolkata', marketing: { googlePlaceId: 'ChIJ-old-review' } },
    });
    const review = (days, name) => ({
      authorAttribution: { displayName: name }, rating: 1, text: { text: `Bad ${name}` },
      publishTime: new Date(Date.parse('2026-10-28T12:00:00Z') - days * 864e5).toISOString(),
    });
    await svc.refreshGoogleData(r, {
      fetch: fakeFetch({ ...PLACE_PAYLOAD, reviews: [review(200, 'Old'), review(1, 'Recent')] }),
      now: () => new Date('2026-10-28T12:00:00Z'),
    });
    const notes = await ChotuNote.find({ restaurantId: r._id }).lean();
    assert.deepEqual(notes.map((n) => n.facts.author), ['Recent']);
  });

  test('maxAgeMs decides whether a refresh spends a Places call', async () => {
    const r = await Restaurant.create({
      name: 'Throttle Cafe', slug: 'throttle-cafe',
      owner: { name: 'O', email: 'throttle@test.com', phone: '9999999985', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true },
      settings: { timezone: 'Asia/Kolkata', marketing: { googlePlaceId: 'ChIJ-throttle' } },
    });
    let calls = 0;
    const fetch = async () => { calls += 1; return { ok: true, status: 200, json: async () => PLACE_PAYLOAD }; };
    const at = (min) => new Date(Date.parse('2026-10-28T12:00:00Z') + min * 60000);
    const twoHours = 2 * 60 * 60 * 1000;
    await svc.refreshGoogleData(r, { fetch, now: () => at(0), maxAgeMs: twoHours });
    await svc.refreshGoogleData(r, { fetch, now: () => at(15), maxAgeMs: twoHours });
    await svc.refreshGoogleData(r, { fetch, now: () => at(119), maxAgeMs: twoHours });
    assert.equal(calls, 1);
    await svc.refreshGoogleData(r, { fetch, now: () => at(120), maxAgeMs: twoHours });
    assert.equal(calls, 2);
  });

  test('getGoogleSnapshot returns stored google data', async () => {
    const r = await Restaurant.findOne({ 'owner.email': 'places1@test.com' });
    const snap = await svc.getGoogleSnapshot(r);
    assert.equal(snap.rating, 4.4);
    assert.equal(snap.recentReviews.length, 2);
  });
});
