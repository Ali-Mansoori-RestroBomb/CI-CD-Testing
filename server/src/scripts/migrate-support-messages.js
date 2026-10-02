// One-shot, idempotent: SupportTicket.messages[] -> SupportMessage rows, and the
// old status enum -> open|claimed|resolved|closed. The embedded array is left in
// place (read-only, deprecated) so a bad run can be re-done.
//   cd server && node src/scripts/migrate-support-messages.js
import 'dotenv/config';
import mongoose from 'mongoose';
import SupportTicket from '../models/SupportTicket.js';
import SupportMessage from '../models/SupportMessage.js';

export async function migrate() {
  const coll = SupportTicket.collection;
  let tickets = 0;
  let messages = 0;
  for await (const t of coll.find({})) {
    tickets += 1;
    const legacy = Array.isArray(t.messages) ? t.messages : [];
    for (const m of legacy) {
      const r = await SupportMessage.updateOne(
        { ticketId: t._id, clientMsgId: `legacy:${m._id}` },
        {
          $setOnInsert: {
            ticketId: t._id, restaurantId: t.restaurantId, sender: m.sender, senderName: m.senderName,
            body: m.body || '(empty)', visibility: 'all',
            attachments: (m.attachments || []).map((url) => ({ url, kind: 'image' })),
            createdAt: m.timestamp || t.createdAt,
          },
        },
        { upsert: true, timestamps: false }
      );
      if (r.upsertedCount) messages += 1;
    }
    let status = t.status;
    if (status === 'in_progress' || status === 'awaiting_reply') status = t.assignedTo ? 'claimed' : 'open';
    const last = legacy.at(-1);
    await coll.updateOne({ _id: t._id }, {
      $set: {
        channel: t.channel || 'form',
        status,
        active: status === 'open' || status === 'claimed',
        claimedBy: status === 'claimed' ? (t.claimedBy || t.assignedTo) : (t.claimedBy ?? null),
        claimedByName: status === 'claimed' ? (t.claimedByName || t.assignedToName) : (t.claimedByName ?? null),
        messageCount: legacy.length,
        ownerUnread: t.ownerUnread ?? 0,
        adminUnread: t.adminUnread ?? 0,
        ...(last ? { lastMessageAt: last.timestamp, lastMessageFrom: last.sender, lastMessagePreview: String(last.body || '').slice(0, 120) } : {}),
      },
    });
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
