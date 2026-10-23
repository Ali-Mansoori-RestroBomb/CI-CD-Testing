import StaffDeviceToken from '../models/StaffDeviceToken.js';
import Session from '../models/Session.js';
import Staff from '../models/Staff.js';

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
  // Never log err.message here: a JSON.parse failure can echo part of the credential.
  let credentialJson;
  try {
    credentialJson = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  } catch {
    console.error('[fcm] FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON');
    return null;
  }
  try {
    const { default: admin } = await import('firebase-admin');
    const app = admin.initializeApp({ credential: admin.credential.cert(credentialJson) }, 'staff-app-fcm');
    messaging = admin.messaging(app);
  } catch (err) {
    console.error('[fcm] init failed', err?.code ? `(${err.code})` : '');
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

    const rows = await StaffDeviceToken.find({ restaurantId, staffId: { $in: staffIds } }).select('token sessionId staffId').lean();
    if (!rows.length) return result;

    // Only phones whose login is still live and whose owner is still active get a push.
    // Revocation happens in many places (deactivate, password change, revoke-all, admin
    // revoke); checking here covers all of them. A session past its TTL no longer exists.
    const [liveSessions, activeStaff] = await Promise.all([
      Session.find({ tokenHash: { $in: [...new Set(rows.map((r) => r.sessionId))] }, isRevoked: false }).select('tokenHash').lean(),
      Staff.find({ _id: { $in: [...new Set(rows.map((r) => String(r.staffId)))] }, restaurantId, isActive: { $ne: false } }).select('_id').lean(),
    ]);
    const liveSet = new Set(liveSessions.map((x) => x.tokenHash));
    const activeSet = new Set(activeStaff.map((x) => String(x._id)));
    const stale = rows.filter((r) => !liveSet.has(r.sessionId) || !activeSet.has(String(r.staffId)));
    if (stale.length) {
      const del = await StaffDeviceToken.deleteMany({ token: { $in: stale.map((r) => r.token) } });
      result.removed += del.deletedCount || 0;
    }
    const tokens = [...new Set(rows.filter((r) => liveSet.has(r.sessionId) && activeSet.has(String(r.staffId))).map((r) => r.token))];
    if (!tokens.length) return result;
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
      result.removed += del.deletedCount || 0;
    }
  } catch (err) {
    console.error('[fcm] send failed:', err.message);
  }
  return result;
}
