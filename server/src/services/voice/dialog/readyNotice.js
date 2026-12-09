import Restaurant from '../../../models/Restaurant.js';
import StaffVoiceSession from '../../../models/StaffVoiceSession.js';
import Staff from '../../../models/Staff.js';
import { spokenOrderLabel } from './onOrderPunched.js';
import { renderLine } from '../lines.js';
import { hasPlanFeature } from '../../../config/plans.js';
import { getIO } from '../../../sockets/io.js';
import { restaurantRoom } from '../../../sockets/rooms.js';

/** Web event: one order is ready — the app-wide Chotu picks the captain from it. */
export const READY_NOTICE_EVENT = 'chotu:order_ready';

/**
 * Pure: is Chotu on for this store? The same rule as every voice route
 * (voiceSpine.middleware.js) and the client's voiceAgentOn: flags.posVoiceSpine
 * is the master switch and the posVoice plan feature the commercial gate.
 * Reading only the flag (as before #265) told a store that had lost the plan
 * feature, and agreeing with the routes keeps one answer to "is Chotu on".
 */
export function chotuOnForReady(restaurant) {
  return restaurant?.flags?.posVoiceSpine === true && hasPlanFeature(restaurant, 'posVoice');
}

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
 *
 * `io` and `spine` are injectable for tests; production resolves both lazily.
 */
export async function announceReady(order, { readyBy = null, io = null, spine = null } = {}) {
  try {
    if (!order?._id || !order.restaurantId) return;
    const restaurantId = String(order.restaurantId);
    const r = await Restaurant.findById(restaurantId)
      .select('flags.posVoiceSpine plan settings.smartFeatures').lean();
    if (!chotuOnForReady(r)) return;

    const whisper = readyNoticeWhisper(null, order);
    const punchedBy = order.punchedBy ? String(order.punchedBy) : null;

    // The web app (#265). A captain running Chotu in the dashboard has no voice
    // session, so the whisper below never reached them. Every staff screen that
    // may see orders gets the notice; the client decides whether it is for the
    // person looking at it (readyNoticeForViewer, client side) by the same rule
    // as readyNoticeTargets: the captain who punched it, else the floor, never
    // whoever marked it ready.
    const sock = io || getIO();
    if (sock) {
      sock.to(restaurantRoom(restaurantId)).emit(READY_NOTICE_EVENT, {
        orderId: String(order._id),
        orderNumber: order.orderNumber || null,
        label: whisper.params.label,
        items: whisper.params.items,
        text: renderLine('order_ready', whisper.params).text,
        punchedBy,
        readyBy: readyBy ? String(readyBy) : null,
      });
    }

    // Chotu phones: a whisper into the earpiece of whoever should carry it.
    const sessions = await StaffVoiceSession.find({ restaurantId, disconnectedAt: null }).select('staffId').lean();
    if (!sessions.length) return;
    const ids = [...new Set(sessions.map((s) => String(s.staffId)))];
    const staff = await Staff.find({ _id: { $in: ids.filter((id) => id !== restaurantId) } }).select('role').lean();
    const roleOf = new Map(staff.map((s) => [String(s._id), s.role]));
    // The owner has no Staff record; their id IS the restaurant's.
    const live = ids.map((id) => ({ staffId: id, role: id === restaurantId ? 'owner' : roleOf.get(id) || 'unknown' }));

    const targets = readyNoticeTargets({ punchedBy, readyBy, live });
    if (!targets.length) return;

    let s = spine;
    if (!s) {
      const { getSpine } = await import('./spine.instance.js');
      s = getSpine();
    }
    if (!s) return;
    for (const staffId of targets) {
      await s.whisperer.whisper(readyNoticeWhisper(staffId, order));
    }
  } catch (err) {
    console.error('[voice] ready notice failed:', err.message);
  }
}
