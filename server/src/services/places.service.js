import { createHash } from 'node:crypto';
import ChotuNote from '../models/ChotuNote.js';
import { canRouteNote } from './chotu/scope.js';
import { chotuTier } from './chotu/tier.js';
import { businessDayKey } from '../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import FinderRestaurant from '../models/FinderRestaurant.js';
import Restaurant from '../models/Restaurant.js';

/**
 * Google Places (New) integration for the Marketing Kit.
 * The FinderRestaurant record is the single canonical Google-data store (spec §Google data strategy):
 * refreshes upsert ONLY sources.google.* (field-level no-clobber) and are guarded by 24h freshness.
 */

const FRESHNESS_MS = 24 * 60 * 60 * 1000;
const FIELD_MASK = 'displayName,rating,userRatingCount,reviews,photos,regularOpeningHours,websiteUri,nationalPhoneNumber,editorialSummary';

export async function fetchPlaceDetails(placeId, deps = {}) {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) {
    const e = new Error('Google data refresh is not configured yet');
    e.status = 503;
    throw e;
  }
  const doFetch = deps.fetch || fetch;
  const res = await doFetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
    headers: { 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': FIELD_MASK },
    // The sweep awaits this per store; a hung call must not eat the slot's send budget.
    signal: AbortSignal.timeout(deps.timeoutMs ?? 10000),
  });
  if (!res.ok) {
    const e = new Error(`Places API error ${res.status}`);
    e.status = 502;
    throw e;
  }
  const data = await res.json();
  return {
    name: data.displayName?.text || '',
    rating: data.rating ?? null,
    reviewCount: data.userRatingCount ?? null,
    photosCount: Array.isArray(data.photos) ? data.photos.length : 0,
    hasHours: !!data.regularOpeningHours,
    hasWebsite: !!data.websiteUri,
    hasPhone: !!data.nationalPhoneNumber,
    hasSummary: !!data.editorialSummary?.text,
    reviews: (data.reviews || [])
      .map((r) => ({
        author: r.authorAttribution?.displayName || '',
        rating: r.rating ?? null,
        text: r.text?.text || r.originalText?.text || '',
        publishedAt: r.publishTime ? new Date(r.publishTime) : null,
      }))
      .filter((r) => r.text),
  };
}

async function linkFinder(restaurantId, finderId) {
  await Restaurant.updateOne(
    { _id: restaurantId },
    { $set: { 'settings.marketing.finderRestaurantId': finderId } }
  );
}

/**
 * Only a review this recent is called "new". Google hands back up to five reviews
 * of its own choosing, so an old one can surface later, and a store's first
 * refresh has no baseline at all: without this, both read as fresh complaints.
 */
const REVIEW_RADAR_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

async function createReviewRadarNotes(restaurant, reviews, now) {
  const allowed = canRouteNote({
    role: 'owner',
    restaurant,
    outletId: String(restaurant._id),
    topic: 'review_radar',
    flags: restaurant.flags || {},
  });

  if (!allowed) return;

  const businessDay = businessDayKey(
    now,
    restaurant.settings?.timezone || 'Asia/Kolkata',
    businessDayOffsetMinutes(restaurant),
  );

  for (const review of reviews) {
    const rating = Number(review.rating);
    const text = String(review.text || '').trim();

    if (![1, 2].includes(rating) || !text) continue;

    const author = String(review.author || 'Google reviewer').trim();
    const publishedMs = review.publishedAt ? new Date(review.publishedAt).getTime() : NaN;
    if (!Number.isFinite(publishedMs) || now - publishedMs > REVIEW_RADAR_MAX_AGE_MS) continue;
    const publishedAt = new Date(publishedMs).toISOString();

    const dedupeKey = `review-radar-${createHash('sha256')
      .update(JSON.stringify([author, rating, text, publishedAt]))
      .digest('hex')}`;

    if (await ChotuNote.exists({
      restaurantId: restaurant._id,
      staffId: restaurant._id,
      source: 'review_radar',
      dedupeKey,
    })) continue;

    try {
      await ChotuNote.create({
        restaurantId: restaurant._id,
        staffId: restaurant._id,
        role: 'owner',
        kind: 'alert',
        topic: 'review_radar',
        source: 'review_radar',
        severity: 'attention',
        title: `New ${rating}-star Google review`,
        body: `${author} left a ${rating}-star Google review: "${text.slice(0, 700)}"`,
        lang: 'en',
        facts: { rating, author, publishedAt },
        screen: 'marketing-reviews',
        deepLink: `/marketing-kit/reviews?reviewAuthor=${encodeURIComponent(author)}&reviewRating=${rating}&reviewPublishedAt=${encodeURIComponent(publishedAt)}`,
        businessDay,
        dedupeKey,
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
  }
}

/**
 * Fetch fresh Google data for the restaurant's Place ID and upsert it into the
 * linked FinderRestaurant record (creating a hidden placeholder record when none exists).
 */
export async function refreshGoogleData(restaurant, deps = {}) {
  const now = deps.now ? deps.now() : new Date();
  const m = restaurant.settings?.marketing || {};
  const placeId = m.googlePlaceId;
  if (!placeId) {
    const e = new Error('No Google Place ID configured');
    e.status = 400;
    throw e;
  }

  let finder = m.finderRestaurantId ? await FinderRestaurant.findById(m.finderRestaurantId) : null;
  if (!finder) finder = await FinderRestaurant.findOne({ 'sources.google.placeId': placeId });

  // Review Radar asks for fresher data than the 24h default; see deliver.js.
  const maxAgeMs = deps.maxAgeMs ?? FRESHNESS_MS;
  if (finder?.sources?.google?.fetchedAt && now - new Date(finder.sources.google.fetchedAt) < maxAgeMs) {
    if (String(m.finderRestaurantId || '') !== String(finder._id)) await linkFinder(restaurant._id, finder._id);
    return {
      finderRestaurantId: finder._id,
      rating: finder.sources.google.rating ?? null,
      reviewCount: finder.sources.google.reviewCount ?? null,
      refreshed: false,
    };
  }

  const details = await fetchPlaceDetails(placeId, deps);
  const prevReviews = finder?.sources?.google?.recentReviews
    ? finder.sources.google.recentReviews.map((r) => ({ author: r.author, text: r.text, rating: r.rating }))
    : [];

  if (!finder) {
    finder = await FinderRestaurant.create({
      finderSlug: `mk-${restaurant._id}`,
      name: details.name || restaurant.name,
      area: restaurant.city || 'unknown',
      city: (restaurant.city || 'mumbai').toLowerCase(),
      geo: {
        type: 'Point',
        coordinates:
          restaurant.location?.coordinates?.length === 2 ? restaurant.location.coordinates : [0, 0],
      },
      priceBand: 'mid',
      /** hidden → the finder product never surfaces placeholder records created by Marketing Kit. */
      status: 'hidden',
      posRestaurantId: restaurant._id,
    });
  }

  finder.set('sources.google', {
    ...(finder.sources?.google?.toObject?.() || finder.sources?.google || {}),
    placeId,
    fetchedAt: now,
    rating: details.rating,
    reviewCount: details.reviewCount,
    name: details.name,
    recentReviews: details.reviews.slice(0, 5),
    photosCount: details.photosCount,
    hasHours: details.hasHours,
    hasWebsite: details.hasWebsite,
    hasPhone: details.hasPhone,
    hasSummary: details.hasSummary,
  });
  await finder.save();

  if (String(m.finderRestaurantId || '') !== String(finder._id)) await linkFinder(restaurant._id, finder._id);

  // Low-star alert (spec: instant alert on a new low-star Google review). Best-effort, never blocks.
  // A store on Chotu full hears about 1-2 star reviews as a note, delivered by the sweep (B9.1).
  // Every other store keeps the Marketing Kit WhatsApp alert exactly as it was.
  try {
    const { detectNewLowStarReviews, sendLowStarAlert } = await import('./marketingReport.service.js');
    const fresh = detectNewLowStarReviews(prevReviews, details.reviews);
    if (chotuTier(restaurant, now) === 'full') {
      await createReviewRadarNotes(
        restaurant,
        fresh.filter((review) => [1, 2].includes(Number(review.rating))),
        now,
      );
    } else {
      for (const review of fresh) {
        await sendLowStarAlert(restaurant, review, deps.alertDeps || {});
      }
    }
  } catch (alertErr) {
    console.warn('[places] low-star alert failed:', alertErr.message);
  }

  return {
    finderRestaurantId: finder._id,
    rating: details.rating,
    reviewCount: details.reviewCount,
    refreshed: true,
  };
}

/** Read the stored Google snapshot for a restaurant (null when unlinked/empty). */
export async function getGoogleSnapshot(restaurant) {
  const fid = restaurant.settings?.marketing?.finderRestaurantId;
  if (!fid) return null;
  const finder = await FinderRestaurant.findById(fid).select('sources.google').lean();
  const g = finder?.sources?.google;
  if (!g) return null;
  return {
    rating: g.rating ?? null,
    reviewCount: g.reviewCount ?? null,
    recentReviews: g.recentReviews || [],
    fetchedAt: g.fetchedAt || null,
    name: g.name || '',
    photosCount: g.photosCount ?? null,
    hasHours: g.hasHours ?? null,
    hasWebsite: g.hasWebsite ?? null,
    hasPhone: g.hasPhone ?? null,
    hasSummary: g.hasSummary ?? null,
  };
}

/**
 * Nearby restaurants via Google Places (New) Nearby Search — Basic field-masked
 * data (rating + count + price), for the marketing competitor radar. Cheap; the
 * caller caches weekly. Returns [] on empty, null on missing key / any failure.
 */
export async function searchNearbyCompetitors(lat, lng, deps = {}) {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey || lat == null || lng == null) return null;
  const doFetch = deps.fetch || fetch;
  try {
    const res = await doFetch('https://places.googleapis.com/v1/places:searchNearby', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'places.displayName,places.rating,places.userRatingCount,places.priceLevel',
      },
      body: JSON.stringify({
        includedTypes: ['restaurant'],
        maxResultCount: 20,
        locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius: 1500 } },
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return (data.places || []).map((p) => ({
      name: p.displayName?.text || '',
      rating: p.rating ?? null,
      count: p.userRatingCount ?? null,
      priceLevel: p.priceLevel ?? null,
    }));
  } catch {
    return null;
  }
}

/**
 * Pure radar math: from `you` {rating,count} + a list of nearby {name,rating,count},
 * excluding the venue itself, produce top-3 nearby (>=20 reviews) and the extra
 * 5-star reviews to overtake the lowest-rated competitor above you.
 *   (R*n + 5x)/(n+x) > A  →  x = ceil(n*(A-R)/(5-A))
 */
export function buildCompetitorRadar(you, nearby, ownName = '') {
  const own = String(ownName || '').trim().toLowerCase();
  const competitors = (nearby || [])
    .filter((c) => c.rating != null && (c.count ?? 0) >= 20 && String(c.name).trim().toLowerCase() !== own)
    .sort((a, b) => b.rating - a.rating);
  const topNearby = competitors.slice(0, 3).map((c) => ({ name: c.name, rating: c.rating, count: c.count }));
  let reviewsToOvertake = null;
  if (you && you.rating != null && you.count > 0) {
    const above = competitors.filter((c) => c.rating > you.rating).sort((a, b) => a.rating - b.rating)[0];
    if (above) {
      const den = 5 - above.rating;
      const x = den > 0 ? Math.ceil((you.count * (above.rating - you.rating)) / den) : null;
      if (x && x > 0) reviewsToOvertake = { competitor: above.name, reviews: x };
    }
  }
  return { topNearby, reviewsToOvertake };
}
