import mongoose from 'mongoose';
import swiggyAdapter from '../adapters/swiggyAdapter.js';
import zomatoAdapter from '../adapters/zomatoAdapter.js';
import { resolveToken } from './dynoClient.js';

const ADAPTERS = { swiggy: swiggyAdapter, zomato: zomatoAdapter };

/**
 * Ingest one Dyno webhook order. Idempotent by (restaurantId, externalVendor, externalOrderId).
 *
 * @param {object} payload { vendor, orderId, resId, status, data }
 * @param {object} deps    { dynoClient, ringService, emit }
 * @returns {object}       { status: 'created'|'duplicate'|'orphan'|'parse_failed' }
 */
export async function ingestOne(payload, { dynoClient, ringService, emit }) {
  const vendor = payload.vendor;
  const adapter = ADAPTERS[vendor];
  if (!adapter) return { status: 'parse_failed', reason: 'unknown_vendor' };

  const Restaurant = mongoose.model('Restaurant');
  const MenuItem = mongoose.model('MenuItem');
  const Order = mongoose.model('Order');
  const AggregatorAlert = mongoose.model('AggregatorAlert');

  const resIdKey = vendor === 'swiggy' ? 'integrations.dyno.swiggyResId' : 'integrations.dyno.zomatoResId';
  const restaurant = await Restaurant.findOne({
    [resIdKey]: payload.resId,
    'integrations.dyno.enabled': true,
    'plan.featureOverrides.aggregatorSync': true,
  });

  if (!restaurant) {
    await AggregatorAlert.create({
      restaurantId: null,
      type: 'orphan_webhook',
      payload: { vendor, resId: payload.resId, orderId: payload.orderId },
    }).catch(() => {});
    return { status: 'orphan' };
  }

  let normalized;
  try {
    normalized = adapter.parseWebhook(payload.data);
  } catch (err) {
    await AggregatorAlert.create({
      restaurantId: restaurant._id,
      type: 'parse_failed',
      payload: { vendor, error: err.message, raw: payload.data },
    }).catch(() => {});
    return { status: 'parse_failed', reason: err.message };
  }

  const existing = await Order.findOne({
    restaurantId: restaurant._id,
    externalVendor: vendor,
    externalOrderId: normalized.externalOrderId,
  });
  if (existing) return { status: 'duplicate', orderId: existing._id };

  const itemIdField = `externalIds.${vendor}ItemId`;
  const externalItemIds = normalized.items.map((l) => l.externalItemId).filter(Boolean);
  const matchedItems = await MenuItem.find({
    restaurantId: restaurant._id,
    [itemIdField]: { $in: externalItemIds },
  }).lean();
  const matchIndex = new Map(matchedItems.map((m) => [m.externalIds?.[`${vendor}ItemId`], m]));

  const orderItems = [];
  const unmapped = [];
  for (const line of normalized.items) {
    const mi = matchIndex.get(line.externalItemId);
    if (mi) {
      orderItems.push({
        menuItemId: mi._id,
        name: mi.name,
        price: line.priceEach,
        quantity: line.quantity,
      });
    } else {
      orderItems.push({
        menuItemId: null,
        name: line.name,
        price: line.priceEach,
        quantity: line.quantity,
      });
      unmapped.push(line);
    }
  }

  const autoAccept = !!restaurant.settings?.aggregator?.autoAccept;
  const created = await Order.create({
    restaurantId: restaurant._id,
    source: vendor,
    externalVendor: vendor,
    externalOrderId: normalized.externalOrderId,
    externalRawPayload: payload.data,
    orderType: 'delivery',
    status: autoAccept ? 'received' : 'pending_approval',
    tableType: 'counter',
    customerName: normalized.customerName,
    customerPhone: normalized.customerPhone,
    delivery: {
      address: normalized.deliveryAddress,
      phone: normalized.customerPhone,
    },
    items: orderItems,
    subtotal: normalized.subtotal,
    deliveryCharge: normalized.deliveryCharge,
    total: normalized.total,
  });

  for (const line of unmapped) {
    await AggregatorAlert.create({
      restaurantId: restaurant._id,
      orderId: created._id,
      type: 'unmapped_item',
      payload: { vendor, externalItemId: line.externalItemId, name: line.name },
    }).catch(() => {});
  }

  if (autoAccept) {
    const token = resolveToken(restaurant);
    const resId = vendor === 'swiggy' ? restaurant.integrations.dyno.swiggyResId : restaurant.integrations.dyno.zomatoResId;
    dynoClient.acceptOrder?.(vendor, resId, normalized.externalOrderId, token)
      .catch((err) => console.error('auto-accept failed', err));
  } else {
    ringService.start(String(created._id), String(restaurant._id));
  }

  emit(String(restaurant._id), 'order:new_aggregator', {
    orderId: String(created._id),
    vendor,
    customerName: normalized.customerName,
    total: normalized.total,
    items: orderItems.map((i) => ({ name: i.name, quantity: i.quantity })),
  });

  return { status: 'created', orderId: created._id };
}

export default { ingestOne };
