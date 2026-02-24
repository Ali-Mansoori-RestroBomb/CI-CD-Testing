import cron from 'node-cron';
import Complaint from '../models/Complaint.js';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { generateAndSaveDigest } from './digest.service.js';
import {
  PRD_MOODS,
  MOOD_LABELS,
  generateSuggestionsForMood,
} from './moodPresets.service.js';
import { hasPlanFeature } from '../config/plans.js';

const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;
const THIRTY_MIN_MS = 30 * 60 * 1000;

export function startComplaintEscalationCron() {
  cron.schedule('*/15 * * * *', async () => {
    try {
      const cutoff = new Date(Date.now() - FORTY_EIGHT_HOURS_MS);
      const result = await Complaint.updateMany(
        { status: 'open', createdAt: { $lte: cutoff } },
        { $set: { status: 'escalated', escalatedAt: new Date() } }
      );
      if (result.modifiedCount > 0) {
        console.log(`[cron] Escalated ${result.modifiedCount} complaint(s) (open > 48h)`);
      }
    } catch (err) {
      console.error('[cron] Complaint escalation error:', err);
    }
  });
  console.log('[cron] Complaint 48h escalation cron started (every 15 min)');
}

function buildReviewLink(orderNumber, restaurantId) {
  const base = process.env.CUSTOMER_PWA_URL || process.env.CLIENT_URL || 'http://localhost:5174';
  const url = new URL(base.replace(/\/$/, ''));
  url.searchParams.set('orderNumber', orderNumber);
  url.searchParams.set('restaurantId', restaurantId);
  return url.toString();
}

async function sendWhatsAppReviewNudge(toPhone, reviewLink) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_WHATSAPP_FROM;
  if (!sid || !token || !from) return false;
  const to = toPhone.startsWith('+') ? toPhone : `+91${toPhone.replace(/\D/g, '')}`;
  const body = `Thanks for dining with us! Share your experience: ${reviewLink}`;
  try {
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
        },
        body: new URLSearchParams({
          To: `whatsapp:${to}`,
          From: from,
          Body: body,
        }).toString(),
      }
    );
    return res.ok;
  } catch (err) {
    console.error('[cron] WhatsApp send error:', err.message);
    return false;
  }
}

export function startWhatsAppReviewNudgeCron() {
  cron.schedule('*/15 * * * *', async () => {
    try {
      const cutoff = new Date(Date.now() - THIRTY_MIN_MS);
      const orders = await Order.find({
        status: { $in: ['served', 'delivered'] },
        reviewPromptSentAt: null,
        customerPhone: { $exists: true, $ne: '' },
        updatedAt: { $lte: cutoff },
      })
        .select('_id orderNumber restaurantId customerPhone')
        .lean();
      for (const order of orders) {
        const phone = order.customerPhone?.trim();
        if (!phone) continue;
        const reviewLink = buildReviewLink(order.orderNumber, order.restaurantId.toString());
        await sendWhatsAppReviewNudge(phone, reviewLink);
        await Order.updateOne(
          { _id: order._id },
          { $set: { reviewPromptSentAt: new Date() } }
        );
      }
    } catch (err) {
      console.error('[cron] WhatsApp review nudge error:', err);
    }
  });
  console.log('[cron] WhatsApp review nudge cron started (every 15 min)');
}

export function startDigestCron() {
  cron.schedule(
    '0 8 * * 1',
    async () => {
      try {
        const restaurants = await Restaurant.find({
          isSuspended: { $ne: true },
        })
          .select('_id plan.tier')
          .lean();
        for (const r of restaurants) {
          if (!hasPlanFeature(r, 'digest')) continue;
          await generateAndSaveDigest(r._id);
        }
      } catch (err) {
        console.error('[cron] Digest error:', err);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Weekly digest cron started (Mon 8 AM Asia/Kolkata)');
}

export function startMoodPresetsCron() {
  cron.schedule(
    '0 4 * * *',
    async () => {
      try {
        const restaurants = await Restaurant.find({
          isSuspended: { $ne: true },
        })
          .select('_id plan.tier')
          .lean();
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        for (const r of restaurants) {
          if (!hasPlanFeature(r, 'mood')) continue;
          const recentOrder = await Order.findOne({
            restaurantId: r._id,
            createdAt: { $gte: sevenDaysAgo },
          })
            .select('_id')
            .lean();
          if (!recentOrder) continue;
          const presets = {};
          for (const mood of PRD_MOODS) {
            const label = MOOD_LABELS[mood] || mood.replace(/_/g, ' ');
            const suggestions = await generateSuggestionsForMood(r._id, label, r.plan?.tier || 'growth');
            presets[mood] = suggestions;
          }
          await Restaurant.updateOne(
            { _id: r._id },
            {
              $set: {
                moodPresets: {
                  generatedAt: new Date(),
                  presets,
                },
              },
            }
          );
        }
      } catch (err) {
        console.error('[cron] Mood presets error:', err);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Daily mood presets cron started (4 AM Asia/Kolkata)');
}

/** Cancel payment_pending orders older than 30 minutes (payment timeout). */
export function startPaymentTimeoutCron() {
  cron.schedule('*/10 * * * *', async () => {
    try {
      const cutoff = new Date(Date.now() - 30 * 60 * 1000);
      const result = await Order.updateMany(
        { status: 'payment_pending', createdAt: { $lt: cutoff } },
        {
          $set: {
            status: 'cancelled',
            'payment.status': 'failed',
            'payment.failedAt': new Date(),
            'payment.failureReason': 'Payment timeout (30 min)',
          },
        }
      );
      if (result.modifiedCount > 0) {
        console.log(`[cron] Cancelled ${result.modifiedCount} payment-timed-out order(s)`);
      }
    } catch (err) {
      console.error('[cron] Payment timeout cron error:', err);
    }
  });
  console.log('[cron] Payment timeout cron started (every 10 min)');
}
