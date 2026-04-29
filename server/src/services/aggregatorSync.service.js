import mongoose from 'mongoose';
import swiggyAdapter from '../adapters/swiggyAdapter.js';
import zomatoAdapter from '../adapters/zomatoAdapter.js';
import { resolveToken } from './dynoClient.js';

const ADAPTERS = { swiggy: swiggyAdapter, zomato: zomatoAdapter };

function logAlertError(where, err) {
  console.error(`aggregatorSync.${where} alert create failed`, err?.message || err);
}

/**
 * Ingest one Dyno webhook order. Idempotent by (restaurantId, externalVendor, externalOrderId).
 * Order doc + alerts are written in separate statements; alerts are advisory,
 * not invariants, so no transaction is required.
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
    }).catch((err) => logAlertError('orphan', err));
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
    }).catch((e) => logAlertError('parse_failed', e));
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
  let created;
  try {
    created = await Order.create({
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
  } catch (err) {
    // Concurrent webhook won the unique index race — treat as duplicate.
    if (err?.code === 11000) {
      const winner = await Order.findOne({
        restaurantId: restaurant._id,
        externalVendor: vendor,
        externalOrderId: normalized.externalOrderId,
      });
      return { status: 'duplicate', orderId: winner?._id };
    }
    throw err;
  }

  for (const line of unmapped) {
    await AggregatorAlert.create({
      restaurantId: restaurant._id,
      orderId: created._id,
      type: 'unmapped_item',
      payload: { vendor, externalItemId: line.externalItemId, name: line.name },
    }).catch((e) => logAlertError('unmapped_item', e));
  }

  if (autoAccept) {
    const token = resolveToken(restaurant);
    const resId = vendor === 'swiggy' ? restaurant.integrations.dyno.swiggyResId : restaurant.integrations.dyno.zomatoResId;
    Promise.resolve(dynoClient.acceptOrder?.(vendor, resId, normalized.externalOrderId, token))
      .then((res) => {
        if (res && res.ok === false) {
          return AggregatorAlert.create({
            restaurantId: restaurant._id,
            orderId: created._id,
            type: 'sync_failed',
            payload: { vendor, action: 'auto_accept', status: res.status, body: res.body },
          });
        }
      })
      .catch((e) => logAlertError('sync_failed', e));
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
