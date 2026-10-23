import mongoose from 'mongoose';
import Staff from '../models/Staff.js';
import { sendToStaff, isFcmConfigured } from './fcm.service.js';
import { createNotification } from './notification.service.js';
import { getIO } from '../sockets/io.js';

/**
 * Pushes and bells for staff-app leave/advance requests. Every function here
 * swallows its own failures: a notification must never fail or undo the request
 * it is about, so callers fire these AFTER the write and do not guard them.
 */

let sender = sendToStaff;
/** Tests inject a fake `sendToStaff`; call with no argument to restore. */
export function __setSender(fn) { sender = fn || sendToStaff; }
let fcmConfigured = isFcmConfigured;
/** Tests decide whether FCM counts as configured; no argument restores. */
export function __setFcmConfigured(fn) { fcmConfigured = fn || isFcmConfigured; }

const KIND_LABEL = { leave: 'Leave request', advance: 'Advance request' };

/** Resolves how many phones the push reached (0 on any failure). */
async function push(restaurantId, staffIds, payload) {
  try {
    if (!staffIds.length) return 0;
    const result = await sender(restaurantId, staffIds, payload);
    return Number(result?.sent) || 0;
  } catch (err) {
    console.error('[staff-request] push failed', err?.message);
    return 0;
  }
}

/**
 * A new request. Only managers decide (Ruling R10), so the push goes to the
 * outlet's active managers other than the asker. With none, the owner gets an
 * owner-only in-app notification instead, because the owner can decide from the
 * dashboard but never opens the staff app.
 *
 * When there ARE managers but the push reached no phone — FCM not configured,
 * nobody's phone registered, or the send failed — the request would sit unseen,
 * so the dashboard bell is raised for owner AND manager (Ruling R30). A bell
 * can only be scoped by role, so when the asker is themselves a manager it
 * stays owner-only rather than show the request back to the person who made it.
 */
export async function notifyNewRequest({ restaurantId, staffId, kind, requestId, summary }) {
  try {
    const rid = String(restaurantId);
    const [asker, managers] = await Promise.all([
      Staff.findOne({ _id: staffId, restaurantId }).select('name role').lean(),
      Staff.find({ restaurantId, role: 'manager', isActive: { $ne: false }, _id: { $ne: staffId } }).select('_id').lean(),
    ]);
    const title = KIND_LABEL[kind];
    const body = `${asker?.name || 'A team member'}: ${summary}`;
    let audienceRoles = ['owner'];
    if (managers.length) {
      const reached = fcmConfigured()
        ? await push(rid, managers.map((m) => String(m._id)), { title, body, data: { type: `${kind}_request`, id: String(requestId) } })
        : 0;
      if (reached > 0) return;
      audienceRoles = asker?.role === 'manager' ? ['owner'] : ['owner', 'manager'];
    }
    await createNotification(getIO(), {
      restaurantId, type: 'staff_request', title, body, audienceRoles,
      severity: 'info', refId: new mongoose.Types.ObjectId(String(requestId)),
    });
  } catch (err) {
    console.error('[staff-request] new-request notify failed', err?.message);
  }
}

/** A decision, back to the person who asked. */
export async function notifyDecision({ restaurantId, staffId, kind, requestId, title }) {
  await push(String(restaurantId), [String(staffId)], { title, body: '', data: { type: `${kind}_decision`, id: String(requestId) } });
}
