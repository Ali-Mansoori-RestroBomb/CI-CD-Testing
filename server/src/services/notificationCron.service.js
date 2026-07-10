import cron from 'node-cron';
import Ingredient from '../models/Ingredient.js';
import { createNotification, resolveByRef } from './notification.service.js';

const EXPIRY_DAYS = 3;

export async function scanLowStock(io, restaurantId) {
  const filter = { isActive: true, minimumStock: { $gt: 0 } };
  if (restaurantId) filter.restaurantId = restaurantId;
  const ings = await Ingredient.find(filter).lean();
  for (const i of ings) {
    if (i.currentStock <= i.minimumStock) {
      await createNotification(io, {
        restaurantId: i.restaurantId,
        type: 'low_stock',
        title: `Low stock — ${i.name}`,
        body: `${i.currentStock}/${i.minimumStock} ${i.unit}`,
        severity: 'warning',
        refType: 'ingredient',
        refId: i._id,
        deepLink: '/inventory/restock',
        meta: { name: i.name, currentStock: i.currentStock, minimumStock: i.minimumStock },
      });
    } else {
      await resolveByRef(io, { restaurantId: i.restaurantId, type: 'low_stock', refId: i._id });
    }
  }
}

export async function scanExpiringStock(io, restaurantId) {
  const cutoff = new Date(Date.now() + EXPIRY_DAYS * 86400000);
  const filter = { isActive: true, expiryDate: { $ne: null, $lte: cutoff } };
  if (restaurantId) filter.restaurantId = restaurantId;
  const ings = await Ingredient.find(filter).lean();
  for (const i of ings) {
    await createNotification(io, {
      restaurantId: i.restaurantId,
      type: 'expiring_stock',
      title: `Expiring — ${i.name}`,
      body: `expires ${new Date(i.expiryDate).toLocaleDateString('en-IN')}`,
      severity: 'warning',
      refType: 'ingredient',
      refId: i._id,
      deepLink: '/inventory/restock',
      meta: { name: i.name, expiryDate: i.expiryDate },
    });
  }
}

export function startNotificationCron(io) {
  cron.schedule('*/15 * * * *', () => scanLowStock(io).catch((e) => console.error('[notif] low', e)));
  cron.schedule('0 * * * *', () => scanExpiringStock(io).catch((e) => console.error('[notif] expiring', e)));
  console.log('[cron] Notification inventory cron started (low: every 15 min, expiring: every hour)');
}
