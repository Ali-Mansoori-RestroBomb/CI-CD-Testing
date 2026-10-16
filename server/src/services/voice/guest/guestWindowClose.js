import Restaurant from '../../../models/Restaurant.js';

/**
 * F6 (#176): the punch closes the guest-listening window — whichever way it was
 * punched (voice, touch POS). Told to the captain who punched, for that table.
 */
export async function closeGuestWindow(io, rid, order, RestaurantModel = Restaurant) {
  if (!io || !order?.punchedBy) return false;
  const r = await RestaurantModel.findById(rid).select('flags.posVoiceGuestAssist').lean();
  if (r?.flags?.posVoiceGuestAssist !== true) return false;
  io.to(`staff:${order.punchedBy}`).emit('voice:guest_window_close', { table: order.tableNumber ?? null });
  return true;
}
