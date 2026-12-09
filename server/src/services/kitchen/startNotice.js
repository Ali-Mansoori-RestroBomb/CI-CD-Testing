import Restaurant from '../../models/Restaurant.js';
import StaffVoiceSession from '../../models/StaffVoiceSession.js';
import { prepMinByIds, setAskAt } from './askTiming.js';
import { startAskSec } from './chefEstimate.js';

/**
 * Chotu K2 (#175): a chef's current dish closed and the next one moved up.
 *
 * Wired as the K1 queue's `onPromoted` (chefQueue.instance.js), so every path
 * that closes work — "ho gaya", a KDS tap, an order status change, billing —
 * lands here with no change at those call sites. Two independent, soft steps:
 * re-time the dish's question (always), then tell the chef (flag + spine).
 * Modelled on readyNotice.js.
 */

/** Pure: the whisper telling one chef which dish to start. */
export function startNoticeWhisper(entry) {
  return {
    staffId: String(entry.chefId),
    lineId: 'queue_start_next',
    params: { label: entry.label || null, items: entry.items || [] },
    priority: 'routine',
  };
}

export async function onChefPromoted(entry, { now = Date.now, getSpine = null, prepLookup = prepMinByIds } = {}) {
  try {
    if (!entry?.restaurantId || !entry?.chefId || !entry?.orderId || !entry?.stationName) return;
    const key = { restaurantId: entry.restaurantId, orderId: entry.orderId, stationName: entry.stationName };

    // Re-time first and on its own: the thread must not be lost because a whisper could not be sent.
    try {
      const prepMinById = await prepLookup(entry.itemIds || []);
      await setAskAt(key, now() + startAskSec(entry, prepMinById) * 1000);
    } catch (err) {
      console.error('[chef-queue] start re-time failed:', err.message);
    }

// Chhod do: the KDS explicitly announces the promoted ticket.
// Remove any older deferred start notice so it cannot play later.
if (entry.promotionReason === 'skipped') {
  try {
    const spineGetter =
      getSpine || (await import('../voice/dialog/spine.instance.js')).getSpine;

    const spine = spineGetter();

    spine?.whisperer?.discardDeferred?.(
      entry.chefId,
      'queue_start_next',
    );
  } catch (err) {
    console.error('[chef-queue] stale start notice cleanup failed:', err.message);
  }

  return;
}

    try {
      const r = await Restaurant.findById(entry.restaurantId).select('flags.posVoiceSpine flags.posVoiceKitchenQueue').lean();
      if (r?.flags?.posVoiceSpine !== true || r?.flags?.posVoiceKitchenQueue !== true) return;
      // No live voice session -> nobody to hear it; do not spend a TTS render.
      const live = await StaffVoiceSession.exists({ restaurantId: entry.restaurantId, staffId: entry.chefId, disconnectedAt: null });
      if (!live) return;
      const spineGetter = getSpine || (await import('../voice/dialog/spine.instance.js')).getSpine;
      const spine = spineGetter();
      if (!spine) return;
      await spine.whisperer.whisper(startNoticeWhisper(entry));
    } catch (err) {
      console.error('[chef-queue] start notice failed:', err.message);
    }
  } catch (err) {
    console.error('[chef-queue] start notice failed:', err.message);
  }
}
