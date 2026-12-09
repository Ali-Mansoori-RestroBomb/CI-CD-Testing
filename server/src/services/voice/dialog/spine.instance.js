import { emitToBoards } from '../../../sockets/rooms.js';
import Order from '../../../models/Order.js';
import Restaurant from '../../../models/Restaurant.js';
import StaffVoiceSession from '../../../models/StaffVoiceSession.js';
import OpenQuestion from '../../../models/OpenQuestion.js';
import { getIO } from '../../../sockets/io.js';
import { synthesizeCached } from '../tts.instance.js';
import { createWhisperService } from '../whisper.service.js';
import { createDialogRunner } from './dialogRunner.js';
import { createDialogStore } from './dialogStore.js';
import { createKitchenConsumer } from '../../kitchen/kitchenConsumer.js';
import { effectiveStatus } from '../commandGrammar.js';
import { predictRemainingSecForItem } from './remaining.js';

/**
 * The composition root for Chotu's voice spine.
 *
 * Every piece below was built and unit-tested in isolation — the machine, the
 * runner, the whisper service, the kitchen consumer. This is the one place they
 * are actually wired to sockets, Mongo and the clock. Without it they are just
 * a library nobody calls.
 *
 * Built lazily and once: the socket server does not exist at import time, and a
 * second runner would double every whisper.
 */
let spine = null;

export function getSpine() {
  if (spine) return spine;

  const io = getIO();
  if (!io) return null; // pre-boot; the tick retries next interval

  const whisperer = createWhisperService({ io, synthesize: synthesizeCached });
  const store = createDialogStore(OpenQuestion);

  const runner = createDialogRunner({
    store,
    whisperer,
    applyWrite: applyStatusWrite,
    // A dropped thread that cannot be escalated is raised on screen instead —
    // the solo path, where there is nobody else to whisper to.
    surface: async (action) => {
      const q = await OpenQuestion.findOne({ 'about.orderId': action.about?.orderId }).lean();
      if (!q) return;
      io.to(`restaurant:${q.restaurantId}`).emit('voice:unanswered', {
        orderId: String(action.about?.orderId || ''),
        reason: action.reason,
      });
    },
  });

  const kitchen = createKitchenConsumer({
  runner,
  whisperer,
    findStationChefs: async (restaurantId, stationName) => {
      const r = await Restaurant.findById(restaurantId).select('settings.kitchen.stations').lean();
      const station = (r?.settings?.kitchen?.stations || []).find((s) => s.name === stationName);
      return (station?.staffIds || []).map(String);
    },
    // Declared break/away wins; otherwise busy is derived from work in flight,
    // so nobody has to remember to say it.
    findSessionStatus: async (staffId) => {
      const s = await StaffVoiceSession.findOne({ staffId, disconnectedAt: null }).lean();
      if (!s) return 'away';
      const inFlight = await OpenQuestion.countDocuments({ askedOf: staffId, phase: 'asked' });
      return effectiveStatus(s.status, inFlight);
    },
    predictRemainingSec: predictRemainingSecForItem,
  });

  spine = { runner, whisperer, kitchen };
  return spine;
}

/**
 * A chef said "ho gaya". The machine has already checked it was the person we
 * asked, about a question we actually asked — this only performs the write, and
 * only forward: an order that a human already advanced is left alone.
 */
export async function applyStatusWrite({ intent, about, by = null }) {
  if (!about?.orderId) return;

  // Queue operations are optional. Voice replies must remain safe
  // when the kitchen queue feature is disabled.
  if (about.stationName) {
    try {
      const { loadChefQueue } = await import('../../kitchen/chefQueueLoader.js');
      const queue = await loadChefQueue();
      const station = {
        orderId: about.orderId,
        stationName: about.stationName,
      };

      if (intent === 'hold') {
        await queue.pauseStation(station);
        return;
      }

      if (intent === 'skip') {
        await queue.skipStation(station);
        return;
      }

      if (intent === 'done' || intent === 'next') {
        await queue.closeStation(station, 'done');
      }
    } catch (err) {
      console.error('[chef-queue] voice command failed:', err.message);
    }
  }

  // Skip and hold must never mark the whole order ready.
  if (intent !== 'done' && intent !== 'next') return;
  // One question per station. The order is ready when EVERY station has said so —
  // the tandoor answering does not make the dessert counter's kulfi ready.
  const stillOpen = await OpenQuestion.countDocuments({
    'about.orderId': about.orderId, phase: { $in: ['pending', 'asked'] },
  });
  if (stillOpen > 0) return;
  const res = await Order.updateOne(
    { _id: about.orderId, status: { $in: ['received', 'preparing'] } },
    { $set: { status: 'ready', readyAt: new Date() } },
  );
  if (!res.matchedCount) return;
  const order = await Order.findById(about.orderId).lean();
  const io = getIO();
  if (!order || !io) return;
  io.to(`restaurant:${order.restaurantId}`).emit('order:ready', { orderId: String(about.orderId) });
  // The KDS and the dashboard redraw off order:updated, not order:ready — without
  // it the ticket Chotu just cleared stays on the board.
  emitToBoards(io, order.restaurantId, 'order:updated', order);
  // …and the captain who punched it hears it — not the cook who just said it.
  const { announceReady } = await import('./readyNotice.js');
  announceReady(order, { readyBy: by }).catch(() => {});
}

/** Reset between tests. */
export function __resetSpine() { spine = null; }
