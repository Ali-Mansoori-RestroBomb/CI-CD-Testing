import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { hasPlanFeature } from '../config/plans.js';
import { sendWhatsApp } from './whatsapp.service.js';

/** Calendar date in UTC (YYYY-MM-DD) for dedupe — matches UTC-based peak hour logic. */
function getYmdUTC(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * QSR peak-prep WhatsApp: uses MongoDB `$hour` on `createdAt` in **UTC** only (no timezone arg),
 * so it works on older MongoDB builds. Trigger and dedupe use **current UTC hour / UTC date**.
 *
 * For restaurants outside UTC, “peak hour” and alert timing align with UTC, not local wall clock
 * (e.g. a busy “1 PM local” pattern may show up as a different UTC hour).
 */
export async function runPeakPrepWhatsAppTick() {
  const restaurants = await Restaurant.find({
    isSuspended: { $ne: true },
    segment: 'qsr',
    'owner.phone': { $exists: true, $ne: '' },
  })
    .select('_id owner.phone plan peakPrepWhatsAppSentYmd')
    .lean();

  const now = new Date();
  const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  const utcYmd = getYmdUTC(now);
  const utcHour = now.getUTCHours();

  for (const r of restaurants) {
    try {
      if (!hasPlanFeature(r, 'peakHourAlerts') || !hasPlanFeature(r, 'whatsappKitchenAlerts')) {
        continue;
      }

      const restaurantId = r._id;

      const hourly = await Order.aggregate([
        {
          $match: {
            restaurantId: new mongoose.Types.ObjectId(restaurantId),
            createdAt: { $gte: since },
            status: { $in: ['served', 'delivered'] },
          },
        },
        {
          $group: {
            _id: { $hour: '$createdAt' },
            count: { $sum: 1 },
          },
        },
      ]);

      if (!hourly.length) continue;

      const peak = hourly.reduce((a, b) => (b.count > a.count ? b : a), hourly[0]);
      const peakHourUtc = peak._id;
      if (peakHourUtc == null || Number.isNaN(Number(peakHourUtc))) continue;

      const alertHourUtc = (Number(peakHourUtc) + 24 - 1) % 24;
      if (utcHour !== alertHourUtc) continue;

      if (r.peakPrepWhatsAppSentYmd === utcYmd) continue;

      const topItems = await Order.aggregate([
        {
          $match: {
            restaurantId: new mongoose.Types.ObjectId(restaurantId),
            createdAt: { $gte: since },
            status: { $in: ['served', 'delivered'] },
          },
        },
        { $unwind: '$items' },
        {
          $group: {
            _id: '$items.name',
            qty: { $sum: '$items.quantity' },
          },
        },
        { $sort: { qty: -1 } },
        { $limit: 4 },
      ]);

      const names = topItems.map((t) => t._id).filter(Boolean);
      const prepHint = names.length ? ` Pre-prep: ${names.join(', ')}.` : '';
      const phone = r.owner?.phone?.trim();
      if (!phone) continue;

      const body = `RestroBomb: busiest historical hour ~${peakHourUtc}:00 UTC today (from last 14 days).${prepHint}`;
      await sendWhatsApp(phone, body);
      await Restaurant.updateOne({ _id: r._id }, { $set: { peakPrepWhatsAppSentYmd: utcYmd } });
    } catch (err) {
      console.error('[peakPrepAlert] restaurant', r._id, err?.message || err);
    }
  }
}
