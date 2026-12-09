import OfferRedemption from '../models/OfferRedemption.js';

/**
 * Best-effort: write one OfferRedemption audit record.
 * Never throws — must not block or fail an order create/settle path.
 *
 * @param {{ restaurantId, offer: { offerId, code, label, discountAmount }, orderId, source, customerPhone }} param
 */
export async function recordRedemption({ restaurantId, offer, orderId, sessionId, source, customerPhone }) {
  try {
    if (!offer?.offerId) return;
    await OfferRedemption.create({
      restaurantId,
      offerId: offer.offerId,
      orderId,
      sessionId,
      code: offer.code,
      label: offer.label,
      discountAmount: offer.discountAmount,
      source,
      customerPhone,
    });
  } catch (_e) {
    // non-fatal — redemption log failures must never block an order
  }
}
