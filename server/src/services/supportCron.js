import { findStaleOpen, closeResolvedOlderThan, REOPEN_WINDOW_DAYS } from './supportChat.service.js';
import Restaurant from '../models/Restaurant.js';

/**
 * One minute's work for the support chat: nudge about tickets nobody has
 * claimed, and close resolved ones past the reopen window.
 *
 * The stale claim ALWAYS runs: it sets `staleAlertedAt` and emits the pool's
 * `stale` event (pool row turns red) whether or not email is configured. The
 * email goes out only when both `alertEmail` and `send` are given. Accepted:
 * tickets already flagged before email is enabled get no email later.
 *
 * The claim in findStaleOpen is atomic per ticket, so concurrent sweeps send
 * one email per ticket. A failed send is logged and NOT retried — the claim is
 * already made, and this is a nudge, not a delivery guarantee.
 *
 * The email deliberately carries no chat text and no owner contact details:
 * restaurant name, age, and category (chat) or subject (form) only.
 */
export async function runSupportChatSweep({ now = new Date(), staleMinutes = 10, alertEmail, send } = {}) {
  let staleCount = 0;
  const stale = await findStaleOpen(staleMinutes, now);
  staleCount = stale.length;
  if (alertEmail && send) {
    for (const t of stale) {
      try {
        const r = await Restaurant.findById(t.restaurantId).select('name').lean();
        const ageMin = Math.max(1, Math.round((now.getTime() - new Date(t.createdAt).getTime()) / 60000));
        const topic = t.channel === 'form' ? `Subject: ${t.subject}` : `Category: ${t.category || 'uncategorised'}`;
        await send({
          to: alertEmail,
          subject: `Support chat unclaimed for ${staleMinutes}+ min`,
          text: [
            `A support ${t.channel === 'form' ? 'ticket' : 'chat'} from ${r?.name || 'a restaurant'} has been unclaimed for ${ageMin} min.`,
            topic,
            'Open /superadmin/support-chat to claim it.',
          ].join('\n'),
        });
      } catch (err) {
        console.error('[supportCron] alert email failed:', err.message);
      }
    }
  }
  const closed = await closeResolvedOlderThan(REOPEN_WINDOW_DAYS, now);
  return { stale: staleCount, closed };
}
