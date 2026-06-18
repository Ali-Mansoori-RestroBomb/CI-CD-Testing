// server/src/services/pnl.service.js
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import TableSession from '../models/TableSession.js';
import { computeSessionBill } from './sessionBill.service.js';

function isAggregatorOrder(o) {
  return o.source === 'swiggy' || o.source === 'zomato' || o.externalVendor === 'swiggy' || o.externalVendor === 'zomato';
}

// Map an order to a P&L revenue channel.
function channelOf(o) {
  if (isAggregatorOrder(o)) return 'aggregator';
  if (o.tableType === 'counter' || o.orderType === 'counter') return 'counter';
  if (o.orderType === 'delivery') return 'delivery';
  return 'dine_in';
}

export async function computePnlRevenue(restaurantId, start, end, tz, gstRate) {
  const orders = await Order.find({ restaurantId, createdAt: { $gte: start, $lt: end } }).lean();
  const byChannel = { dine_in: 0, counter: 0, delivery: 0, aggregator: 0 };

  const dineinBySession = new Map();
  for (const o of orders) {
    if (o.status === 'cancelled') continue;
    if (isAggregatorOrder(o)) { byChannel.aggregator += Number(o.total) || 0; continue; }
    if (o.sessionId) {
      const k = String(o.sessionId);
      if (!dineinBySession.has(k)) dineinBySession.set(k, []);
      dineinBySession.get(k).push(o);
      continue;
    }
    // counter / direct delivery — one bill per order
    const bill = computeSessionBill({ manualDiscount: undefined }, [o], gstRate);
    byChannel[channelOf(o)] += bill.taxableValue;
  }

  // dine-in: one bill per session
  const sessionIds = [...dineinBySession.keys()].map((id) => new mongoose.Types.ObjectId(id));
  const sessions = sessionIds.length ? await TableSession.find({ _id: { $in: sessionIds } }).lean() : [];
  const byId = new Map(sessions.map((s) => [String(s._id), s]));
  for (const [sid, sessOrders] of dineinBySession) {
    const session = byId.get(sid) || { manualDiscount: undefined };
    const bill = computeSessionBill(session, sessOrders, gstRate);
    byChannel.dine_in += bill.taxableValue;
  }

  const netSales = byChannel.dine_in + byChannel.counter + byChannel.delivery + byChannel.aggregator;
  return { netSales, byChannel };
}
