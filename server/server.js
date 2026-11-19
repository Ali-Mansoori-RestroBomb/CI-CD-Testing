import './src/observability/instrument.js';
import path from 'path';
import { fileURLToPath } from 'url';
import cluster from 'cluster';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env') });

import http from 'http';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import connectDB from './src/config/db.js';
import { bootWhatsapp } from './src/services/whatsapp/boot.js';
import { sessionManager } from './src/services/whatsapp/sessionManager.js';
import { startChotuInbound } from './src/services/chotu/inboundListener.js';
import { assertDarkWeekSane } from './src/services/chotu/darkWeek.js';
import app from './src/app.js';
import { attachOrderSocket } from './src/sockets/order.socket.js';
import { attachSupportSocket } from './src/sockets/support.socket.js';
import { attachFinderSocket } from './src/sockets/finder.socket.js';
import { setIO } from './src/sockets/io.js';
import { setPrinterIo } from './src/services/printer.service.js';
import {
  startComplaintEscalationCron,
  startWhatsAppReviewNudgeCron,
  startDigestCron,
  startMarketingWeeklyReportCron,
  startMarketingWinbackCron,
  startMoodPresetsCron,
  startPaymentTimeoutCron,
  startTableSessionIdleCron,
  startTokenRolloverCron,
  startAttendanceLockCron,
  startDrawerAutoCloseCron,
  startOpsCloseDayCron,
  startOpsReminderCron,
  startBillReminderCron,
  startSelfiePurgeCron,
  startMenuExtractionSweepCron,
  startMenuExtractionPurgeCron,
  startBillExtractionSweepCron,
  startWaveFireInterval,
  startDelayNotificationCron,
  startCooccurrenceCron,
  startStockResetCron,
  startFrequentItemsCron,
  startPeakHourPrepWhatsAppCron,
  startDailyPulseCron,
  startAwarenessProfileCron,
  startDeadHourOfferCron,
  startChurnScanCron,
  startPrepPredictorCron,
  startHealthScoreCron,
  startAlertCron,
  startOverdueCron,
  startMrrSnapshotCron,
  startDailyStockReminderCron,
  startCashRegisterReminderCron,
  startInventoryAlertScanCron,
  startSessionCleanupCron,
  startAggregatorPollingCron,
  startAggregatorReconcileCron,
  startDynoStalePendingCron,
  startManualAvailabilityExpiryCron,
  startOrphanRecipeCleanupCron,
  startMissedRegisterCron,
  startSupportChatCron,
  startUpsellReconcileCron,
  startVoiceDialogTick,
  startChotuSchedulerCron,
  startChotuGoalProgressCron,
} from './src/services/cron.service.js';
import { attachRedirectInvalidation } from './src/services/printRedirect.service.js';
import { startNotificationCron } from './src/services/notificationCron.service.js';

const PORT = process.env.PORT || 5000;
const ALLOWED_PORTS = [5173, 5174, 5175, 5176, 5177, 5178, 5179, 5180];
const socketOrigins = [
  process.env.CLIENT_URL,
  process.env.PWA_URL,
  ...ALLOWED_PORTS.map((p) => `http://localhost:${p}`),
  ...ALLOWED_PORTS.map((p) => `http://127.0.0.1:${p}`),
].filter(Boolean);

/** If set (e.g. restrobomb.com), allow any subdomain for PWA: restaurantname.restrobomb.com */
const pwaDomain = process.env.PWA_DOMAIN ? process.env.PWA_DOMAIN.trim().toLowerCase() : null;

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (socketOrigins.includes(origin)) return callback(null, true);
      if (pwaDomain) {
        try {
          const host = new URL(origin).hostname.toLowerCase();
          if (host === pwaDomain || host.endsWith('.' + pwaDomain)) return callback(null, true);
        } catch (_) {}
      }
      callback(null, false);
    },
    // The /admin namespace authenticates by the rb_auth cookie (useAdminSocket sets
    // withCredentials); without this the browser drops the cross-origin handshake.
    credentials: true,
  },
});
app.set('io', io);

async function setupRedisAdapter() {
  if (!cluster.isWorker) return;
  const { createClient } = await import('redis');
  const { createAdapter } = await import('@socket.io/redis-adapter');
  const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
  const pubClient = createClient({ url: redisUrl });
  const subClient = pubClient.duplicate();
  await Promise.all([pubClient.connect(), subClient.connect()]);
  io.adapter(createAdapter(pubClient, subClient));
}

await setupRedisAdapter();
setIO(io);
attachOrderSocket(io);
attachSupportSocket(io);
attachFinderSocket(io, { groupColl: () => mongoose.connection.db.collection('finder_groups') });
setPrinterIo(io);
// Failed-print reroutes: every process drops its cached redirects when any
// process changes them (cluster mode; a no-op on the in-memory adapter).
attachRedirectInvalidation(io);

connectDB().then(() => {
  // Dev opt-out: a local server sharing prod Mongo must NOT run crons (they would
  // double-fire against prod — duplicate WhatsApp/AI/push jobs). Set DISABLE_CRONS=true.
  // Accept both DISABLE_CRONS=true and =1 — the npm dev script sets 1, and the old
  // 'true'-only check silently ran every cron in dev for months.
  const cronsDisabled = ['true', '1'].includes(String(process.env.DISABLE_CRONS || '').toLowerCase());
  // IS_CRON_WORKER, not cluster.worker.id === 1 — see cluster.js for why the
  // id itself is unsafe to gate on across a crash-respawn.
  const runCrons = (!cluster.isWorker || process.env.IS_CRON_WORKER === '1') && !cronsDisabled;
  if (runCrons) {
    startChotuGoalProgressCron();
    startComplaintEscalationCron();
    startWhatsAppReviewNudgeCron();
    startDigestCron();
    startMarketingWeeklyReportCron();
    startMarketingWinbackCron();
    startMoodPresetsCron();
    startPaymentTimeoutCron();
    startTableSessionIdleCron(io);
    startTokenRolloverCron(io);
    startWaveFireInterval(io);
    startDelayNotificationCron();
    startCooccurrenceCron();
    startStockResetCron();
    startFrequentItemsCron();
    startPeakHourPrepWhatsAppCron();
    startDailyPulseCron();
    startAwarenessProfileCron();
    startUpsellReconcileCron();
    startDeadHourOfferCron();
    startChurnScanCron();
    startPrepPredictorCron();
    startHealthScoreCron();
    startAlertCron();
    startOverdueCron();
    startMrrSnapshotCron();
    startDailyStockReminderCron();
    startMissedRegisterCron();
    startCashRegisterReminderCron(io);
    startInventoryAlertScanCron();
    startSessionCleanupCron();
    startAggregatorPollingCron();
    startAggregatorReconcileCron();
    startDynoStalePendingCron();
    startManualAvailabilityExpiryCron();
    startOrphanRecipeCleanupCron();
    startAttendanceLockCron();
    startDrawerAutoCloseCron();
    startOpsCloseDayCron();
    startOpsReminderCron();
    startBillReminderCron(io);
    startSelfiePurgeCron();
    startMenuExtractionSweepCron();
    startMenuExtractionPurgeCron();
    startBillExtractionSweepCron();
    startNotificationCron(io);
    startSupportChatCron();
    // Reconnect previously-linked WhatsApp numbers (staggered, non-blocking). Only the
    // primary worker owns the in-process Baileys sessions — same gating as the crons.
    // Dev opt-out: a local server sharing prod Mongo must NOT reconnect WhatsApp
    // (it would open a 2nd socket for the same number → the "conflict/replaced" loop).
    if (process.env.WHATSAPP_DISABLE_BOOT === 'true') {
      console.log('[whatsapp] boot reconnect disabled (WHATSAPP_DISABLE_BOOT=true)');
    } else {
      bootWhatsapp().catch((e) => console.error('[whatsapp] boot reconnect failed:', e.message));
    }
    // Chotu's inbound ear (B5.1, #210). Same worker, because it listens to the
    // sessions this one owns. It writes nothing for a store without
    // `flags.chotuNotes`, so subscribing everywhere costs nothing.
    startChotuInbound();
    console.log('[chotu] inbound listener attached');
    // B11 (#229): a typo'd CHOTU_DARK_WEEK_TO fails OPEN — every message would
    // go to its real recipient with no symptom until somebody's owner gets a
    // WhatsApp. Refuse the start instead.
    const darkWeekTo = assertDarkWeekSane();
    if (darkWeekTo) console.log(`[chotu] DARK WEEK: every Chotu message goes to ${darkWeekTo}`);
  }
  // Chotu's ask/re-ask tick. It follows the cron gate EXCEPT against the dev
  // database: DISABLE_CRONS exists to stop a laptop double-firing against prod,
  // and without the tick a local phone test creates questions nobody ever hears.
  const isPrimary = !cluster.isWorker || cluster.worker.id === 1;
  if (runCrons || (isPrimary && process.env.USE_DEV_DB === '1')) startVoiceDialogTick();
  if (runCrons) startChotuSchedulerCron();
  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
});

// On shutdown, release WhatsApp connection leases so a redeploy takes over the
// sessions immediately instead of waiting out the lease TTL. Best-effort with a
// hard-exit fallback so we never hang the process.
let shuttingDown = false;
function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  setTimeout(() => process.exit(0), 3000).unref?.();
  sessionManager.releaseAllLeases()
    .catch(() => {})
    .finally(() => process.exit(0));
}
process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.once('SIGINT', () => gracefulShutdown('SIGINT'));
