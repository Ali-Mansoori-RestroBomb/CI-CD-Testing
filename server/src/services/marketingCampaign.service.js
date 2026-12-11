import Restaurant from '../models/Restaurant.js';
import MarketingScan from '../models/MarketingScan.js';
import MarketingReview from '../models/MarketingReview.js';
import MarketingBroadcast from '../models/MarketingBroadcast.js';
import WhatsappOptIn from '../models/WhatsappOptIn.js';
import WhatsappInstance from '../models/WhatsappInstance.js';
import Order from '../models/Order.js';
import Customer from '../models/Customer.js';
import Voucher from '../models/Voucher.js';
import { issueVoucher } from './voucher.service.js';
import { AI_MODELS } from './claudeClient.js';
import realClient from './marketingLlm.js';
import { whatsappGateway } from './whatsapp/gateway.js';
import { instanceKeyFor } from './whatsapp/instanceKey.js';
import { normalizePhone } from './whatsapp/phone.js';

/**
 * Marketing Kit re-engagement: owner broadcasts + automatic win-back.
 * All sends go through the owner's own WhatsApp instance via the gateway,
 * which enforces the anti-ban policy (jittered gaps, warmup, daily caps).
 * Broadcasts/win-back target every customer who has not opted out.
 */

const LAPSED_DAYS = 30;
const REGULAR_MIN_SCANS = 3;
/** Never win-back the same phone twice within this window. */
const WINBACK_RESEND_GUARD_DAYS = 45;

const defaultSend = (args) => whatsappGateway.whatsappSend(args);

/**
 * Messageable phones keyed by their 91-prefixed form → { phone as stored, lastSeenAt }.
 *
 * Consent is opt-OUT (see consent.service isOptedIn): every customer on the
 * Customers page is messageable unless they opted out, plus anyone who opted
 * in without becoming a Customer yet (e.g. a Kit review). The Kit stores bare
 * 10 digits and POS/settle stores 91-prefixed, so one person can hold a record
 * in each form; an 'out' in either form wins.
 */
async function audiencePhones(restaurantId) {
  const [rows, customers] = await Promise.all([
    WhatsappOptIn.find({ restaurantId, status: { $in: ['in', 'out'] } }).select('phone status').lean(),
    Customer.find({ restaurantId, phone: { $nin: [null, ''] } }).select('phone lastSeenAt').lean(),
  ]);
  const optedOut = new Set(rows.filter((r) => r.status === 'out').map((r) => normalizePhone(r.phone)));
  const byKey = new Map();
  const add = (phone, lastSeenAt = null) => {
    const key = normalizePhone(phone);
    if (key.length < 10 || optedOut.has(key)) return;
    const prev = byKey.get(key);
    if (!prev) byKey.set(key, { phone, lastSeenAt });
    else if (lastSeenAt && (!prev.lastSeenAt || lastSeenAt > prev.lastSeenAt)) prev.lastSeenAt = lastSeenAt;
  };
  for (const r of rows) if (r.status === 'in') add(r.phone);
  for (const c of customers) add(c.phone, c.lastSeenAt || null);
  return byKey;
}

/**
 * Per-phone activity profile: { phone, scans, lastScanAt }, messageable only.
 * `scans` counts visits from every surface: Kit scans, Kit reviews (page-load
 * scans often carry no phone — identity comes later in the review flow), and
 * orders (a POS store's diners never scan the Kit QRs; one visit per day ordered).
 * The Customer record's lastSeenAt also feeds lastScanAt (imported customers
 * have no orders here). A phone with no recorded activity is still in the
 * audience, with scans 0 and lastScanAt null.
 */
async function scanProfiles(restaurantId) {
  const audience = await audiencePhones(restaurantId);
  const [scanRows, reviewRows, orderRows] = await Promise.all([
    MarketingScan.aggregate([
      { $match: { restaurantId, phone: { $ne: '' } } },
      { $group: { _id: '$phone', scans: { $sum: 1 }, lastScanAt: { $max: '$createdAt' } } },
    ]),
    MarketingReview.aggregate([
      { $match: { restaurantId, phone: { $ne: '' } } },
      { $group: { _id: '$phone', scans: { $sum: 1 }, lastScanAt: { $max: '$createdAt' } } },
    ]),
    Order.aggregate([
      { $match: { restaurantId, customerPhone: { $nin: [null, ''] }, status: { $nin: ['cancelled', 'rejected'] } } },
      {
        $group: {
          _id: { phone: '$customerPhone', day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Kolkata' } } },
          lastScanAt: { $max: '$createdAt' },
        },
      },
      { $group: { _id: '$_id.phone', scans: { $sum: 1 }, lastScanAt: { $max: '$lastScanAt' } } },
    ]),
  ]);
  const byKey = new Map([...audience].map(([key, a]) => [key, { phone: a.phone, scans: 0, lastScanAt: a.lastSeenAt }]));
  for (const r of [...scanRows, ...reviewRows, ...orderRows]) {
    const prev = byKey.get(normalizePhone(r._id));
    if (!prev) continue;
    prev.scans += r.scans;
    if (!prev.lastScanAt || r.lastScanAt > prev.lastScanAt) prev.lastScanAt = r.lastScanAt;
  }
  return [...byKey.values()];
}

/** Lapsed = seen before, but not since the cutoff. Never-seen phones are not lapsed. */
const isLapsed = (p, cutoff) => !!p.lastScanAt && p.lastScanAt < cutoff;

export async function resolveAudience(restaurantId, audience) {
  const profiles = await scanProfiles(restaurantId);
  const lapsedBefore = new Date(Date.now() - LAPSED_DAYS * 24 * 60 * 60 * 1000);
  if (audience === 'regulars') return profiles.filter((p) => p.scans >= REGULAR_MIN_SCANS);
  if (audience === 'lapsed') return profiles.filter((p) => isLapsed(p, lapsedBefore));
  return profiles;
}

export async function audienceCounts(restaurantId) {
  const profiles = await scanProfiles(restaurantId);
  const lapsedBefore = new Date(Date.now() - LAPSED_DAYS * 24 * 60 * 60 * 1000);
  return {
    all: profiles.length,
    regulars: profiles.filter((p) => p.scans >= REGULAR_MIN_SCANS).length,
    lapsed: profiles.filter((p) => isLapsed(p, lapsedBefore)).length,
  };
}

export async function generateBroadcastDraft({ restaurantName, goal, offerText }, deps = {}) {
  const claude = deps.claude || realClient;
  const prompt = [
    `You write short WhatsApp offer messages for ${restaurantName}, an Indian restaurant, to its own customers (they opted in).`,
    '',
    goal ? `Goal: ${goal}` : 'Goal: bring customers back this week.',
    offerText ? `The offer: ${offerText}` : 'No specific discount — make it a warm invite.',
    '',
    'Rules:',
    '- One message, under 400 characters. Warm Hinglish (Hindi in Latin script mixed with English).',
    '- Open with a friendly greeting, state the offer clearly, end with a nudge to visit.',
    '- No ALL-CAPS words, no spam vibes, at most one emoji.',
    `- Sign off as ${restaurantName}.`,
    '- Output only the message text.',
  ].join('\n');
  const message = await claude.messages.create({
    max_tokens: 250,
    model: AI_MODELS.fast,
    messages: [{ role: 'user', content: prompt }],
  });
  return message.content?.[0]?.type === 'text' ? message.content[0].text.trim() : '';
}

/** Is the restaurant's own WhatsApp instance connected? */
export async function isInstanceConnected(restaurant) {
  const inst = await WhatsappInstance.findOne({ instanceKey: instanceKeyFor(restaurant) }).select('status').lean();
  return !!inst && ['connected', 'cooling'].includes(inst.status);
}

/**
 * Send a created broadcast to its audience. Fire-and-forget safe: never throws.
 * The gateway sleeps 8-45s between sends (anti-ban), so this runs long — callers
 * must NOT await it in a request handler.
 */
export async function runBroadcast(broadcastId, deps = {}) {
  const send = deps.send || defaultSend;
  try {
    const broadcast = await MarketingBroadcast.findById(broadcastId);
    if (!broadcast) return;
    const restaurant = await Restaurant.findById(broadcast.restaurantId).select('name owner.phone').lean();
    const recipients = await resolveAudience(broadcast.restaurantId, broadcast.audience);
    await MarketingBroadcast.updateOne({ _id: broadcastId }, { $set: { 'counts.targeted': recipients.length } });

    for (const r of recipients) {
      try {
        const res = await send({
          instanceKey: instanceKeyFor(restaurant),
          restaurantId: broadcast.restaurantId,
          to: r.phone,
          kind: 'text',
          payload: { text: broadcast.message },
        });
        await MarketingBroadcast.updateOne(
          { _id: broadcastId },
          { $inc: res?.status === 'sent' ? { 'counts.sent': 1 } : { 'counts.blocked': 1 } }
        );
      } catch (err) {
        await MarketingBroadcast.updateOne({ _id: broadcastId }, { $inc: { 'counts.blocked': 1 } });
      }
    }
    await MarketingBroadcast.updateOne({ _id: broadcastId }, { $set: { status: 'done', finishedAt: new Date() } });
  } catch (err) {
    console.error('[campaign] broadcast run failed:', err.message);
    await MarketingBroadcast.updateOne({ _id: broadcastId }, { $set: { status: 'failed', finishedAt: new Date() } }).catch(() => {});
  }
}

/** Broadcasts started this calendar month (cap accounting). */
export async function broadcastsThisMonth(restaurantId) {
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  return MarketingBroadcast.countDocuments({ restaurantId, createdAt: { $gte: monthStart } });
}

/**
 * Daily win-back sweep: lapsed opted-in customers get a voucher + WhatsApp,
 * at most once per WINBACK_RESEND_GUARD_DAYS. deps.send/isConnected injectable.
 */
export async function runWinbackSweep(deps = {}) {
  const send = deps.send || defaultSend;
  const isConnected = deps.isConnected || isInstanceConnected;
  const restaurants = await Restaurant.find({
    'plan.tier': 'marketing',
    'plan.isActive': true,
    isSuspended: { $ne: true },
    'settings.marketing.winback.enabled': true,
  })
    .select('name owner.phone settings.marketing')
    .lean();

  let vouchers = 0;
  let sent = 0;
  let skipped = 0;

  for (const r of restaurants) {
    try {
      if (!(await isConnected(r))) { skipped++; continue; }
      const winback = r.settings?.marketing?.winback || {};
      const days = Math.max(7, winback.days || 30);
      const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      const guardSince = new Date(Date.now() - WINBACK_RESEND_GUARD_DAYS * 24 * 60 * 60 * 1000);

      const profiles = await scanProfiles(r._id);
      const lapsed = profiles.filter((p) => isLapsed(p, cutoff));
      if (!lapsed.length) continue;

      const recentWinbacks = await Voucher.find({
        restaurantId: r._id,
        source: 'winback',
        createdAt: { $gte: guardSince },
      }).select('phone').lean();
      const guarded = new Set(recentWinbacks.map((v) => v.phone));

      for (const p of lapsed) {
        if (guarded.has(p.phone)) continue;
        try {
          const voucher = await issueVoucher({
            restaurantId: r._id,
            phone: p.phone,
            source: 'winback',
            rewardText: winback.offerText || 'A little treat on your next visit',
            expiresInDays: 14,
          });
          vouchers++;
          const text = [
            `Hi! We miss you at *${r.name}*.`,
            '',
            `${winback.offerText || 'A little treat is waiting for you'} — show code *${voucher.code}* at the counter.`,
            `Valid till ${new Date(voucher.expiresAt).toLocaleDateString('en-IN')}. Aa jao!`,
          ].join('\n');
          const res = await send({
            instanceKey: instanceKeyFor(r),
            restaurantId: r._id,
            to: p.phone,
            kind: 'text',
            payload: { text },
          });
          if (res?.status === 'sent') sent++;
        } catch (err) {
          // voucher collision or send failure — move on
        }
      }
    } catch (err) {
      console.error(`[campaign] winback failed for ${r._id}:`, err.message);
    }
  }
  return { vouchers, sent, skipped };
}
