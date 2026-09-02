import Restaurant from '../../../models/Restaurant.js';

/**
 * An order reached the kitchen — open a question per dish that a station owns.
 *
 * Hooked to emitOrderNew rather than to KOT printing on purpose: a store with
 * `printerType: 'none'` still has a kitchen, and coupling Chotu to a printer
 * would make the voice loop silently dead for exactly those outlets.
 *
 * Everything here fails soft. This runs on the punch path, and an order must
 * never fail to reach the kitchen because a voice question could not be created.
 */
export async function onOrderPunched(restaurantId, order) {
  try {
    const r = await Restaurant.findById(restaurantId)
      .select('flags.posVoiceSpine settings.kitchen.stations')
      .lean();
    // Flag-gated: off everywhere until a store is switched on.
    if (!r?.flags?.posVoiceSpine) return;

    const stations = r.settings?.kitchen?.stations || [];
    // With nobody assigned to any station there is no one to ask, so this is a
    // no-op rather than a stream of questions to the head chef.
    const staffed = stations.filter((s) => (s.staffIds || []).length);
    if (!staffed.length) return;

    const { getSpine } = await import('./spine.instance.js');
    const spine = getSpine();
    if (!spine) return;

    const headChefId = String(staffed[0].staffIds[0]);
    for (const line of order.items || []) {
      const station = staffed.find((s) => s.name === line.stationName);
      if (!station) continue; // a dish no staffed station claimed
      await spine.kitchen.onTicket({
        restaurantId: String(restaurantId),
        orderId: String(order._id),
        itemId: String(line.menuItemId || line._id),
        stationName: station.name,
        headChefId,
      });
    }
  } catch (err) {
    console.error('[voice-dialog] could not open kitchen questions:', err.message);
  }
}
