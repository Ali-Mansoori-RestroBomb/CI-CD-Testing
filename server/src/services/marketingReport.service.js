import Restaurant from '../models/Restaurant.js';
import Customer from '../models/Customer.js';
import WhatsappOptIn from '../models/WhatsappOptIn.js';
import MarketingScan from '../models/MarketingScan.js';
import MarketingReview from '../models/MarketingReview.js';
import Voucher from '../models/Voucher.js';
import { whatsappGateway } from './whatsapp/gateway.js';
import { PLATFORM_INSTANCE_KEY } from './whatsapp/instanceKey.js';
import { getGoogleSnapshot } from './places.service.js';
import MarketingContentPlan from '../models/MarketingContentPlan.js';
import { currentMonthKey, currentWeekOfMonth } from './marketingSocial.service.js';

/**
 * Marketing Kit proof-of-value loop: Monday WhatsApp report + low-star Google alerts.
 * Sends ride the platform WhatsApp number (same pattern as Daily Pulse / pulseDelivery.js).
 * Weekly report targets ONLY plan.tier === 'marketing' — higher tiers already get Daily Pulse.
 */

const defaultSend = (args) => whatsappGateway.whatsappSend(args);

export async function buildWeeklyReportData(restaurantId) {
  const weekStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [scans, reviews, googleClicks, newCustomers, optIns, vouchersRedeemed] = await Promise.all([
    MarketingScan.countDocuments({ restaurantId, createdAt: { $gte: weekStart } }),
    MarketingReview.countDocuments({ restaurantId, createdAt: { $gte: weekStart } }),
    MarketingReview.countDocuments({ restaurantId, createdAt: { $gte: weekStart }, googleClicked: true }),
    Customer.countDocuments({ restaurantId, createdAt: { $gte: weekStart } }),
    WhatsappOptIn.countDocuments({ restaurantId, status: 'in' }),
    Voucher.countDocuments({ restaurantId, status: 'used', redeemedAt: { $gte: weekStart } }),
  ]);
  const customers = await Customer.countDocuments({ restaurantId });
  return { scans, reviews, googleClicks, newCustomers, customers, optIns, vouchersRedeemed };
}

export function formatWeeklyReport(restaurant, data, google = null) {
  const lines = [
    `*${restaurant.name} — your week in marketing*`,
    '',
    `QR scans: *${data.scans}*`,
    `Reviews written: *${data.reviews}* (posted to Google: *${data.googleClicks}*)`,
  ];
  if (google?.rating != null) {
    lines.push(`Google rating: *${google.rating}* (${google.reviewCount ?? '—'} reviews)`);
  }
  if (data.googleHealth) {
    lines.push(`Google health: *${data.googleHealth.score}/100*${data.googleHealth.fixes[0] ? ` — this week: ${data.googleHealth.fixes[0]}` : ''}`);
  }
  if (data.attribution && (data.attribution.returnVisits || data.attribution.newCustomers)) {
    const a = data.attribution;
    lines.push(
      `_This month marketing brought you *${a.returnVisits}* return visits (~*₹${a.estimatedValue.toLocaleString('en-IN')}*) and *${a.newCustomers}* new customers._`
    );
  }
  lines.push(
    `New customers captured: *${data.newCustomers}* (total ${data.customers}, ${data.optIns} on WhatsApp)`,
    `Rewards redeemed: *${data.vouchersRedeemed}*`
  );
  if (data.weekPosts?.length) {
    lines.push('', "*This week's Instagram posts:*");
    for (const p of data.weekPosts.slice(0, 3)) {
      lines.push(`- ${p.dishName || 'Vibe post'} (${p.bestTime}): ${p.caption}`);
    }
  }
  lines.push(
    '',
    data.scans === 0
      ? 'Tip: keep the T-stand where customers wait to pay — that spot works best.'
      : 'Keep it up — every review makes you easier to find on Google.'
  );
  return lines.join('\n');
}

/**
 * Attribution — "what marketing did for you" in ₹ terms. Deliberately
 * conservative: only counts events we can PROVE were marketing-driven.
 * Redeemed vouchers = confirmed return visits (someone physically came in
 * and used a reward at the counter) → the ₹ estimate multiplies those by the
 * owner's own avg-spend-per-visit. New captures, posted reviews and follows
 * are shown as reach but NOT counted as rupees (they're leading indicators).
 * Injectable counts (deps.*) keep it unit-testable without a DB.
 */
export async function computeAttribution(restaurant, deps = {}) {
  const periodDays = deps.periodDays || 30;
  const since = new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000);
  const rid = restaurant._id;

  const Voucher = (await import('../models/Voucher.js')).default;
  const Customer = (await import('../models/Customer.js')).default;

  const returnVisits = deps.returnVisits !== undefined
    ? deps.returnVisits
    : await Voucher.countDocuments({ restaurantId: rid, status: 'used', redeemedAt: { $gte: since } });
  const newCustomers = deps.newCustomers !== undefined
    ? deps.newCustomers
    : await Customer.countDocuments({ restaurantId: rid, createdAt: { $gte: since } });
  const reviewsPosted = deps.reviewsPosted !== undefined
    ? deps.reviewsPosted
    : await MarketingReview.countDocuments({ restaurantId: rid, googleClicked: true, createdAt: { $gte: since } });
  const followsGained = deps.followsGained !== undefined
    ? deps.followsGained
    : await Voucher.countDocuments({ restaurantId: rid, source: 'follow', createdAt: { $gte: since } });

  const avgSpendPerVisit = restaurant.settings?.marketing?.avgSpendPerVisit ?? 250;
  const estimatedValue = returnVisits * avgSpendPerVisit;

  return { periodDays, returnVisits, newCustomers, reviewsPosted, followsGained, avgSpendPerVisit, estimatedValue };
}

/**
 * Google Health Score 0-100 — how findable/complete the restaurant's Google
 * presence is, from the stored snapshot + our own review-push velocity.
 * Returns null when Google data has never been fetched.
 */
export async function computeGoogleHealth(restaurant, deps = {}) {
  const snapshot = deps.snapshot !== undefined ? deps.snapshot : await getGoogleSnapshot(restaurant);
  if (!snapshot || !snapshot.fetchedAt) return null;

  const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const pushed30d = deps.pushed30d !== undefined
    ? deps.pushed30d
    : await MarketingReview.countDocuments({ restaurantId: restaurant._id, googleClicked: true, createdAt: { $gte: monthAgo } });

  const parts = [];
  const photos = Math.min(10, snapshot.photosCount || 0) * 2; // 20
  parts.push({ key: 'photos', label: 'Photos on Google (10+ ideal)', earned: photos, max: 20, fix: 'Add food photos to your Google listing — aim for 10+. Photos move rankings more than anything.' });
  parts.push({ key: 'hours', label: 'Opening hours filled', earned: snapshot.hasHours ? 10 : 0, max: 10, fix: 'Fill your opening hours on Google — "hours unknown" scares customers away.' });
  parts.push({ key: 'phone', label: 'Phone number listed', earned: snapshot.hasPhone ? 10 : 0, max: 10, fix: 'Add your phone number to the Google listing so customers can call.' });
  parts.push({ key: 'website', label: 'Website/menu link', earned: snapshot.hasWebsite ? 10 : 0, max: 10, fix: 'Add a website link on Google — use your QR menu link, it counts.' });
  parts.push({ key: 'summary', label: 'Business description', earned: snapshot.hasSummary ? 10 : 0, max: 10, fix: 'Google has no description for you yet — keep the profile complete and it appears over time.' });
  const rating = snapshot.rating || 0;
  parts.push({ key: 'rating', label: 'Rating 4.0+', earned: rating >= 4.5 ? 15 : rating >= 4 ? 12 : rating >= 3.5 ? 6 : 0, max: 15, fix: 'Push happy customers to Google daily — your rating needs the volume of good reviews.' });
  const rc = snapshot.reviewCount || 0;
  parts.push({ key: 'reviews', label: 'Review count', earned: rc >= 100 ? 15 : rc >= 50 ? 12 : rc >= 20 ? 8 : rc >= 5 ? 4 : 0, max: 15, fix: 'Keep the T-stand working — more total reviews = more trust and better ranking.' });
  parts.push({ key: 'velocity', label: 'Fresh reviews (last 30 days)', earned: pushed30d >= 8 ? 10 : pushed30d >= 3 ? 6 : pushed30d >= 1 ? 3 : 0, max: 10, fix: 'No fresh reviews this month — recency matters to Google. Get the QR in front of happy tables.' });

  const score = parts.reduce((s, p) => s + p.earned, 0);
  const fixes = parts
    .filter((p) => p.earned < p.max)
    .sort((a, b) => (b.max - b.earned) - (a.max - a.earned))
    .slice(0, 3)
    .map((p) => p.fix);

  return { score, parts, fixes, fetchedAt: snapshot.fetchedAt };
}

/** This week's unposted calendar posts (for the Monday report). */
export async function weekPostsFor(restaurantId) {
  const plan = await MarketingContentPlan.findOne({ restaurantId, month: currentMonthKey() }).lean();
  if (!plan) return [];
  const week = currentWeekOfMonth();
  return (plan.posts || []).filter((p) => p.week === week);
}

/** Monday-morning cron entry. deps.send injectable for tests. */
export async function sendWeeklyMarketingReports(deps = {}) {
  const send = deps.send || defaultSend;
  const restaurants = await Restaurant.find({
    'plan.tier': 'marketing',
    'plan.isActive': true,
    isSuspended: { $ne: true },
  })
    .select('name owner.phone plan settings.marketing')
    .lean();

  let sent = 0;
  let skipped = 0;
  for (const r of restaurants) {
    const phone = r.owner?.phone;
    if (!phone) { skipped++; continue; }
    try {
      const data = await buildWeeklyReportData(r._id);
      data.weekPosts = await weekPostsFor(r._id).catch(() => []);
      data.googleHealth = await computeGoogleHealth(r).catch(() => null);
      data.attribution = await computeAttribution(r).catch(() => null);
      const google = await getGoogleSnapshot(r).catch(() => null);
      const res = await send({
        instanceKey: PLATFORM_INSTANCE_KEY,
        restaurantId: r._id,
        to: phone,
        kind: 'text',
        payload: { text: formatWeeklyReport(r, data, google) },
      });
      if (res?.status === 'sent') sent++;
      else skipped++;
    } catch (err) {
      console.error(`[marketing-report] failed for ${r._id}:`, err.message);
      skipped++;
    }
  }
  return { sent, skipped, total: restaurants.length };
}

function reviewKey(r) {
  return `${r.author || ''}|${String(r.text || '').slice(0, 60)}`;
}

/** Reviews present in next but not prev, with rating <= threshold. */
export function detectNewLowStarReviews(prevReviews, nextReviews, threshold = 3) {
  const seen = new Set((prevReviews || []).map(reviewKey));
  return (nextReviews || []).filter(
    (r) => r.rating != null && r.rating <= threshold && !seen.has(reviewKey(r))
  );
}

/** Instant owner alert for a new low-star Google review. Best-effort. */
export async function sendLowStarAlert(restaurant, review, deps = {}) {
  const send = deps.send || defaultSend;
  const phone = restaurant?.owner?.phone;
  if (!phone) return { status: 'blocked', reason: 'no_owner_phone' };
  const text = [
    `*Heads up — new ${review.rating}-star Google review for ${restaurant.name}*`,
    '',
    `${review.author ? `${review.author}: ` : ''}"${String(review.text || '').slice(0, 300)}"`,
    '',
    'Open your RestroBomb panel → Reviews to reply with one tap.',
  ].join('\n');
  return send({
    instanceKey: PLATFORM_INSTANCE_KEY,
    restaurantId: restaurant._id,
    to: phone,
    kind: 'text',
    payload: { text },
  });
}
