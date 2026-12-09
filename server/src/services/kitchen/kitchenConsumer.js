/**
 * The first consumer of the dialog spine, deliberately thin.
 *
 * A ticket lands, we pick a chef who is actually free on that station, and we
 * ask them once the dish could plausibly BE ready — asking at punch time would
 * just teach them to ignore Chotu, which is the failure mode that kills voice
 * in a kitchen.
 *
 * Full station rostering, load-aware routing and re-assignment are S3. This is
 * only enough to prove the loop end to end.
 */
// Issue #180: announce a new kitchen ticket and the start instruction.
// Keep speech failures isolated so they cannot block the readiness question.
export function createKitchenConsumer({
  runner,
  whisperer = null,
  findStationChefs,
  findSessionStatus,
  predictRemainingSec,
  now = () => Date.now(),
}) {
  /** First chef on the station whose session says free. null if nobody is. */
  async function pickChef(restaurantId, stationName) {
    const chefs = await findStationChefs(restaurantId, stationName);
    for (const id of chefs || []) {
      if ((await findSessionStatus(id)) === 'free') return id;
    }
    return null;
  }

  async function onTicket({ restaurantId, orderId, stationName, itemIds = [], items = [], label = null, headChefId }) {
    const chef = await pickChef(restaurantId, stationName);
    const assignee = chef || headChefId;
        // Issue #180: announce the ticket and start instruction to the selected chef.
    // Keep speech failures isolated so they cannot block the readiness question.
    if (whisperer && assignee) {
      const params = {
        label: label || 'Order',
        items,
        itemName: items[0]?.name || 'order',
        tableNumber: label,
      };

      for (const lineId of ['new_ticket', 'ask_ack_start']) {
        try {
          await whisperer.whisper({
            staffId: String(assignee),
            lineId,
            params,
          });
        } catch (err) {
          console.error(`[kitchen-consumer] ${lineId} failed:`, err.message);
        }
      }
    }
    // The slowest dish on the ticket decides when asking makes sense.
    const remainingSec = await predictRemainingSec({ restaurantId, orderId, itemIds });
    return runner.ask({
      // Stable per order+station so a re-announced ticket cannot open a second
      // question about the same dishes.
      id: `${orderId}:${stationName}`,
      restaurantId,
      // Nobody free → the head chef is asked directly rather than a ticket
      // going to someone on break and rotting there.
      askedOf: assignee,
      about: { orderId, stationName, itemIds, items, label },
      expecting: 'item_ready',
      // Never escalate a question back to the person who did not answer it —
      // that is noise, not escalation. With no second human to tell, this is
      // null and the machine SURFACEs the dropped thread on screen instead.
      escalateTo: String(headChefId) === String(assignee) ? null : headChefId,
      firstAskAt: now() + remainingSec * 1000,
    });
  }

  return { onTicket, pickChef };
}
