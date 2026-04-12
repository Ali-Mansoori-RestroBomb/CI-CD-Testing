import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { hasPlanFeature } from '../config/plans.js';
import { sendWhatsApp } from './whatsapp.service.js';

/** Calendar date in UTC (YYYY-MM-DD) for dedupe. */
function getYmdUTC(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * QSR peak-prep WhatsApp: buckets historical orders by IST hour so that peak detection
 * aligns with Indian wall-clock time. IST = UTC+5:30, computed without timezone DB dependency.
 * Alert fires 1 hour before the historical peak IST hour.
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
  const utcMinute = now.getUTCMinutes();
  const istHour = (utcHour + 5 + (utcMinute >= 30 ? 1 : 0)) % 24;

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
            _id: {
              $mod: [
                { $add: [
                  { $hour: '$createdAt' },
                  5,
                  { $cond: [{ $gte: [{ $minute: '$createdAt' }, 30] }, 1, 0] },
                ] },
                24,
              ],
            },
            count: { $sum: 1 },
          },
        },
      ]);

      if (!hourly.length) continue;

      const peak = hourly.reduce((a, b) => (b.count > a.count ? b : a), hourly[0]);
      const peakHourIST = Number(peak._id); // already IST after aggregation fix
      if (peak._id == null || Number.isNaN(peakHourIST)) continue;

      const alertHourIST = (peakHourIST + 24 - 1) % 24; // 1 hour before peak
      if (istHour !== alertHourIST) continue;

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

      const body = `RestroBomb: busiest historical hour ~${peakHourIST}:00 IST today (from last 14 days).${prepHint}`;
      await sendWhatsApp(phone, body);
      await Restaurant.updateOne({ _id: r._id }, { $set: { peakPrepWhatsAppSentYmd: utcYmd } });
    } catch (err) {
      console.error('[peakPrepAlert] restaurant', r._id, err?.message || err);
    }
  }
}
