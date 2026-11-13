import mongoose from 'mongoose';
import LedgerLock from '../models/LedgerLock.js';
import SupplierInvoice from '../models/v2/SupplierInvoice.js';
import SupplierItem from '../models/v2/SupplierItem.js';
import VoiceDraft from '../models/VoiceDraft.js';
import VoiceTurn from '../models/VoiceTurn.js';
import TtsClip from '../models/TtsClip.js';
import ChefQueueEntry from '../models/ChefQueueEntry.js';
import ChotuNote from '../models/ChotuNote.js';
import ChotuDay from '../models/ChotuDay.js';
import ChotuPrefs from '../models/ChotuPrefs.js';
import ChotuGoal from '../models/ChotuGoal.js';
import ChotuSlotRun from '../models/ChotuSlotRun.js';
import { ensureVoiceIndexes } from '../services/voice/draft/ensureVoiceIndexes.js';
import { ensureChotuIndexes } from '../services/chotu/ensureChotuIndexes.js';
import OpsReminderLog from '../models/OpsReminderLog.js';
import StaffAdjustment from '../models/StaffAdjustment.js';
import AdvanceRequest from '../models/AdvanceRequest.js';
import StaffDeviceToken from '../models/StaffDeviceToken.js';
import BillOccurrence from '../models/BillOccurrence.js';
import BillReminderLog from '../models/BillReminderLog.js';
import GroupMemberPushSubscription from '../models/GroupMemberPushSubscription.js';

/** New staff-app models whose correctness rests on a unique index: the reminder
 *  de-dup (OpsReminderLog), one pending advance per person (AdvanceRequest) and
 *  one row per push token (StaffDeviceToken). All three collections are new in
 *  this branch, so createIndexes() cannot meet old duplicate rows. LeaveRequest
 *  has no unique index, so it is not here. StaffAdjustment is NOT here: its
 *  createIndexes() would also build the older opsCaseId and payroll unique
 *  indexes, which could crash-loop boot on pre-existing duplicates. */
export const STAFF_APP_INDEXED_MODELS = [OpsReminderLog, AdvanceRequest, StaffDeviceToken];

/** The one unique index StaffAdjustment gains in this branch: one adjustment per
 *  advance request, what makes a retried approval idempotent. Same spec as the
 *  schema's own declaration (default name advanceRequestId_1). */
export const buildStaffAdjustmentAdvanceIndex = () => StaffAdjustment.collection.createIndex(
  { advanceRequestId: 1 },
  { unique: true, partialFilterExpression: { advanceRequestId: { $type: 'objectId' } }, name: 'advanceRequestId_1' }
);

/** Idempotent; throws on failure (connectDB treats that as fatal). */
export const buildStaffAppIndexes = () => Promise.all([
  ...STAFF_APP_INDEXED_MODELS.map((m) => m.createIndexes()),
  buildStaffAdjustmentAdvanceIndex(),
]);

/** Utility-bills models; both rest on unique indexes (occurrence generation and
 *  reminder de-dup are idempotent only because of them). New collections, so no
 *  old duplicates to trip over. */
export const UTILITY_BILL_INDEXED_MODELS = [BillOccurrence, BillReminderLog, GroupMemberPushSubscription];

/** Idempotent; throws on failure (the caller logs and carries on). */
export const buildUtilityBillIndexes = () => Promise.all(UTILITY_BILL_INDEXED_MODELS.map((m) => m.createIndexes()));

/** Driver compression options from MONGODB_COMPRESSORS (default: zlib). */
export function mongoCompressionOptions(raw) {
  const value = (raw ?? 'zlib').trim().toLowerCase();
  if (!value || value === 'none') return {};
  const compressors = value.split(',').map((c) => c.trim()).filter((c) => ['zstd', 'snappy', 'zlib'].includes(c));
  return compressors.length ? { compressors } : {};
}

const connectDB = async () => {
  // Dev safety: opt in with USE_DEV_DB=1 to connect to MONGODB_URI_DEV (e.g. the
  // isolated restrobomb_test DB) instead of production. Production (no flag) is
  // unaffected. This prevents `npm run dev` from ever writing to the live DB.
  const useDev = process.env.USE_DEV_DB === '1';
  if (useDev && !process.env.MONGODB_URI_DEV) {
    console.error('USE_DEV_DB=1 but MONGODB_URI_DEV is not set — refusing to fall back to prod.');
    process.exit(1);
  }
  const uri = useDev ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
  try {
    const conn = await mongoose.connect(uri, {
      // Belt-and-suspenders: the Atlas connection string already carries
      // retryWrites=true&w=majority, but that only helps if it survives someone
      // hand-editing the URI later. Both let the driver silently retry a write/read
      // that hits a "not writable primary" error — exactly what a rolling index
      // build's brief end-of-build primary stepdown, or a normal Atlas election,
      // produces for a few seconds. Without this, that window surfaces as a request
      // error instead of the driver quietly retrying once against the new primary.
      retryWrites: true,
      retryReads: true,
      // Long enough to ride out a normal few-second primary election/stepdown
      // without every in-flight request failing; short enough that a genuinely
      // dead cluster still surfaces as an error instead of Express hanging forever.
      serverSelectionTimeoutMS: 15000,
      // Wire compression. The API runs outside AWS, so every byte Atlas sends it
      // is billed as internet data transfer — and the dashboards poll order lists
      // all day. zlib is built into the driver (zstd/snappy need native packages
      // we don't ship). MONGODB_COMPRESSORS=none switches it off;
      // MONGODB_COMPRESSORS=zstd,zlib once @mongodb-js/zstd is installed.
      ...mongoCompressionOptions(process.env.MONGODB_COMPRESSORS),
    });
    const { host, port, name } = conn.connection;
    // What the server actually agreed to (empty = uncompressed) — the line to
    // grep for in the PM2 log to confirm compression is live.
    let wireCompression = 'none';
    try {
      const hello = await conn.connection.db.admin().command({ hello: 1 });
      if (Array.isArray(hello?.compression) && hello.compression.length) wireCompression = hello.compression.join(',');
    } catch { /* informational only */ }
    console.log(`MongoDB connected: host=${host} port=${port} name=${name} compression=${wireCompression}${useDev ? '  [DEV DB — USE_DEV_DB=1]' : ''}`);

    // Assert the pay-ledger lease's unique index on `key` — the entire basis of
    // the concurrency guarantee in ledgerLock.service.js. If it is absent,
    // `acquireOnce` upsert never sees a duplicate-key error; every caller
    // believes it holds the lease; concurrent approvals of one person's
    // repayments interleave silently; pay is over-recovered. No error surfaces
    // anywhere, just wrong money.
    //
    // Use `createIndexes()` not `init()`: the latter honours the `autoIndex`
    // connection option and skips the build silently if `autoIndex: false`
    // (this file does not set it; a deployment could). The lease guard must
    // survive an autoIndex-off deployment or else not start.
    //
    // Idempotent, and deliberately fatal.
    try {
      await LedgerLock.createIndexes();
    } catch (err) {
      console.error('Pay-ledger lock index could not be built — refusing to start:', err.message);
      process.exit(1);
    }

    // The duplicate-bill guard (partial unique index on SupplierInvoice) and the
    // SupplierItem upsert both depend on unique indexes. Build them explicitly
    // rather than relying on background autoIndex. Idempotent, deliberately fatal.
    try {
      await Promise.all([SupplierInvoice.createIndexes(), SupplierItem.createIndexes()]);
    } catch (err) {
      console.error('Supplier bill indexes could not be built — refusing to start:', err.message);
      process.exit(1);
    }

    // Chotu's server-side order draft (F3, #172). VoiceTurn's unique turn id is
    // how a retried turn is recognised and replayed instead of applied twice —
    // without it a doubled "punch kar do" is two orders — and VoiceDraft's
    // partial unique index is what keeps one active draft per device. Neither
    // fails loudly when missing; the code keeps running and writes the wrong
    // thing. Same hardening as above: build explicitly, idempotent, fatal.
    try {
      await ensureVoiceIndexes({ VoiceTurn, VoiceDraft });
    } catch (err) {
      console.error('Chotu voice-draft indexes could not be built — refusing to start:', err.message);
      process.exit(1);
    }

    // Chotu's notes, day scores and per-person prefs (B1.1). Each rests on a
    // unique index: ChotuPrefs' is what keeps one prefs row per person — without
    // it a manager's "stop" can sit on a row the WhatsApp sender never reads —
    // ChotuNote's is the dedupe, ChotuDay's keeps one day doc per day, and the scheduler's ChotuSlotRun ledger is what lets a slot fire once. None fails
    // loudly when missing. Same hardening as above: explicit, idempotent, fatal.
    try {
      await ensureChotuIndexes({ ChotuNote, ChotuDay, ChotuPrefs, ChotuGoal, ChotuSlotRun });
    } catch (err) {
      console.error('Chotu note/day/prefs indexes could not be built — refusing to start:', err.message);
      process.exit(1);
    }

    // Chotu's persisted TTS cache (F5, #173): the unique clip key and the 90-day
    // TTL that ages out clips no menu says any more. Built explicitly for the same
    // autoIndex reason, but NOT fatal: the cache is never load-bearing, so a
    // missing index costs storage, never a wrong word in an earpiece.
    await TtsClip.createIndexes().catch((err) =>
      console.warn('Chotu TTS cache indexes could not be built (cache still works):', err.message));

    // Chotu's per-chef queue (K1, #174): the one-in-progress-per-chef partial
    // unique index is what makes two racing closes safe. Built explicitly for the
    // autoIndex reason above. Not fatal: the queue ships dark and nothing on the
    // launch path reads it.
    await ChefQueueEntry.createIndexes().catch((err) =>
      console.warn('Chotu chef-queue indexes could not be built (queue writes may race):', err.message));
    // The staff app's de-dup and idempotency guards are unique indexes too
    // (STAFF_APP_INDEXED_MODELS + StaffAdjustment.advanceRequestId). This file
    // does not set autoIndex, so mongoose's default (on) would build them in the
    // background after boot; building them here makes that a startup guarantee
    // (reminders sent twice, an advance approved into two adjustments otherwise).
    // Only the NEW indexes are forced: StaffAdjustment's older unique indexes are
    // left to autoIndex so pre-existing duplicate rows cannot block boot.
    // Idempotent, deliberately fatal.
    try {
      await buildStaffAppIndexes();
    } catch (err) {
      console.error('Staff app indexes could not be built — refusing to start:', err.message);
      process.exit(1);
    }

    // Utility-bill indexes: non-fatal. The feature is flag-off by default, so a
    // failed build must not keep every other outlet from booting; autoIndex still
    // retries in the background.
    try {
      await buildUtilityBillIndexes();
    } catch (err) {
      console.error('Utility bill indexes could not be built (continuing):', err.message);
    }
  } catch (err) {
    console.error('MongoDB connection error:', err.message);
    process.exit(1);
  }
};

// The driver already retries and reconnects on its own in the background — these
// handlers are observability only. Deliberately NOT exiting/restarting on
// 'disconnected': this process runs as a single PM2 instance (fork mode, no
// redundant worker to absorb traffic), so killing it on every transient blip
// would turn a self-healing few-second reconnect into a real outage until PM2
// notices and restarts it. If 'disconnected' fires without a matching
// 'connected'/'reconnected' within a reasonable window, that's the signal to
// manually `pm2 restart` rather than something this process should do to itself.
mongoose.connection.on('disconnected', () => {
  console.log('MongoDB disconnected');
});

mongoose.connection.on('reconnected', () => {
  console.log('MongoDB reconnected');
});

mongoose.connection.on('error', (err) => {
  console.error('MongoDB error:', err);
});

export default connectDB;
