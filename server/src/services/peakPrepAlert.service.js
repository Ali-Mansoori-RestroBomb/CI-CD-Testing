import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { hasPlanFeature } from '../config/plans.js';
import { sendWhatsApp } from './whatsapp.service.js';
import { localHour, businessDayKey } from '../utils/analyticsPeriod.js';

/** 12-hour label for an hour-of-day (0–23), e.g. 20 → "8 PM". */
function fmt12(h) {
  const ap = h < 12 ? 'AM' : 'PM';
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr} ${ap}`;
}

/**
 * QSR peak-prep WhatsApp: finds the busiest hour over the last 14 days and pings the owner ~1h
 * before it. Peak hour, alert timing, and dedupe are all computed in the OUTLET'S timezone
 * (settings.timezone) via MongoDB `$hour` with a timezone arg.
 */
export async function runPeakPrepWhatsAppTick() {
  const restaurants = await Restaurant.find({
    isSuspended: { $ne: true },
    isTestStore: { $ne: true },
    segment: 'qsr',
    'owner.phone': { $exists: true, $ne: '' },
  })
    .select('_id owner.phone plan peakPrepWhatsAppSentYmd settings.timezone')
    .lean();

  const now = new Date();
  const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

  for (const r of restaurants) {
    try {
      if (!hasPlanFeature(r, 'peakHourAlerts') || !hasPlanFeature(r, 'whatsappKitchenAlerts')) {
        continue;
      }

      const restaurantId = r._id;
      const tz = r.settings?.timezone || 'Asia/Kolkata';
      const localHr = localHour(now, tz);
      const localYmd = businessDayKey(now, tz, 0);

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
            _id: { $hour: { date: '$createdAt', timezone: tz } },
            count: { $sum: 1 },
          },
        },
      ]);

      if (!hourly.length) continue;

      const peak = hourly.reduce((a, b) => (b.count > a.count ? b : a), hourly[0]);
      const peakHour = peak._id;
      if (peakHour == null || Number.isNaN(Number(peakHour))) continue;

      const alertHour = (Number(peakHour) + 24 - 1) % 24;
      if (localHr !== alertHour) continue;

      if (r.peakPrepWhatsAppSentYmd === localYmd) continue;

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

      const body = `RestroBomb: busiest hour is usually ~${fmt12(peakHour)} today (from last 14 days).${prepHint}`;
      await sendWhatsApp(phone, body);
      await Restaurant.updateOne({ _id: r._id }, { $set: { peakPrepWhatsAppSentYmd: localYmd } });
    } catch (err) {
      console.error('[peakPrepAlert] restaurant', r._id, err?.message || err);
    }
  }
}
