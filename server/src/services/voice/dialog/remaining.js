import Order from '../../../models/Order.js';
import MenuItem from '../../../models/MenuItem.js';
import { DEFAULT_ITEM_PREP_SEC, DEFAULT_QUEUE_SEC_PER_ORDER } from '../../kitchen/predictEta.js';

/** Never ask before the chef could plausibly have picked the ticket up. */
const FLOOR_SEC = 120;
/** Never let a mis-set prep time silence Chotu for a whole service. */
const CEILING_SEC = 30 * 60;

/**
 * When to first ask "ready hai kya?".
 *
 * Deliberately later than the dish's own prep time when the kitchen is busy: a
 * ticket with six orders ahead of it has not been started, and asking about it
 * teaches the chef that Chotu is noise. Pure so the policy is testable without
 * a database.
 */
export function remainingSecFor({ prepTimeMin, queueAhead = 0 }) {
  const base = prepTimeMin > 0 ? prepTimeMin * 60 : DEFAULT_ITEM_PREP_SEC;
  const queued = Math.max(0, queueAhead) * DEFAULT_QUEUE_SEC_PER_ORDER;
  return Math.min(CEILING_SEC, Math.max(FLOOR_SEC, base + queued));
}

/** The impure lookup: what is this dish, and how busy is the kitchen right now. */
export async function predictRemainingSecForItem({ restaurantId, orderId, itemId, itemIds }) {
  // Phone-testing knob, honoured ONLY against the dev database — a test replica
  // full of stale open orders would otherwise push the first ask out ~20 min.
  const override = Number(process.env.VOICE_FIRST_ASK_SEC);
  if (process.env.USE_DEV_DB === '1' && override > 0) return override;
  const ids = (itemIds && itemIds.length ? itemIds : [itemId]).filter(Boolean);
  const [items, queueAhead] = await Promise.all([
    ids.length ? MenuItem.find({ _id: { $in: ids } }).select('prepTime').lean() : [],
    Order.countDocuments({ restaurantId, status: { $in: ['received', 'preparing'] }, _id: { $ne: orderId } }),
  ]);
  // The slowest dish on the ticket: asking when the quick one is done would be early.
  const times = items.map((i) => i.prepTime).filter((t) => t > 0);
  return remainingSecFor({ prepTimeMin: times.length ? Math.max(...times) : null, queueAhead });
}
