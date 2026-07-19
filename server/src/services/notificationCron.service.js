import cron from 'node-cron';
import Ingredient from '../models/Ingredient.js';
import Voucher from '../models/Voucher.js';
import { createNotification, resolveByRef } from './notification.service.js';

const EXPIRY_DAYS = 3;
const VOUCHER_EXPIRY_DAYS = 3;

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

/**
 * Marketing Kit: notify the owner about follow/win-back/referral vouchers expiring
 * within a few days, so they can WhatsApp the customer a reminder. One notification
 * per voucher (deduped by refId), created once as it enters the window.
 */
export async function scanExpiringVouchers(io, restaurantId) {
  const now = new Date();
  const cutoff = new Date(now.getTime() + VOUCHER_EXPIRY_DAYS * 86400000);
  const filter = { status: 'active', expiresAt: { $gt: now, $lte: cutoff }, phone: { $ne: '' } };
  if (restaurantId) filter.restaurantId = restaurantId;
  const vouchers = await Voucher.find(filter).populate('customerId', 'name').lean();
  for (const v of vouchers) {
    const name = v.customerId?.name || 'A customer';
    const days = Math.max(1, Math.ceil((new Date(v.expiresAt) - now) / 86400000));
    await createNotification(io, {
      restaurantId: v.restaurantId,
      type: 'voucher_expiring',
      title: `Reward expiring — ${name}`,
      body: `${v.rewardText || 'Their reward'} (code ${v.code}) expires in ${days} day${days === 1 ? '' : 's'}. WhatsApp ${v.phone} a reminder.`,
      severity: 'warning',
      refId: v._id,
      deepLink: '/marketing-kit/campaigns',
      meta: { phone: v.phone, code: v.code, expiresAt: v.expiresAt, name },
    });
  }
}

export function startNotificationCron(io) {
  cron.schedule('*/15 * * * *', () => scanLowStock(io).catch((e) => console.error('[notif] low', e)));
  cron.schedule('0 * * * *', () => scanExpiringStock(io).catch((e) => console.error('[notif] expiring', e)));
  cron.schedule('0 9 * * *', () => scanExpiringVouchers(io).catch((e) => console.error('[notif] voucher', e)));
  console.log('[cron] Notification cron started (low: 15 min, expiring stock: hourly, expiring vouchers: daily 9am)');
}
