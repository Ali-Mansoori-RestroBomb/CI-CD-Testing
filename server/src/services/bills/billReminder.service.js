// Utility-bill reminders: 3 days before, on the due day, and every day while
// overdue, from 09:00 outlet-local. Each (occurrence, recipient, slot) is
// claimed in BillReminderLog before anything is sent, so a sweep can run every
// few minutes and still send each reminder at most once.
import Restaurant from '../../models/Restaurant.js';
import UtilityBill from '../../models/UtilityBill.js';
import BillOccurrence from '../../models/BillOccurrence.js';
import BillReminderLog from '../../models/BillReminderLog.js';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import GroupMember from '../../models/GroupMember.js';
import { reminderSlot, localNow, addDaysYmd } from './billSchedule.js';
import { ensureOccurrences } from './billOccurrence.service.js';
import { createNotification, resolveByRef } from '../notification.service.js';
import { sendPushToGroupMember } from '../push.service.js';
import { canAccessGroupPath } from '../../config/groupModules.js';

const DEFAULT_TZ = 'Asia/Kolkata';
const CHAIN_BILLS_PATH = '/group/bills';

/** Test seam, same idea as fcm.service's __setMessaging. null restores the real sender. */
const realDeps = { sendPushToGroupMember };
let deps = { ...realDeps };
export function __setBillReminderDeps(overrides) {
  deps = { ...realDeps, ...(overrides || {}) };
}

/**
 * PURE. Which open occurrences are due a reminder right now.
 * -> [{ occ, slot, type: 'bill_due' | 'bill_overdue' }]
 */
export function planBillReminders({ occurrences = [], todayYmd, hhmm }) {
  const out = [];
  for (const occ of occurrences) {
    if (occ.status !== 'open') continue;
    const slot = reminderSlot(occ.dueDate, todayYmd, hhmm);
    if (!slot) continue;
    out.push({ occ, slot, type: slot.startsWith('overdue:') ? 'bill_overdue' : 'bill_due' });
  }
  return out;
}

const daysBetween = (fromYmd, toYmd) => {
  const ms = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((ms(toYmd) - ms(fromYmd)) / 86400000);
};

/** The title and body for one reminder. Amount null drops the amount, keeps the outlet. */
export function reminderCopy({ slot, name, amount, outlet, dueDate, todayYmd }) {
  const money = amount == null ? '' : `₹${Number(amount).toLocaleString('en-IN')}, `;
  if (slot === 'before_3d') return { title: 'Bill reminder', body: `${name} due in 3 days — ${money}${outlet}` };
  if (slot === 'due_day') return { title: 'Bill reminder', body: `${name} is due today — ${money}${outlet}` };
  const n = daysBetween(dueDate, todayYmd);
  return { title: 'Bill overdue', body: `${name} is overdue by ${n} ${n === 1 ? 'day' : 'days'} — ${outlet}` };
}

/** Insert-first de-dup: true only for the caller whose insert won the unique index. */
async function claim(occurrenceId, recipientKey, slot) {
  try {
    await BillReminderLog.create({ occurrenceId, recipientKey, slot });
    return true;
  } catch (err) {
    if (err.code === 11000) return false;
    throw err;
  }
}

/** Active chain members of the outlet's group(s) who can see chain bills. */
async function chainRecipients(restaurantId) {
  const groups = await RestaurantGroup.find(
    { 'branches.restaurantId': restaurantId, isActive: { $ne: false } }, '_id'
  ).lean();
  if (!groups.length) return [];
  const members = await GroupMember.find(
    { groupId: { $in: groups.map((g) => g._id) }, isActive: true }, '_id isOwner permissions'
  ).lean();
  return members.filter((m) => m.isOwner || canAccessGroupPath(m.permissions, CHAIN_BILLS_PATH, 'GET'));
}

/** One outlet's pass. Returns the number of reminders sent (outlet + chain). */
async function runOutlet(restaurant, now, io) {
  const restaurantId = restaurant._id;
  const { ymd, hhmm } = localNow(restaurant.settings?.timezone || DEFAULT_TZ, now);
  if (hhmm < '09:00') return 0; // nothing can be due yet; skip the writes too
  await ensureOccurrences(restaurantId, ymd);

  // Nothing further out than three days can have a slot today.
  const candidates = await BillOccurrence.find({ restaurantId, status: 'open', dueDate: { $lte: addDaysYmd(ymd, 3) } }).lean();
  if (!candidates.length) return 0;

  // An archived bill never nags — even if an occurrence of it is still open
  // (a void-reopen after archive, or one inserted while it was archived).
  const bills = await UtilityBill.find(
    { _id: { $in: [...new Set(candidates.map((o) => String(o.billId)))] }, archived: { $ne: true } }, 'name'
  ).lean();
  const nameOf = new Map(bills.map((b) => [String(b._id), b.name]));
  const occurrences = candidates.filter((o) => nameOf.has(String(o.billId)));
  const plan = planBillReminders({ occurrences, todayYmd: ymd, hhmm });
  if (!plan.length) return 0;
  const members = await chainRecipients(restaurantId);

  let sent = 0;
  for (const { occ, slot, type } of plan) {
    const { title, body } = reminderCopy({
      slot, name: nameOf.get(String(occ.billId)) || 'Bill', amount: occ.amount,
      outlet: restaurant.name, dueDate: occ.dueDate, todayYmd: ymd,
    });

    if (await claim(occ._id, 'outlet', slot)) {
      try {
        // Yesterday's reminder is stale once today's goes out.
        await resolveByRef(io, { restaurantId, type: 'bill_due', refId: occ._id });
        await resolveByRef(io, { restaurantId, type: 'bill_overdue', refId: occ._id });
        await createNotification(io, {
          restaurantId, type, refId: occ._id, refType: 'bill', title, body,
          deepLink: `/bills?period=${occ.periodKey}`,
          severity: type === 'bill_overdue' ? 'high' : 'warning',
        });
        sent += 1;
      } catch (err) { // already claimed: at-most-once beats retry-spam
        console.error('[bills-reminder] outlet send failed', String(occ._id), slot, err.message);
      }
    }

    for (const m of members) {
      if (!(await claim(occ._id, `member:${m._id}`, slot))) continue;
      try {
        await deps.sendPushToGroupMember(m._id, { title, body, url: CHAIN_BILLS_PATH, tag: `bill-${occ._id}` });
        sent += 1;
      } catch (err) {
        console.error('[bills-reminder] chain send failed', String(m._id), String(occ._id), slot, err.message);
      }
    }
  }
  return sent;
}

/** Every outlet with utility bills switched on. One outlet failing never stops the rest. */
export async function runBillReminders(now = new Date(), io = null) {
  const stores = await Restaurant.find({ 'flags.utilityBills': true }, '_id name settings.timezone').lean();
  let sent = 0;
  for (const s of stores) {
    try {
      sent += await runOutlet(s, now, io);
    } catch (err) {
      console.error('[bills-reminder] store failed', String(s._id), err.message);
    }
  }
  return { stores: stores.length, sent };
}
