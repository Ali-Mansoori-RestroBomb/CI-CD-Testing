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
