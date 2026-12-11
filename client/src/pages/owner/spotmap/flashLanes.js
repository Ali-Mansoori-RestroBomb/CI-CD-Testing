/**
 * Split live counter orders into the two Flash POS lanes.
 *
 * One fetch feeds both — `scope=counter&status=received,preparing,ready,served`
 * — so the token home never polls twice.
 *
 *   openTabs    unpaid, in ANY of those statuses. `served` is deliberately
 *               included: a standing customer whose food already arrived but
 *               who has not paid must stay on the counter's screen.
 *   paidWaiting paid but not yet collected. Marking a token collected sets it
 *               to `served`, which is what drops it off this lane.
 */
export function splitFlashLanes(orders) {
  const openTabs = [];
  const paidWaiting = [];

  for (const o of orders || []) {
    if (o?.payment?.status !== 'paid') {
      openTabs.push(o);
      continue;
    }
    if (o?.status !== 'served') paidWaiting.push(o);
  }

  return { openTabs, paidWaiting };
}
