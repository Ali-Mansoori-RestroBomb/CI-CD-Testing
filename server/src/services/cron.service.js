import cron from 'node-cron';
import Complaint from '../models/Complaint.js';
import DailyStock from '../models/DailyStock.js';
import DailyStockV2 from '../models/v2/DailyStock.js';
import { closeMissedRegisters } from './v2/closeMissedRegisters.js';
import { dueIngredients, ymdInTZ } from './v2/countDue.js';
import { parseRegisterDate } from '../controllers/v2/register.controller.js';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import TableSession from '../models/TableSession.js';
import MenuItem from '../models/MenuItem.js';
import Recipe from '../models/Recipe.js';
import RecipeV2 from '../models/v2/Recipe.js';
import { recomputeAvailability, emitAvailabilityChange } from './stockMutator.service.js';
import { isInventoryV2 } from './v2/inventoryFlag.js';
import { recomputeAvailabilityV2 } from './v2/recomputeAvailability.js';
import { generateAndSaveDigest } from './digest.service.js';
import { brain } from './brainClient.js';
import {
  PRD_MOODS,
  MOOD_LABELS,
  generateSuggestionsForMood,
} from './moodPresets.service.js';
import { hasPlanFeature } from '../config/plans.js';
import { sendWhatsApp } from './whatsapp.service.js';
import { deliverPulse } from './whatsapp/pulseDelivery.js';
import { sendAdvisorBrief } from './whatsapp/advisorDelivery.js';
import { sendPushForOrder, getOrderPushContext } from './push.service.js';
import { buildCooccurrenceMap, shouldBuildForRestaurant } from './cooccurrence.service.js';
import { enrichOrderPayloadWithQueuePosition } from './queuePosition.service.js';
import { runPeakPrepWhatsAppTick } from './peakPrepAlert.service.js';
import { runHealthScoreCron } from './healthScore.service.js';
import { runAlertCron } from './alertCron.service.js';
import { runOverdueCron, runMrrSnapshotCron } from './overdueCron.service.js';
import { runCashRegisterReminderSweep } from './cashRegisterReminder.service.js';
import { runSupportChatSweep } from './supportCron.js';
import { sendEmail, isEmailConfigured } from './email.service.js';
import Session from '../models/Session.js';
import { getNextToken } from './token.service.js';
import { businessDayKey } from '../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { autoCloseOverdueDrawers } from './drawerClose.service.js';
import { lockYesterdayForAllRestaurants } from './attendanceDayLock.service.js';
import { purgeExpiredSelfies } from './selfiePurge.service.js';
import { sweepStale } from './menuExtraction/runner.js';
import { closeAllRestaurants } from './opsCloseDay.service.js';
import { runAllReminders } from './opsReminder.service.js';
import { runBillReminders } from './bills/billReminder.service.js';
import { purgeOldExtractionFiles } from './menuExtraction/purge.js';
import { sweepStaleExtractions } from './v2/billExtraction.service.js';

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
  const body = `Thanks for dining with us! Share your experience: ${reviewLink}`;
  return sendWhatsApp(toPhone, body);
}

export function startWhatsAppReviewNudgeCron() {
  cron.schedule('*/15 * * * *', async () => {
    try {
      // Get test store IDs to skip
      const testStoreIds = (
        await Restaurant.find({ isTestStore: true }).select('_id').lean()
      ).map((r) => r._id);

      const cutoff = new Date(Date.now() - THIRTY_MIN_MS);
      const orders = await Order.find({
        status: { $in: ['served', 'delivered'] },
        reviewPromptSentAt: null,
        customerPhone: { $exists: true, $ne: '' },
        updatedAt: { $lte: cutoff },
        ...(testStoreIds.length && { restaurantId: { $nin: testStoreIds } }),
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

/** Marketing Kit win-back — daily 11 AM IST: lapsed customers get a voucher + WhatsApp. */
export function startMarketingWinbackCron() {
  cron.schedule(
    '0 11 * * *',
    async () => {
      try {
        const { runWinbackSweep } = await import('./marketingCampaign.service.js');
        const out = await runWinbackSweep();
        console.log(`[cron] Marketing win-back: ${out.vouchers} vouchers, ${out.sent} sent, ${out.skipped} restaurants skipped`);
      } catch (err) {
        console.error('[cron] Marketing win-back error:', err);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Marketing win-back cron started (11 AM Asia/Kolkata)');
}

/** Marketing Kit weekly report — Monday 8 AM IST to marketing-tier owners via platform WhatsApp. */
export function startMarketingWeeklyReportCron() {
  cron.schedule(
    '0 8 * * 1',
    async () => {
      try {
        const { sendWeeklyMarketingReports } = await import('./marketingReport.service.js');
        const out = await sendWeeklyMarketingReports();
        console.log(`[cron] Marketing weekly report: sent ${out.sent}/${out.total} (skipped ${out.skipped})`);
      } catch (err) {
        console.error('[cron] Marketing weekly report error:', err);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Marketing weekly report cron started (Mon 8 AM Asia/Kolkata)');
}

export function startDigestCron() {
  cron.schedule(
    '0 6 * * *',
    async () => {
      try {
        const restaurants = await Restaurant.find({
          isSuspended: { $ne: true },
        })
          .select('_id plan.tier')
          .lean();
        for (const r of restaurants) {
          if (!hasPlanFeature(r, 'digest')) continue;
          try {
            const brainUrl = process.env.BRAIN_URL || 'http://127.0.0.1:8080';
            const today = getTodayYmdIST();
            const res = await fetch(`${brainUrl}/brain/pulse/generate`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ restaurant_id: r._id.toString(), pulse_date: today }),
            });
            if (!res.ok) throw new Error(`Brain ${res.status}`);
          } catch (err) {
            console.warn(`[cron] Daily pulse for ${r._id} failed, fallback to digest:`, err.message);
            await generateAndSaveDigest(r._id);
          }
        }
      } catch (err) {
        console.error('[cron] Daily pulse error:', err);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Daily pulse cron started (6 AM Asia/Kolkata)');
}

/** 00:20 IST — safely past the business-day boundary and any late drawer close.
 *  Deliberately NOT gated on any plan feature — see the doc comment on
 *  `lockYesterdayForAllRestaurants` in attendanceDayLock.service.js. */
export function startAttendanceLockCron() {
  cron.schedule(
    '20 0 * * *',
    async () => {
      try {
        const { locked } = await lockYesterdayForAllRestaurants(new Date());
        if (locked) console.log(`[attendance-lock] locked ${locked} day(s)`);
      } catch (err) {
        console.error('[attendance-lock] sweep failed:', err.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Attendance lock cron started (00:20 Asia/Kolkata)');
}

/** Every 5 min: close any drawer left open past its business-day boundary.
 *  The close is stamped AT the boundary; a 05:00 trigger floor inside the
 *  sweep keeps midnight-day outlets that trade late from being pre-empted. */
export function startDrawerAutoCloseCron() {
  cron.schedule(
    '*/5 * * * *',
    async () => {
      try {
        const closed = await autoCloseOverdueDrawers(new Date());
        if (closed.length) console.log(`[drawer-autoclose] closed ${closed.length} drawer(s)`);
      } catch (err) {
        console.error('[drawer-autoclose] sweep failed:', err.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Drawer auto day-close cron started (every 5 min)');
}

/** 00:45 IST - after the 00:20 attendance lock, so the day's attendance is final
 *  before it is used to excuse anyone. Per-store flag-gated inside the sweep. */
export function startOpsCloseDayCron() {
  cron.schedule(
    '45 0 * * *',
    async () => {
      try {
        const { stores, closed } = await closeAllRestaurants(new Date());
        if (closed) console.log(`[ops-close-day] closed ${closed} day(s) across ${stores} store(s)`);
      } catch (err) {
        console.error('[ops-close-day] sweep failed:', err.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Ops close-day cron started (00:45 Asia/Kolkata)');
}

/** Every 5 min: "due in 15 minutes" and "overdue" pushes for Ops items, to the
 *  phones of whoever the item is assigned to (managers too at overdue). Per-store
 *  gated on flags.staffApp + flags.ops inside the sweep. */
export function startOpsReminderCron() {
  cron.schedule(
    '*/5 * * * *',
    async () => {
      try {
        const { sent } = await runAllReminders(new Date());
        if (sent) console.log(`[ops-reminder] sent ${sent} reminder(s)`);
      } catch (err) {
        console.error('[ops-reminder] sweep failed:', err.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Ops reminder cron started (every 5 min Asia/Kolkata)');
}

/** Utility-bill reminders. Every 15 min so a store's 09:00 (in its own
 *  timezone) is caught within the quarter hour; BillReminderLog makes each
 *  reminder once-only however often this runs. */
export function startBillReminderCron(io = null) {
  cron.schedule(
    '*/15 * * * *',
    async () => {
      try {
        const { sent } = await runBillReminders(new Date(), io);
        if (sent) console.log(`[bills-reminder] sent ${sent} reminder(s)`);
      } catch (err) {
        console.error('[bills-reminder] sweep failed:', err.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Bill reminder cron started (every 15 min Asia/Kolkata)');
}

/** 03:40 IST — off the 00:20 attendance lock and the other nightly jobs.
 *  Deliberately NOT plan-gated, same reasoning as the attendance lock: this is
 *  a data-retention obligation (DPDP Act 2023), not a paid feature, so it must
 *  run for every store regardless of plan tier. */
export function startSelfiePurgeCron() {
  cron.schedule(
    '40 3 * * *',
    async () => {
      try {
        const r = await purgeExpiredSelfies();
        if (r.purged || r.failed) {
          console.log(`[selfie-purge] scanned=${r.scanned} purged=${r.purged} failed=${r.failed}`);
        }
      } catch (err) {
        console.error('[selfie-purge] run failed:', err.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Selfie purge cron started (03:40 Asia/Kolkata)');
}

/** Photo → menu: fail files stuck >10 min (process restart mid-job), every 5 min. */
export function startMenuExtractionSweepCron() {
  const run = async () => {
    try {
      const n = await sweepStale();
      if (n) console.log(`[menu-extraction] marked ${n} stuck file(s) interrupted`);
    } catch (err) {
      console.error('[menu-extraction] sweep failed:', err.message);
    }
  };
  run(); // once at boot: anything 'extracting' from before this process is dead
  cron.schedule('*/5 * * * *', run);
  console.log('[cron] Menu extraction sweep cron started (every 5 min)');
}

/** Photo → menu: delete source images 30 days after the job last changed. */
export function startMenuExtractionPurgeCron() {
  cron.schedule(
    '50 3 * * *',
    async () => {
      try {
        const r = await purgeOldExtractionFiles();
        if (r.deleted || r.failed) {
          console.log(`[menu-extraction-purge] jobs=${r.jobs} deleted=${r.deleted} failed=${r.failed}`);
        }
      } catch (err) {
        console.error('[menu-extraction-purge] run failed:', err.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Menu extraction purge cron started (03:50 Asia/Kolkata)');
}

/** Supplier bills: fail reads stuck >10 min (process restart mid-read), every 5 min. */
export function startBillExtractionSweepCron() {
  const run = async () => {
    try {
      const n = await sweepStaleExtractions();
      if (n) console.log(`[cron] bill extraction sweep failed ${n} stuck read(s)`);
    } catch (err) {
      console.error('[cron] bill extraction sweep error:', err.message);
    }
  };
  run(); // at boot: anything 'extracting' from before this process is dead
  cron.schedule('*/5 * * * *', run);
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

const COURSE_LABELS = { 1: 'Starters', 2: 'Main Course', 3: 'Rice/Bread', 4: 'Desserts', 5: 'Beverages' };

/**
 * One wave auto-fire pass: find done_cooking waves past their buffer and advance them.
 *
 * Each order is processed and saved inside its OWN try/catch. The save is a
 * Mongoose document save, which filters on `__v` — and a unified-board tap
 * (kds.controller.js) bumps `__v` on every write, so a tap landing between this
 * read and this save throws a VersionError. That is expected and harmless (the
 * wave is still done_cooking and is picked up on the next 30s pass), but it must
 * not abort the loop: one throw used to skip every remaining order in every
 * store for that pass.
 */
export async function runWaveFire(io, now = new Date()) {
  const railRestaurants = await Restaurant.find({
    'settings.kitchen.railModeEnabled': true,
    isSuspended: { $ne: true },
  }).select('_id settings.kitchen.autoFireBufferMinutes').lean();
  if (!railRestaurants.length) return;

  const restaurantIds = railRestaurants.map((r) => r._id);
  const bufferByRestaurant = Object.fromEntries(
    railRestaurants.map((r) => [r._id.toString(), (r.settings?.kitchen?.autoFireBufferMinutes ?? 3) * 60 * 1000])
  );

  const orders = await Order.find({
    restaurantId: { $in: restaurantIds },
    status: 'preparing',
    'waveProgress.status': 'done_cooking',
  });

  for (const order of orders) {
    try {
      await fireDueWavesForOrder(io, order, bufferByRestaurant, now);
    } catch (err) {
      console.error('[wave-fire] order', order._id?.toString(), 'skipped this pass —', err.message);
    }
  }
}

async function fireDueWavesForOrder(io, order, bufferByRestaurant, now) {
  const buffer = bufferByRestaurant[order.restaurantId.toString()] ?? 3 * 60 * 1000;
  let changed = false;
  const pushes = [];
  for (const wave of order.waveProgress) {
    if (wave.status !== 'done_cooking' || !wave.completedAt) continue;
    if (now.getTime() - new Date(wave.completedAt).getTime() < buffer) continue;

    wave.status = 'served';
    wave.servedAt = now;
    changed = true;

    const nextWave = order.waveProgress.find((w) => w.status === 'queued');
    if (nextWave) {
      nextWave.status = 'active';
      nextWave.firedAt = now;
      const nextLabel = COURSE_LABELS[nextWave.courseOrder] || 'Next course';
      const prevLabel = COURSE_LABELS[wave.courseOrder] || 'course';
      pushes.push([`Enjoy your ${prevLabel.toLowerCase()}!`, `${nextLabel} is now being prepared.`]);
    } else {
      order.status = 'ready';
      order.readyAt = now;
      pushes.push(['Enjoy your meal!', 'All courses are ready.']);
    }
  }
  if (!changed) return;
  order.markModified('waveProgress');
  await order.save();
  // Pushes only after the save landed — a failed save must not tell the guest
  // their next course is cooking when it is not.
  for (const [title, body] of pushes) {
    const pushCtx = await getOrderPushContext(order);
    sendPushForOrder(order._id, title, body, pushCtx)
      .catch((err) => console.error('[push]', err.message));
  }
  if (io) {
    const payload = await enrichOrderPayloadWithQueuePosition(order);
    emitToBoards(io, order.restaurantId, 'order:updated', payload);
    io.of('/customer').to(`order:${order._id}`).emit('order:updated', payload);
    if (order.status === 'ready') {
      io.to(`restaurant:${order.restaurantId}`).emit('order:ready', payload);
      // Chotu tells the captain a course is ready. This sat inline here before main
      // extracted runWaveFire; the course cron is one of the four ready paths that
      // must announce (#265 bug 4), so it has to survive the extraction.
      import('./voice/dialog/readyNotice.js')
        .then(({ announceReady }) => announceReady(order))
        .catch(() => {});
      if (order.sessionId) {
        io.of('/customer').to(`session:${order.sessionId}`).emit('order:ready_at_table', {
          orderNumber: order.orderNumber,
          tableNumber: order.tableNumber,
          status: 'ready',
        });
      }
    }
  }
}

/**
 * Wave auto-fire: every 30s, run `runWaveFire`.
 * Uses setInterval since node-cron doesn't support sub-minute scheduling.
 */
export function startWaveFireInterval(io) {
  const INTERVAL_MS = 30_000;
  setInterval(async () => {
    try {
      await runWaveFire(io);
    } catch (err) {
      console.error('[wave-fire] Auto-fire interval error:', err);
    }
  }, INTERVAL_MS);
  console.log('[wave-fire] Wave auto-fire interval started (every 30s)');
}

/** Notify customer when their order is overdue (preparing + past ETA + 10 min). */
export function startDelayNotificationCron() {
  cron.schedule('*/5 * * * *', async () => {
    try {
      const now = Date.now();
      const orders = await Order.find({
        status: 'preparing',
        delayNotifiedAt: null,
        estimatedTime: { $exists: true },
      }).select('_id createdAt estimatedTime restaurantId orderType tableId').lean();

      for (const order of orders) {
        const created = new Date(order.createdAt).getTime();
        const overdueThreshold = created + ((order.estimatedTime || 15) + 10) * 60 * 1000;
        if (now < overdueThreshold) continue;
        const pushCtx = await getOrderPushContext(order);
        sendPushForOrder(order._id, 'Taking a little longer', 'Your order is taking a little longer — thank you for your patience.', pushCtx)
          .catch((err) => console.error('[push]', err.message));
        await Order.updateOne({ _id: order._id }, { $set: { delayNotifiedAt: new Date() } });
      }
    } catch (err) {
      console.error('[cron] Delay notification error:', err);
    }
  });
  console.log('[cron] Delay notification cron started (every 5 min)');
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

/**
 * Auto-close dine-in table sessions with no orders after settings.tableSessionIdleTimeoutMinutes of no activity.
 */
export function startTableSessionIdleCron(io) {
  cron.schedule('*/2 * * * *', async () => {
    try {
      await TableSession.updateMany(
        {
          endedAt: null,
          $or: [{ lastActivityAt: { $exists: false } }, { lastActivityAt: null }],
        },
        [{ $set: { lastActivityAt: { $ifNull: ['$lastActivityAt', '$startedAt'] } } }]
      );

      const restaurants = await Restaurant.find({
        isSuspended: { $ne: true },
        'settings.tableSessionIdleTimeoutMinutes': { $gt: 0 },
      })
        .select('_id name settings.tableSessionIdleTimeoutMinutes')
        .lean();

      for (const r of restaurants) {
        const mins = Number(r.settings?.tableSessionIdleTimeoutMinutes) || 0;
        if (mins <= 0) continue;
        const cutoff = new Date(Date.now() - mins * 60 * 1000);

        const candidates = await TableSession.find({
          restaurantId: r._id,
          endedAt: null,
          $or: [{ billRequestedAt: { $exists: false } }, { billRequestedAt: null }],
          $expr: { $lte: [{ $ifNull: ['$lastActivityAt', '$startedAt'] }, cutoff] },
        })
          .select('_id tableId')
          .lean();

        if (candidates.length === 0) continue;

        const candidateIds = candidates.map((c) => c._id);
        const busySessionIds = await Order.distinct('sessionId', {
          restaurantId: r._id,
          sessionId: { $in: candidateIds },
          status: { $ne: 'cancelled' },
        });
        const busySet = new Set(busySessionIds.map((id) => String(id)));
        const toClose = candidates.filter((c) => !busySet.has(String(c._id)));
        if (toClose.length === 0) continue;

        const restaurantName = r.name ?? '';

        for (const s of toClose) {
          const updated = await TableSession.findOneAndUpdate(
            { _id: s._id, endedAt: null },
            { $set: { endedAt: new Date(), closedBy: 'idle_timeout' } },
            { new: true }
          );
          if (!updated) continue;
          if (io) {
            io.of('/customer')
              .to(`table:${r._id}:${s.tableId}`)
              .emit('session:closed', { restaurantName });
          }
        }
        if (toClose.length > 0) {
          console.log(`[cron] Idle-closed ${toClose.length} empty table session(s) for restaurant ${r._id}`);
        }
      }
    } catch (err) {
      console.error('[cron] Table session idle timeout error:', err);
    }
  });
  console.log('[cron] Table session idle timeout started (every 2 min)');
}

/**
 * Renumber a still-open bill into the new business day's token sequence the
 * moment the boundary rolls over — not waiting for it to settle. Covers both
 * shapes of "still open": dine-in TableSessions, and standalone counter /
 * Flash-POS Order tabs, which never get a TableSession at all. See
 * 2026-08-30-open-table-token-rollover-design.md.
 *
 * tokenMintedAt (not startedAt/createdAt, which never change once a document
 * exists) tracks how current a token is — comparing its business day against
 * today's is what makes this safe to run every tick forever: once a bill is
 * renumbered, the check is false again until the NEXT rollover.
 *
 * Deliberately does not reprint anything already on paper (KOTs, bills, a
 * counter token slip already handed to a customer) — accepted trade-off, see
 * the spec. Every write below is guarded so a session/order that closes
 * between the query and the write is left alone, not resurrected.
 */
async function rolloverSession(restaurantId, sessionId, tz, offset, io) {
  const newToken = await getNextToken(restaurantId, tz, offset);
  const now = new Date();
  const updated = await TableSession.findOneAndUpdate(
    { _id: sessionId, endedAt: null },
    { $set: { tokenNumber: newToken, tokenMintedAt: now } },
    { new: true }
  ).lean();
  if (!updated) return; // settled/closed between query and write

  await Order.updateMany(
    { restaurantId, sessionId, status: { $ne: 'cancelled' } },
    { $set: { tokenNumber: newToken, tokenMintedAt: now } },
  );
  if (!io) return;
  const orders = await Order.find({ restaurantId, sessionId, status: { $ne: 'cancelled' } });
  for (const o of orders) {
    const payload = await enrichOrderPayloadWithQueuePosition(o);
    emitToBoards(io, restaurantId, 'order:updated', payload);
    io.of('/customer').to(`order:${o._id}`).emit('order:updated', payload);
  }
}

/**
 * A kiosk / customer-QR / online order the kitchen has already marked served is
 * a finished sale whose payment simply wasn't recorded yet — not a running tab.
 * Carrying it handed yesterday's forgotten-to-settle orders the new day's
 * lowest numbers: Benne Podi Ahmedabad's 4 Oct opened at #40 because 39 such
 * kiosk orders from 2-3 Oct took #1-#39, and their revenue moved to 4 Oct with
 * them. They now keep their own day's number (and day). Staff POS tabs
 * (intake 'pos': Flash / Fast POS) still roll over — that is what the feature
 * is for. Orders the kitchen never finished still roll over too.
 */
const NOT_A_RUNNING_TAB = {
  $nor: [{ status: { $in: ['served', 'delivered'] }, intake: { $in: ['kiosk', 'self_qr', 'qr_dinein', 'online'] } }],
};

async function rolloverCounterOrder(restaurantId, orderId, tz, offset, io) {
  const newToken = await getNextToken(restaurantId, tz, offset);
  const now = new Date();
  const updated = await Order.findOneAndUpdate(
    { _id: orderId, status: { $nin: ['cancelled', 'rejected'] }, 'payment.status': { $ne: 'paid' }, ...NOT_A_RUNNING_TAB },
    { $set: { tokenNumber: newToken, tokenMintedAt: now } },
    { new: true }
  );
  if (!updated) return; // settled/cancelled between query and write
  if (!io) return;
  const payload = await enrichOrderPayloadWithQueuePosition(updated);
  emitToBoards(io, restaurantId, 'order:updated', payload);
  io.of('/customer').to(`order:${updated._id}`).emit('order:updated', payload);
}

/** One sweep tick, extracted from the cron wrapper so it's directly callable from tests. */
export async function runTokenRolloverSweep(io) {
  const openSessionFilter = { endedAt: null };
  const openCounterFilter = {
    orderType: 'counter',
    $or: [{ sessionId: { $exists: false } }, { sessionId: null }],
    status: { $nin: ['cancelled', 'rejected'] },
    'payment.status': { $ne: 'paid' },
    ...NOT_A_RUNNING_TAB,
  };
  const [sessionRestaurantIds, counterRestaurantIds] = await Promise.all([
    TableSession.distinct('restaurantId', openSessionFilter),
    Order.distinct('restaurantId', openCounterFilter),
  ]);
  const restaurantIds = [...new Set(
    [...sessionRestaurantIds, ...counterRestaurantIds].map((id) => String(id))
  )];
  if (!restaurantIds.length) return;

  const restaurants = await Restaurant.find({
    _id: { $in: restaurantIds },
    isSuspended: { $ne: true },
  })
    .select('_id settings.timezone settings.businessDayStart')
    .lean();

  for (const r of restaurants) {
    const tz = r.settings?.timezone || 'Asia/Kolkata';
    const offset = businessDayOffsetMinutes(r);
    const todayKey = businessDayKey(new Date(), tz, offset);

    // Oldest table first, so the new day's tokens are handed out in the order
    // the tables were actually seated. Without a sort this is Mongo's natural
    // order, which is undefined and shifts as documents are updated: on
    // 2026-08-31 Jalaram's four carried-over tables came out 1321, 1322, 1323,
    // 1320 — the table seated FIRST (23:43) was numbered #4 and the one seated
    // a minute later got #1, because the earlier session had been relocated by
    // its own round updates.
    const staleSessions = await TableSession.find({ ...openSessionFilter, restaurantId: r._id })
      .select('_id tokenMintedAt startedAt')
      .sort({ startedAt: 1 })
      .lean();
    for (const s of staleSessions) {
      // A null tokenMintedAt is NOT "definitely from before today" — it's just
      // "not tracked yet" (every session that existed before this field shipped
      // has one). Falling back to startedAt (never null, set at creation) is
      // what stops the very first sweep after deploy from mass-renumbering
      // every table that happens to already be open, including ones punched
      // this morning that already carry a perfectly correct today's token —
      // the exact live incident this fallback exists to prevent a repeat of.
      const mintedRef = s.tokenMintedAt || s.startedAt;
      if (mintedRef && businessDayKey(mintedRef, tz, offset) === todayKey) continue;
      await rolloverSession(r._id, s._id, tz, offset, io);
    }

    // Same ordering rule as the tables above: oldest tab takes the lower number.
    const staleCounterOrders = await Order.find({ ...openCounterFilter, restaurantId: r._id })
      .select('_id tokenMintedAt createdAt')
      .sort({ createdAt: 1 })
      .lean();
    for (const o of staleCounterOrders) {
      const mintedRef = o.tokenMintedAt || o.createdAt;
      if (mintedRef && businessDayKey(mintedRef, tz, offset) === todayKey) continue;
      await rolloverCounterOrder(r._id, o._id, tz, offset, io);
    }
  }
}

export function startTokenRolloverCron(io) {
  // node-cron does not skip a tick just because the previous one is still
  // running — on a platform with enough open tables/counters for one sweep to
  // occasionally run past a minute, the every-minute schedule would otherwise
  // stack concurrent sweeps on top of each other (PERF-002: "prevent
  // overlapping runs"), each doing its own restaurant-discovery scan.
  let sweepInFlight = false;
  cron.schedule('*/1 * * * *', async () => {
    if (sweepInFlight) {
      console.warn('[cron] Token rollover tick skipped — previous sweep still running');
      return;
    }
    sweepInFlight = true;
    try {
      await runTokenRolloverSweep(io);
    } catch (err) {
      console.error('[cron] Token rollover error:', err);
    } finally {
      sweepInFlight = false;
    }
  });
  console.log('[cron] Token rollover started (every 1 min)');
}

/**
 * Daily 2 AM: build co-occurrence maps for restaurants with 50+ orders (for upsell pairings).
 */
export function startCooccurrenceCron() {
  cron.schedule(
    '0 2 * * *',
    async () => {
      try {
        const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        const counts = await Order.aggregate([
          { $match: { restaurantId: { $exists: true }, status: { $in: ['served', 'delivered'] }, createdAt: { $gte: thirtyDaysAgo } } },
          { $group: { _id: '$restaurantId', count: { $sum: 1 } } },
          { $match: { count: { $gte: 50 } } },
        ]);
        for (const row of counts) {
          if (!shouldBuildForRestaurant(row.count)) continue;
          try {
            await buildCooccurrenceMap(row._id);
            console.log(`[cron] Co-occurrence built for restaurant ${row._id}`);
          } catch (e) {
            console.error(`[cron] Co-occurrence error for ${row._id}:`, e.message);
          }
        }
      } catch (err) {
        console.error('[cron] Co-occurrence cron error:', err);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Co-occurrence daily cron started (2 AM Asia/Kolkata)');
}

export function startFrequentItemsCron() {
  cron.schedule(
    '30 0 * * *',
    async () => {
      try {
        const restaurants = await Restaurant.find({ 'plan.isActive': true }).select('_id').lean();
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        for (const r of restaurants) {
          const top = await Order.aggregate([
            { $match: { restaurantId: r._id, status: { $in: ['served', 'delivered'] }, createdAt: { $gte: sevenDaysAgo } } },
            { $unwind: '$items' },
            { $group: { _id: '$items.menuItemId', qty: { $sum: '$items.quantity' } } },
            { $sort: { qty: -1 } },
            { $limit: 6 },
          ]);
          const ids = top.map((t) => t._id).filter(Boolean);
          if (ids.length > 0) {
            await Restaurant.updateOne({ _id: r._id }, { $set: { 'settings.frequentItemIds': ids } });
          }
        }
        console.log(`[cron] Refreshed frequent items for ${restaurants.length} restaurant(s)`);
      } catch (err) {
        console.error('[cron] Frequent items cron error:', err);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Frequent items daily cron started (00:30 Asia/Kolkata)');
}

/**
 * Resets the legacy per-dish counter and clears yesterday's sold-out marks.
 * For a LEGACY outlet this is what lets a dish that sold out come back the next
 * day — removing the isAvailable reset would strand it sold out forever.
 *
 * v2 outlets are excluded. The original query had no restaurant filter at all,
 * so a cut-over outlet still carrying stockTrackingEnabled dishes (the
 * migration never clears the field, and the menu editor still sets it) had
 * isAvailable force-set to true at midnight — a second writer on a field the
 * v2 rule engine is meant to own alone. That is the two-owners bug; Task 6's
 * guard does not reach it, because that guard is on the punch path and this is
 * a cron.
 *
 * It does own it now: services/v2/recomputeAvailability.js writes isAvailable
 * off the back of every committed ledger movement, and set-inventory-v2-flag.js
 * re-derives the whole menu at cutover. That was a gate before any outlet could
 * have the flag set — see the cutover preconditions in the Slice 2 plan — and it
 * is closed. One caveat still belongs here: the v2 writer only PERSISTS behind
 * settings.inventory.autoDisableOnZeroStock (or flags.unifiedInventory), so an
 * outlet that has neither gets no sold-out mechanism from either side. The
 * cutover script refuses that combination rather than letting this cron's
 * exclusion silently become "nobody".
 *
 * The exclusion is wholesale — stockRemaining is withheld from v2 outlets too,
 * not just isAvailable. Nothing operational reads that counter for a v2 outlet:
 * deductItemStock is the only code that decrements it and its call sites are
 * behind isInventoryV2, and the KDS badge is fed by the menu:stock_update
 * socket event that only deductItemStock emits. Its one remaining reader is the
 * owner Menu card badge (MenuItemCard.jsx) — and this half of the trade is the
 * weaker one, so do not read it as settled. Refilling nightly would paint a
 * live-looking "10/10" for a counter that never moves, which is inert. Freezing
 * it is worse than that comparison suggests: the value frozen at cutover is
 * commonly 0, which that badge renders as a red SOLD OUT sitting directly above
 * an AvailabilityToggle reporting the dish as available. Stale is bad;
 * self-contradictory is worse. What settles it is that the fix belongs in the
 * badge, not here — writing a legacy field on an outlet that has left it would
 * buy a cosmetic win by re-creating the second writer this whole function
 * exists to remove. Slice 5 owns retiring that switch from the menu screens and
 * should drop the badge for v2 outlets rather than feed it.
 *
 * Retires in Slice 7 with deductItemStock.
 */
export async function resetDailyStock() {
  const v2 = await Restaurant.find({ 'flags.inventoryV2': true }).select('_id').lean();
  const query = { stockTrackingEnabled: true, dailyStock: { $gt: 0 } };
  if (v2.length) query.restaurantId = { $nin: v2.map((r) => r._id) };
  return MenuItem.updateMany(query, [
    { $set: { stockRemaining: '$dailyStock', isAvailable: true, unavailableReason: null } },
  ]);
}

export function startStockResetCron() {
  cron.schedule(
    '0 0 * * *',
    async () => {
      try {
        const result = await resetDailyStock();
        if (result.modifiedCount > 0) {
          console.log(`[cron] Reset daily stock for ${result.modifiedCount} menu item(s)`);
        }
      } catch (err) {
        console.error('[cron] Stock reset cron error:', err);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Stock reset midnight cron started (midnight Asia/Kolkata)');
}

/** Calendar today YYYY-MM-DD in Asia/Kolkata (pulse report date). */
function getTodayYmdIST() {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const g = (t) => parts.find((p) => p.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}

/** Calendar yesterday YYYY-MM-DD in Asia/Kolkata (pulse report date). */
function getYesterdayYmdIST() {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const day = +parts.find((p) => p.type === 'day').value;
  const month = +parts.find((p) => p.type === 'month').value;
  const year = +parts.find((p) => p.type === 'year').value;
  const ref = new Date(Date.UTC(year, month - 1, day));
  ref.setUTCDate(ref.getUTCDate() - 1);
  return ref.toISOString().slice(0, 10);
}

function formatPulseWhatsApp(restaurantName, pulse) {
  if (!pulse) return '';
  const {
    date: pulseDate,
    order_count: orderCount = 0,
    revenue = 0,
    revenue_delta_pct: revenueDeltaPct,
    avg_star_rating: avgStar,
    complaint_count: complaintCount = 0,
    top_items: topItems = [],
    actions = [],
    dead_hours: deadHours = [],
  } = pulse;
  const lines = [`*🧠 ${restaurantName} — Daily Pulse*`, `_${pulseDate}_`, ''];
  let deltaStr = '';
  if (revenueDeltaPct != null) {
    const arrow = revenueDeltaPct >= 0 ? '📈' : '📉';
    const sign = revenueDeltaPct > 0 ? '+' : '';
    deltaStr = ` (${arrow} ${sign}${revenueDeltaPct}% vs last week)`;
  }
  lines.push(`💰 Revenue: ₹${Math.round(revenue)}${deltaStr}`);
  lines.push(`🧾 Orders: ${orderCount}`);
  if (avgStar != null) lines.push(`⭐ Avg rating: ${avgStar}/5`);
  if (complaintCount > 0) lines.push(`⚠️ Complaints: ${complaintCount}`);
  if (topItems.length) {
    lines.push('', '*Top dishes:*');
    topItems.slice(0, 3).forEach((d) => {
      const rev = d.revenue != null ? ` (₹${Math.round(d.revenue)})` : '';
      lines.push(`  • ${d.name} — ${d.quantity} sold${rev}`);
    });
  }
  if (deadHours.length) {
    lines.push('', `💤 Slow slots: ${deadHours.slice(0, 2).join(', ')}`);
  }
  if (actions.length) {
    lines.push('', '*Action for today:*', `  → ${actions[0]}`);
  }
  lines.push('', '_powered by RestroBomb_');
  return lines.join('\n');
}

/** 5 AM IST: compute each restaurant's operating profile (spot semantics, dwell, channel mix). */
export function startAwarenessProfileCron() {
  cron.schedule('0 5 * * *', async () => {
    try {
      const restaurants = await Restaurant.find({ isSuspended: { $ne: true }, 'plan.isActive': true })
        .select('_id plan').lean();
      for (const r of restaurants) {
        if (!hasPlanFeature(r, 'digest')) continue;
        try {
          await brain.generateProfile({ restaurant_id: r._id.toString() });
        } catch (e) {
          console.error('[cron] profile failed for', r._id?.toString?.(), e?.message);
        }
      }
    } catch (e) {
      console.error('[cron] awareness profile cron error', e?.message);
    }
  }, { timezone: 'Asia/Kolkata' });
}

/** Hourly: reconcile due upsell suggestions across all restaurants (closes the relearning loop). */
export function startUpsellReconcileCron() {
  cron.schedule('0 * * * *', async () => {
    try {
      const res = await brain.reconcileUpsells();
      if (res && res.resolved) console.log('[cron] upsell reconcile resolved', res.resolved);
    } catch (e) {
      console.error('[cron] upsell reconcile failed', e?.message);
    }
  }, { timezone: 'Asia/Kolkata' });
}

/** 6 AM IST: generate yesterday’s pulse; 7 AM IST: WhatsApp owners (digest plan, active). */
export function startDailyPulseCron() {
  cron.schedule(
    '0 6 * * *',
    async () => {
      const ymd = getYesterdayYmdIST();
      try {
        const restaurants = await Restaurant.find({
          isSuspended: { $ne: true },
          'plan.isActive': true,
        })
          .select('_id plan')
          .lean();
        for (const r of restaurants) {
          if (!hasPlanFeature(r, 'digest')) continue;
          try {
            const result = await brain.generatePulse({
              restaurant_id: r._id.toString(),
              pulse_date: ymd,
            });
            if (!result) {
              console.error(`[pulse] generate returned empty for ${r._id}`);
            }
          } catch (e) {
            console.error(`[pulse] generate failed for ${r._id}:`, e.message);
          }
        }
      } catch (e) {
        console.error('[pulse] generate cron error:', e.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );

  cron.schedule(
    '0 7 * * *',
    async () => {
      const ymd = getYesterdayYmdIST();
      try {
        const restaurants = await Restaurant.find({
          isSuspended: { $ne: true },
          'plan.isActive': true,
          'owner.phone': { $exists: true, $ne: '' },
        })
          .select('_id name owner.phone plan')
          .lean();
        for (const r of restaurants) {
          if (!hasPlanFeature(r, 'digest')) continue;
          try {
            const pulse = await brain.pulse(r._id.toString(), ymd);
            if (!pulse || !pulse.order_count) continue;
            const msg = formatPulseWhatsApp(r.name, pulse);
            await deliverPulse(r, msg);
            try {
              await sendAdvisorBrief(r);   // proactive advisor brief on the same rail; skips itself if no items
            } catch (e) {
              console.error('[cron] advisor brief failed for', r._id?.toString?.(), e?.message);
            }
          } catch (e) {
            console.error(`[pulse] whatsapp failed for ${r._id}:`, e.message);
          }
        }
      } catch (e) {
        console.error('[pulse] whatsapp cron error:', e.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );

  console.log('[cron] Daily pulse cron started (6:00 + 7:00 Asia/Kolkata)');
}

/** Hourly at :05 IST: Brain detects dead hour and may create a time-limited offer via internal API. */
export function startDeadHourOfferCron() {
  cron.schedule(
    '5 * * * *',
    async () => {
      try {
        const restaurants = await Restaurant.find({
          isSuspended: { $ne: true },
          'plan.isActive': true,
        })
          .select('_id plan')
          .lean();
        let checked = 0;
        let fired = 0;
        for (const r of restaurants) {
          if (!hasPlanFeature(r, 'deadHourOffers')) continue;
          checked += 1;
          try {
            const result = await brain.checkDeadHour({ restaurant_id: r._id.toString() });
            if (result?.fired) fired += 1;
          } catch (e) {
            console.error(`[dead-hour] check failed for ${r._id}:`, e.message);
          }
        }
        if (fired > 0) {
          console.log(`[cron] Dead hour: fired ${fired} offer(s), checked ${checked} restaurant(s) with feature`);
        }
      } catch (e) {
        console.error('[cron] Dead hour cron error:', e.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Dead hour offer cron started (:05 each hour Asia/Kolkata)');
}

/** Daily 2:00 Asia/Kolkata: refresh customer churn scores in Brain (Supabase). */
export function startChurnScanCron() {
  cron.schedule(
    '0 2 * * *',
    async () => {
      try {
        const restaurants = await Restaurant.find({
          isSuspended: { $ne: true },
          'plan.isActive': true,
        })
          .select('_id plan')
          .lean();
        for (const r of restaurants) {
          if (!hasPlanFeature(r, 'repeatCustomer')) continue;
          try {
            await brain.churnScan({ restaurant_id: r._id.toString() });
          } catch (e) {
            /* non-fatal */
          }
        }
      } catch (e) {
        console.error('[churn] cron error:', e.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );
  console.log('[cron] Churn scan started (02:00 Asia/Kolkata)');
}

function formatPrepWhatsApp(restaurantName, prediction) {
  const lines = [
    `*${restaurantName} — Today's Prep Sheet*`,
    `_${prediction.weekday}, ${prediction.date}_`,
    '',
  ];
  const slots = ['Lunch', 'Dinner'];
  for (const slot of slots) {
    const items = prediction.predictions?.[slot];
    if (!items?.length) continue;
    lines.push(`*${slot}:*`);
    items.slice(0, 5).forEach((i) => {
      lines.push(`  • ${i.name} — ${i.predicted_qty} portions`);
    });
    lines.push('');
  }
  lines.push('_powered by RestroBomb_');
  return lines.join('\n');
}

/** 05:00 Asia/Kolkata: generate today's prep predictions; 08:00: WhatsApp Growth+ owners with prep summary. */
export function startPrepPredictorCron() {
  cron.schedule(
    '0 5 * * *',
    async () => {
      try {
        const restaurants = await Restaurant.find({
          isSuspended: { $ne: true },
          'plan.isActive': true,
        })
          .select('_id plan')
          .lean();
        for (const r of restaurants) {
          if (!hasPlanFeature(r, 'inventory')) continue;
          try {
            await brain.generatePrepPrediction({ restaurant_id: r._id.toString() });
          } catch (e) {
            /* non-fatal */
          }
        }
      } catch (e) {
        console.error('[prep] generate cron error:', e.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );

  cron.schedule(
    '0 8 * * *',
    async () => {
      try {
        const restaurants = await Restaurant.find({
          isSuspended: { $ne: true },
          'plan.isActive': true,
          'owner.phone': { $exists: true, $ne: '' },
        })
          .select('_id name owner.phone plan')
          .lean();
        for (const r of restaurants) {
          if (!hasPlanFeature(r, 'inventory')) continue;
          const tier = r.plan?.tier || 'starter';
          if (!['growth', 'pro', 'enterprise', 'custom'].includes(tier)) continue;
          try {
            const prediction = await brain.getPrepPrediction(r._id.toString());
            if (!prediction?.predictions) continue;
            const hasAny = Object.values(prediction.predictions).some(
              (arr) => Array.isArray(arr) && arr.length
            );
            if (!hasAny) continue;
            const msg = formatPrepWhatsApp(r.name || 'Restaurant', prediction);
            await sendWhatsApp(r.owner.phone, msg);
          } catch (e) {
            /* non-fatal */
          }
        }
      } catch (e) {
        console.error('[prep] whatsapp cron error:', e.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );

  console.log('[cron] Prep predictor cron started (05:00 generate, 08:00 WhatsApp Asia/Kolkata)');
}

/** QSR: WhatsApp owner ~1h before predicted peak in UTC (see peakPrepAlert.service.js). */
export function startPeakHourPrepWhatsAppCron() {
  cron.schedule('10 * * * *', async () => {
    try {
      await runPeakPrepWhatsAppTick();
    } catch (err) {
      console.error('[cron] Peak hour prep WhatsApp error:', err);
    }
  });
  console.log('[cron] Peak hour prep WhatsApp cron started (hourly at :10 UTC server time)');
}

export function startHealthScoreCron() {
  // Run daily at 2 AM IST (20:30 UTC previous day)
  const now = new Date();
  const target = new Date(now);
  target.setUTCHours(20, 30, 0, 0);
  if (target <= now) target.setDate(target.getDate() + 1);
  const delay = target - now;

  setTimeout(() => {
    runHealthScoreCron();
    setInterval(runHealthScoreCron, 24 * 60 * 60 * 1000);
  }, delay);

  console.log(`[cron] Health score scheduled, first run in ${Math.round(delay / 60000)} min`);
}

export function startAlertCron() {
  // Run daily at 6 AM IST (00:30 UTC)
  const now = new Date();
  const target = new Date(now);
  target.setUTCHours(0, 30, 0, 0);
  if (target <= now) target.setDate(target.getDate() + 1);
  const delay = target - now;

  setTimeout(() => {
    runAlertCron().catch((err) => console.error('[AlertCron] Error:', err));
    setInterval(() => {
      runAlertCron().catch((err) => console.error('[AlertCron] Error:', err));
    }, 24 * 60 * 60 * 1000);
  }, delay);

  console.log(`[cron] Alert cron scheduled, first run in ${Math.round(delay / 60000)} min`);
}

export function startOverdueCron() {
  // Daily at 3 AM IST (21:30 UTC)
  cron.schedule('30 21 * * *', async () => {
    try {
      await runOverdueCron();
    } catch (err) {
      console.error('[cron] Overdue detection error:', err);
    }
  });
  console.log('[cron] Overdue detection cron started (daily 3 AM IST)');
}

export function startMrrSnapshotCron() {
  // 1st of each month at 1 AM IST (19:30 UTC on last day of prev month)
  cron.schedule('30 19 1 * *', async () => {
    try {
      await runMrrSnapshotCron();
    } catch (err) {
      console.error('[cron] MRR snapshot error:', err);
    }
  });
  console.log('[cron] MRR snapshot cron started (1st of month, 1 AM IST)');
}

/**
 * End of day for the v2 Daily register (closeMissedRegisters.js). Each draft
 * left open past its outlet's close time — 03:00 local, or businessDayStart +
 * 1h when that is later — is closed automatically: counted rows are applied
 * as corrections through the same routine a person's "Close the day" uses,
 * uncounted rows keep their stock, and a day with nothing counted is marked
 * missed with no stock written. Days an owner reopened are left as drafts.
 * Hourly, not nightly: the close time is local to each outlet, so one fixed
 * UTC run would hit some zones early and others late. Idempotent — every
 * close claims on `status: 'draft'`.
 */
export function startMissedRegisterCron() {
  cron.schedule('15 * * * *', async () => {
    try {
      const { closed, checked, autoClosed, missed, failed } = await closeMissedRegisters({ now: new Date() });
      if (closed > 0 || failed > 0) {
        console.log(`[cron] Registers: auto-closed ${autoClosed}, missed ${missed}, failed ${failed} of ${checked} open draft(s)`);
      }
    } catch (err) {
      console.error('[cron] Missed register sweep error:', err);
    }
  });
  console.log('[cron] Missed register sweep started (hourly at :15)');
}

const REGISTER_REMINDER_TEXT = (name) =>
  `Hi ${name || 'there'}, your daily stock register for today is pending. Log your closing stock to keep inventory accurate.`;

/**
 * Evening nudge for a still-open register. Legacy outlets keep the exact
 * behaviour they always had — plan-gated, `DailyStock` (legacy), UTC-midnight
 * `today` — with cutover outlets carved out of that query so a migration
 * leftover `DailyStock` row can never mute or duplicate the nudge.
 *
 * v2 outlets read their own register instead: gated on `flags.dailyRegisterV2`
 * (not on plan tier — that gate already lives in requireDailyRegisterV2, an
 * outlet without it never gets the flag flipped on), skipped when nothing is
 * due today (`dueIngredients`), and skipped when today's outlet-local register
 * is already submitted (`DailyStockV2` keyed by `parseRegisterDate(ymdInTZ(...))`).
 *
 * Each outlet is wrapped in its own try/catch so one bad lookup (a malformed
 * timezone, a missing register doc) can't take the rest of the fleet's
 * reminders down with it.
 */
export async function sendRegisterReminders(now = new Date(), { send = sendWhatsApp } = {}) {
  const v2Restaurants = await Restaurant.find({ 'flags.inventoryV2': true })
    .select('_id owner.phone owner.name settings.timezone flags.dailyRegisterV2')
    .lean();
  const v2Ids = v2Restaurants.map((r) => r._id);

  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);

  const legacyFilter = {
    'plan.isActive': true,
    'plan.tier': { $in: ['growth', 'pro', 'enterprise', 'custom'] },
    'owner.phone': { $exists: true, $ne: '' },
  };
  if (v2Ids.length) legacyFilter._id = { $nin: v2Ids };

  const restaurants = await Restaurant.find(legacyFilter).select('_id owner.phone owner.name').lean();

  for (const rest of restaurants) {
    try {
      const existing = await DailyStock.findOne({
        restaurantId: rest._id,
        date: today,
        status: 'submitted',
      }).lean();

      if (!existing && rest.owner?.phone) {
        try {
          await send(rest.owner.phone, REGISTER_REMINDER_TEXT(rest.owner.name));
        } catch {
          // WhatsApp not configured or failed — skip silently
        }
      }
    } catch (err) {
      console.error(`[cron] Daily stock reminder (legacy) failed for ${rest._id}:`, err.message);
    }
  }

  for (const rest of v2Restaurants) {
    if (rest.flags?.dailyRegisterV2 !== true || !rest.owner?.phone) continue;
    try {
      const timeZone = rest.settings?.timezone || 'Asia/Kolkata';
      const due = await dueIngredients(rest._id, { now, timeZone });
      if (!due.length) continue;

      const ymd = ymdInTZ(now, timeZone);
      const submitted = await DailyStockV2.exists({
        restaurantId: rest._id,
        date: parseRegisterDate(ymd),
        status: 'submitted',
      });
      if (submitted) continue;

      try {
        await send(rest.owner.phone, REGISTER_REMINDER_TEXT(rest.owner.name));
      } catch {
        // WhatsApp not configured or failed — skip silently
      }
    } catch (err) {
      console.error(`[cron] Daily stock reminder (v2) failed for ${rest._id}:`, err.message);
    }
  }
}

export function startDailyStockReminderCron() {
  // 10:30 PM IST = 17:00 UTC
  cron.schedule('0 17 * * *', () =>
    sendRegisterReminders().catch((e) => console.error('[cron] register reminder', e.message))
  );
  console.log('[cron] Daily stock reminder cron started (10:30 PM IST / 17:00 UTC daily)');
}

export function startCashRegisterReminderCron(io) {
  // Every 15 min: nudge outlets to OPEN the register (open, no drawer) or CLOSE it
  // (drawer left open past closing / day-end). At most one of each per business day.
  cron.schedule('*/15 * * * *', async () => {
    try {
      const sent = await runCashRegisterReminderSweep(io);
      if (sent > 0) console.log(`[cron] Cash-register reminders sent: ${sent}`);
    } catch (err) {
      console.error('[cron] Cash-register reminder error:', err);
    }
  });
  console.log('[cron] Cash-register reminder cron started (every 15 min)');
}

export function startInventoryAlertScanCron() {
  // 8:00 AM IST = 2:30 UTC
  cron.schedule('30 2 * * *', async () => {
    try {
      const restaurants = await Restaurant.find({
        'plan.isActive': true,
        'plan.tier': { $in: ['growth', 'pro', 'enterprise', 'custom'] },
      }).select('_id').lean();

      for (const rest of restaurants) {
        try {
          await brain.scanInventory({ restaurant_id: rest._id.toString() });
        } catch {
          // Brain unavailable — skip silently
        }
      }
      console.log(`[cron] Inventory alert scan complete (${restaurants.length} restaurants)`);
    } catch (err) {
      console.error('[cron] Inventory alert scan error:', err);
    }
  });
  console.log('[cron] Inventory alert scan cron started (8:00 AM IST / 2:30 UTC daily)');
}

/**
 * No-op in the token-in-path model: Dyno pushes orders to us via POST /orders,
 * so there is nothing to poll. Kept as a named export to avoid breaking callers
 * in server.js; simply logs and returns.
 */
export function startAggregatorPollingCron() {
  // Outbound polling removed — Dyno calls our webhook endpoints directly.
  console.log('[cron] Aggregator polling cron: no-op (token-in-path model; Dyno pushes orders)');
}

/**
 * No-op in the token-in-path model: historical backfill happens via
 * POST /webhooks/aggregator/:token/orders/history (DynoOrderHistory snapshot).
 * Replaced by startDynoStalePendingCron for live stuck-order detection.
 */
export function startAggregatorReconcileCron() {
  // Outbound reconcile removed — backfill comes via inbound POST /orders/history.
  console.log('[cron] Aggregator reconcile cron: no-op (token-in-path model)');
}

import AggregatorAlert from '../models/AggregatorAlert.js';
import { emitToBoards } from '../sockets/rooms.js';

/**
 * Every 5 minutes: flag any aggregator order stuck in pending-action state
 * (dynoStatusCode ∈ {1, 3, 5}) for more than 5 minutes. Avoids duplicate
 * alerts via 1-hour de-dup window.
 */
export function startDynoStalePendingCron() {
  setInterval(async () => {
    try {
      const cutoff = new Date(Date.now() - 5 * 60 * 1000);
      const stuck = await Order.find({
        dynoStatusCode: { $in: [1, 3, 5] },
        dynoStatusUpdatedAt: { $lt: cutoff },
      })
        .select('_id restaurantId externalOrderId dynoStatusCode dynoStatusUpdatedAt')
        .lean();

      for (const o of stuck) {
        const recent = await AggregatorAlert.findOne({
          restaurantId: o.restaurantId,
          type: 'sync_failed',
          'payload.orderId': o._id.toString(),
          createdAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) },
        });
        if (recent) continue;
        await AggregatorAlert.create({
          restaurantId: o.restaurantId,
          type: 'sync_failed',
          payload: {
            orderId: o._id.toString(),
            externalOrderId: o.externalOrderId,
            codeStuckAt: o.dynoStatusCode,
            stuckSince: o.dynoStatusUpdatedAt,
          },
        }).catch((err) => console.error('[dyno-cron] stale alert failed:', err.message));
      }
    } catch (err) {
      console.error('[dyno-cron] stale-pending sweep failed:', err.message);
    }
  }, 5 * 60 * 1000);
  console.log('[cron] Dyno stale-pending detector started (every 5 min)');
}

/**
 * Expire manual availability overrides where manualUnavailableUntil has passed.
 * Flips mode back to auto and triggers a per-restaurant recompute so stock-based
 * availability resumes — the v2 engine on a cut-over outlet, legacy everywhere else.
 *
 * Exported (not just scheduled inline) so it can be exercised directly in tests
 * without waiting on node-cron.
 *
 * @param {Date} [now]
 * @returns {Promise<{ count: number }>}
 */
export async function expireManualAvailability(now = new Date()) {
  const expired = await MenuItem.find({
    availabilityMode: 'manual',
    manualUnavailableUntil: { $ne: null, $lte: now },
  })
    .select('_id restaurantId')
    .lean();
  if (!expired.length) return { count: 0 };

  const ids = expired.map((m) => m._id);
  await MenuItem.updateMany(
    { _id: { $in: ids } },
    {
      $set: {
        availabilityMode: 'auto',
        manualUnavailableUntil: null,
        manualToggledBy: null,
        manualToggledAt: null,
      },
    },
  );

  const byRestaurant = new Map();
  for (const m of expired) {
    const rid = String(m.restaurantId);
    if (!byRestaurant.has(rid)) byRestaurant.set(rid, []);
    byRestaurant.get(rid).push(String(m._id));
  }

  for (const [rid, menuItemIds] of byRestaurant.entries()) {
    // Each outlet's recompute is independent of every other's, and the
    // updateMany above already flipped every expired dish — across ALL
    // outlets — to auto before this loop starts. A throw from one outlet
    // (a bad isInventoryV2 lookup, a malformed RecipeV2/Recipe row, a
    // bulkWrite failure inside the recompute) must not stop the rest of the
    // outlets from being re-derived, and it must not be silently swallowed:
    // those dishes are already 'auto' and no longer match the expiry query,
    // so nothing else will ever retry them.
    try {
      // One isInventoryV2 call per outlet, branching which recipe collection +
      // recompute engine re-derives isAvailable. A cut-over outlet's menu
      // belongs to services/v2/recomputeAvailability.js and to nothing else —
      // the legacy Recipe query below would no-op on it anyway (the flag gate
      // inside recomputeAvailability), but must not even run.
      if (await isInventoryV2(rid)) {
        const rules = await RecipeV2.find({ restaurantId: rid, scope: 'item', match: { $in: menuItemIds } })
          .select('lines.ingredientId')
          .lean();
        const ingIds = [
          ...new Set(rules.flatMap((r) => (r.lines || []).map((l) => String(l.ingredientId)))),
        ];
        if (ingIds.length) {
          await recomputeAvailabilityV2(rid, ingIds);
        }
      } else {
        const recipes = await Recipe.find({ restaurantId: rid, menuItemId: { $in: menuItemIds } })
          .select('ingredients.ingredientId')
          .lean();
        const ingIds = [
          ...new Set(recipes.flatMap((r) => (r.ingredients || []).map((i) => String(i.ingredientId)))),
        ];
        if (ingIds.length) {
          await recomputeAvailability(rid, ingIds);
        }
      }
      emitAvailabilityChange(rid, menuItemIds, 'manual-expired');
    } catch (err) {
      console.error(`[cron] Manual availability expiry failed for ${rid}:`, err.message);
    }
  }

  return { count: expired.length };
}

/**
 * Every 5 min: expire manual availability overrides where manualUnavailableUntil has passed.
 */
export function startManualAvailabilityExpiryCron() {
  cron.schedule('*/5 * * * *', async () => {
    try {
      const { count } = await expireManualAvailability(new Date());
      if (count) console.log(`[cron] Manual availability expiry: reset ${count} item(s) to auto`);
    } catch (err) {
      console.error('[cron] Manual availability expiry error:', err);
    }
  });
  console.log('[cron] Manual availability expiry cron started (every 5 min)');
}

/**
 * Nightly 03:00 IST: delete Recipe docs whose menuItemId no longer exists.
 * Keeps availability recompute fast by pruning dangling recipes.
 */
export function startOrphanRecipeCleanupCron() {
  cron.schedule(
    '0 3 * * *',
    async () => {
      try {
        const restaurants = await Restaurant.find({ isSuspended: { $ne: true } }).select('_id').lean();
        let totalDeleted = 0;
        for (const r of restaurants) {
          const recipes = await Recipe.find({ restaurantId: r._id }).select('_id menuItemId').lean();
          if (!recipes.length) continue;
          const menuItemIds = [...new Set(recipes.map((x) => String(x.menuItemId)).filter(Boolean))];
          const alive = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId: r._id })
            .select('_id')
            .lean();
          const aliveSet = new Set(alive.map((m) => String(m._id)));
          const orphanIds = recipes.filter((x) => !aliveSet.has(String(x.menuItemId))).map((x) => x._id);
          if (orphanIds.length) {
            const result = await Recipe.deleteMany({ _id: { $in: orphanIds } });
            totalDeleted += result.deletedCount || 0;
          }
        }
        if (totalDeleted > 0) {
          console.log(`[cron] Orphan recipe cleanup: deleted ${totalDeleted} recipe(s)`);
        }
      } catch (err) {
        console.error('[cron] Orphan recipe cleanup error:', err);
      }
    },
    { timezone: 'Asia/Kolkata' },
  );
  console.log('[cron] Orphan recipe cleanup cron started (03:00 Asia/Kolkata)');
}

/** Weekly: delete revoked + expired sessions older than 7 days */
export function startSessionCleanupCron() {
  // Runs every Sunday 3 AM IST = Saturday 21:30 UTC
  cron.schedule('30 21 * * 6', async () => {
    try {
      const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const result = await Session.deleteMany({
        $or: [
          { isRevoked: true, revokedAt: { $lt: cutoff } },
          { lastActive: { $lt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } },
        ],
      });
      console.log(`[cron] Session cleanup: deleted ${result.deletedCount} old sessions`);
    } catch (err) {
      console.error('[cron] Session cleanup error:', err);
    }
  });
  console.log('[cron] Session cleanup cron started (3:00 AM IST / 21:30 UTC Sunday)');
}


/**
 * Drives Chotu's open questions.
 *
 * Every 30 s rather than on a cron minute, because these are conversations: a
 * chef who answers should not wait up to a minute for the next thing Chotu says,
 * and a re-ask that lands 40 s late reads as Chotu being slow rather than patient.
 *
 * The runner itself is idempotent and bounded — it only touches questions whose
 * nextAskAt has passed — so an overlapping tick cannot double-ask.
 */
export function startVoiceDialogTick() {
  setInterval(async () => {
    try {
      const { getSpine } = await import('./voice/dialog/spine.instance.js');
      const spine = getSpine();
      if (!spine) return; // io not up yet
      await spine.runner.tick();
    } catch (err) {
      console.error('[voice-dialog] tick failed:', err.message);
    }
  }, 30_000).unref?.();
}

// Chotu scheduler: tick every 5 min. The `running` guard keeps a slow tick
// from overlapping the next one; runChotuTick isolates per-store failures.
let chotuSchedulerRunning = false;
export function startChotuSchedulerCron() {
  cron.schedule('*/5 * * * *', async () => {
    if (chotuSchedulerRunning) return;
    chotuSchedulerRunning = true;
    try {
      const { runChotuTick } = await import('./chotu/schedulerRun.js');
      await runChotuTick();
    } catch (err) {
      console.error('[chotu-scheduler] tick failed:', err.message);
    } finally {
      chotuSchedulerRunning = false;
    }
  });
  console.log('[cron] Chotu scheduler started (every 5 min)');
}

export function startChotuGoalProgressCron() {
  cron.schedule('0 2 * * *', async () => {
    try {
      const { default: ChotuGoal } = await import('../models/ChotuGoal.js');
      const { recomputeGoalProgress } = await import('./chotu/goalProgress.service.js');

      const { default: Restaurant } = await import('../models/Restaurant.js');
      const { chotuTier } = await import('./chotu/tier.js');

      const withGoals = await ChotuGoal.distinct('restaurantId', {
        status: 'active',
      });
      // Same gate as the routes: a store switched off keeps its goals but costs no work.
      const stores = await Restaurant.find({ _id: { $in: withGoals } }).select('flags plan settings').lean();
      const restaurantIds = stores.filter((r) => chotuTier(r) === 'full').map((r) => r._id);

      for (const restaurantId of restaurantIds) {
        try {
          const result = await recomputeGoalProgress(String(restaurantId));
          console.log(
            `[chotu-goals] Recomputed restaurant ${restaurantId}: ${result.processed} goals`,
          );
        } catch (err) {
          console.error(
            `[chotu-goals] Failed for restaurant ${restaurantId}:`,
            err.message,
          );
        }
      }
    } catch (err) {
      console.error('[chotu-goals] Nightly progress job failed:', err.message);
    }
  }, { timezone: 'Asia/Kolkata' });

  console.log('[cron] Chotu goal progress scheduled daily at 2 AM IST');
}

/** Support chat: flag tickets unclaimed past SUPPORT_STALE_MINUTES (default 10); close resolved > 7 days. */
export function startSupportChatCron() {
  cron.schedule('* * * * *', async () => {
    try {
      await runSupportChatSweep({
        staleMinutes: Number(process.env.SUPPORT_STALE_MINUTES) || 10,
        alertEmail: isEmailConfigured() ? (process.env.SUPPORT_ALERT_EMAIL || '') : '',
        send: sendEmail,
      });
    } catch (err) {
      console.error('[cron] support chat sweep failed:', err.message);
    }
  });
  console.log('[cron] Support chat sweep started (every minute)');
}
