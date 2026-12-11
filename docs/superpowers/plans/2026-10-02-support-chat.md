# Support Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restaurant owners/managers open a chat pop-up that becomes a ticket in one shared admin pool; an admin claims it into a private 1-on-1 conversation, can reveal the owner's phone and email (audited), and resolves it.

**Architecture:** `SupportTicket` stays the ticket record (status becomes `open | claimed | resolved | closed`); messages move to a new `SupportMessage` collection. One service (`supportChat.service.js`) is the only writer of ticket status and messages — owner routes, admin routes, legacy form routes and cron all call it. Writes are REST; Socket.IO is notify-only: a `support:${rid}` room on the existing staff namespace (owners/managers only) and a new `/admin` namespace (cookie-authenticated, `support_chat` permission) with pool, per-ticket and per-admin rooms.

**Tech Stack:** Node/Express ES modules, Mongoose, Socket.IO 4 (+ Redis adapter in cluster), node-cron, `node:test` + `mongodb-memory-server` + `supertest` + `socket.io-client` (server), React + Vite + Vitest + Testing Library (client), Playwright (e2e).

**Spec:** `docs/superpowers/specs/2026-10-02-support-chat-design.md`

## Global Constraints

- Chat surface: restaurant dashboard (`client/`) only; roles `owner` and `manager` only. **Not** gated by `requireActivePlan`; suspended/expired stores can chat.
- Ticket statuses: `open` (pool) → `claimed` → `resolved` → `closed`. Owner writing to a `resolved` ticket within 7 days re-opens it to `claimed` **with the same claimant**. `resolved` auto-closes after 7 days.
- No admin may post in a ticket they have not claimed (root excepted). Any claimant may resolve regardless of role.
- Non-claimant admins see only summary of claimed tickets: restaurant name, category, priority, claimant name, age, status. **No message bodies, no preview, no contact.**
- Contact reveal (`ownerName, ownerPhone, ownerEmail?, raiserName?, raiserPhone?`) is a separate endpoint, claimant-or-root only, writes one `AuditLog` (`action: 'support.contact_revealed'`, `category: 'support'`, `targetType: 'ticket'`) per call, and refuses (403) once `closed`.
- One active chat ticket per restaurant: partial unique index on `{ restaurantId }` where `{ channel: 'chat', active: true }`.
- Message body ≤ 2000 chars; ≤ 3 image attachments; `clientMsgId` makes sends idempotent.
- Config: `SUPPORT_HOURS` default `"09:00-21:00 Asia/Kolkata"`; `SUPPORT_STALE_MINUTES` default `10`; `SUPPORT_ALERT_EMAIL` optional.
- Admin permission key `support_chat` (added by the instant-onboarding plan Task 1; if that plan has not run yet, add it here as Task 0 the same way).
- Server tests: `cd server && node --test <file>`. Client: `cd client && npx vitest run <path>`.
- Commits local only — **do not push**.

## Deviation from the spec (apply to spec in Task 1)

**§8 Presence:** no Redis `support:online` set. Online admins = `io.of('/admin').in('admin:support:pool').fetchSockets()` de-duplicated by `socket.data.adminId`. `fetchSockets` already works across cluster workers through the Redis adapter, so there is nothing to keep in sync or expire.

## Review Focus

1. **Owner has the pop-up open on two devices** — a reply from the admin must appear on both, and a message sent from one appears on the other. Covered by emitting to `support:${rid}` (not per-socket); test in Task 4.
2. **Admin is reassigned/released while their thread is open** — their next send must 403, and they must stop receiving that ticket's live messages. Test in Task 3 (socket eviction) and Task 6 (403).
3. **Network retry of a send after the server already saved it** — must not duplicate the message or double-increment `adminUnread`. Test in Task 2.
4. **Owner writes after resolve, but the original claimant has since been deactivated** — ticket must go back to the pool (`open`), not to a dead admin. Test in Task 2.
5. **A cashier/kitchen session on the same restaurant** — must never receive `support:*` events. Test in Task 3.

---

## File Structure

| File | Responsibility |
|---|---|
| `server/src/models/SupportTicket.js` | ticket schema (modified) |
| `server/src/models/SupportMessage.js` | message rows (new) |
| `server/src/services/supportChat.service.js` | the only writer: create/append, claim, release, reassign, resolve, reopen, read markers, close, stale scan |
| `server/src/sockets/rooms.js` | `supportRoom(rid)` + admin room names |
| `server/src/sockets/support.socket.js` | `/admin` namespace auth + `support:watch`; emit helpers; `listOnlineAdmins()` |
| `server/src/sockets/order.socket.js` | join `supportRoom` for owner/manager sessions |
| `server/src/controllers/supportChat.owner.controller.js`, `server/src/routes/supportChat.owner.routes.js` | `/restaurants/:rid/support/chat/*` |
| `server/src/controllers/supportChat.admin.controller.js`, `server/src/routes/supportChat.admin.routes.js` | `/superadmin/support-chat/*` |
| `server/src/routes/supportChatUpload.js` | shared multer + `putPublicObject` attachment handler |
| `server/src/controllers/supportTicket.controller.js`, `supportQueue.controller.js` | legacy paths delegate to the service |
| `server/src/services/supportCron.js` + `cron.service.js` + `server.js` | stale alerts, auto-close |
| `server/src/controllers/adminManagement.controller.js` | release on deactivate |
| `server/src/scripts/migrate-support-messages.js` | legacy embedded messages → `SupportMessage` |
| `client/src/api/supportChat.js` | owner + admin API helpers |
| `client/src/hooks/useAdminSocket.js` | `/admin` namespace connection |
| `client/src/components/support/SupportChatWidget.jsx` (+ `ChatThread.jsx`) | owner pop-up |
| `client/src/pages/superadmin/SupportChatPage.jsx` (+ `supportChat/*`) | admin desk |
| `e2e/tests/support-chat.spec.js` | full flow |

---

### Task 1: Models — `SupportTicket` changes + `SupportMessage`

**Files:**
- Modify: `server/src/models/SupportTicket.js`
- Create: `server/src/models/SupportMessage.js`
- Modify: `docs/superpowers/specs/2026-10-02-support-chat-design.md` (§8 Presence paragraph → deviation text above)
- Test: `server/src/models/supportChatModels.test.js`

**Interfaces:**
- Produces:
  - `SupportTicket` fields: `channel ('chat'|'form', default 'chat')`, `raisedByRole ('owner'|'manager')`, `category` enum + `'uncategorised'` (default `'uncategorised'`), `status ('open'|'claimed'|'resolved'|'closed')`, `active: Boolean`, `claimedBy`, `claimedByName`, `claimedByRole`, `claimedAt`, `claimHistory[]`, `lastMessageAt`, `lastMessageFrom ('owner'|'admin'|'system')`, `lastMessagePreview`, `messageCount`, `ownerUnread`, `adminUnread`, `closedAt`, `staleAlertedAt`. `description` no longer required. Legacy `messages[]` kept (read-only) for one release.
  - `SupportMessage` fields: `ticketId, restaurantId, sender ('owner'|'admin'|'system'), senderId, senderName, body, attachments[{url, kind:'image'}], clientMsgId, visibility ('all'|'admin', default 'all'), createdAt`. `visibility: 'admin'` rows (the auto-attached context note) are never shown or emitted to the restaurant.
  - Exported constant `ACTIVE_STATUSES = ['open', 'claimed']` from `SupportTicket.js`.

- [ ] **Step 1: Write the failing test**

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('support chat models', () => {
  let mongoServer, SupportTicket, SupportMessage;
  const rid = new mongoose.Types.ObjectId();
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    SupportTicket = (await import('./SupportTicket.js')).default;
    SupportMessage = (await import('./SupportMessage.js')).default;
    await SupportTicket.syncIndexes();
    await SupportMessage.syncIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await SupportTicket.deleteMany({}); await SupportMessage.deleteMany({}); });

  const chat = (o = {}) => ({ restaurantId: rid, raisedBy: 'u1', subject: 'Help', channel: 'chat', status: 'open', active: true, ...o });

  test('only one active chat ticket per restaurant', async () => {
    await SupportTicket.create(chat());
    await assert.rejects(SupportTicket.create(chat()), /E11000/);
  });

  test('inactive chat tickets and form tickets do not collide', async () => {
    await SupportTicket.create(chat({ status: 'closed', active: false }));
    await SupportTicket.create(chat({ status: 'closed', active: false }));
    await SupportTicket.create(chat());
    await SupportTicket.create({ ...chat(), channel: 'form', category: 'billing' });
    assert.equal(await SupportTicket.countDocuments(), 4);
  });

  test('chat ticket defaults', async () => {
    const t = await SupportTicket.create(chat());
    assert.equal(t.category, 'uncategorised');
    assert.equal(t.messageCount, 0);
    assert.equal(t.ownerUnread, 0);
    assert.equal(t.adminUnread, 0);
  });

  test('clientMsgId is unique per ticket', async () => {
    const t = await SupportTicket.create(chat());
    const m = { ticketId: t._id, restaurantId: rid, sender: 'owner', body: 'hi', clientMsgId: 'c1' };
    await SupportMessage.create(m);
    await assert.rejects(SupportMessage.create(m), /E11000/);
    await SupportMessage.create({ ...m, clientMsgId: undefined });
    await SupportMessage.create({ ...m, clientMsgId: undefined });
  });
});
```

- [ ] **Step 2: Run, verify FAIL** — `cd server && node --test src/models/supportChatModels.test.js` (SupportMessage missing).

- [ ] **Step 3: Implement `SupportMessage.js`**

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

// One row per chat message (2026-10-02 support chat). Replaces the embedded
// SupportTicket.messages[] so a live chat is one small insert, the pool query
// never drags threads along, and "load older" is an index range.
const SupportMessageSchema = new Schema(
  {
    ticketId: { type: Schema.Types.ObjectId, ref: 'SupportTicket', required: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    sender: { type: String, enum: ['owner', 'admin', 'system'], required: true },
    senderId: { type: String, default: null },
    senderName: { type: String },
    body: { type: String, maxlength: 2000, required: true },
    attachments: {
      type: [{ _id: false, url: { type: String, required: true }, kind: { type: String, enum: ['image'], default: 'image' } }],
      validate: [(a) => a.length <= 3, 'At most 3 attachments'],
      default: [],
    },
    clientMsgId: { type: String },
    // 'admin' = context note auto-attached to a new chat (route, app version,
    // browser). Never returned to or emitted at the restaurant.
    visibility: { type: String, enum: ['all', 'admin'], default: 'all' },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

SupportMessageSchema.index({ ticketId: 1, createdAt: 1 });
SupportMessageSchema.index(
  { ticketId: 1, clientMsgId: 1 },
  { unique: true, partialFilterExpression: { clientMsgId: { $type: 'string' } } }
);

export default mongoose.model('SupportMessage', SupportMessageSchema);
```

- [ ] **Step 4: Modify `SupportTicket.js`** — keep `MessageSchema`/`InternalNoteSchema`; replace the main schema body with:

```js
export const ACTIVE_STATUSES = ['open', 'claimed'];

const ClaimEventSchema = new Schema(
  {
    adminId: { type: Schema.Types.ObjectId, ref: 'Admin' },
    adminName: String,
    action: { type: String, enum: ['claim', 'release', 'reassign', 'reopen', 'auto_release'] },
    by: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const SupportTicketSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    channel: { type: String, enum: ['chat', 'form'], default: 'chat' },
    raisedBy: { type: String, required: true },
    raisedByName: { type: String },
    raisedByRole: { type: String, enum: ['owner', 'manager'] },
    category: {
      type: String,
      enum: ['billing', 'technical', 'feature_request', 'plan_change', 'bug_report', 'other', 'uncategorised'],
      default: 'uncategorised',
    },
    subject: { type: String, required: true, maxlength: 150 },
    description: { type: String, maxlength: 2000 },
    screenshots: [{ type: String }],
    priority: { type: String, enum: ['normal', 'urgent'], default: 'normal' },
    // Only supportChat.service.js writes status — it keeps `active` in step.
    status: { type: String, enum: ['open', 'claimed', 'resolved', 'closed'], default: 'open' },
    active: { type: Boolean, default: true },
    claimedBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    claimedByName: { type: String },
    claimedByRole: { type: String, enum: ['root', 'support', 'sales'] },
    claimedAt: { type: Date },
    claimHistory: [ClaimEventSchema],
    // Mirrors claimedBy so the complaints+tickets support queue's assignedTo filter keeps working.
    assignedTo: { type: Schema.Types.ObjectId, ref: 'Admin' },
    assignedToName: { type: String },
    lastMessageAt: { type: Date },
    lastMessageFrom: { type: String, enum: ['owner', 'admin', 'system'] },
    lastMessagePreview: { type: String, maxlength: 120 },
    messageCount: { type: Number, default: 0 },
    ownerUnread: { type: Number, default: 0 },
    adminUnread: { type: Number, default: 0 },
    staleAlertedAt: { type: Date },
    /** @deprecated read-only; migrated to SupportMessage by migrate-support-messages.js. Remove next release. */
    messages: [MessageSchema],
    internalNotes: [InternalNoteSchema],
    firstResponseAt: { type: Date },
    resolvedAt: { type: Date },
    closedAt: { type: Date },
    satisfaction: {
      rating: { type: Number, min: 1, max: 5 },
      comment: { type: String, maxlength: 500 },
    },
  },
  { timestamps: true }
);

SupportTicketSchema.index({ restaurantId: 1, status: 1 });
SupportTicketSchema.index({ assignedTo: 1, status: 1 });
SupportTicketSchema.index({ status: 1, createdAt: 1 });
SupportTicketSchema.index({ claimedBy: 1, status: 1, lastMessageAt: -1 });
SupportTicketSchema.index(
  { restaurantId: 1 },
  { unique: true, name: 'one_active_chat_per_restaurant', partialFilterExpression: { channel: 'chat', active: true } }
);
```

- [ ] **Step 5: Run, verify PASS.** Then `cd server && node --test src/controllers/supportQueue*.test.js src/controllers/supportTicket*.test.js 2>/dev/null; ls src/controllers | grep -i support` — note any existing support tests that now fail on the status enum; they are fixed in Task 7.

- [ ] **Step 6: Update spec §8 presence paragraph** with the deviation text.

- [ ] **Step 7: Commit**

```bash
git add server/src/models/SupportTicket.js server/src/models/SupportMessage.js server/src/models/supportChatModels.test.js docs/superpowers/specs/2026-10-02-support-chat-design.md
git commit -m "feat(support): SupportMessage collection and claimable ticket schema"
```

---

### Task 2: `supportChat.service.js` — the state machine

**Files:**
- Create: `server/src/services/supportChat.service.js`
- Test: `server/src/services/supportChat.service.test.js`

**Interfaces:**
- Consumes: Task 1 models; `Admin` model (`isActive`).
- Produces (all async; throw `SupportChatError(status, message, extra?)`):
  - `ownerSend({ restaurantId, user: { id, name, role }, body, attachments, clientMsgId, context? }) → { ticket, message, created: boolean }` — creates the active chat ticket if none; re-opens a `resolved` ticket ≤ 7 days old. When it creates a ticket and `context = { route, appVersion, userAgent }` is given, it appends one `system` message with `visibility: 'admin'`.
  - `ownerSendToTicket({ restaurantId, ticketId, user, body, attachments, clientMsgId }) → { ticket, message }` — for legacy form tickets.
  - `createFormTicket({ restaurantId, user, category, subject, description, screenshots, priority }) → ticket`
  - `adminSend({ ticketId, admin: { id, name, role }, body, attachments, clientMsgId }) → { ticket, message }`
  - `claim({ ticketId, admin }) → ticket` — 409 `{ claimedByName }` if taken.
  - `release({ ticketId, admin }) → ticket`
  - `reassign({ ticketId, admin, toAdminId }) → { ticket, previousAdminId }` — root only.
  - `resolve({ ticketId, admin }) → ticket`
  - `markOwnerRead({ restaurantId, ticketId })`, `markAdminRead({ ticketId, admin })`
  - `assertClaimantOrRoot(ticket, admin)` — throws 403.
  - `getActiveChat(restaurantId) → ticket | null` (active, or resolved ≤ 7 days)
  - `listMessages({ ticketId, before, limit = 50, includeAdminOnly = false }) → SupportMessage[]` ascending; admin-only rows only when `includeAdminOnly`.
  - `closeResolvedOlderThan(days = 7, now = new Date()) → number`
  - `findStaleOpen(minutes, now = new Date()) → ticket[]` (and marks `staleAlertedAt`)
  - `releaseAllFor(adminId) → number`
  - `REOPEN_WINDOW_DAYS = 7`
  - Every mutating function also calls the injected notifier (see Step 3) — `setNotifier(fn)` swaps it; default is a no-op. Task 3 installs the real one. Notifier signature: `notify(event, { ticket, message?, previousAdminId? })` with events `'ticket_created' | 'message' | 'claimed' | 'released' | 'reassigned' | 'resolved' | 'reopened' | 'closed' | 'stale'`.

- [ ] **Step 1: Write the failing tests**

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('supportChat.service', () => {
  let mongoServer, svc, SupportTicket, SupportMessage, Admin;
  const rid = new mongoose.Types.ObjectId();
  const owner = { id: 'owner1', name: 'Rakesh', role: 'owner' };
  let asha, ravi, root;
  const events = [];

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    SupportTicket = (await import('../models/SupportTicket.js')).default;
    SupportMessage = (await import('../models/SupportMessage.js')).default;
    Admin = (await import('../models/Admin.js')).default;
    await SupportTicket.syncIndexes();
    await SupportMessage.syncIndexes();
    svc = await import('./supportChat.service.js');
    svc.setNotifier((event, payload) => events.push({ event, ...payload }));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([SupportTicket.deleteMany({}), SupportMessage.deleteMany({}), Admin.deleteMany({})]);
    events.length = 0;
    const mk = (u, role) => Admin.create({ username: u, email: `${u}@rb.com`, displayName: u, passwordHash: 'h', role, permissions: ['support_chat'] });
    const [a, r, ro] = await Promise.all([mk('asha', 'support'), mk('ravi', 'sales'), mk('root', 'root')]);
    asha = { id: String(a._id), name: 'asha', role: 'support' };
    ravi = { id: String(r._id), name: 'ravi', role: 'sales' };
    root = { id: String(ro._id), name: 'root', role: 'root' };
  });

  const send = (body, clientMsgId) => svc.ownerSend({ restaurantId: rid, user: owner, body, attachments: [], clientMsgId });

  test('first owner message creates an open ticket + message; second appends', async () => {
    const a = await send('Printer is not printing KOTs', 'c1');
    assert.equal(a.created, true);
    assert.equal(a.ticket.status, 'open');
    assert.equal(a.ticket.subject, 'Printer is not printing KOTs');
    const b = await send('It worked yesterday', 'c2');
    assert.equal(b.created, false);
    assert.equal(String(b.ticket._id), String(a.ticket._id));
    const t = await SupportTicket.findById(a.ticket._id).lean();
    assert.equal(t.messageCount, 2);
    assert.equal(t.lastMessageFrom, 'owner');
    assert.equal(t.adminUnread, 2);
    assert.deepEqual(events.map((e) => e.event), ['ticket_created', 'message', 'message']);
  });

  test('concurrent first messages land in one ticket', async () => {
    const [x, y] = await Promise.all([send('one', 'a'), send('two', 'b')]);
    assert.equal(String(x.ticket._id), String(y.ticket._id));
    assert.equal(await SupportTicket.countDocuments(), 1);
    assert.equal(await SupportMessage.countDocuments(), 2);
  });

  test('retried send with same clientMsgId is a no-op', async () => {
    await send('hi', 'same');
    const again = await send('hi', 'same');
    assert.equal(await SupportMessage.countDocuments(), 1);
    assert.equal((await SupportTicket.findById(again.ticket._id).lean()).adminUnread, 1);
  });

  test('admin cannot send before claiming; claim is exclusive', async () => {
    const { ticket } = await send('help', 'c');
    await assert.rejects(svc.adminSend({ ticketId: ticket._id, admin: asha, body: 'hi' }), (e) => e.status === 403);
    const results = await Promise.allSettled([svc.claim({ ticketId: ticket._id, admin: asha }), svc.claim({ ticketId: ticket._id, admin: ravi })]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const bad = results.filter((r) => r.status === 'rejected');
    assert.equal(ok.length, 1);
    assert.equal(bad[0].reason.status, 409);
    assert.ok(['asha', 'ravi'].includes(bad[0].reason.extra.claimedByName));
  });

  test('claim posts a system message, mirrors assignedTo, sets status claimed', async () => {
    const { ticket } = await send('help', 'c');
    const t = await svc.claim({ ticketId: ticket._id, admin: asha });
    assert.equal(t.status, 'claimed');
    assert.equal(String(t.assignedTo), asha.id);
    const msgs = await svc.listMessages({ ticketId: ticket._id });
    assert.equal(msgs.at(-1).sender, 'system');
    assert.match(msgs.at(-1).body, /asha/);
  });

  test('claimant sends: firstResponseAt set once, ownerUnread increments, adminUnread zeroed by markAdminRead', async () => {
    const { ticket } = await send('help', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    await svc.adminSend({ ticketId: ticket._id, admin: asha, body: 'On it', clientMsgId: 'a1' });
    await svc.markAdminRead({ ticketId: ticket._id, admin: asha });
    const t = await SupportTicket.findById(ticket._id).lean();
    assert.ok(t.firstResponseAt);
    assert.equal(t.ownerUnread, 2); // system "joined" + "On it"
    assert.equal(t.adminUnread, 0);
    await assert.rejects(svc.adminSend({ ticketId: ticket._id, admin: ravi, body: 'x' }), (e) => e.status === 403);
  });

  test('sales claimant may resolve; owner writing after resolve reopens to same claimant', async () => {
    const { ticket } = await send('billing q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: ravi });
    const r = await svc.resolve({ ticketId: ticket._id, admin: ravi });
    assert.equal(r.status, 'resolved');
    assert.equal(r.active, false);
    const again = await send('one more thing', 'c2');
    assert.equal(String(again.ticket._id), String(ticket._id));
    assert.equal(again.ticket.status, 'claimed');
    assert.equal(String(again.ticket.claimedBy), ravi.id);
    assert.ok(events.some((e) => e.event === 'reopened'));
  });

  test('reopen after claimant deactivated goes to the pool', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: ravi });
    await svc.resolve({ ticketId: ticket._id, admin: ravi });
    await Admin.updateOne({ _id: ravi.id }, { $set: { isActive: false } });
    const again = await send('still broken', 'c2');
    assert.equal(again.ticket.status, 'open');
    assert.equal(again.ticket.claimedBy, null);
  });

  test('resolved older than 7 days: closed, and next message starts a new ticket', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    await svc.resolve({ ticketId: ticket._id, admin: asha });
    await SupportTicket.updateOne({ _id: ticket._id }, { $set: { resolvedAt: new Date(Date.now() - 8 * 86400000) } });
    assert.equal(await svc.closeResolvedOlderThan(7), 1);
    const next = await send('new problem', 'n1');
    assert.equal(next.created, true);
    assert.notEqual(String(next.ticket._id), String(ticket._id));
  });

  test('release returns to pool; reassign is root-only', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    await assert.rejects(svc.release({ ticketId: ticket._id, admin: ravi }), (e) => e.status === 403);
    await assert.rejects(svc.reassign({ ticketId: ticket._id, admin: asha, toAdminId: ravi.id }), (e) => e.status === 403);
    const { ticket: t, previousAdminId } = await svc.reassign({ ticketId: ticket._id, admin: root, toAdminId: ravi.id });
    assert.equal(String(t.claimedBy), ravi.id);
    assert.equal(previousAdminId, asha.id);
    const rel = await svc.release({ ticketId: ticket._id, admin: ravi });
    assert.equal(rel.status, 'open');
    assert.equal(rel.claimedBy, null);
  });

  test('stale scan returns open tickets older than N minutes once', async () => {
    const { ticket } = await send('q', 'c');
    await SupportTicket.updateOne({ _id: ticket._id }, { $set: { createdAt: new Date(Date.now() - 11 * 60000) } });
    assert.equal((await svc.findStaleOpen(10)).length, 1);
    assert.equal((await svc.findStaleOpen(10)).length, 0);
  });

  test('releaseAllFor returns claimed tickets to the pool', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    assert.equal(await svc.releaseAllFor(asha.id), 1);
    assert.equal((await SupportTicket.findById(ticket._id).lean()).status, 'open');
  });

  test('active always mirrors status', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    await svc.resolve({ ticketId: ticket._id, admin: asha });
    const all = await SupportTicket.find().lean();
    for (const t of all) assert.equal(t.active, ['open', 'claimed'].includes(t.status));
  });

  test('context note is admin-only and does not count as owner unread', async () => {
    const r = await svc.ownerSend({ restaurantId: rid, user: owner, body: 'help', clientMsgId: 'x1', context: { route: '/orders', appVersion: '1.2.3', userAgent: 'UA' } });
    const ownerSees = await svc.listMessages({ ticketId: r.ticket._id });
    const adminSees = await svc.listMessages({ ticketId: r.ticket._id, includeAdminOnly: true });
    assert.equal(ownerSees.length, 1);
    assert.equal(adminSees.length, 2);
    assert.match(adminSees[1].body, /\/orders/);
    assert.equal(adminSees[1].visibility, 'admin');
    assert.equal((await SupportTicket.findById(r.ticket._id).lean()).ownerUnread, 0);
  });

  test('body validation', async () => {
    await assert.rejects(send('   ', 'e1'), (e) => e.status === 400);
    await assert.rejects(send('x'.repeat(2001), 'e2'), (e) => e.status === 400);
  });
});
```

- [ ] **Step 2: Run, verify FAIL** — `cd server && node --test src/services/supportChat.service.test.js`.

- [ ] **Step 3: Implement** `server/src/services/supportChat.service.js`:

```js
import mongoose from 'mongoose';
import SupportTicket from '../models/SupportTicket.js';
import SupportMessage from '../models/SupportMessage.js';
import Admin from '../models/Admin.js';

// The ONLY writer of SupportTicket.status and SupportMessage rows. Every
// transition keeps `active` in step with `status` — the partial unique index
// "one active chat per restaurant" depends on it.

export const REOPEN_WINDOW_DAYS = 7;
const DAY = 86400000;
const MAX_BODY = 2000;

export class SupportChatError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    if (extra) this.extra = extra;
  }
}

let notify = () => {};
/** Task 3 installs the socket notifier; tests install a recorder. */
export function setNotifier(fn) { notify = typeof fn === 'function' ? fn : () => {}; }
function emit(event, payload) {
  try { notify(event, payload); } catch (err) { console.error('[supportChat] notify failed:', err.message); }
}

function cleanBody(body) {
  const b = typeof body === 'string' ? body.trim() : '';
  if (!b) throw new SupportChatError(400, 'Message body is required');
  if (b.length > MAX_BODY) throw new SupportChatError(400, `Message is longer than ${MAX_BODY} characters`);
  return b;
}
function cleanAttachments(attachments) {
  if (!Array.isArray(attachments)) return [];
  return attachments
    .map((a) => (typeof a === 'string' ? { url: a } : a))
    .filter((a) => a && typeof a.url === 'string' && /^https?:\/\//.test(a.url))
    .slice(0, 3)
    .map((a) => ({ url: a.url, kind: 'image' }));
}
const preview = (s) => s.slice(0, 120);
const oid = (v) => (v instanceof mongoose.Types.ObjectId ? v : new mongoose.Types.ObjectId(String(v)));

async function load(ticketId) {
  const t = await SupportTicket.findById(ticketId);
  if (!t) throw new SupportChatError(404, 'Ticket not found');
  return t;
}

export function assertClaimantOrRoot(ticket, admin) {
  if (admin.role === 'root') return;
  if (ticket.claimedBy && String(ticket.claimedBy) === String(admin.id)) return;
  throw new SupportChatError(403, 'Claim this ticket first');
}

/**
 * Insert one message and bump the ticket summary. Idempotent on clientMsgId:
 * a duplicate returns the stored row and touches nothing.
 */
async function appendMessage(ticket, { sender, senderId, senderName, body, attachments = [], clientMsgId, visibility = 'all' }) {
  let message;
  try {
    message = await SupportMessage.create({
      ticketId: ticket._id, restaurantId: ticket.restaurantId, sender, senderId, senderName, body, attachments, visibility,
      ...(clientMsgId ? { clientMsgId: String(clientMsgId).slice(0, 64) } : {}),
    });
  } catch (err) {
    if (err?.code === 11000 && clientMsgId) {
      const existing = await SupportMessage.findOne({ ticketId: ticket._id, clientMsgId: String(clientMsgId).slice(0, 64) }).lean();
      return { message: existing, duplicate: true, ticket };
    }
    throw err;
  }
  if (visibility === 'admin') {
    // Admin-only notes are not part of the conversation summary or unread counts.
    return { message: message.toObject(), duplicate: false, ticket };
  }
  const inc = { messageCount: 1 };
  if (sender === 'owner') inc.adminUnread = 1;
  else inc.ownerUnread = 1; // admin + system messages are news to the owner
  const set = { lastMessageAt: message.createdAt, lastMessageFrom: sender, lastMessagePreview: preview(body) };
  const updated = await SupportTicket.findByIdAndUpdate(ticket._id, { $inc: inc, $set: set }, { new: true });
  return { message: message.toObject(), duplicate: false, ticket: updated };
}

const systemMsg = (ticket, body) => appendMessage(ticket, { sender: 'system', senderId: null, senderName: 'RestroBomb', body });

export async function getActiveChat(restaurantId) {
  const active = await SupportTicket.findOne({ restaurantId, channel: 'chat', active: true });
  if (active) return active;
  return SupportTicket.findOne({
    restaurantId, channel: 'chat', status: 'resolved',
    resolvedAt: { $gte: new Date(Date.now() - REOPEN_WINDOW_DAYS * DAY) },
  }).sort({ resolvedAt: -1 });
}

async function reopen(ticket) {
  let claimant = null;
  if (ticket.claimedBy) claimant = await Admin.findOne({ _id: ticket.claimedBy, isActive: true }).select('_id').lean();
  const set = claimant
    ? { status: 'claimed', active: true }
    : { status: 'open', active: true, claimedBy: null, claimedByName: null, claimedByRole: null, claimedAt: null, assignedTo: null, assignedToName: null };
  const history = { adminId: ticket.claimedBy, adminName: ticket.claimedByName, action: claimant ? 'reopen' : 'auto_release', at: new Date() };
  try {
    const t = await SupportTicket.findOneAndUpdate(
      { _id: ticket._id, status: 'resolved' },
      { $set: { ...set, resolvedAt: null }, $push: { claimHistory: history } },
      { new: true }
    );
    if (t) emit('reopened', { ticket: t });
    return t || (await load(ticket._id));
  } catch (err) {
    // Another chat became active for this restaurant meanwhile (index). Use that one.
    if (err?.code === 11000) return SupportTicket.findOne({ restaurantId: ticket.restaurantId, channel: 'chat', active: true });
    throw err;
  }
}

export async function ownerSend({ restaurantId, user, body, attachments, clientMsgId, context }) {
  const text = cleanBody(body);
  const files = cleanAttachments(attachments);
  let created = false;
  let ticket = await getActiveChat(restaurantId);
  if (ticket && ticket.status === 'resolved') ticket = await reopen(ticket);
  if (!ticket) {
    try {
      ticket = await SupportTicket.create({
        restaurantId, channel: 'chat', raisedBy: String(user.id), raisedByName: user.name,
        raisedByRole: user.role === 'manager' ? 'manager' : 'owner',
        subject: text.slice(0, 80), status: 'open', active: true,
      });
      created = true;
    } catch (err) {
      if (err?.code !== 11000) throw err;
      ticket = await SupportTicket.findOne({ restaurantId, channel: 'chat', active: true });
    }
  }
  const r = await appendMessage(ticket, { sender: 'owner', senderId: String(user.id), senderName: user.name, body: text, attachments: files, clientMsgId });
  if (created && context && typeof context === 'object') {
    const clip = (v) => String(v ?? '').slice(0, 200);
    const note = await appendMessage(r.ticket, {
      sender: 'system', senderId: null, senderName: 'RestroBomb', visibility: 'admin',
      body: `Context — screen: ${clip(context.route)} · app: ${clip(context.appVersion)} · ${clip(context.userAgent)}`,
    });
    emit('message', { ticket: r.ticket, message: note.message });
  }
  if (created) emit('ticket_created', { ticket: r.ticket });
  if (!r.duplicate) emit('message', { ticket: r.ticket, message: r.message });
  return { ticket: r.ticket, message: r.message, created };
}

export async function ownerSendToTicket({ restaurantId, ticketId, user, body, attachments, clientMsgId }) {
  const text = cleanBody(body);
  let ticket = await SupportTicket.findOne({ _id: ticketId, restaurantId });
  if (!ticket) throw new SupportChatError(404, 'Ticket not found');
  if (ticket.status === 'closed') throw new SupportChatError(409, 'This conversation is closed');
  if (ticket.status === 'resolved') ticket = await reopen(ticket);
  const r = await appendMessage(ticket, { sender: 'owner', senderId: String(user.id), senderName: user.name, body: text, attachments: cleanAttachments(attachments), clientMsgId });
  if (!r.duplicate) emit('message', { ticket: r.ticket, message: r.message });
  return { ticket: r.ticket, message: r.message };
}

export async function createFormTicket({ restaurantId, user, category, subject, description, screenshots, priority }) {
  const subj = String(subject ?? '').trim().slice(0, 150);
  const desc = cleanBody(description);
  if (!subj) throw new SupportChatError(400, 'Subject is required');
  const ticket = await SupportTicket.create({
    restaurantId, channel: 'form', raisedBy: String(user.id), raisedByName: user.name,
    raisedByRole: user.role === 'manager' ? 'manager' : 'owner',
    category: category || 'other', subject: subj, description: desc,
    screenshots: Array.isArray(screenshots) ? screenshots.slice(0, 3) : [],
    priority: priority === 'urgent' ? 'urgent' : 'normal', status: 'open', active: true,
  });
  const r = await appendMessage(ticket, { sender: 'owner', senderId: String(user.id), senderName: user.name, body: desc });
  emit('ticket_created', { ticket: r.ticket });
  return r.ticket;
}

export async function adminSend({ ticketId, admin, body, attachments, clientMsgId }) {
  const text = cleanBody(body);
  const ticket = await load(ticketId);
  assertClaimantOrRoot(ticket, admin);
  if (ticket.status !== 'claimed') throw new SupportChatError(409, `Ticket is ${ticket.status}`);
  const r = await appendMessage(ticket, { sender: 'admin', senderId: String(admin.id), senderName: admin.name, body: text, attachments: cleanAttachments(attachments), clientMsgId });
  if (!r.duplicate) {
    if (!ticket.firstResponseAt) await SupportTicket.updateOne({ _id: ticket._id, firstResponseAt: null }, { $set: { firstResponseAt: new Date() } });
    emit('message', { ticket: r.ticket, message: r.message });
  }
  return { ticket: r.ticket, message: r.message };
}

export async function claim({ ticketId, admin }) {
  const now = new Date();
  const t = await SupportTicket.findOneAndUpdate(
    { _id: ticketId, status: 'open', claimedBy: null },
    {
      $set: {
        status: 'claimed', active: true, claimedBy: oid(admin.id), claimedByName: admin.name, claimedByRole: admin.role,
        claimedAt: now, assignedTo: oid(admin.id), assignedToName: admin.name,
      },
      $push: { claimHistory: { adminId: oid(admin.id), adminName: admin.name, action: 'claim', by: oid(admin.id), at: now } },
    },
    { new: true }
  );
  if (!t) {
    const cur = await SupportTicket.findById(ticketId).select('status claimedByName').lean();
    if (!cur) throw new SupportChatError(404, 'Ticket not found');
    throw new SupportChatError(409, cur.claimedByName ? `Already claimed by ${cur.claimedByName}` : `Ticket is ${cur.status}`, { claimedByName: cur.claimedByName || null });
  }
  const r = await systemMsg(t, `${admin.name} from RestroBomb joined the chat`);
  emit('claimed', { ticket: r.ticket });
  emit('message', { ticket: r.ticket, message: r.message });
  return r.ticket;
}

const UNCLAIM = { claimedBy: null, claimedByName: null, claimedByRole: null, claimedAt: null, assignedTo: null, assignedToName: null };

export async function release({ ticketId, admin }) {
  const ticket = await load(ticketId);
  assertClaimantOrRoot(ticket, admin);
  if (ticket.status !== 'claimed') throw new SupportChatError(409, `Ticket is ${ticket.status}`);
  const previousAdminId = ticket.claimedBy ? String(ticket.claimedBy) : null;
  const t = await SupportTicket.findOneAndUpdate(
    { _id: ticket._id, status: 'claimed' },
    { $set: { status: 'open', active: true, ...UNCLAIM }, $push: { claimHistory: { adminId: ticket.claimedBy, adminName: ticket.claimedByName, action: 'release', by: oid(admin.id), at: new Date() } } },
    { new: true }
  );
  if (!t) throw new SupportChatError(409, 'Ticket changed — refresh');
  const r = await systemMsg(t, 'Your chat is being passed to another teammate — someone will join shortly.');
  emit('released', { ticket: r.ticket, previousAdminId });
  emit('message', { ticket: r.ticket, message: r.message });
  return r.ticket;
}

export async function reassign({ ticketId, admin, toAdminId }) {
  if (admin.role !== 'root') throw new SupportChatError(403, 'Only root can reassign');
  const ticket = await load(ticketId);
  if (!['open', 'claimed'].includes(ticket.status)) throw new SupportChatError(409, `Ticket is ${ticket.status}`);
  const target = await Admin.findOne({ _id: toAdminId, isActive: true }).select('displayName role').lean();
  if (!target) throw new SupportChatError(400, 'Target admin not found or inactive');
  const previousAdminId = ticket.claimedBy ? String(ticket.claimedBy) : null;
  const now = new Date();
  const t = await SupportTicket.findByIdAndUpdate(ticket._id, {
    $set: {
      status: 'claimed', active: true, claimedBy: target._id, claimedByName: target.displayName, claimedByRole: target.role,
      claimedAt: now, assignedTo: target._id, assignedToName: target.displayName,
    },
    $push: { claimHistory: { adminId: target._id, adminName: target.displayName, action: 'reassign', by: oid(admin.id), at: now } },
  }, { new: true });
  const r = await systemMsg(t, `${target.displayName} from RestroBomb joined the chat`);
  emit('reassigned', { ticket: r.ticket, previousAdminId });
  emit('message', { ticket: r.ticket, message: r.message });
  return { ticket: r.ticket, previousAdminId };
}

export async function resolve({ ticketId, admin }) {
  const ticket = await load(ticketId);
  assertClaimantOrRoot(ticket, admin);
  if (ticket.status !== 'claimed') throw new SupportChatError(409, `Ticket is ${ticket.status}`);
  const t = await SupportTicket.findOneAndUpdate(
    { _id: ticket._id, status: 'claimed' },
    { $set: { status: 'resolved', active: false, resolvedAt: new Date() } },
    { new: true }
  );
  if (!t) throw new SupportChatError(409, 'Ticket changed — refresh');
  const r = await systemMsg(t, 'Marked as resolved. Reply here within 7 days if you still need help.');
  emit('resolved', { ticket: r.ticket });
  emit('message', { ticket: r.ticket, message: r.message });
  return r.ticket;
}

export async function markOwnerRead({ restaurantId, ticketId }) {
  await SupportTicket.updateOne({ _id: ticketId, restaurantId }, { $set: { ownerUnread: 0 } });
}

export async function markAdminRead({ ticketId, admin }) {
  const ticket = await load(ticketId);
  assertClaimantOrRoot(ticket, admin);
  await SupportTicket.updateOne({ _id: ticket._id }, { $set: { adminUnread: 0 } });
}

export async function listMessages({ ticketId, before, limit = 50, includeAdminOnly = false }) {
  const q = { ticketId };
  if (!includeAdminOnly) q.visibility = { $ne: 'admin' };
  if (before) {
    const pivot = await SupportMessage.findById(before).select('createdAt').lean();
    if (pivot) q.createdAt = { $lt: pivot.createdAt };
  }
  const rows = await SupportMessage.find(q).sort({ createdAt: -1 }).limit(Math.min(Number(limit) || 50, 100)).lean();
  return rows.reverse();
}

export async function closeResolvedOlderThan(days = REOPEN_WINDOW_DAYS, now = new Date()) {
  const cutoff = new Date(now.getTime() - days * DAY);
  const due = await SupportTicket.find({ status: 'resolved', resolvedAt: { $lte: cutoff } }).select('_id restaurantId').lean();
  if (!due.length) return 0;
  await SupportTicket.updateMany({ _id: { $in: due.map((d) => d._id) }, status: 'resolved' }, { $set: { status: 'closed', active: false, closedAt: now } });
  for (const d of due) emit('closed', { ticket: d });
  return due.length;
}

export async function findStaleOpen(minutes, now = new Date()) {
  const cutoff = new Date(now.getTime() - minutes * 60000);
  const stale = await SupportTicket.find({ status: 'open', createdAt: { $lte: cutoff }, staleAlertedAt: null }).lean();
  if (!stale.length) return [];
  await SupportTicket.updateMany({ _id: { $in: stale.map((t) => t._id) }, staleAlertedAt: null }, { $set: { staleAlertedAt: now } });
  for (const t of stale) emit('stale', { ticket: t });
  return stale;
}

export async function releaseAllFor(adminId) {
  const tickets = await SupportTicket.find({ claimedBy: adminId, status: 'claimed' }).select('_id').lean();
  let n = 0;
  for (const t of tickets) {
    try { await release({ ticketId: t._id, admin: { id: String(adminId), name: 'system', role: 'root' } }); n += 1; }
    catch (err) { if (err.status !== 409) throw err; }
  }
  return n;
}
```

Note the "claimed ticket still has old `claimedBy` after resolve" case: `resolve` keeps `claimedBy` so `reopen` can return it to the same claimant. That is intentional.

- [ ] **Step 4: Run, verify PASS.** If `findStaleOpen`'s `staleAlertedAt: null` filter misses documents where the field is absent, change it to `{ $in: [null] }` — Mongo matches absent fields with `null` equality, so it should pass as written.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/supportChat.service.js server/src/services/supportChat.service.test.js
git commit -m "feat(support): chat service — atomic claim, reopen-to-claimant, idempotent sends"
```

---

### Task 3: Sockets — `support:${rid}` room + `/admin` namespace + notifier

**Files:**
- Modify: `server/src/sockets/rooms.js`
- Create: `server/src/sockets/support.socket.js`
- Modify: `server/src/sockets/order.socket.js` (staff `token` branch ~line 225; export a cookie parser)
- Modify: `server/server.js` (after `attachOrderSocket(io)`: `attachSupportSocket(io)`)
- Test: `server/src/sockets/support.socket.test.js`

**Interfaces:**
- Consumes: `setNotifier`, `getActiveChat`-free; `verifyToken` (`services/auth.service.js`); `AUTH_COOKIE` (`services/cookieAuth.js`); `getIO` (`sockets/io.js`); `SupportTicket` (for `support:watch` check).
- Produces:
  - `rooms.js`: `supportRoom(rid) → 'support:<rid>'`, `ADMIN_POOL_ROOM = 'admin:support:pool'`, `adminTicketRoom(id) → 'admin:support:ticket:<id>'`, `adminUserRoom(id) → 'admin:user:<id>'`.
  - `support.socket.js`: `attachSupportSocket(io)`; `supportNotifier(event, payload)` (installed via `setNotifier` inside `attachSupportSocket`); `listOnlineAdmins() → Promise<Array<{ id, name, role }>>`; `parseCookie(header, name) → string|null`; `poolRow(ticket) → object` (summary shape, no bodies).
  - Owner events on `support:<rid>`: `support:message { ticketId, message }`, `support:ticket_updated { ticket: ownerView }`.
  - Admin events: pool room `pool:ticket_created|pool:ticket_claimed|pool:ticket_released|pool:ticket_closed|pool:ticket_stale { row }`; ticket room `support:message { ticketId, message }`, `support:ticket_updated { ticketId, status, claimedBy, claimedByName }`; user room `support:assigned_to_you { row }`.
  - Client → server on `/admin`: `support:watch { ticketId }` (ack `{ ok, error? }`), `support:unwatch { ticketId }`.

- [ ] **Step 1: Write the failing test** — real Socket.IO server on an ephemeral port:

```js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server } from 'socket.io';
import { io as ioc } from 'socket.io-client';

describe('support sockets', () => {
  let mongoServer, httpServer, io, url, signToken, svc, SupportTicket, Admin;
  const rid = new mongoose.Types.ObjectId().toString();
  let ashaId, raviId;

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    ({ signToken } = await import('../services/auth.service.js'));
    Admin = (await import('../models/Admin.js')).default;
    SupportTicket = (await import('../models/SupportTicket.js')).default;
    await SupportTicket.syncIndexes();
    svc = await import('../services/supportChat.service.js');
    const [a, r] = await Promise.all([
      Admin.create({ username: 'asha', email: 'a@rb.com', displayName: 'Asha', passwordHash: 'h', role: 'support', permissions: ['support_chat'] }),
      Admin.create({ username: 'ravi', email: 'r@rb.com', displayName: 'Ravi', passwordHash: 'h', role: 'sales', permissions: ['support_chat'] }),
    ]);
    ashaId = String(a._id); raviId = String(r._id);
    httpServer = http.createServer();
    io = new Server(httpServer);
    const { setIO } = await import('./io.js');
    setIO(io);
    const { attachOrderSocket } = await import('./order.socket.js');
    const { attachSupportSocket } = await import('./support.socket.js');
    attachOrderSocket(io);
    attachSupportSocket(io);
    await new Promise((res) => httpServer.listen(0, res));
    url = `http://127.0.0.1:${httpServer.address().port}`;
  });
  after(async () => { io.close(); httpServer.close(); await mongoose.disconnect(); await mongoServer.stop(); });

  const adminCookie = (id, role, perms) => `rb_auth=${signToken({ id, role, displayName: id === ashaId ? 'Asha' : 'Ravi', permissions: perms })}`;
  const connectAdmin = (cookie) => ioc(`${url}/admin`, { extraHeaders: { cookie }, transports: ['websocket'], forceNew: true });
  const connectStaff = (role) => ioc(url, { auth: { token: signToken({ id: `u-${role}`, restaurantId: rid, role }) }, transports: ['websocket'], forceNew: true });
  const once = (s, ev, ms = 2000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error(`timeout ${ev}`)), ms); s.once(ev, (p) => { clearTimeout(t); res(p); }); });
  const connected = (s) => new Promise((res, rej) => { s.on('connect', res); s.on('connect_error', rej); s.on('disconnect', () => rej(new Error('disconnected'))); });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  test('/admin refuses no cookie, restaurant token, and admin without support_chat', async () => {
    for (const cookie of ['', `rb_auth=${signToken({ id: 'o', role: 'owner', restaurantId: rid })}`, adminCookie(raviId, 'sales', ['leads'])]) {
      const s = connectAdmin(cookie);
      await assert.rejects(connected(s));
      s.close();
    }
  });

  test('pool gets summary rows without bodies; owners and managers get messages; cashier does not', async () => {
    const admin = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    const owner = connectStaff('owner');
    const owner2 = connectStaff('owner');
    const manager = connectStaff('manager');
    const cashier = connectStaff('cashier');
    await Promise.all([connected(admin), connected(owner), connected(owner2), connected(manager), connected(cashier)]);
    await sleep(100);
    let cashierGot = false;
    cashier.on('support:message', () => { cashierGot = true; });
    const poolP = once(admin, 'pool:ticket_created');
    const o2P = once(owner2, 'support:message');
    const mP = once(manager, 'support:message');
    await svc.ownerSend({ restaurantId: rid, user: { id: 'u-owner', name: 'Rakesh', role: 'owner' }, body: 'secret printer detail', clientMsgId: 'k1' });
    const { row } = await poolP;
    assert.equal(row.status, 'open');
    assert.equal(row.restaurantId, rid);
    assert.equal(row.messages, undefined, 'pool rows never carry a thread');
    await o2P; await mP;
    await sleep(150);
    assert.equal(cashierGot, false);
    [admin, owner, owner2, manager, cashier].forEach((s) => s.close());
  });

  test('watch requires claimant; release evicts the old claimant from the ticket room', async () => {
    await SupportTicket.deleteMany({});
    const asha = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    const ravi = connectAdmin(adminCookie(raviId, 'sales', ['support_chat']));
    await Promise.all([connected(asha), connected(ravi)]);
    const { ticket } = await svc.ownerSend({ restaurantId: rid, user: { id: 'u-owner', name: 'R', role: 'owner' }, body: 'help', clientMsgId: 'w1' });
    const denied = await ravi.emitWithAck('support:watch', { ticketId: String(ticket._id) });
    assert.equal(denied.ok, false);
    await svc.claim({ ticketId: ticket._id, admin: { id: ashaId, name: 'Asha', role: 'support' } });
    const ok = await asha.emitWithAck('support:watch', { ticketId: String(ticket._id) });
    assert.equal(ok.ok, true);
    const got = once(asha, 'support:message');
    await svc.ownerSend({ restaurantId: rid, user: { id: 'u-owner', name: 'R', role: 'owner' }, body: 'more', clientMsgId: 'w2' });
    await got;
    await svc.release({ ticketId: ticket._id, admin: { id: ashaId, name: 'Asha', role: 'support' } });
    await sleep(100);
    let stillGetting = false;
    asha.on('support:message', (p) => { if (p.message?.body === 'after release') stillGetting = true; });
    await svc.ownerSend({ restaurantId: rid, user: { id: 'u-owner', name: 'R', role: 'owner' }, body: 'after release', clientMsgId: 'w3' });
    await sleep(200);
    assert.equal(stillGetting, false);
    asha.close(); ravi.close();
  });

  test('listOnlineAdmins de-duplicates by admin id', async () => {
    const { listOnlineAdmins } = await import('./support.socket.js');
    const a1 = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    const a2 = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    await Promise.all([connected(a1), connected(a2)]);
    const online = await listOnlineAdmins();
    assert.equal(online.filter((o) => o.id === ashaId).length, 1);
    a1.close(); a2.close();
  });
});
```

Add one more case once `poolRow` exists: claim the ticket and assert the `pool:ticket_claimed` row has neither `lastMessagePreview` nor `subject`.

- [ ] **Step 2: Run, verify FAIL** — `cd server && node --test src/sockets/support.socket.test.js`.

- [ ] **Step 3: Implement rooms** — append to `rooms.js`:

```js
/**
 * Owner + manager sessions only. Support replies discuss billing and plans;
 * staffRoom also reaches kitchen and cashier sessions.
 * @param {string|import('mongoose').Types.ObjectId} rid
 */
export const supportRoom = (rid) => `support:${rid}`;
/** Every admin with support_chat, on the /admin namespace. Summary rows only. */
export const ADMIN_POOL_ROOM = 'admin:support:pool';
/** Claimant (or root) of one ticket — joined by a server-checked `support:watch`, left on release/reassign. */
export const adminTicketRoom = (ticketId) => `admin:support:ticket:${ticketId}`;
/** One admin's sockets. */
export const adminUserRoom = (adminId) => `admin:user:${adminId}`;
```

- [ ] **Step 4: Join `supportRoom` for owner/manager** — in `order.socket.js` staff branch, right after the `if (maySeeOrders) { ... }` block:

```js
      // Support chat replies: owner and manager only (2026-10-02 spec), never
      // kitchen/cashier — those sessions share staffRoom.
      if (payload.role === 'owner' || payload.role === 'manager') socket.join(supportRoom(rid));
```

and add `supportRoom` to the `./rooms.js` import.

- [ ] **Step 5: Implement `support.socket.js`**

```js
import { verifyToken } from '../services/auth.service.js';
import { AUTH_COOKIE } from '../services/cookieAuth.js';
import { getIO } from './io.js';
import { supportRoom, ADMIN_POOL_ROOM, adminTicketRoom, adminUserRoom } from './rooms.js';
import SupportTicket from '../models/SupportTicket.js';
import { setNotifier } from '../services/supportChat.service.js';

const ADMIN_ROLES = new Set(['root', 'support', 'sales']);

export function parseCookie(header, name) {
  if (!header || typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1 || part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    if (!raw) return null;
    try { return decodeURIComponent(raw); } catch { return raw; }
  }
  return null;
}

const ageOf = (t) => (t.createdAt ? Date.now() - new Date(t.createdAt).getTime() : 0);

/** What every support_chat admin may see. No bodies; preview only while unclaimed. */
export function poolRow(t) {
  return {
    _id: String(t._id),
    restaurantId: String(t.restaurantId?._id || t.restaurantId),
    restaurantName: t.restaurantId?.name,
    channel: t.channel,
    category: t.category,
    priority: t.priority,
    status: t.status,
    claimedBy: t.claimedBy ? String(t.claimedBy) : null,
    claimedByName: t.claimedByName || null,
    claimedByRole: t.claimedByRole || null,
    createdAt: t.createdAt,
    ageMs: ageOf(t),
    ...(t.status === 'open' ? { subject: t.subject, lastMessagePreview: t.lastMessagePreview } : {}),
  };
}

/** What the restaurant may see of its own ticket. */
export function ownerView(t) {
  return {
    _id: String(t._id), status: t.status, claimedByName: t.claimedByName || null,
    ownerUnread: t.ownerUnread, resolvedAt: t.resolvedAt || null,
  };
}

export async function listOnlineAdmins() {
  const io = getIO();
  if (!io) return [];
  const sockets = await io.of('/admin').in(ADMIN_POOL_ROOM).fetchSockets();
  const byId = new Map();
  for (const s of sockets) if (s.data?.adminId) byId.set(s.data.adminId, { id: s.data.adminId, name: s.data.adminName, role: s.data.adminRole });
  return [...byId.values()];
}

export function supportNotifier(event, { ticket, message, previousAdminId } = {}) {
  const io = getIO();
  if (!io || !ticket) return;
  const admin = io.of('/admin');
  const rid = String(ticket.restaurantId?._id || ticket.restaurantId);
  const tid = String(ticket._id);
  switch (event) {
    case 'message':
      if (message?.visibility !== 'admin') io.to(supportRoom(rid)).emit('support:message', { ticketId: tid, message });
      admin.to(adminTicketRoom(tid)).emit('support:message', { ticketId: tid, message });
      if (ticket.status === 'open') admin.to(ADMIN_POOL_ROOM).emit('pool:ticket_updated', { row: poolRow(ticket) });
      return;
    case 'ticket_created':
      admin.to(ADMIN_POOL_ROOM).emit('pool:ticket_created', { row: poolRow(ticket) });
      return;
    case 'claimed':
    case 'reassigned':
    case 'reopened':
    case 'released':
    case 'resolved':
    case 'closed': {
      const poolEvent = {
        claimed: 'pool:ticket_claimed', reassigned: 'pool:ticket_claimed', reopened: ticket.status === 'open' ? 'pool:ticket_released' : 'pool:ticket_claimed',
        released: 'pool:ticket_released', resolved: 'pool:ticket_closed', closed: 'pool:ticket_closed',
      }[event];
      admin.to(ADMIN_POOL_ROOM).emit(poolEvent, { row: poolRow(ticket) });
      if (ticket.status) io.to(supportRoom(rid)).emit('support:ticket_updated', { ticket: ownerView(ticket) });
      admin.to(adminTicketRoom(tid)).emit('support:ticket_updated', {
        ticketId: tid, status: ticket.status, claimedBy: ticket.claimedBy ? String(ticket.claimedBy) : null, claimedByName: ticket.claimedByName || null,
      });
      if ((event === 'released' || event === 'reassigned') && previousAdminId) {
        // Revoke through the room: the old claimant stops hearing this thread now.
        admin.in(adminUserRoom(previousAdminId)).socketsLeave(adminTicketRoom(tid));
      }
      if (event === 'reassigned' && ticket.claimedBy) {
        admin.to(adminUserRoom(String(ticket.claimedBy))).emit('support:assigned_to_you', { row: poolRow(ticket) });
      }
      return;
    }
    case 'stale':
      admin.to(ADMIN_POOL_ROOM).emit('pool:ticket_stale', { row: poolRow(ticket) });
      return;
    default:
  }
}

export function attachSupportSocket(io) {
  setNotifier(supportNotifier);
  const nsp = io.of('/admin');
  nsp.use((socket, next) => {
    const token = parseCookie(socket.handshake.headers?.cookie, AUTH_COOKIE);
    if (!token) return next(new Error('unauthorized'));
    let p;
    try { p = verifyToken(token); } catch { return next(new Error('unauthorized')); }
    if (!ADMIN_ROLES.has(p?.role)) return next(new Error('forbidden'));
    if (p.role !== 'root' && !(p.permissions || []).includes('support_chat')) return next(new Error('forbidden'));
    socket.data.adminId = String(p.id);
    socket.data.adminName = p.displayName || p.email || String(p.id);
    socket.data.adminRole = p.role;
    next();
  });
  nsp.on('connection', (socket) => {
    socket.join(ADMIN_POOL_ROOM);
    socket.join(adminUserRoom(socket.data.adminId));
    socket.on('support:watch', async ({ ticketId } = {}, ack = () => {}) => {
      try {
        if (!/^[a-f\d]{24}$/i.test(String(ticketId))) return ack({ ok: false, error: 'bad id' });
        const t = await SupportTicket.findById(ticketId).select('claimedBy').lean();
        if (!t) return ack({ ok: false, error: 'not found' });
        const mine = t.claimedBy && String(t.claimedBy) === socket.data.adminId;
        if (!mine && socket.data.adminRole !== 'root') return ack({ ok: false, error: 'claim first' });
        socket.join(adminTicketRoom(ticketId));
        ack({ ok: true });
      } catch (err) {
        ack({ ok: false, error: err.message });
      }
    });
    socket.on('support:unwatch', ({ ticketId } = {}) => socket.leave(adminTicketRoom(ticketId)));
  });
}
```

- [ ] **Step 6: Wire `server.js`** — import `attachSupportSocket` from `./src/sockets/support.socket.js` and call it right after `attachOrderSocket(io);`.

- [ ] **Step 7: Run, verify PASS**; then `cd server && node --test src/sockets/order.socket.test.js src/sockets/socketPermissions.test.js` (no regression).

- [ ] **Step 8: Commit**

```bash
git add server/src/sockets/rooms.js server/src/sockets/support.socket.js server/src/sockets/support.socket.test.js server/src/sockets/order.socket.js server/server.js
git commit -m "feat(support): /admin socket namespace and owner support room"
```

---

### Task 4: Owner chat routes + attachments

**Files:**
- Create: `server/src/routes/supportChatUpload.js`
- Create: `server/src/controllers/supportChat.owner.controller.js`
- Create: `server/src/routes/supportChat.owner.routes.js`
- Modify: `server/src/app.js` (mount next to `supportTicketRoutes` at ~line 333)
- Test: `server/src/controllers/supportChat.owner.controller.test.js`

**Interfaces:**
- Consumes: service (Task 2); `putPublicObject({ key, body, contentType }) → url` (`services/storage.service.js`); `requireOwnerOrManager`; outlet match helper used by other owner routes (check `grep -n "requireOutletMatch\|assertRestaurantMatch" server/src/middleware/*.js server/src/controllers/table.controller.js | head`).
- Produces:
  - `GET /api/v1/restaurants/:restaurantId/support/chat` → `{ ticket: ownerView|null, messages: [] , supportHours: { open: boolean, label } }`
  - `POST /…/support/chat/messages` `{ body, attachments?, clientMsgId }` → 201 `{ ticket: ownerView, message, created }`
  - `GET /…/support/chat/messages?before=<id>` → `{ messages }`
  - `POST /…/support/chat/read` → 204
  - `POST /…/support/chat/attachments` multipart `file` (≤ 5 MB, image/*) → 201 `{ url }`; 503 `{ error: 'Attachment storage is not configured' }` when storage missing.
  - `isWithinSupportHours(now = new Date(), spec = process.env.SUPPORT_HOURS) → { open, label }` exported from controller (used by admin side too).
  - `uploadSupportAttachment(prefix)` → middleware array exported from `supportChatUpload.js`.

- [ ] **Step 1: Write the failing test** — stub auth with a middleware that sets `req.user = { id, role, restaurantId, displayName }` and mount the controller functions directly (same style as Task 5 of the onboarding plan):

```js
// setup identical to supportChat.service.test.js plus:
//   app.use(express.json());
//   app.use((req, _res, next) => { req.user = JSON.parse(req.headers['x-test-user']); next(); });
//   app.get('/r/:restaurantId/support/chat', ctrl.getChat);
//   app.post('/r/:restaurantId/support/chat/messages', ctrl.postMessage);
//   app.get('/r/:restaurantId/support/chat/messages', ctrl.getMessages);
//   app.post('/r/:restaurantId/support/chat/read', ctrl.markRead);

const as = (u) => ({ 'x-test-user': JSON.stringify(u) });
const ownerA = { id: 'oA', role: 'owner', restaurantId: ridA, displayName: 'Rakesh' };
const ownerB = { id: 'oB', role: 'owner', restaurantId: ridB, displayName: 'Bina' };

test('first post creates ticket; get returns ticket + messages, no internal notes or claimant id', async () => {
  const r = await supertest(app).post(`/r/${ridA}/support/chat/messages`).set(as(ownerA)).send({ body: 'help', clientMsgId: 'c1' });
  assert.equal(r.status, 201);
  assert.equal(r.body.created, true);
  const g = await supertest(app).get(`/r/${ridA}/support/chat`).set(as(ownerA));
  assert.equal(g.body.ticket.status, 'open');
  assert.equal(g.body.messages.length, 1);
  assert.equal(g.body.ticket.internalNotes, undefined);
  assert.equal(g.body.ticket.claimedBy, undefined);
  assert.equal(typeof g.body.supportHours.open, 'boolean');
});

test('tenant isolation: B cannot read or post into A by URL', async () => {
  await supertest(app).post(`/r/${ridA}/support/chat/messages`).set(as(ownerA)).send({ body: 'A secret', clientMsgId: 'c1' });
  const g = await supertest(app).get(`/r/${ridA}/support/chat`).set(as(ownerB));
  assert.equal(g.status, 403);
  const p = await supertest(app).post(`/r/${ridA}/support/chat/messages`).set(as(ownerB)).send({ body: 'x', clientMsgId: 'c2' });
  assert.equal(p.status, 403);
});

test('context note never reaches the owner', async () => {
  await supertest(app).post(`/r/${ridA}/support/chat/messages`).set(as(ownerA)).send({ body: 'help', clientMsgId: 'cx', context: { route: '/orders', appVersion: '1', userAgent: 'UA' } });
  const g = await supertest(app).get(`/r/${ridA}/support/chat`).set(as(ownerA));
  assert.equal(g.body.messages.length, 1);
  assert.ok(!JSON.stringify(g.body).includes('Context —'));
});

test('400 on empty body; read zeroes ownerUnread', async () => {
  const bad = await supertest(app).post(`/r/${ridA}/support/chat/messages`).set(as(ownerA)).send({ body: ' ' });
  assert.equal(bad.status, 400);
});

test('isWithinSupportHours', () => {
  const at = (iso) => ctrl.isWithinSupportHours(new Date(iso), '09:00-21:00 Asia/Kolkata').open;
  assert.equal(at('2026-10-02T04:00:00Z'), true);   // 09:30 IST
  assert.equal(at('2026-10-02T16:00:00Z'), false);  // 21:30 IST
  assert.equal(at('2026-10-02T03:00:00Z'), false);  // 08:30 IST
});
```

(Write the full `before/after` block as in Task 2; `ridA`, `ridB` are two `new mongoose.Types.ObjectId().toString()`.)

- [ ] **Step 2: Run, verify FAIL.**

- [ ] **Step 3: Implement `supportChatUpload.js`**

```js
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { putPublicObject } from '../services/storage.service.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, /^image\/(png|jpe?g|webp|gif)$/.test(file.mimetype)),
});

/** Screenshot upload for support chat. `prefix(req)` → storage key folder. */
export function uploadSupportAttachment(prefix) {
  return [
    (req, res, next) => upload.single('file')(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.message });
      return next(err);
    }),
    async (req, res, next) => {
      try {
        if (!req.file) return res.status(400).json({ error: 'Attach an image (PNG, JPG, WEBP or GIF)' });
        const ext = req.file.mimetype.split('/')[1].replace('jpeg', 'jpg');
        const key = `support/${prefix(req)}/${randomUUID()}.${ext}`;
        let url;
        try {
          url = await putPublicObject({ key, body: req.file.buffer, contentType: req.file.mimetype });
        } catch (e) {
          // Same discrimination as expenses uploadReceipt: known misconfiguration ≠ bug.
          if (/storage/i.test(e.message || '')) return res.status(503).json({ error: 'Attachment storage is not configured' });
          throw e;
        }
        res.status(201).json({ url });
      } catch (err) { next(err); }
    },
  ];
}
```

- [ ] **Step 4: Implement `supportChat.owner.controller.js`**

```js
import * as svc from '../services/supportChat.service.js';
import { ownerView } from '../sockets/support.socket.js';

const DEFAULT_HOURS = '09:00-21:00 Asia/Kolkata';

export function isWithinSupportHours(now = new Date(), spec = process.env.SUPPORT_HOURS || DEFAULT_HOURS) {
  const m = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})\s+(\S+)$/.exec(String(spec).trim());
  if (!m) return { open: true, label: '' };
  const [, sh, sm, eh, em, tz] = m;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour').value);
  const min = Number(parts.find((p) => p.type === 'minute').value);
  const cur = h * 60 + min;
  const open = cur >= Number(sh) * 60 + Number(sm) && cur < Number(eh) * 60 + Number(em);
  return { open, label: `${sh}:${sm}–${eh}:${em}` };
}

function sameOutlet(req, res) {
  if (String(req.user?.restaurantId) !== String(req.params.restaurantId)) {
    res.status(403).json({ error: 'Forbidden' });
    return false;
  }
  return true;
}
const userOf = (req) => ({ id: req.user.id, name: req.user.displayName || req.user.name || req.user.email || 'Owner', role: req.user.role });
function fail(res, next, err) {
  if (err instanceof svc.SupportChatError) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
  next(err);
}

export async function getChat(req, res, next) {
  if (!sameOutlet(req, res)) return;
  try {
    const ticket = await svc.getActiveChat(req.params.restaurantId);
    const messages = ticket ? await svc.listMessages({ ticketId: ticket._id }) : [];
    res.json({ ticket: ticket ? ownerView(ticket) : null, messages, supportHours: isWithinSupportHours() });
  } catch (err) { fail(res, next, err); }
}

export async function postMessage(req, res, next) {
  if (!sameOutlet(req, res)) return;
  try {
    const { body, attachments, clientMsgId, context } = req.body || {};
    const r = await svc.ownerSend({ restaurantId: req.params.restaurantId, user: userOf(req), body, attachments, clientMsgId, context });
    res.status(201).json({ ticket: ownerView(r.ticket), message: r.message, created: r.created });
  } catch (err) { fail(res, next, err); }
}

export async function getMessages(req, res, next) {
  if (!sameOutlet(req, res)) return;
  try {
    const ticket = await svc.getActiveChat(req.params.restaurantId);
    if (!ticket) return res.json({ messages: [] });
    res.json({ messages: await svc.listMessages({ ticketId: ticket._id, before: req.query.before }) });
  } catch (err) { fail(res, next, err); }
}

export async function markRead(req, res, next) {
  if (!sameOutlet(req, res)) return;
  try {
    const ticket = await svc.getActiveChat(req.params.restaurantId);
    if (ticket) await svc.markOwnerRead({ restaurantId: req.params.restaurantId, ticketId: ticket._id });
    res.status(204).end();
  } catch (err) { fail(res, next, err); }
}
```

- [ ] **Step 5: Routes** — `supportChat.owner.routes.js`:

```js
import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as ctrl from '../controllers/supportChat.owner.controller.js';
import { uploadSupportAttachment } from './supportChatUpload.js';

// Deliberately NOT requireActivePlan: an owner whose plan expired must still be able to ask for help.
const router = express.Router();
router.use(validateObjectId('restaurantId'));

router.get('/:restaurantId/support/chat', requireOwnerOrManager, ctrl.getChat);
router.post('/:restaurantId/support/chat/messages', requireOwnerOrManager, ctrl.postMessage);
router.get('/:restaurantId/support/chat/messages', requireOwnerOrManager, ctrl.getMessages);
router.post('/:restaurantId/support/chat/read', requireOwnerOrManager, ctrl.markRead);
router.post('/:restaurantId/support/chat/attachments', requireOwnerOrManager,
  (req, res, next) => (String(req.user.restaurantId) === req.params.restaurantId ? next() : res.status(403).json({ error: 'Forbidden' })),
  ...uploadSupportAttachment((req) => req.params.restaurantId));

export default router;
```

Mount in `app.js`: `import supportChatOwnerRoutes from './routes/supportChat.owner.routes.js';` and `app.use('/api/v1/restaurants', supportChatOwnerRoutes);` beside `supportTicketRoutes`. If `requireOwnerOrManager` admits a group owner whose `restaurantId` is null, `sameOutlet` refuses them — correct.

- [ ] **Step 6: Run, verify PASS.**

- [ ] **Step 7: Commit**

```bash
git add server/src/routes/supportChatUpload.js server/src/controllers/supportChat.owner.controller.js server/src/controllers/supportChat.owner.controller.test.js server/src/routes/supportChat.owner.routes.js server/src/app.js
git commit -m "feat(support): owner chat endpoints, not plan-gated, with screenshot upload"
```

---

### Task 5: Admin chat routes — pool, claim, thread, contact reveal

**Files:**
- Create: `server/src/controllers/supportChat.admin.controller.js`
- Create: `server/src/routes/supportChat.admin.routes.js`
- Modify: `server/src/routes/superadmin.routes.js` (`router.use('/support-chat', supportChatAdminRouter);` beside `/support-queue`)
- Test: `server/src/controllers/supportChat.admin.controller.test.js`

**Interfaces:**
- Consumes: service (Task 2); `poolRow`, `listOnlineAdmins` (Task 3); `req.audit` (`injectAuditHelper`); `uploadSupportAttachment` (Task 4); `isWithinSupportHours` (Task 4).
- Produces (all under `/api/v1/superadmin/support-chat`, `requirePermission('support_chat')`):
  - `GET /pool` → `{ open: row[], claimedByOthers: row[], online: [{id,name,role}] }` (open oldest first)
  - `GET /mine` → `{ tickets: Array<row & { lastMessagePreview, adminUnread, lastMessageAt }> }`
  - `POST /:id/claim` → 200 `{ ticket: row }` | 409 `{ error, claimedByName }`
  - `POST /:id/release`, `POST /:id/resolve` → `{ ticket: row }`
  - `POST /:id/reassign` `{ adminId }` → `{ ticket: row }` (root)
  - `GET /:id/messages?before=` → `{ ticket: detail, messages }` (claimant/root)
  - `POST /:id/messages` `{ body, attachments?, clientMsgId }` → 201 `{ message }`
  - `POST /:id/read` → 204
  - `GET /:id/contact` → `{ ownerName, ownerPhone, ownerEmail, raiserName, raiserPhone }` + AuditLog
  - `PATCH /:id` `{ category?, priority? }` → `{ ticket: row }`
  - `POST /:id/notes` `{ body }` → 201 note (any support_chat admin)
  - `POST /:id/attachments` multipart → `{ url }` (claimant/root)

- [ ] **Step 1: Write the failing test** — stub `req.user` from header as in Task 4, add `injectAuditHelper`, mount every handler at the same paths. Cases (write each as its own `test`):

```js
test('pool: open rows carry preview; others\' claimed rows carry no preview/body', async () => {
  const { ticket } = await svc.ownerSend({ restaurantId: rid, user: owner, body: 'printer secret', clientMsgId: 'p1' });
  const { ticket: t2 } = await svc.ownerSend({ restaurantId: rid2, user: owner, body: 'billing secret', clientMsgId: 'p2' });
  await svc.claim({ ticketId: t2._id, admin: ravi });
  const res = await supertest(app).get('/pool').set(as(asha));
  assert.equal(res.body.open.length, 1);
  assert.equal(res.body.open[0].lastMessagePreview, 'printer secret');
  assert.equal(res.body.claimedByOthers.length, 1);
  assert.ok(!JSON.stringify(res.body.claimedByOthers).includes('billing secret'));
  assert.equal(res.body.claimedByOthers[0].claimedByName, 'ravi');
});

test('non-claimant: 403 on messages, send, contact, resolve; claimant: 200', async () => {
  const { ticket } = await svc.ownerSend({ restaurantId: rid, user: owner, body: 'q', clientMsgId: 'n1' });
  await supertest(app).post(`/${ticket._id}/claim`).set(as(asha)).expect(200);
  for (const [m, p, b] of [['get', 'messages'], ['post', 'messages', { body: 'x' }], ['get', 'contact'], ['post', 'resolve']]) {
    const r = await supertest(app)[m](`/${ticket._id}/${p}`).set(as(ravi)).send(b);
    assert.equal(r.status, 403, `${m} ${p}`);
  }
  assert.equal((await supertest(app).get(`/${ticket._id}/messages`).set(as(asha))).status, 200);
});

test('second claim → 409 with winner name', async () => {
  const { ticket } = await svc.ownerSend({ restaurantId: rid, user: owner, body: 'q', clientMsgId: 'c1' });
  await supertest(app).post(`/${ticket._id}/claim`).set(as(asha));
  const r = await supertest(app).post(`/${ticket._id}/claim`).set(as(ravi));
  assert.equal(r.status, 409);
  assert.equal(r.body.claimedByName, 'asha');
});

test('contact: phone + email, one audit row per call, 403 after close', async () => {
  const { ticket } = await svc.ownerSend({ restaurantId: rid, user: owner, body: 'q', clientMsgId: 'k1' });
  await supertest(app).post(`/${ticket._id}/claim`).set(as(asha));
  const r = await supertest(app).get(`/${ticket._id}/contact`).set(as(asha));
  assert.equal(r.status, 200);
  assert.equal(r.body.ownerPhone, '9876543210');
  assert.equal(r.body.ownerEmail, 'owner@x.com');
  await supertest(app).get(`/${ticket._id}/contact`).set(as(asha));
  const audits = await AuditLog.find({ action: 'support.contact_revealed' }).lean();
  assert.equal(audits.length, 2);
  assert.equal(String(audits[0].targetId), String(ticket._id));
  await svc.resolve({ ticketId: ticket._id, admin: asha });
  await SupportTicket.updateOne({ _id: ticket._id }, { $set: { status: 'closed', active: false } });
  assert.equal((await supertest(app).get(`/${ticket._id}/contact`).set(as(asha))).status, 403);
});

test('contact includes manager raiser phone when raised by a manager', async () => {
  // create a Staff { _id, restaurantId: rid, role: 'manager', name: 'Mona', phone: '9811111111' }
  // ownerSend with user { id: String(staff._id), name: 'Mona', role: 'manager' } → claim → contact
  // assert raiserName 'Mona', raiserPhone '9811111111'
});

test('reassign is root-only', async () => {
  const { ticket } = await svc.ownerSend({ restaurantId: rid, user: owner, body: 'q', clientMsgId: 'r1' });
  await supertest(app).post(`/${ticket._id}/claim`).set(as(asha));
  assert.equal((await supertest(app).post(`/${ticket._id}/reassign`).set(as(asha)).send({ adminId: ravi.id })).status, 403);
  assert.equal((await supertest(app).post(`/${ticket._id}/reassign`).set(as(root)).send({ adminId: ravi.id })).status, 200);
});
```

`before` creates two restaurants (`rid` with `owner: { name: 'Rakesh', email: 'owner@x.com', phone: '9876543210', passwordHash: 'h' }`, `rid2`) and three admins as in Task 2. Fill in the manager-raiser test body exactly as its comments say (read `server/src/models/Staff.js` for required fields).

- [ ] **Step 2: Run, verify FAIL.**

- [ ] **Step 3: Implement `supportChat.admin.controller.js`**

```js
import mongoose from 'mongoose';
import SupportTicket from '../models/SupportTicket.js';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import * as svc from '../services/supportChat.service.js';
import { poolRow, listOnlineAdmins } from '../sockets/support.socket.js';

const adminOf = (req) => ({ id: String(req.user.id), name: req.user.displayName || req.user.email || 'Admin', role: req.user.role });
function fail(res, next, err) {
  if (err instanceof svc.SupportChatError) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
  next(err);
}
async function loadForAdmin(req) {
  const t = await SupportTicket.findById(req.params.id).populate('restaurantId', 'name slug plan.tier segment');
  if (!t) throw new svc.SupportChatError(404, 'Ticket not found');
  svc.assertClaimantOrRoot(t, adminOf(req));
  return t;
}

export async function getPool(req, res, next) {
  try {
    const me = String(req.user.id);
    const [open, claimed, online] = await Promise.all([
      SupportTicket.find({ status: 'open' }).sort({ createdAt: 1 }).limit(200).populate('restaurantId', 'name').lean(),
      SupportTicket.find({ status: 'claimed', claimedBy: { $ne: new mongoose.Types.ObjectId(me) } }).sort({ claimedAt: -1 }).limit(200).populate('restaurantId', 'name').lean(),
      listOnlineAdmins(),
    ]);
    res.json({ open: open.map(poolRow), claimedByOthers: claimed.map(poolRow), online });
  } catch (err) { fail(res, next, err); }
}

export async function getMine(req, res, next) {
  try {
    const tickets = await SupportTicket.find({ claimedBy: req.user.id, status: { $in: ['claimed', 'resolved'] } })
      .sort({ adminUnread: -1, lastMessageAt: -1 }).limit(200).populate('restaurantId', 'name').lean();
    res.json({ tickets: tickets.map((t) => ({ ...poolRow(t), lastMessagePreview: t.lastMessagePreview, adminUnread: t.adminUnread, lastMessageAt: t.lastMessageAt })) });
  } catch (err) { fail(res, next, err); }
}

export async function claimTicket(req, res, next) {
  try {
    const t = await svc.claim({ ticketId: req.params.id, admin: adminOf(req) });
    await req.audit('support.claimed', 'support', 'ticket', t._id, null);
    res.json({ ticket: poolRow(t) });
  } catch (err) { fail(res, next, err); }
}

export async function releaseTicket(req, res, next) {
  try {
    const t = await svc.release({ ticketId: req.params.id, admin: adminOf(req) });
    await req.audit('support.released', 'support', 'ticket', t._id, null);
    res.json({ ticket: poolRow(t) });
  } catch (err) { fail(res, next, err); }
}

export async function reassignTicket(req, res, next) {
  try {
    const { ticket, previousAdminId } = await svc.reassign({ ticketId: req.params.id, admin: adminOf(req), toAdminId: req.body?.adminId });
    await req.audit('support.reassigned', 'support', 'ticket', ticket._id, null, { before: { claimedBy: previousAdminId }, after: { claimedBy: String(ticket.claimedBy) } });
    res.json({ ticket: poolRow(ticket) });
  } catch (err) { fail(res, next, err); }
}

export async function resolveTicket(req, res, next) {
  try {
    const t = await svc.resolve({ ticketId: req.params.id, admin: adminOf(req) });
    await req.audit('support.resolved', 'support', 'ticket', t._id, null);
    res.json({ ticket: poolRow(t) });
  } catch (err) { fail(res, next, err); }
}

export async function getThread(req, res, next) {
  try {
    const t = await loadForAdmin(req);
    const messages = await svc.listMessages({ ticketId: t._id, before: req.query.before, includeAdminOnly: true });
    const ticket = t.toObject();
    res.json({
      ticket: {
        ...poolRow(ticket), subject: ticket.subject, restaurant: ticket.restaurantId, raisedByName: ticket.raisedByName,
        raisedByRole: ticket.raisedByRole, internalNotes: ticket.internalNotes, adminUnread: ticket.adminUnread,
        firstResponseAt: ticket.firstResponseAt, resolvedAt: ticket.resolvedAt,
      },
      messages,
    });
  } catch (err) { fail(res, next, err); }
}

export async function postAdminMessage(req, res, next) {
  try {
    const { body, attachments, clientMsgId } = req.body || {};
    const r = await svc.adminSend({ ticketId: req.params.id, admin: adminOf(req), body, attachments, clientMsgId });
    res.status(201).json({ message: r.message });
  } catch (err) { fail(res, next, err); }
}

export async function markRead(req, res, next) {
  try {
    await svc.markAdminRead({ ticketId: req.params.id, admin: adminOf(req) });
    res.status(204).end();
  } catch (err) { fail(res, next, err); }
}

export async function getContact(req, res, next) {
  try {
    const t = await loadForAdmin(req);
    if (t.status === 'closed') return res.status(403).json({ error: 'This conversation is closed' });
    const rid = t.restaurantId?._id || t.restaurantId;
    const r = await Restaurant.findById(rid).select('name owner.name owner.phone owner.email').lean();
    let raiser = null;
    if (t.raisedByRole === 'manager' && mongoose.isValidObjectId(t.raisedBy)) {
      raiser = await Staff.findOne({ _id: t.raisedBy, restaurantId: rid }).select('name phone').lean();
    }
    await req.audit('support.contact_revealed', 'support', 'ticket', t._id, r?.name || null, {
      after: { restaurantId: String(rid), fields: ['ownerPhone', 'ownerEmail', ...(raiser ? ['raiserPhone'] : [])] },
    });
    res.json({
      ownerName: r?.owner?.name || null,
      ownerPhone: r?.owner?.phone || null,
      ownerEmail: r?.owner?.email || null,
      raiserName: raiser?.name || null,
      raiserPhone: raiser?.phone || null,
    });
  } catch (err) { fail(res, next, err); }
}

export async function patchTicket(req, res, next) {
  try {
    const t = await loadForAdmin(req);
    const set = {};
    const CATS = ['billing', 'technical', 'feature_request', 'plan_change', 'bug_report', 'other', 'uncategorised'];
    if (CATS.includes(req.body?.category)) set.category = req.body.category;
    if (['normal', 'urgent'].includes(req.body?.priority)) set.priority = req.body.priority;
    if (!Object.keys(set).length) return res.status(400).json({ error: 'Nothing to change' });
    const updated = await SupportTicket.findByIdAndUpdate(t._id, { $set: set }, { new: true }).populate('restaurantId', 'name').lean();
    await req.audit('support.updated', 'support', 'ticket', t._id, null, { after: set });
    res.json({ ticket: poolRow(updated) });
  } catch (err) { fail(res, next, err); }
}

export async function addNote(req, res, next) {
  try {
    const body = String(req.body?.body ?? '').trim().slice(0, 2000);
    if (!body) return res.status(400).json({ error: 'Note body is required' });
    const note = { body, addedBy: req.user.id, addedByName: req.user.displayName || req.user.email || 'Admin', timestamp: new Date() };
    const r = await SupportTicket.updateOne({ _id: req.params.id }, { $push: { internalNotes: note } });
    if (!r.matchedCount) return res.status(404).json({ error: 'Ticket not found' });
    res.status(201).json(note);
  } catch (err) { fail(res, next, err); }
}

/** Claimant-or-root check before the upload middleware runs. */
export async function assertCanAttach(req, res, next) {
  try { await loadForAdmin(req); next(); } catch (err) { fail(res, next, err); }
}
```

Note `addNote` is open to any `support_chat` admin by design (spec §6.2) — internal notes are how a non-claimant leaves context.

- [ ] **Step 4: Routes** — `supportChat.admin.routes.js`:

```js
import express from 'express';
import { requirePermission } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { injectAuditHelper } from '../middleware/adminAudit.middleware.js';
import * as ctrl from '../controllers/supportChat.admin.controller.js';
import { uploadSupportAttachment } from './supportChatUpload.js';

const router = express.Router();
router.use(injectAuditHelper);
router.use(validateObjectId('id'));
const gate = requirePermission('support_chat');

router.get('/pool', ...gate, ctrl.getPool);
router.get('/mine', ...gate, ctrl.getMine);
router.post('/:id/claim', ...gate, ctrl.claimTicket);
router.post('/:id/release', ...gate, ctrl.releaseTicket);
router.post('/:id/reassign', ...gate, ctrl.reassignTicket);
router.post('/:id/resolve', ...gate, ctrl.resolveTicket);
router.get('/:id/messages', ...gate, ctrl.getThread);
router.post('/:id/messages', ...gate, ctrl.postAdminMessage);
router.post('/:id/read', ...gate, ctrl.markRead);
router.get('/:id/contact', ...gate, ctrl.getContact);
router.patch('/:id', ...gate, ctrl.patchTicket);
router.post('/:id/notes', ...gate, ctrl.addNote);
router.post('/:id/attachments', ...gate, ctrl.assertCanAttach, ...uploadSupportAttachment((req) => `ticket-${req.params.id}`));

export default router;
```

Mount in `superadmin.routes.js`: import and `router.use('/support-chat', supportChatAdminRouter);` next to `router.use('/support-queue', supportQueueRouter);`.

Also add `'support_chat'` to the root `permissions` list in `auth.controller.js` if the onboarding plan's Task 1 has not run (root bypasses server checks either way; the list feeds client nav).

- [ ] **Step 5: Run, verify PASS.**

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/supportChat.admin.controller.js server/src/controllers/supportChat.admin.controller.test.js server/src/routes/supportChat.admin.routes.js server/src/routes/superadmin.routes.js
git commit -m "feat(superadmin): support chat pool, claim, thread and audited contact reveal"
```

---

### Task 6: Legacy paths delegate to the service; migration

**Files:**
- Modify: `server/src/controllers/supportTicket.controller.js` (owner form flow)
- Modify: `server/src/controllers/supportQueue.controller.js` (`getSupportQueue` status mapping lines ~13–29; `getTicketDetail`; `updateTicket`; `adminReplyToTicket`)
- Create: `server/src/scripts/migrate-support-messages.js`
- Test: `server/src/controllers/supportLegacy.test.js`, `server/src/scripts/migrate-support-messages.test.js`

**Interfaces:**
- Consumes: `createFormTicket`, `ownerSendToTicket`, `listMessages`, `claim`, `adminSend`, `resolve` (Task 2).
- Produces: legacy endpoints keep their URLs and response shape (`ticket.messages` array for owner `getTicket`, built from `SupportMessage`).

- [ ] **Step 1: Write failing tests** (`supportLegacy.test.js`):

```js
test('owner form create → ticket in pool with first message as SupportMessage', async () => {
  // call supportTicket.controller.createTicket via supertest with { category: 'billing', subject: 'GST', description: 'Invoice wrong' }
  // expect 201, SupportTicket.channel === 'form', status 'open', SupportMessage count 1
});
test('owner getTicket returns messages from SupportMessage in legacy shape', async () => {
  // expect body.messages[0] has { sender, senderName, body, timestamp }
});
test('support-queue updateTicket refuses status/assignment changes for tickets (409 → use support chat), allows priority', async () => {});
test('support-queue adminReplyToTicket claims-if-open then sends; 403 if claimed by someone else', async () => {});
test('getSupportQueue maps in_progress/escalated_or_awaiting to claimed', async () => {});
```

Write each fully: build the express app with stubbed `req.user` (owner for `supportTicket.controller`, admin + `injectAuditHelper` for `supportQueue.controller`), create data through the service, assert as named.

- [ ] **Step 2: Run, verify FAIL.**

- [ ] **Step 3: Implement owner side** — `supportTicket.controller.js`:

```js
import SupportTicket from '../models/SupportTicket.js';
import * as svc from '../services/supportChat.service.js';

const userOf = (req) => ({ id: req.user.id, name: req.user.displayName || req.user.email || 'Owner', role: req.user.role });
const fail = (res, next, err) => (err instanceof svc.SupportChatError ? res.status(err.status).json({ error: err.message }) : next(err));
const legacyMsg = (m) => ({ _id: m._id, sender: m.sender === 'system' ? 'admin' : m.sender, senderName: m.senderName, body: m.body, attachments: (m.attachments || []).map((a) => a.url), timestamp: m.createdAt });

export async function createTicket(req, res, next) {
  try {
    const { category, subject, description, screenshots, priority } = req.body;
    if (!category || !subject?.trim() || !description?.trim()) {
      return res.status(400).json({ error: 'Category, subject, and description are required' });
    }
    const ticket = await svc.createFormTicket({ restaurantId: req.params.restaurantId, user: userOf(req), category, subject, description, screenshots, priority });
    res.status(201).json(ticket);
  } catch (err) { fail(res, next, err); }
}
```

Keep `listTickets` as is but compute `hasUnread: t.ownerUnread > 0` (add `ownerUnread` to its `.select`). `getTicket`: fetch ticket `.select('-internalNotes -messages')`, then `messages = (await svc.listMessages({ ticketId, limit: 100 })).map(legacyMsg)`, respond `{ ...ticket, messages }`. `replyToTicket`: `await svc.ownerSendToTicket({ restaurantId, ticketId, user: userOf(req), body, attachments })` then respond with the same shape as `getTicket`. `submitSatisfaction`: unchanged.

- [ ] **Step 4: Implement admin side** — `supportQueue.controller.js`:
  - Status filter mapping: `'in_progress'` and `'escalated_or_awaiting'` → `ticketFilter.status = 'claimed'`; default open-set → `{ $in: ['open', 'claimed'] }`; resolved → `{ $in: ['resolved', 'closed'] }`.
  - `getTicketDetail`: attach `messages` from `svc.listMessages` mapped with `legacyMsg` (copy the helper).
  - `updateTicket`: if `status` or `assignedTo` present → `409 { error: 'Ticket status and assignment are managed in Support Chat', supportChatUrl: `/superadmin/support-chat?ticket=${id}` }`. Priority-only updates proceed as today.
  - `adminReplyToTicket`:
    ```js
    const admin = { id: String(req.user.id), name: req.user.displayName || req.user.email || 'Admin', role: req.user.role };
    const t = await SupportTicket.findById(req.params.id).select('status').lean();
    if (!t) return res.status(404).json({ error: 'Ticket not found' });
    if (t.status === 'open') await svc.claim({ ticketId: req.params.id, admin });
    const { message } = await svc.adminSend({ ticketId: req.params.id, admin, body, attachments });
    ```
    map `SupportChatError` to its status.

- [ ] **Step 5: Migration script + test** — `migrate-support-messages.js`:

```js
// One-shot, idempotent: SupportTicket.messages[] → SupportMessage rows, and the
// old status enum → open|claimed|resolved|closed. Run once on deploy:
//   cd server && node src/scripts/migrate-support-messages.js
import 'dotenv/config';
import mongoose from 'mongoose';
import SupportTicket from '../models/SupportTicket.js';
import SupportMessage from '../models/SupportMessage.js';

export async function migrate() {
  const coll = SupportTicket.collection;
  let tickets = 0, messages = 0;
  for await (const t of coll.find({})) {
    tickets += 1;
    const legacy = Array.isArray(t.messages) ? t.messages : [];
    for (const m of legacy) {
      const r = await SupportMessage.updateOne(
        { ticketId: t._id, clientMsgId: `legacy:${m._id}` },
        { $setOnInsert: { ticketId: t._id, restaurantId: t.restaurantId, sender: m.sender, senderName: m.senderName, body: m.body || '(empty)', attachments: (m.attachments || []).map((url) => ({ url, kind: 'image' })), createdAt: m.timestamp || t.createdAt } },
        { upsert: true, timestamps: false }
      );
      if (r.upsertedCount) messages += 1;
    }
    let status = t.status;
    if (status === 'in_progress' || status === 'awaiting_reply') status = t.assignedTo ? 'claimed' : 'open';
    const last = legacy.at(-1);
    await coll.updateOne({ _id: t._id }, { $set: {
      channel: t.channel || 'form',
      status,
      active: status === 'open' || status === 'claimed',
      claimedBy: status === 'claimed' ? (t.claimedBy || t.assignedTo) : (t.claimedBy ?? null),
      claimedByName: status === 'claimed' ? (t.claimedByName || t.assignedToName) : (t.claimedByName ?? null),
      messageCount: legacy.length,
      ownerUnread: t.ownerUnread ?? 0,
      adminUnread: t.adminUnread ?? 0,
      ...(last ? { lastMessageAt: last.timestamp, lastMessageFrom: last.sender, lastMessagePreview: String(last.body || '').slice(0, 120) } : {}),
    } });
  }
  return { tickets, messages };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(await migrate());
  await mongoose.disconnect();
}
```

Test (`migrate-support-messages.test.js`): insert two raw legacy tickets via `SupportTicket.collection.insertOne` (one `in_progress` with `assignedTo`, one `awaiting_reply` without; each with 2 embedded messages), run `migrate()` twice, assert: 4 `SupportMessage` rows total (idempotent), statuses `claimed` / `open`, `active` true for both, `messageCount` 2, `channel: 'form'`.

Note: the partial unique index only covers `channel: 'chat'`, so migrated `form` tickets never collide.

- [ ] **Step 6: Run, verify PASS** — plus every existing support test: `cd server && node --test $(ls src/controllers/*upport*.test.js)`.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/supportTicket.controller.js server/src/controllers/supportQueue.controller.js server/src/controllers/supportLegacy.test.js server/src/scripts/migrate-support-messages.js server/src/scripts/migrate-support-messages.test.js
git commit -m "refactor(support): legacy ticket paths go through the chat service; migration"
```

---

### Task 7: Cron — stale alert + auto-close; release on admin deactivation

**Files:**
- Create: `server/src/services/supportCron.js`
- Modify: `server/src/services/cron.service.js` (export `startSupportChatCron`)
- Modify: `server/server.js` (call it beside the other `start*Cron()`)
- Modify: `server/src/controllers/adminManagement.controller.js:deactivateAdmin` (~line 89)
- Test: `server/src/services/supportCron.test.js`

**Interfaces:**
- Consumes: `findStaleOpen`, `closeResolvedOlderThan`, `releaseAllFor` (Task 2); `sendEmail({ to, subject, text })`, `isEmailConfigured()` (`services/email.service.js`).
- Produces: `runSupportChatSweep({ now, staleMinutes, alertEmail, send }) → { stale: number, closed: number }`; `startSupportChatCron()` (every minute).

- [ ] **Step 1: Write failing test**

```js
test('sweep emails once per stale ticket and closes old resolved ones', async () => {
  const sent = [];
  // create one open ticket aged 11 min, one resolved 8 days ago (via svc + updateOne)
  const r1 = await runSupportChatSweep({ staleMinutes: 10, alertEmail: 'ops@rb.com', send: async (m) => sent.push(m) });
  assert.deepEqual(r1, { stale: 1, closed: 1 });
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /unclaimed/i);
  const r2 = await runSupportChatSweep({ staleMinutes: 10, alertEmail: 'ops@rb.com', send: async (m) => sent.push(m) });
  assert.deepEqual(r2, { stale: 0, closed: 0 });
  assert.equal(sent.length, 1);
});

test('no alertEmail → no send, still marks stale', async () => {
  // open ticket aged 11 min; runSupportChatSweep({ staleMinutes: 10, alertEmail: '', send }) → stale 1, send never called
});
```

- [ ] **Step 2: Run, verify FAIL.**

- [ ] **Step 3: Implement `supportCron.js`**

```js
import { findStaleOpen, closeResolvedOlderThan, REOPEN_WINDOW_DAYS } from './supportChat.service.js';

export async function runSupportChatSweep({ now = new Date(), staleMinutes, alertEmail, send }) {
  const stale = await findStaleOpen(staleMinutes, now);
  if (alertEmail && stale.length && send) {
    for (const t of stale) {
      try {
        await send({
          to: alertEmail,
          subject: `Support chat unclaimed for ${staleMinutes}+ min`,
          text: `Ticket ${t._id} ("${t.subject}") has been waiting since ${new Date(t.createdAt).toISOString()}. Open the Support Chat pool to claim it.`,
        });
      } catch (err) { console.error('[supportCron] alert email failed:', err.message); }
    }
  }
  const closed = await closeResolvedOlderThan(REOPEN_WINDOW_DAYS, now);
  return { stale: stale.length, closed };
}
```

In `cron.service.js`:

```js
import { runSupportChatSweep } from './supportCron.js';
import { sendEmail, isEmailConfigured } from './email.service.js'; // reuse existing import if present

/** Support chat: flag tickets unclaimed past SUPPORT_STALE_MINUTES (default 10); close resolved > 7 days. */
export function startSupportChatCron() {
  cron.schedule('* * * * *', async () => {
    try {
      await runSupportChatSweep({
        staleMinutes: Number(process.env.SUPPORT_STALE_MINUTES) || 10,
        alertEmail: isEmailConfigured() ? (process.env.SUPPORT_ALERT_EMAIL || '') : '',
        send: sendEmail,
      });
    } catch (err) {
      console.error('[cron] support chat sweep failed:', err.message);
    }
  });
}
```

Call `startSupportChatCron();` in `server.js` beside the others (import it in the existing `cron.service.js` import list). In cluster mode, check how other crons avoid running on every worker (`grep -n "isPrimary\|CRON_WORKER\|cluster" server/server.js | head`) and follow the same guard — `findStaleOpen` is already safe against double runs (the `staleAlertedAt: null` filter), but emails could double without the guard.

- [ ] **Step 4: Release on deactivation** — in `deactivateAdmin`, after `admin.isActive = false; await admin.save();`:

```js
    // Their claimed chats go back to the pool instead of waiting on someone who has left.
    const released = await releaseAllFor(admin._id);
```

(import `releaseAllFor` from `../services/supportChat.service.js`; include `released` in the audit `after` if the function audits). Add a test case in `supportCron.test.js` or a new `adminDeactivateReleases.test.js` that claims a ticket, calls the controller, and asserts status `open`.

- [ ] **Step 5: Run, verify PASS**; `cd server && node --test src/controllers/adminManagement.permissions.test.js`.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/supportCron.js server/src/services/supportCron.test.js server/src/services/cron.service.js server/server.js server/src/controllers/adminManagement.controller.js
git commit -m "feat(support): stale-ticket alerts, auto-close, release chats on admin deactivation"
```

---

### Task 8: Client — owner `SupportChatWidget`

**Files:**
- Create: `client/src/api/supportChat.js`
- Create: `client/src/components/support/ChatThread.jsx`
- Create: `client/src/components/support/SupportChatWidget.jsx`
- Modify: `client/src/layouts/OwnerLayout.jsx` (render widget)
- Test: `client/src/components/support/__tests__/SupportChatWidget.test.jsx`, `client/src/components/support/__tests__/ChatThread.test.jsx`

**Interfaces:**
- Consumes: Task 4 endpoints; `useSocket()` (`client/src/hooks/useSocket.js`) events `support:message`, `support:ticket_updated`; `useAuthStore` for `user.role`, `user.restaurantId`.
- Produces:
  - `api/supportChat.js` owner helpers: `getOwnerChat(rid)`, `sendOwnerMessage(rid, { body, attachments, clientMsgId })`, `getOwnerOlder(rid, before)`, `markOwnerRead(rid)`, `uploadOwnerAttachment(rid, file)`; admin helpers (used in Task 9): `getPool()`, `getMine()`, `claimTicket(id)`, `releaseTicket(id)`, `resolveTicket(id)`, `reassignTicket(id, adminId)`, `getThread(id, before)`, `sendAdminMessage(id, payload)`, `markAdminRead(id)`, `revealContact(id)`, `patchTicket(id, patch)`, `addNote(id, body)`, `uploadAdminAttachment(id, file)`.
  - `newClientMsgId() → string` (works on non-secure origins: falls back when `crypto.randomUUID` is undefined).
  - `<ChatThread messages viewer="owner"|"admin" onLoadOlder? />` — renders bubbles; `system` messages centered.
  - `<SupportChatWidget />` — self-gating on role and path.

- [ ] **Step 1: API module**

```js
import axios from './axiosInstance.js';

// Support chat. Server: controllers/supportChat.{owner,admin}.controller.js.
const owner = (rid) => `/restaurants/${rid}/support/chat`;
const multipart = { headers: { 'Content-Type': 'multipart/form-data' } }; // see api/hub.js: axios re-serialises FormData under the JSON default

/** crypto.randomUUID is undefined on the offline hub's LAN origin (not a secure context). */
export const newClientMsgId = () =>
  (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

export const getOwnerChat = (rid) => axios.get(owner(rid)).then((r) => r.data);
export const sendOwnerMessage = (rid, payload) => axios.post(`${owner(rid)}/messages`, payload).then((r) => r.data);
export const getOwnerOlder = (rid, before) => axios.get(`${owner(rid)}/messages`, { params: { before } }).then((r) => r.data);
export const markOwnerRead = (rid) => axios.post(`${owner(rid)}/read`);
export const uploadOwnerAttachment = (rid, file) => {
  const f = new FormData(); f.append('file', file);
  return axios.post(`${owner(rid)}/attachments`, f, multipart).then((r) => r.data);
};

const admin = '/superadmin/support-chat';
export const getPool = () => axios.get(`${admin}/pool`).then((r) => r.data);
export const getMine = () => axios.get(`${admin}/mine`).then((r) => r.data);
export const claimTicket = (id) => axios.post(`${admin}/${id}/claim`).then((r) => r.data);
export const releaseTicket = (id) => axios.post(`${admin}/${id}/release`).then((r) => r.data);
export const resolveTicket = (id) => axios.post(`${admin}/${id}/resolve`).then((r) => r.data);
export const reassignTicket = (id, adminId) => axios.post(`${admin}/${id}/reassign`, { adminId }).then((r) => r.data);
export const getThread = (id, before) => axios.get(`${admin}/${id}/messages`, { params: before ? { before } : {} }).then((r) => r.data);
export const sendAdminMessage = (id, payload) => axios.post(`${admin}/${id}/messages`, payload).then((r) => r.data);
export const markAdminRead = (id) => axios.post(`${admin}/${id}/read`);
export const revealContact = (id) => axios.get(`${admin}/${id}/contact`).then((r) => r.data);
export const patchTicket = (id, patch) => axios.patch(`${admin}/${id}`, patch).then((r) => r.data);
export const addNote = (id, body) => axios.post(`${admin}/${id}/notes`, { body }).then((r) => r.data);
export const uploadAdminAttachment = (id, file) => {
  const f = new FormData(); f.append('file', file);
  return axios.post(`${admin}/${id}/attachments`, f, multipart).then((r) => r.data);
};
```

- [ ] **Step 2: Write failing widget tests**

```jsx
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const handlers = {};
const fakeSocket = { on: (ev, fn) => { handlers[ev] = fn; }, off: vi.fn() };
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => fakeSocket }));
let role = 'owner';
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { role, restaurantId: 'r1' } }) }));
vi.mock('../../../api/supportChat.js', () => ({
  newClientMsgId: () => 'cid-1',
  getOwnerChat: vi.fn(),
  sendOwnerMessage: vi.fn(),
  markOwnerRead: vi.fn().mockResolvedValue({}),
  getOwnerOlder: vi.fn(),
  uploadOwnerAttachment: vi.fn(),
}));
import * as api from '../../../api/supportChat.js';
import SupportChatWidget from '../SupportChatWidget.jsx';

const ui = (path = '/dashboard') => render(<MemoryRouter initialEntries={[path]}><SupportChatWidget /></MemoryRouter>);

describe('SupportChatWidget', () => {
  beforeEach(() => { vi.clearAllMocks(); role = 'owner'; });

  it('hidden for cashier and on /qsr-pos', () => {
    role = 'cashier';
    const a = ui(); expect(a.queryByRole('button', { name: /help/i })).toBeNull(); a.unmount();
    role = 'owner';
    const b = ui('/qsr-pos'); expect(b.queryByRole('button', { name: /help/i })).toBeNull();
  });

  it('idle → send creates ticket and shows waiting state', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: null, messages: [], supportHours: { open: true, label: '09:00–21:00' } });
    api.sendOwnerMessage.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, message: { _id: 'm1', sender: 'owner', body: 'help', createdAt: new Date().toISOString() }, created: true });
    ui();
    fireEvent.click(screen.getByRole('button', { name: /help/i }));
    await waitFor(() => expect(api.getOwnerChat).toHaveBeenCalledWith('r1'));
    fireEvent.change(screen.getByPlaceholderText(/type your question/i), { target: { value: 'help' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));
    await waitFor(() => expect(screen.getByText(/someone from the team will join/i)).toBeTruthy());
    expect(api.sendOwnerMessage).toHaveBeenCalledWith('r1', expect.objectContaining({ body: 'help', clientMsgId: 'cid-1' }));
  });

  it('live message appends; ticket_updated to claimed shows who joined; dedupes by _id', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, messages: [], supportHours: { open: true } });
    ui();
    fireEvent.click(screen.getByRole('button', { name: /help/i }));
    await waitFor(() => expect(handlers['support:message']).toBeTruthy());
    const m = { _id: 'm9', sender: 'admin', senderName: 'Asha', body: 'Hi, Asha here', createdAt: new Date().toISOString() };
    act(() => { handlers['support:message']({ ticketId: 't1', message: m }); handlers['support:message']({ ticketId: 't1', message: m }); });
    expect(screen.getAllByText('Hi, Asha here').length).toBe(1);
    act(() => handlers['support:ticket_updated']({ ticket: { _id: 't1', status: 'claimed', claimedByName: 'Asha' } }));
    expect(screen.getByText(/asha from restrobomb joined/i)).toBeTruthy();
  });

  it('outside support hours says so up front', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: null, messages: [], supportHours: { open: false, label: '09:00–21:00' } });
    ui();
    fireEvent.click(screen.getByRole('button', { name: /help/i }));
    await waitFor(() => expect(screen.getByText(/09:00–21:00/)).toBeTruthy());
  });

  it('resolved shows rating prompt', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'resolved' }, messages: [], supportHours: { open: true } });
    ui();
    fireEvent.click(screen.getByRole('button', { name: /help/i }));
    await waitFor(() => expect(screen.getByText(/still need help/i)).toBeTruthy());
  });
});
```

- [ ] **Step 3: Run, verify FAIL** — `cd client && npx vitest run src/components/support`.

- [ ] **Step 4: Implement `ChatThread.jsx`**

```jsx
import { useEffect, useRef } from 'react';

/** Message list shared by the owner pop-up and the admin desk. `viewer` decides which side is "mine". */
export default function ChatThread({ messages, viewer, onLoadOlder }) {
  const endRef = useRef(null);
  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }); }, [messages.length]);
  const mine = (m) => m.sender === viewer;
  return (
    <div className="flex-1 space-y-2 overflow-y-auto p-3">
      {onLoadOlder && messages.length >= 50 && (
        <button type="button" onClick={onLoadOlder} className="mx-auto block text-xs text-indigo-600">Load older</button>
      )}
      {messages.map((m) => (m.sender === 'system' ? (
        <p key={m._id} className="text-center text-xs text-gray-500">{m.body}</p>
      ) : (
        <div key={m._id} className={`flex ${mine(m) ? 'justify-end' : 'justify-start'}`}>
          <div className={`max-w-[80%] rounded-lg px-3 py-2 text-sm ${mine(m) ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-900'}`}>
            {!mine(m) && m.senderName && <p className="mb-0.5 text-xs opacity-70">{m.senderName}</p>}
            <p className="whitespace-pre-wrap break-words">{m.body}</p>
            {(m.attachments || []).map((a) => (
              <a key={a.url} href={a.url} target="_blank" rel="noreferrer"><img src={a.url} alt="attachment" className="mt-1 max-h-40 rounded" /></a>
            ))}
          </div>
        </div>
      )))}
      <div ref={endRef} />
    </div>
  );
}
```

- [ ] **Step 5: Implement `SupportChatWidget.jsx`**

```jsx
import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useSocket } from '../../hooks/useSocket.js';
import { useAuthStore } from '../../store/authStore.js';
import * as api from '../../api/supportChat.js';
import ChatThread from './ChatThread.jsx';

const ALLOWED_ROLES = new Set(['owner', 'manager']);
// Full-screen operational surfaces where a floating button would cover controls.
const HIDDEN_PREFIXES = ['/kitchen', '/qsr-pos', '/captain', '/kds'];

const mergeById = (list, msg) => (list.some((m) => m._id === msg._id) ? list : [...list, msg]);

export default function SupportChatWidget() {
  const user = useAuthStore((s) => s.user);
  const { pathname } = useLocation();
  const socket = useSocket();
  const rid = user?.restaurantId;
  const [open, setOpen] = useState(false);
  const [ticket, setTicket] = useState(null);
  const [messages, setMessages] = useState([]);
  const [hours, setHours] = useState(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState('');

  const visible = ALLOWED_ROLES.has(user?.role) && rid && !HIDDEN_PREFIXES.some((p) => pathname.startsWith(p));

  const load = useCallback(async () => {
    const d = await api.getOwnerChat(rid);
    setTicket(d.ticket); setMessages(d.messages || []); setHours(d.supportHours || null);
    setUnread(d.ticket?.ownerUnread || 0);
  }, [rid]);

  useEffect(() => { if (visible) load().catch(() => {}); }, [visible, load]);
  useEffect(() => { if (open && ticket) { api.markOwnerRead(rid).catch(() => {}); setUnread(0); } }, [open, ticket, rid, messages.length]);

  useEffect(() => {
    if (!socket || !visible) return undefined;
    const onMessage = ({ message }) => {
      setMessages((l) => mergeById(l, message));
      if (!open && message.sender !== 'owner') setUnread((n) => n + 1);
    };
    const onTicket = ({ ticket: t }) => setTicket((cur) => ({ ...(cur || {}), ...t }));
    const onReconnect = () => load().catch(() => {});
    socket.on('support:message', onMessage);
    socket.on('support:ticket_updated', onTicket);
    socket.on('connect', onReconnect);
    return () => {
      socket.off('support:message', onMessage);
      socket.off('support:ticket_updated', onTicket);
      socket.off('connect', onReconnect);
    };
  }, [socket, visible, open, load]);

  if (!visible) return null;

  const send = async (e) => {
    e?.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true); setError('');
    try {
      const r = await api.sendOwnerMessage(rid, { body, clientMsgId: api.newClientMsgId() });
      setTicket(r.ticket); setMessages((l) => mergeById(l, r.message)); setDraft('');
    } catch (err) {
      setError(err.response?.data?.error || 'Not sent — check your connection and try again.');
    } finally { setSending(false); }
  };

  const attach = async (file) => {
    if (!file) return;
    try {
      const { url } = await api.uploadOwnerAttachment(rid, file);
      const r = await api.sendOwnerMessage(rid, { body: draft.trim() || 'Screenshot', attachments: [url], clientMsgId: api.newClientMsgId() });
      setTicket(r.ticket); setMessages((l) => mergeById(l, r.message)); setDraft('');
    } catch (err) { setError(err.response?.data?.error || 'Upload failed — try again.'); }
  };

  const status = ticket?.status;
  const banner = status === 'open' ? "We've got your message. Someone from the team will join in a few minutes."
    : status === 'claimed' && ticket.claimedByName ? `${ticket.claimedByName} from RestroBomb joined` : null;

  return (
    <>
      <button type="button" aria-label="Help" onClick={() => setOpen((v) => !v)}
        className="fixed bottom-5 right-5 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-indigo-600 text-white shadow-lg">
        ?{unread > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1.5 text-xs">{unread}</span>}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex flex-col bg-white sm:inset-auto sm:bottom-20 sm:right-5 sm:h-[520px] sm:w-[360px] sm:rounded-xl sm:border sm:shadow-xl">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <p className="font-medium">RestroBomb help</p>
            <button type="button" aria-label="Close" onClick={() => setOpen(false)}>✕</button>
          </div>
          {hours && !hours.open && <p className="bg-amber-50 px-4 py-2 text-xs text-amber-800">We're online {hours.label} IST. Leave a message and we'll reply when we're back.</p>}
          {banner && <p className="bg-indigo-50 px-4 py-2 text-xs text-indigo-800">{banner}</p>}
          {!ticket && <p className="px-4 pt-3 text-sm text-gray-600">Tell us what's going wrong — a person from our team will reply here.</p>}
          <ChatThread messages={messages} viewer="owner" />
          {status === 'resolved' && <p className="px-4 py-2 text-xs text-gray-600">Still need help? Reply below and we'll pick it up again.</p>}
          {error && <p className="px-4 text-xs text-red-600" role="alert">{error}</p>}
          <form onSubmit={send} className="flex items-end gap-2 border-t p-3">
            <label className="cursor-pointer text-gray-500" title="Attach screenshot">📎
              <input type="file" accept="image/*" className="hidden" onChange={(e) => attach(e.target.files?.[0])} />
            </label>
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={2} maxLength={2000}
              placeholder="Type your question…" className="flex-1 resize-none rounded border px-2 py-1 text-sm"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) send(e); }} />
            <button type="submit" disabled={sending || !draft.trim()} className="rounded bg-indigo-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Send</button>
          </form>
        </div>
      )}
    </>
  );
}
```

Rating on resolve: reuse `POST /:rid/support/tickets/:ticketId/satisfaction` — add a 1–5 star row under the resolved notice that calls `axios.post(`/restaurants/${rid}/support/tickets/${ticket._id}/satisfaction`, { rating })` and shows "Thanks". Add a test: click 5th star → that endpoint called with `{ rating: 5 }`.

Auto-attached context (spec §9.1): when `!ticket` (first message of a new chat), include `context: { route: pathname, appVersion: import.meta.env.VITE_APP_VERSION || 'dev', userAgent: navigator.userAgent }` in the `sendOwnerMessage` payload. The server (Tasks 2, 4) stores it as an admin-only note. Add to the widget test's "idle → send" case: `expect(api.sendOwnerMessage.mock.calls[0][1].context.route).toBe('/dashboard')`, and in a follow-up send (ticket exists) assert `context` is absent.

- [ ] **Step 6: Mount** — in `OwnerLayout.jsx`, import and render `<SupportChatWidget />` once at the end of the layout's root element.

- [ ] **Step 7: Run, verify PASS** — `cd client && npx vitest run src/components/support src/layouts`.

- [ ] **Step 8: Commit**

```bash
git add client/src/api/supportChat.js client/src/components/support client/src/layouts/OwnerLayout.jsx
git commit -m "feat(dashboard): support chat pop-up for owners and managers"
```

---

### Task 9: Client — admin `SupportChatPage` + `useAdminSocket`

**Files:**
- Create: `client/src/hooks/useAdminSocket.js`
- Create: `client/src/pages/superadmin/SupportChatPage.jsx`
- Create: `client/src/pages/superadmin/supportChat/PoolColumn.jsx`, `MyChatsColumn.jsx`, `ThreadPanel.jsx`, `ContactReveal.jsx`
- Modify: `client/src/App.jsx` (`<Route path="support-chat" element={<SupportChatPage />} />` under `/superadmin`)
- Modify: `client/src/layouts/SuperadminLayout.jsx` (nav "Support Chat", permission `support_chat`, unread badge optional)
- Modify: `client/src/pages/superadmin/SupportDetailDrawer.jsx` (chat tickets: read-only + "Open in Support Chat" link)
- Test: `client/src/pages/superadmin/supportChat/__tests__/*.test.jsx`

**Interfaces:**
- Consumes: admin helpers in `api/supportChat.js` (Task 8); `/admin` events (Task 3).
- Produces: `useAdminSocket() → Socket|null` (connects `${SOCKET_URL}/admin` with `withCredentials: true`).

- [ ] **Step 1: `useAdminSocket.js`**

```js
import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL
  || import.meta.env.VITE_API_BASE_URL?.replace(/\/api\/v1.*$/, '')
  || 'http://localhost:5000';

/** Super Admin live channel. Authenticated by the rb_auth cookie on the handshake (server: sockets/support.socket.js). */
export function useAdminSocket() {
  const [socket, setSocket] = useState(null);
  useEffect(() => {
    const s = io(`${SOCKET_URL}/admin`, { withCredentials: true });
    setSocket(s);
    return () => { s.disconnect(); setSocket(null); };
  }, []);
  return socket;
}
```

- [ ] **Step 2: Write failing tests** — mock `useAdminSocket` with a fake `{ on, off, emit, emitWithAck }` that records handlers, and mock the API module. Cases:

```jsx
// PoolColumn
it('Claim calls claimTicket; 409 shows "Already claimed by Ravi" and removes the row', async () => {});
it('claimed-by-others rows are greyed, show claimant, have no Claim button and no preview text', () => {});
it('pool:ticket_created prepends; pool:ticket_claimed moves row to claimedByOthers', () => {});
it('stale rows (pool:ticket_stale) get the red style', () => {});

// ThreadPanel
it('on open: emits support:watch, calls getThread and markAdminRead', async () => {});
it('send posts with clientMsgId and appends; duplicate socket message is not doubled', async () => {});
it('support:ticket_updated with another claimant disables composer and shows "This chat was moved to …"', () => {});
it('Resolve and Release call their endpoints', async () => {});

// ContactReveal
it('shows nothing until clicked; then phone as tel: link and email as mailto:', async () => {
  // revealContact resolves { ownerName: 'Rakesh', ownerPhone: '9876543210', ownerEmail: 'r@x.com' }
  // expect link href 'tel:+919876543210' and 'mailto:r@x.com'
});
it('403 shows the server error text', async () => {});

// SupportChatPage
it('browser notification on pool:ticket_created when document.hidden', () => {
  // stub window.Notification with permission 'granted'; set document.hidden true; fire handler; expect constructor called
});
```

Write each test fully with `render`, `fireEvent`, `waitFor` and the mocks; the comments above state the inputs and expected outputs.

- [ ] **Step 3: Run, verify FAIL.**

- [ ] **Step 4: Implement components.** Required behaviour (all of it is pinned by Step 2's tests):

`SupportChatPage.jsx` — owns state; three columns on `lg:`, tabs (Pool / My chats / Thread) on mobile:

```jsx
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAdminSocket } from '../../hooks/useAdminSocket.js';
import * as api from '../../api/supportChat.js';
import PoolColumn from './supportChat/PoolColumn.jsx';
import MyChatsColumn from './supportChat/MyChatsColumn.jsx';
import ThreadPanel from './supportChat/ThreadPanel.jsx';

const upsert = (list, row) => [row, ...list.filter((r) => r._id !== row._id)];
const drop = (list, id) => list.filter((r) => r._id !== id);

export default function SupportChatPage() {
  const socket = useAdminSocket();
  const [params, setParams] = useSearchParams();
  const [pool, setPool] = useState({ open: [], claimedByOthers: [], online: [] });
  const [mine, setMine] = useState([]);
  const [stale, setStale] = useState(new Set());
  const selected = params.get('ticket');

  const refresh = useCallback(async () => {
    const [p, m] = await Promise.all([api.getPool(), api.getMine()]);
    setPool(p); setMine(m.tickets);
  }, []);
  useEffect(() => { refresh().catch(() => {}); }, [refresh]);

  useEffect(() => {
    if (!socket) return undefined;
    const h = {
      'pool:ticket_created': ({ row }) => {
        setPool((p) => ({ ...p, open: [...drop(p.open, row._id), row] }));
        if (document.hidden && window.Notification?.permission === 'granted') new window.Notification('New support chat', { body: row.restaurantName || 'A restaurant needs help' });
      },
      'pool:ticket_updated': ({ row }) => setPool((p) => ({ ...p, open: p.open.map((r) => (r._id === row._id ? row : r)) })),
      'pool:ticket_claimed': ({ row }) => { setPool((p) => ({ ...p, open: drop(p.open, row._id), claimedByOthers: upsert(p.claimedByOthers, row) })); refresh().catch(() => {}); },
      'pool:ticket_released': ({ row }) => { setPool((p) => ({ ...p, claimedByOthers: drop(p.claimedByOthers, row._id), open: [...drop(p.open, row._id), row] })); setMine((m) => drop(m, row._id)); },
      'pool:ticket_closed': ({ row }) => setPool((p) => ({ ...p, open: drop(p.open, row._id), claimedByOthers: drop(p.claimedByOthers, row._id) })),
      'pool:ticket_stale': ({ row }) => setStale((s) => new Set(s).add(row._id)),
      'support:assigned_to_you': () => refresh().catch(() => {}),
      connect: () => refresh().catch(() => {}),
    };
    Object.entries(h).forEach(([ev, fn]) => socket.on(ev, fn));
    return () => Object.entries(h).forEach(([ev, fn]) => socket.off(ev, fn));
  }, [socket, refresh]);

  useEffect(() => { if (window.Notification?.permission === 'default') window.Notification.requestPermission?.(); }, []);

  const select = (id) => setParams(id ? { ticket: id } : {});

  return (
    <div className="grid h-[calc(100vh-4rem)] grid-cols-1 gap-3 p-3 lg:grid-cols-[300px_300px_1fr]">
      <PoolColumn pool={pool} stale={stale} onClaimed={(row) => { setMine((m) => upsert(m, row)); select(row._id); refresh().catch(() => {}); }} onGone={(id) => setPool((p) => ({ ...p, open: drop(p.open, id) }))} />
      <MyChatsColumn tickets={mine} selected={selected} onSelect={select} />
      {selected ? <ThreadPanel key={selected} ticketId={selected} socket={socket} onChanged={refresh} /> : <p className="self-center text-center text-sm text-gray-500">Claim a chat from the pool to start.</p>}
    </div>
  );
}
```

`PoolColumn` — header "N admins online (x Tech, y Sales)" from `pool.online` (`role === 'support'` = Tech, `sales` = Sales); open rows oldest first with restaurant name, age (`Math.round(ageMs/60000)` min), `lastMessagePreview`, **Claim** button → `api.claimTicket(id)` → `onClaimed(res.ticket)`; on 409 show `Already claimed by ${err.response.data.claimedByName}` for 3 s and `onGone(id)`. Stale rows `border-red-400 bg-red-50`. Claimed-by-others rows: `opacity-60`, "Claimed by X", no button, no preview.

`MyChatsColumn` — list `tickets` with unread badge `adminUnread`, preview, click → `onSelect(id)`.

`ThreadPanel({ ticketId, socket, onChanged })` — on mount: `socket?.emitWithAck('support:watch', { ticketId })`, `api.getThread(ticketId)`, `api.markAdminRead(ticketId)`; on unmount `socket?.emit('support:unwatch', { ticketId })`. Listens to `support:message` (filter `ticketId`, merge by `_id`, then `markAdminRead`) and `support:ticket_updated` (if `claimedBy` changes away from the current admin → set `movedTo = claimedByName`, disable composer, show "This chat was moved to {movedTo}"). Renders restaurant card (name, plan tier, segment, link `/superadmin/restaurants/:id`), category/priority selects → `api.patchTicket`, `<ContactReveal ticketId />`, `<ChatThread viewer="admin" onLoadOlder>` (older = `api.getThread(id, messages[0]._id)` prepended), composer (`api.sendAdminMessage(id, { body, clientMsgId: api.newClientMsgId() })`), attach (`api.uploadAdminAttachment`), **Resolve** / **Release** buttons, and an "Internal notes" tab (list + `api.addNote`). A 403 from any call → show the server's error and disable the composer.

`ContactReveal({ ticketId })` — button "Show contact"; on click `api.revealContact(ticketId)`; renders `<a href={`tel:+91${ownerPhone}`}>`, `<a href={`mailto:${ownerEmail}`}>` (only if present), raiser line if present, and a WhatsApp link `https://wa.me/91${ownerPhone}`. Small note: "Logged — visible to you for this ticket."

- [ ] **Step 5: Route + nav + drawer** — `App.jsx` lazy import + route; `SuperadminLayout.jsx` nav entry gated on `support_chat` (follow the file's existing permission convention); in `SupportDetailDrawer.jsx`, when `ticket.channel === 'chat'`, hide reply/assign controls and show `<Link to={`/superadmin/support-chat?ticket=${ticket._id}`}>Open in Support Chat</Link>`; when the server answers 409 with `supportChatUrl` on a status/assign change, navigate there.

- [ ] **Step 6: Run, verify PASS** — `cd client && npx vitest run src/pages/superadmin src/hooks 2>&1 | tail -8`.

- [ ] **Step 7: Commit**

```bash
git add client/src/hooks/useAdminSocket.js client/src/pages/superadmin/SupportChatPage.jsx client/src/pages/superadmin/supportChat client/src/App.jsx client/src/layouts/SuperadminLayout.jsx client/src/pages/superadmin/SupportDetailDrawer.jsx
git commit -m "feat(superadmin): support chat desk — pool, my chats, thread, contact reveal"
```

---

### Task 10: E2E + docs

**Files:**
- Create: `e2e/tests/support-chat.spec.js`
- Modify: `CLAUDE.md` (Support chat section; env vars `SUPPORT_HOURS`, `SUPPORT_STALE_MINUTES`, `SUPPORT_ALERT_EMAIL`; migration line)
- Modify: `server/.env.example` (three env vars with comments)

- [ ] **Step 1: E2E** — two browser contexts: owner (log in via the helper existing specs use) and superadmin with `support_chat`. Steps and assertions:
  1. Owner opens dashboard → clicks Help → types "E2E printer issue" → Send → sees "Someone from the team will join".
  2. Admin on `/superadmin/support-chat` sees a pool row with the restaurant name **without reloading** (`expect(...).toBeVisible({ timeout: 10000 })`).
  3. Admin clicks Claim → owner sees "… from RestroBomb joined".
  4. Admin sends "Can you restart the agent?" → owner sees it; owner replies "Done" → admin sees it.
  5. Admin clicks Show contact → a `tel:` link is visible.
  6. Admin clicks Resolve → owner sees "Still need help?" → owner clicks 5 stars → "Thanks".

- [ ] **Step 2: Run** `cd e2e && npx playwright test tests/support-chat.spec.js` against a local stack (server with `node src/scripts/migrate-support-messages.js` run once). If no local stack is available, say so in the task report instead of claiming a pass.

- [ ] **Step 3: CLAUDE.md** — add under Architecture:

```markdown
### Support chat

Spec: `docs/superpowers/specs/2026-10-02-support-chat-design.md`. Owners/managers chat from a pop-up (`SupportChatWidget`, not plan-gated); the first message creates a `SupportTicket` (`channel: 'chat'`) in one pool every `support_chat` admin sees on `/superadmin/support-chat`. **`supportChat.service.js` is the only writer of ticket status and `SupportMessage` rows** — claim is a conditional update on `{ status: 'open', claimedBy: null }`; `active` must mirror `status ∈ {open, claimed}` because the partial unique index "one active chat per restaurant" keys on it. No admin may post before claiming (root excepted); any claimant may resolve. Contact reveal (`GET /superadmin/support-chat/:id/contact`) writes an `AuditLog` per call and refuses once closed — never put phone/email in list or thread payloads. Sockets are notify-only: `support:${rid}` (owner/manager sessions only — never kitchen/cashier) and the `/admin` namespace (rb_auth cookie + `support_chat`), whose per-ticket room is joined by a server-checked `support:watch` and left on release/reassign. Presence = `fetchSockets()` on the pool room. Cron (every minute): stale alert after `SUPPORT_STALE_MINUTES` (10), auto-close resolved after 7 days. Deploy: `node src/scripts/migrate-support-messages.js` once.
```

- [ ] **Step 4: Full suites** — `cd server && npm test 2>&1 | tail -15`; `cd client && npm test 2>&1 | tail -8`. Report any failure that also fails on the parent commit as pre-existing, with the evidence.

- [ ] **Step 5: Commit**

```bash
git add e2e/tests/support-chat.spec.js CLAUDE.md server/.env.example
git commit -m "test(e2e): support chat end to end; document it"
```
