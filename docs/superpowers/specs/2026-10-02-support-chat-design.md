# Support Chat — Ticketed Live Help Between Restaurants and the Super Admin Team

**Date:** 2026-10-02
**Branch:** `super-admin-rework`
**Status:** Approved 2026-10-02 — decisions in §15
**Related code:** `models/SupportTicket.js`, `controllers/supportTicket.controller.js` (owner side),
`controllers/supportQueue.controller.js` (admin side), `client/src/pages/owner/SupportPage.jsx`,
`client/src/pages/superadmin/SupportQueuePage.jsx` + `SupportDetailDrawer.jsx`, `sockets/order.socket.js`,
`sockets/rooms.js`, `config/adminPermissions.js`.

---

## 1. Goal

A restaurant operator who is stuck can ask for help from inside the dashboard without
leaving the screen they are on, and a person on the RestroBomb team picks it up within
minutes and talks to them directly.

1. **Chat pop-up** in the restaurant dashboard. Typing the first message is enough to ask for help.
2. **Automatic ticket.** The first message creates a ticket and escalates it to the Super Admin panel. The operator never fills in a form.
3. **One shared pool.** Every new ticket lands in a single channel that Sales and Tech admins both watch.
4. **Claim → 1-on-1.** An admin claims a ticket. From then on it is a private conversation between that admin and the restaurant. Other admins see that it is claimed and by whom, but not the messages.
5. **Phone disclosure on claim.** The claimant (and only the claimant) can see the restaurant owner's phone number, so they can call instead of typing.

**Success:** median time from first message to claim under 5 minutes during staffed hours;
no ticket ever has two admins replying to it; every phone-number reveal is in the audit log.

## 2. What exists today (and why this is a rework, not a greenfield build)

A ticket system already exists and is half of what is asked for:

| Piece | Today | Gap |
|---|---|---|
| `SupportTicket` model | Ticket with `category`, `subject`, `description`, `status` (`open · in_progress · awaiting_reply · resolved · closed`), `assignedTo`, **embedded** `messages[]`, `internalNotes[]`, SLA timestamps, satisfaction | No claim semantics, no channel, messages embedded |
| Owner routes `/:rid/support/tickets` | Create (form: category + subject + description), list, get, reply, rate | Form-first, not chat-first; owner must refresh to see replies |
| Admin routes `/superadmin/support-queue` | Merged complaints + tickets queue with SLA sort; `PATCH` sets `assignedTo` freely (any admin can overwrite any assignment) | Assignment is last-write-wins, not a claim; every `support_queue` admin sees every message |
| `SupportPage.jsx` (owner) | Full page with ticket list + thread | Not a pop-up; polling/refresh only |
| Sockets | Staff, KDS, agent, rider, customer namespaces | **No admin socket at all** — the Super Admin panel has no live channel |

The design keeps `SupportTicket` as the ticket record (so the existing queue, SLA
computation and satisfaction rating keep working) and changes four things: messages move
to their own collection, assignment becomes an atomic claim, a live channel is added for
both sides, and the owner UI becomes a pop-up.

## 3. Decisions (confirmed 2026-10-02)

- **A1. "Consumer app/dashboard" means the restaurant dashboard (`client/`)**, i.e. the
  owner/manager UI. The customer PWA (`customer-pwa/`) is for diners; diners do not get a
  help chat with RestroBomb staff. If the intent includes the Android/Windows print agents
  or Fleet PWA, say so — they are out of scope here.
- **A2. Who can open a chat:** `owner` and `manager` roles (same as today's
  `requireOwnerOrManager`). Kitchen, cashier and supervisor cannot — they would see
  support replies about billing and plan.
- **A3. Not plan-gated.** Today's routes carry `requireActivePlan`, which means an owner
  whose plan has *expired* cannot ask for help — exactly when they most need it. This spec
  drops `requireActivePlan` from the chat routes. Suspended restaurants can still chat.
- **A4. Contact disclosed = `Restaurant.owner.phone` and `Restaurant.owner.email`** (email may be absent on zero-day stores), plus the phone of the staff member who
  raised the ticket if they are a manager and have one. Disclosure is to the claimant
  only.
- **A5. Sales and Tech are told apart by `Admin.role` (`sales` / `support`)**, not by a new
  field. The pool shows the role badge; it does not route by it.

## 4. Ticket lifecycle

```
                 owner sends first message
                           │
                           ▼
   ┌───────────┐  claim   ┌───────────┐  admin resolves   ┌──────────┐  7 days / owner rates   ┌────────┐
   │   open    │ ───────▶ │  claimed  │ ────────────────▶ │ resolved │ ───────────────────────▶ │ closed │
   │ (in pool) │ ◀─────── │ (1-on-1)  │ ◀──────────────── │          │                          │        │
   └───────────┘ release  └───────────┘ owner writes again└──────────┘                          └────────┘
                 / root
                 reassign
```

- `open` — in the shared pool, visible to every admin with `support_chat`. Nobody can reply.
- `claimed` — one admin owns it. Only that admin (and `root`) can read the thread, reply,
  reveal the owner's contact details or resolve. **Any claimant may resolve, whatever their role** (Sales or Tech) — there is no type-based routing (A5).
- `resolved` — admin marked it done. If the owner writes again within 7 days the ticket
  re-opens **to the same claimant** (`claimed`), not to the pool. After 7 days it auto-closes.
- `closed` — terminal. A new message from the pop-up starts a new ticket.

**Mapping to today's enum.** The current enum is
`open · in_progress · awaiting_reply · resolved · closed`. `claimed` replaces both
`in_progress` and `awaiting_reply`; "whose turn it is" becomes a derived value
(`lastMessageFrom`) rather than a status, because a status that flips on every message is
a status two writers race on. Migration maps `in_progress | awaiting_reply` → `claimed`
when `assignedTo` is set, else `open`.

**No reply before claim.** An admin cannot answer a pool ticket without claiming it. This is
the rule that makes "no ticket ever has two admins replying" true by construction rather
than by convention.

## 5. Data model

### 5.1 `SupportTicket` (modified)

```js
{
  restaurantId:   ObjectId,  // ref Restaurant, required
  channel:        { type: String, enum: ['chat', 'form'], default: 'chat' },  // 'form' = legacy SupportPage tickets
  raisedBy:       String,    // staff/owner id (unchanged)
  raisedByName:   String,
  raisedByRole:   { type: String, enum: ['owner', 'manager'] },

  category:       { enum: [...existing, 'uncategorised'], default: 'uncategorised' },  // chat tickets start uncategorised; claimant sets it
  subject:        String,    // chat: first 80 chars of the first message
  priority:       { enum: ['normal', 'urgent'], default: 'normal' },

  status:         { enum: ['open', 'claimed', 'resolved', 'closed'], default: 'open' },
  active:         Boolean,   // true while status ∈ {open, claimed}; drives the partial unique index below

  // Claim — replaces the free-form assignedTo writes
  claimedBy:      { type: ObjectId, ref: 'Admin', default: null },
  claimedByName:  String,
  claimedByRole:  { enum: ['root', 'support', 'sales'] },
  claimedAt:      Date,
  claimHistory:   [{ adminId, adminName, action: 'claim'|'release'|'reassign', at, by }],

  // Conversation summary (denormalised so the pool never touches SupportMessage)
  lastMessageAt:      Date,
  lastMessageFrom:    { enum: ['owner', 'admin', 'system'] },
  lastMessagePreview: String,   // ≤ 120 chars; NOT shown to non-claimants once claimed (see §7)
  messageCount:       Number,
  ownerUnread:        Number,   // admin messages since the owner last read
  adminUnread:        Number,   // owner messages since the claimant last read

  firstResponseAt, resolvedAt, closedAt, satisfaction, internalNotes  // unchanged
}
```

Indexes:

```js
// One live chat per restaurant: the pop-up resumes it instead of opening a second.
{ restaurantId: 1 }  unique, partialFilterExpression: { channel: 'chat', active: true }
// The pool: unclaimed, oldest first.
{ status: 1, createdAt: 1 }
// "My tickets" for an admin.
{ claimedBy: 1, status: 1, lastMessageAt: -1 }
// Existing
{ restaurantId: 1, status: 1 }
```

`active` exists because a partial index cannot express `status ∈ {open, claimed}` portably;
a boolean the service keeps in step with `status` can. Only `supportChat.service.js`
writes `status`, so it is the one place that keeps the two consistent.

`assignedTo` / `assignedToName` stay on the schema for the complaints half of the support
queue and are copied from `claimedBy` on every claim, so `getSupportQueue`'s `assignedTo`
filter keeps working unchanged.

### 5.2 `SupportMessage` (new collection)

```js
{
  ticketId:     { type: ObjectId, ref: 'SupportTicket', required: true },
  restaurantId: { type: ObjectId, ref: 'Restaurant', required: true },   // tenant scoping on every read
  sender:       { type: String, enum: ['owner', 'admin', 'system'], required: true },
  senderId:     String,          // staff id or admin id; null for system
  senderName:   String,
  body:         { type: String, maxlength: 2000, required: true },
  attachments:  [{ url: String, kind: { enum: ['image'] } }],   // ≤ 3, same upload path as today's screenshots
  clientMsgId:  String,          // client-generated; idempotent retries
  createdAt:    Date
}
```

Indexes: `{ ticketId: 1, createdAt: 1 }` (thread page), `{ ticketId: 1, clientMsgId: 1 }`
unique sparse (a retried send is a no-op).

**Why a separate collection rather than the embedded `messages[]`:**
- A live chat is many small writes. Every `$push` rewrites a growing document, and the
  pool list query (`SupportTicket.find`) drags every message along unless every caller
  remembers a projection. Today's `getSupportQueue` already has to.
- Pagination ("load older") is an index range on `SupportMessage`; on an embedded array it
  is a `$slice` that still loads the document.
- One message = one row = one socket payload. The emit carries the saved row, and the
  client appends it.

`system` messages record lifecycle events in the thread itself ("Asha from RestroBomb
joined the chat", "Ticket resolved") so the owner sees why the conversation changed.

**Migration** (`server/src/scripts/migrate-support-messages.js`, idempotent): copy each
ticket's embedded `messages[]` to `SupportMessage` rows (`clientMsgId = legacy:<msgId>`
so a re-run inserts nothing), backfill `channel: 'form'`, `active`, `status` mapping,
`lastMessage*`, `messageCount`. The embedded array is left in place for one release, then
removed from the schema.

## 6. API

All admin routes carry `requirePermission('support_chat')` and `injectAuditHelper`.
All owner routes carry `requireOwnerOrManager` + outlet match; **not** `requireActivePlan` (A3).

### 6.1 Restaurant side — `/api/v1/restaurants/:rid/support/chat`

| Method + path | Does |
|---|---|
| `GET  /chat` | The restaurant's active chat ticket (or `null`) + last 50 messages. Pop-up calls this on open. |
| `POST /chat/messages` `{ body, attachments?, clientMsgId }` | If no active ticket: create one (`status: open`) **and** the first message in one call. Else append. Returns `{ ticket, message }`. |
| `GET  /chat/messages?before=<msgId>` | Older page (50). |
| `POST /chat/read` | Zero `ownerUnread`. |
| `POST /chat/satisfaction` `{ ticketId, rating, comment? }` | Rates a resolved/closed conversation of this outlet. (The legacy `.../support/tickets/:ticketId/satisfaction` is unchanged.) |

Ticket creation races (owner double-clicks, two managers type at once) resolve on the
partial unique index: the loser catches `E11000`, re-reads the active ticket and appends to
it. The `clientMsgId` index makes the retried append a no-op.

The legacy form routes (`/support/tickets*`) stay working for one release and create
`channel: 'form'` tickets that enter the same pool.

### 6.2 Admin side — `/api/v1/superadmin/support-chat`

| Method + path | Does |
|---|---|
| `GET  /pool` | `status: open` tickets, oldest first, plus claimed tickets (other admins') as summary rows: restaurant name, claimant, age. **No message preview for tickets claimed by someone else.** |
| `GET  /mine` | Tickets where `claimedBy = me`, `status ∈ {claimed, resolved}`. |
| `POST /:id/claim` | Atomic claim (§6.3). 409 `{ error, claimedByName }` if someone got there first. |
| `POST /:id/release` | Claimant only → back to `open`. System message posted. |
| `POST /:id/reassign` `{ adminId }` | `root` only. |
| `GET  /:id/messages?before=` | Claimant or root only; else 403. |
| `POST /:id/messages` `{ body, attachments?, clientMsgId }` | Claimant only. Sets `firstResponseAt` if unset. |
| `POST /:id/read` | Zero `adminUnread`. |
| `GET  /:id/contact` | Claimant or root only. Returns `{ ownerName, ownerPhone, ownerEmail?, raiserName?, raiserPhone? }`. **Writes an `AuditLog` row every call** (§7). |
| `PATCH /:id` `{ category?, priority? }` | Claimant or root. |
| `POST /:id/resolve` | Claimant or root. |
| `POST /:id/notes` | Internal notes — unchanged behaviour, any `support_chat` admin. |

### 6.3 The claim

```js
const ticket = await SupportTicket.findOneAndUpdate(
  { _id: id, status: 'open', claimedBy: null },
  { $set: { status: 'claimed', claimedBy: admin.id, claimedByName, claimedByRole, claimedAt: now,
            assignedTo: admin.id, assignedToName: claimedByName },
    $push: { claimHistory: { adminId: admin.id, adminName: claimedByName, action: 'claim', at: now, by: admin.id } } },
  { new: true }
);
if (!ticket) → re-read; 409 with the winner's name, or 404.
```

A conditional update on `status: 'open', claimedBy: null` is the whole concurrency story:
Mongo applies it to one document atomically, so two admins clicking Claim in the same
millisecond get one 200 and one 409. No lock, no transaction. Same pattern as print-job
first-to-ack and `PairingSession` claim.

On success: system message ("Asha from RestroBomb Tech joined"), socket broadcast (§8)
so every other admin's pool removes the claim button instantly, and the owner's pop-up
shows who joined.

## 7. Isolation and contact disclosure

**What a non-claimant admin can see of a claimed ticket:** restaurant name, category,
priority, claimant, age, status. Not the messages, not `lastMessagePreview`, not the
phone. Enforced in the controller projection for `/pool`, and by the claimant check on
every `/:id/*` route — not by the UI hiding a column.

`root` sees everything, because someone must be able to take over a ticket from an admin
who has gone home.

**Contact reveal is a separate request, not a field on the ticket.** The phone number and email are
never in a list or thread payload; the claimant clicks "Show contact" and the client calls
`GET /:id/contact`. That gives:
- an `AuditLog` row per reveal: `category: 'support'`, `action: 'support.contact_revealed'`,
  `targetType: 'ticket'`, `targetId`, `adminId`, restaurant id — "who looked up whose number,
  when" answers itself;
- a natural place to refuse once the ticket is `closed` (403) — the number was disclosed for
  this conversation, not permanently.

Phone shown with a `tel:` link. Optionally a "Call via WhatsApp" link; no click-to-call
integration in this spec.

**Data-protection note.** The owner's phone was collected for running their account. Using
it to call them back about a ticket they opened is within that purpose; the audit row is
what lets us show that each disclosure was tied to a ticket the owner raised.

## 8. Live updates — WebSockets (Socket.IO) vs SSE

### Requirements the transport must meet
- Server → client push on both sides: new message, ticket claimed/released, pool changes.
- Admin presence ("online" — who is available to claim).
- Works under cluster mode (`npm run dev:cluster`, Redis adapter).
- Works behind the existing nginx config and from both the dashboard and the Super Admin panel.

### Comparison

| | Socket.IO (existing) | Server-Sent Events |
|---|---|---|
| Already deployed | Yes — server, Redis adapter, nginx upgrade headers, client libs in `client/` | No — new endpoint type, needs `proxy_buffering off` + long `proxy_read_timeout` on every nginx block that fronts it |
| Cluster fan-out | Redis adapter already does it | Needs our own Redis pub/sub so a message saved on worker A reaches an SSE stream held by worker B |
| Auth | Handshake pattern exists (staff `auth.token`, rider cookie) | Cookie on `EventSource` works; no header auth |
| Connections per browser | One multiplexed socket per tab | One HTTP connection per stream; over HTTP/1.1, 6-per-origin cap shared with API calls — a few open dashboard tabs exhaust it |
| Presence | Native (connect/disconnect, room membership) | Must be inferred from stream open/close + heartbeats |
| Reconnect | Built-in, with backoff | Built-in (`Last-Event-ID`), simpler semantics |
| Client → server | Possible (typing indicators) | No; REST for everything (fine — we would do that anyway) |

### Recommendation: Socket.IO, notify-only

SSE's advantage — simplicity — disappears here, because we would have to build the Redis
fan-out and nginx config that Socket.IO already has, and presence would be hand-rolled.

**Writes stay on REST.** Sending a message, claiming, revealing the phone all go through
HTTP routes with the normal auth middleware, validation, audit helper and idempotency. The
socket only tells clients that something changed and carries the saved row. This is how
every other socket in the codebase already works, and it means a dropped socket never loses
a message — the client refetches on reconnect.

### Rooms and namespaces

**Restaurant side — existing default namespace.** Add one room to `sockets/rooms.js`:

```js
/** Owner + manager sessions only. Support replies discuss billing and plan; staffRoom reaches kitchen and cashier. */
export const supportRoom = (rid) => `support:${rid}`;
```

Joined in the staff handshake branch only when `payload.role ∈ {owner, manager}`. Events:
`support:message`, `support:ticket_updated` (claimed / released / resolved).

**Admin side — new `/admin` namespace.** No admin socket exists today. Authenticated from
the `rb_auth` cookie (same parsing as the rider namespace's cookie handshake) and required to
decode to `role: 'superadmin'` **with `support_chat` in `permissions`** (or root). Rooms:

| Room | Who | Events |
|---|---|---|
| `admin:support:pool` | every `support_chat` admin | `pool:ticket_created`, `pool:ticket_claimed`, `pool:ticket_released`, `pool:ticket_closed` — summary rows only, no message bodies |
| `admin:support:ticket:<id>` | joined via `support:watch {ticketId}` after the server checks claimant-or-root | `support:message`, `support:ticket_updated` |
| `admin:user:<adminId>` | that admin | `support:assigned_to_you` (root reassign) |

The ticket room is joined by an explicit, server-checked request rather than at connect, so
a release or reassign can `socketsLeave` the old claimant — the same revoke-through-room
handle `kdsRoom` provides for paired screens.

**Presence.** Deviation from the original Redis design: there is no `support:online` Redis
set. Online admins are `io.of('/admin').in('admin:support:pool').fetchSockets()` (which
spans nodes through the Redis adapter), de-duplicated by `socket.data.adminId` so several
tabs count once. `GET /pool` returns that list; the pool header shows "3 admins online
(2 Tech, 1 Sales)". Claiming does **not** require being "online" in this sense — anyone
logged in who clicks Claim is by definition present.

## 9. UI

### 9.1 Restaurant dashboard — `SupportChatWidget`
- Floating button bottom-right on every `OwnerLayout` page, hidden for roles outside A2,
  hidden on `/kitchen`, `/qsr-pos` and other full-screen operational surfaces where it
  would cover controls.
- Opens a 360×520 panel (full-screen sheet on mobile). States:
  - **Idle** — greeting + text box + "attach screenshot".
  - **Waiting** (`open`) — "We've got your message. Someone from the team will join in a
    few minutes." Messages can still be added.
  - **Connected** (`claimed`) — "Asha from RestroBomb joined". Normal chat.
  - **Resolved** — rate 1–5 + "Still need help?" (writes again → re-opens to same admin).
- Unread badge on the button from `ownerUnread`; socket updates it live.
- Auto-attached context on the first message (system-visible to the admin, not typed by the
  owner): current route, app version, restaurant plan tier, browser. Saves the first
  "which screen are you on?" round-trip.
- `SupportPage.jsx` stays as the history view ("past conversations"), reading the same data.

### 9.2 Super Admin panel — `SupportChatPage` (`/superadmin/support-chat`)
Three columns: **Pool** (open tickets, oldest first, Claim button; claimed-by-others shown
greyed with claimant name) · **My chats** (claimed by me, unread first) · **Thread**
(messages, composer, restaurant summary card with plan/segment/outlet link, "Show contact"
button, category/priority, Resolve, Release, internal notes tab).

Browser notification + sound on `pool:ticket_created` when the tab is in the background.

The existing `SupportQueuePage` keeps handling complaints and legacy form tickets; chat
tickets appear there too as read-only rows linking to `SupportChatPage`.

## 10. Permissions

Add `support_chat` to `config/adminPermissions.js`. Separate from `support_queue` because
Sales admins need the chat pool but have no business in the customer-complaints queue that
`support_queue` also unlocks. `adminPermissions.test.js` will fail until the key is added —
that is the guard working.

## 11. Escalation and SLA

- Ticket `open` for `SUPPORT_STALE_MINUTES` (default **10**) with nobody claiming → `pool:ticket_stale` event (pool row turns red) and one email to `SUPPORT_ALERT_EMAIL` (new optional env var). De-duplicated per ticket.
- Outside staffed hours (config: `SUPPORT_HOURS`, default `"09:00-21:00 Asia/Kolkata"`), the pop-up says so up front and gives the expected response time; the ticket is still created.
- Existing SLA computation in `getSupportQueue` reads `firstResponseAt` / `resolvedAt`, which this design keeps writing.
- `resolved` → `closed` after 7 days: added to the existing 15-min cron loop in `cron.service.js`.

## 12. Error handling

| Case | Behaviour |
|---|---|
| Two admins claim at once | One 200, one 409 with winner's name; the loser's pool row updates via socket anyway |
| Owner sends while offline / socket down | REST send with `clientMsgId`; retry is a no-op; client refetches thread on reconnect |
| Two managers start a chat at once | Partial unique index; loser appends to the winner's ticket |
| Claimant releases / is reassigned mid-conversation | Server `socketsLeave`s their ticket room; their next REST call 403s; composer shows "This chat was moved to …" |
| Admin deactivated with claimed tickets | Tickets return to `open` (job runs on deactivation in `adminManagement.controller.js`) |
| Attachment upload fails | Message not sent; inline retry; same storage 503 discrimination as `uploadReceipt` |
| Restaurant suspended | Chat still works (A3) |

## 13. Testing

- **Service:** claim atomicity (two concurrent claims → exactly one success); release/reassign; resolve → owner writes → re-claimed by same admin; 7-day auto-close; `active` always matches `status`.
- **Isolation:** non-claimant `support_chat` admin gets 403 on messages, contact, reply; `/pool` projection omits preview for others' claimed tickets; owner of restaurant A cannot read B's ticket.
- **Contact:** reveal writes exactly one `AuditLog` per call; 403 after close.
- **Idempotency:** same `clientMsgId` twice → one row.
- **Sockets:** `/admin` handshake refuses a non-superadmin cookie and a superadmin without `support_chat`; `support:watch` refuses non-claimant; cashier socket never joins `supportRoom`.
- **Migration:** re-runnable; counts match embedded arrays.
- **E2E (Playwright):** owner sends → admin sees pool row live → claims → owner sees "joined" → round-trip messages → reveal phone → resolve → rate.

## 14. Out of scope

- AI first-responder / auto-answers from docs (natural follow-up: the Sling brain could draft a reply for the claimant).
- WhatsApp as a channel into the same ticket.
- Click-to-call / call recording.
- Diner-facing support in the customer PWA.
- Routing tickets to Sales vs Tech automatically (A5 — pool is shared by design).

## 15. Resolved questions (2026-10-02)

| # | Question | Decision |
|---|---|---|
| 1 | Dashboard only, not the customer PWA? | **Yes** — restaurant dashboard (`client/`) only (A1). |
| 2 | Managers as well as owners? | **Yes** — `owner` and `manager` (A2). |
| 3 | Reveal email as well as phone? | **Yes** — phone and email, same audited `/contact` call (A4). |
| 4 | Staffed hours / stale threshold | **09:00–21:00 IST, 10 minutes** — both configurable (`SUPPORT_HOURS`, `SUPPORT_STALE_MINUTES`). |
| 5 | Can Sales resolve Tech tickets? | **Yes** — any claimant may resolve. |
