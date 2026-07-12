import mongoose from 'mongoose';
import OfferRedemption from '../models/OfferRedemption.js';
import Offer from '../models/Offer.js';
import Order from '../models/Order.js';

export async function computeOfferReport(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const redemptions = await OfferRedemption.aggregate([
    { $match: { restaurantId: rid, redeemedAt: { $gte: start, $lt: end } } },
    { $group: { _id: '$offerId', redemptions: { $sum: 1 }, discountGiven: { $sum: { $ifNull: ['$discountAmount', 0] } }, orderIds: { $push: '$orderId' } } },
  ]);
  if (!redemptions.length) return [];
  const offerIds = redemptions.map((r) => r._id).filter(Boolean);
  const offers = await Offer.find({ _id: { $in: offerIds } }).select('label type value code').lean();
  const offerById = new Map(offers.map((o) => [String(o._id), o]));
  const allOrderIds = redemptions.flatMap((r) => r.orderIds).filter(Boolean);
  const orders = await Order.find({ _id: { $in: allOrderIds } }).select('_id total').lean();
  const orderTotal = new Map(orders.map((o) => [String(o._id), o.total || 0]));
  return redemptions.map((r) => {
    const o = offerById.get(String(r._id)) || {};
    const revenueOnOffer = (r.orderIds || []).reduce((s, oid) => s + (orderTotal.get(String(oid)) || 0), 0);
    return {
      offerId: String(r._id),
      label: o.label || 'Unknown offer',
      type: o.type || null,
      code: o.code || null,
      redemptions: r.redemptions,
      discountGiven: Math.round(r.discountGiven * 100) / 100,
      revenueOnOffer: Math.round(revenueOnOffer * 100) / 100,
      aovWithOffer: r.redemptions ? Math.round((revenueOnOffer / r.redemptions) * 100) / 100 : 0,
    };
  });
}
