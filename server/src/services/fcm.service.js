import StaffDeviceToken from '../models/StaffDeviceToken.js';

/**
 * Firebase Cloud Messaging for the staff app. Optional: with no
 * FIREBASE_SERVICE_ACCOUNT_JSON nothing is loaded and every send is a no-op,
 * so a deploy without Firebase credentials never breaks a caller.
 */

// Codes FCM answers with when a token will never work again.
const DEAD_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-argument',
]);
const MULTICAST_LIMIT = 500; // FCM's per-call ceiling

let messaging = null; // injected by tests, or built lazily from the env
let initTried = false;

export function __setMessaging(fake) {
  messaging = fake || null;
  initTried = !!fake;
}

export function isFcmConfigured() {
  return !!messaging || !!process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
}

async function getMessaging() {
  if (messaging) return messaging;
  if (initTried || !process.env.FIREBASE_SERVICE_ACCOUNT_JSON) return null;
  initTried = true;
  try {
    const { default: admin } = await import('firebase-admin');
    const app = admin.initializeApp(
      { credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)) },
      'staff-app-fcm',
    );
    messaging = admin.messaging(app);
  } catch (err) {
    console.error('[fcm] init failed:', err.message);
  }
  return messaging;
}

/**
 * Push `{ title, body, data }` to every device of each staff member.
 * Resolves `{ sent, removed }`; never throws (a push must not fail the action
 * that triggered it). Tokens FCM reports as dead are deleted.
 */
export async function sendToStaff(restaurantId, staffIds, { title, body, data } = {}) {
  const result = { sent: 0, removed: 0 };
  try {
    const client = await getMessaging();
    if (!client || !staffIds?.length) return result;

    const rows = await StaffDeviceToken.find({ restaurantId, staffId: { $in: staffIds } }).select('token').lean();
    const tokens = [...new Set(rows.map((r) => r.token))];
    if (!tokens.length) return result;

    // FCM data payloads are string-to-string only.
    const strData = Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k, String(v)]));
    const dead = [];
    for (let i = 0; i < tokens.length; i += MULTICAST_LIMIT) {
      const chunk = tokens.slice(i, i + MULTICAST_LIMIT);
      const res = await client.sendEachForMulticast({ tokens: chunk, notification: { title, body }, data: strData });
      res.responses.forEach((r, idx) => {
        if (r.success) result.sent += 1;
        else if (DEAD_TOKEN_CODES.has(r.error?.code)) dead.push(chunk[idx]);
      });
    }
    if (dead.length) {
      const del = await StaffDeviceToken.deleteMany({ token: { $in: dead } });
      result.removed = del.deletedCount || 0;
    }
  } catch (err) {
    console.error('[fcm] send failed:', err.message);
  }
  return result;
}
