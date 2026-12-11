// One-shot, idempotent: SupportTicket.messages[] -> SupportMessage rows, and the
// old status enum -> open|claimed|resolved|closed. The embedded array is left in
// place (read-only, deprecated) so a bad run can be re-done.
//   cd server && node src/scripts/migrate-support-messages.js
import 'dotenv/config';
import mongoose from 'mongoose';
import SupportTicket from '../models/SupportTicket.js';
import SupportMessage from '../models/SupportMessage.js';

const MAX_BODY = 2000;
const LEGACY_STATUSES = new Set(['in_progress', 'awaiting_reply']);
const ADMIN_SENDERS = new Set(['admin', 'support', 'staff', 'superadmin']);
const OWNER_SENDERS = new Set(['owner', 'restaurant', 'manager', 'customer']);

export function normaliseSender(v) {
  const s = String(v ?? '').toLowerCase();
  if (ADMIN_SENDERS.has(s)) return 'admin';
  if (OWNER_SENDERS.has(s)) return 'owner';
  return 'system';
}

export function normaliseAttachments(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((a) => (typeof a === 'string' ? { url: a } : a && typeof a === 'object' && typeof a.url === 'string' ? { url: a.url } : null))
    .filter((a) => a && a.url)
    .slice(0, 3)
    .map((a) => ({ url: a.url, kind: 'image' }));
}

function normaliseBody(v) {
  const b = typeof v === 'string' ? v.trim() : '';
  return (b || '(empty)').slice(0, MAX_BODY);
}

/**
 * Idempotent against live data: it only fills in what the legacy shape lacks. A
 * ticket the chat service already owns (status/channel/active present, empty
 * embedded array) is left alone, and counters are derived from the real
 * SupportMessage rows, never from the embedded array length.
 */
export async function migrate() {
  const coll = SupportTicket.collection;
  let tickets = 0;
  let messages = 0;
  for await (const t of coll.find({}, { noCursorTimeout: true })) {
    tickets += 1;
    const legacy = Array.isArray(t.messages) ? t.messages : [];
    let last = null;
    for (const [i, raw] of legacy.entries()) {
      const m = raw && typeof raw === 'object' ? raw : {};
      const key = m._id != null ? `legacy:${m._id}` : `legacy:${t._id}:${i}`;
      const sender = normaliseSender(m.sender);
      const ts = m.timestamp && !Number.isNaN(new Date(m.timestamp).getTime()) ? new Date(m.timestamp) : t.createdAt;
      const body = normaliseBody(m.body);
      const r = await SupportMessage.updateOne(
        { ticketId: t._id, clientMsgId: key },
        {
          $setOnInsert: {
            ticketId: t._id, restaurantId: t.restaurantId, sender, senderName: m.senderName,
            body, visibility: 'all', attachments: normaliseAttachments(m.attachments), createdAt: ts,
          },
        },
        { upsert: true, timestamps: false }
      );
      if (r.upsertedCount) messages += 1;
      last = { sender, body, ts };
    }

    const set = {};
    if (!t.channel) set.channel = 'form';
    if (LEGACY_STATUSES.has(t.status)) {
      const status = t.assignedTo ? 'claimed' : 'open';
      set.status = status;
      set.active = status === 'claimed' || status === 'open';
      if (status === 'claimed') {
        set.claimedBy = t.claimedBy || t.assignedTo;
        set.claimedByName = t.claimedByName || t.assignedToName;
      } else {
        set.claimedBy = null;
        set.claimedByName = null;
      }
    } else if (t.active === undefined) {
      set.active = t.status === 'open' || t.status === 'claimed';
    }
    if (t.ownerUnread === undefined) set.ownerUnread = 0;
    if (t.adminUnread === undefined) set.adminUnread = 0;

    if (last) {
      set.messageCount = await SupportMessage.countDocuments({ ticketId: t._id, visibility: { $ne: 'admin' } });
      if (!t.lastMessageAt || last.ts > t.lastMessageAt) {
        set.lastMessageAt = last.ts;
        set.lastMessageFrom = last.sender;
        set.lastMessagePreview = last.body.slice(0, 120);
      }
    } else if (t.messageCount === undefined) {
      set.messageCount = 0;
    }
    if (Object.keys(set).length) await coll.updateOne({ _id: t._id }, { $set: set });
  }
  return { tickets, messages };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let code = 0;
  try {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI required');
    await mongoose.connect(process.env.MONGODB_URI);
    const { tickets, messages } = await migrate();
    console.log(`Support migration complete: ${tickets} tickets scanned, ${messages} messages migrated`);
  } catch (err) {
    console.error('Support migration failed:', err.message);
    code = 1;
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
  process.exit(code);
}
