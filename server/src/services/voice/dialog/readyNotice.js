import Restaurant from '../../../models/Restaurant.js';
import StaffVoiceSession from '../../../models/StaffVoiceSession.js';
import Staff from '../../../models/Staff.js';
import { spokenOrderLabel } from './onOrderPunched.js';

/** Who serves the food. The kitchen made it; telling them it is ready is noise. */
const FLOOR_ROLES = new Set(['owner', 'manager', 'supervisor', 'captain', 'cashier']);

/**
 * Pure: who should hear "Table 4 ka … ready hai".
 *
 * The person who punched the order carries it to the table, so they alone are
 * told when they are on Chotu. Otherwise (a customer's own PWA order, or the
 * captain is off shift) every floor person on Chotu is told. Never the person
 * who just said it was ready — a solo owner saying "ho gaya" does not need
 * Chotu repeating it back.
 *
 * @param {{ punchedBy?: string|null, readyBy?: string|null, live: {staffId: string, role: string}[] }} p
 */
export function readyNoticeTargets({ punchedBy = null, readyBy = null, live }) {
  const others = live.filter((p) => p.staffId !== String(readyBy));
  if (punchedBy && others.some((p) => p.staffId === String(punchedBy))) return [String(punchedBy)];
  return [...new Set(others.filter((p) => FLOOR_ROLES.has(p.role)).map((p) => p.staffId))];
}

/** Pure: the dishes on an order, merged by name, as the ready notice reads them. */
export function readyItems(order) {
  const out = [];
  for (const line of order?.items || []) {
    const name = line.name || 'item';
    const qty = Number(line.quantity) > 0 ? Number(line.quantity) : 1;
    const same = out.find((x) => x.name === name);
    if (same) same.qty += qty; else out.push({ name, qty });
  }
  return out;
}

/**
 * Pure: the whisper that tells one person an order is ready.
 *
 * Urgent, per the S0 spec. A routine whisper defers while the person is
 * speaking, so "Table 4 ready" would queue behind chatter while the food
 * goes cold at the pass. Urgent lines interrupt.
 */
export function readyNoticeWhisper(staffId, order) {
  return {
    staffId,
    lineId: 'order_ready',
    params: { label: spokenOrderLabel(order), items: readyItems(order) },
    priority: 'urgent',
  };
}

/**
 * Tell the floor an order is ready. Fire-and-forget from every place an order
 * becomes ready (voice "ho gaya", a KDS tap, the cafe board, the course cron);
 * a notice that cannot be sent must never fail the status change itself.
 */
export async function announceReady(order, { readyBy = null } = {}) {
  try {
    if (!order?._id || !order.restaurantId) return;
    const restaurantId = String(order.restaurantId);
    const r = await Restaurant.findById(restaurantId).select('flags.posVoiceSpine').lean();
    if (!r?.flags?.posVoiceSpine) return;

    const sessions = await StaffVoiceSession.find({ restaurantId, disconnectedAt: null }).select('staffId').lean();
    if (!sessions.length) return;
    const ids = [...new Set(sessions.map((s) => String(s.staffId)))];
    const staff = await Staff.find({ _id: { $in: ids.filter((id) => id !== restaurantId) } }).select('role').lean();
    const roleOf = new Map(staff.map((s) => [String(s._id), s.role]));
    // The owner has no Staff record; their id IS the restaurant's.
    const live = ids.map((id) => ({ staffId: id, role: id === restaurantId ? 'owner' : roleOf.get(id) || 'unknown' }));

    const targets = readyNoticeTargets({ punchedBy: order.punchedBy ? String(order.punchedBy) : null, readyBy, live });
    if (!targets.length) return;

    const { getSpine } = await import('./spine.instance.js');
    const spine = getSpine();
    if (!spine) return;
    for (const staffId of targets) {
      await spine.whisperer.whisper(readyNoticeWhisper(staffId, order));
    }
  } catch (err) {
    console.error('[voice] ready notice failed:', err.message);
  }
}
