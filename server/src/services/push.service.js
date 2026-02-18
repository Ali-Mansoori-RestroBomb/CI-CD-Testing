import webpush from 'web-push';
import PushSubscriptionModel from '../models/PushSubscription.js';

const VAPID_PUBLIC = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY;

if (VAPID_PUBLIC && VAPID_PRIVATE) {
  webpush.setVapidDetails('mailto:support@tableos.app', VAPID_PUBLIC, VAPID_PRIVATE);
}

export function isPushConfigured() {
  return !!(VAPID_PUBLIC && VAPID_PRIVATE);
}

export async function sendPushForOrder(orderId, title, body) {
  if (!isPushConfigured()) return;
  const subs = await PushSubscriptionModel.find({ orderId }).lean();
  const payload = JSON.stringify({ title, body });
  for (const doc of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: doc.subscription.endpoint,
          keys: doc.subscription.keys,
        },
        payload,
        { TTL: 60 }
      );
    } catch (err) {
      if (err.statusCode === 410 || err.statusCode === 404) {
        await PushSubscriptionModel.deleteOne({ _id: doc._id }).catch(() => {});
      } else {
        console.error('[push] Send failed for order', orderId, err.message);
      }
    }
  }
}

export async function saveSubscription(orderId, subscription) {
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    throw new Error('Invalid subscription object');
  }
  await PushSubscriptionModel.create({
    orderId,
    subscription: {
      endpoint: subscription.endpoint,
      keys: {
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
      },
    },
  });
}
