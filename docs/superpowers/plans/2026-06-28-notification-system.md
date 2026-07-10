# Centralized Notification System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A server-backed, centralized notification system for the dashboard — one header bell + dropdown panel + urgent ticker, fed by six notification types each with its own detection cadence, re-alert interval, and sound, plus per-type settings.

**Architecture:** A `Notification` Mongoose model + `notification.service.js` (create/dedupe/resolve/emit) written at existing event seams (order create, bill request/ack, staff call) plus an inventory cron for low/expiring stock. Client `notificationStore` (Zustand) hydrates via REST and live-updates via `notification:new`/`notification:updated` sockets; the bell, panel, ticker, and a Web-Audio sound engine all read from it.

**Tech Stack:** Node ESM + Express + Mongoose + Socket.IO (server); React + Vite + Tailwind + Zustand + Vitest (client). Spec: `docs/superpowers/specs/2026-06-28-notification-system-design.md`.

## Global Constraints
- **ES modules** server-side (`import`/`export`). Orange/slate Tailwind, **NO emoji** (inline SVG icons only).
- Server tests: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test <file>`. Client tests: `cd client && npx vitest run <path>` under **node 22 x64**; each client task ends `npm run build` (must be clean).
- `notification.service.create` failures must **never** break the calling flow — wrap call sites in try/catch, log, continue.
- Read state is **shared per-restaurant** (not per-user). Retention: prune > **7 days**.
- The existing full-screen bill modal (`BillRequestAlert`), aggregator ring, and Web Push are **untouched** (additive).
- Controllers get io via `req.app.get('io')`; emit to room `restaurant:${restaurantId}`.
- The six types: `pwa_order | order_punched | bill_asked | waiter_call | low_stock | expiring_stock`. Don't commit `sdd/`.

---

## File Structure

**Server (create):** `models/Notification.js`, `services/notification.service.js`, `services/notificationCron.service.js`, `controllers/notification.controller.js`, `routes/notification.routes.js`, `utils/notificationDefaults.js` · **Server (modify):** `controllers/order.controller.js`, `controllers/public.controller.js`, `controllers/table.controller.js`, `services/cron.service.js`, `server.js` (register cron), `models/Restaurant.js` (settings.notifications), `app.js` or `routes/restaurant.routes.js` (mount notification routes).

**Client (create):** `services/notificationSounds.js`, `store/notificationStore.js`, `hooks/useNotifications.js`, `api/notifications.js`, `components/notifications/NotificationBell.jsx`, `NotificationPanel.jsx`, `NotificationTicker.jsx`, `components/owner/NotificationSettings.jsx` · **Client (modify):** `layouts/OwnerLayout.jsx` (mount bell+ticker, retire StaffCallListener), the Settings page (add NotificationSettings section).

---

## Type catalog (defaults — single source of truth, used by `notificationDefaults.js` + tests)

| type | severity | reAlertMinutes | tone | detection |
|------|----------|----------------|------|-----------|
| `pwa_order` | high | 1 | `rising` | realtime |
| `order_punched` | info | null (off) | `soft` | realtime |
| `bill_asked` | high | 2 | `triple` | realtime |
| `waiter_call` | high | 1 | `chime` | realtime |
| `low_stock` | warning | 30 | `lowdouble` | poll 15 min |
| `expiring_stock` | warning | 1440 | `descending` | poll 60 min (threshold 3 days) |

Per-type setting defaults: `{ enabled: true, sound: true, volume: 0.7, tone: <above>, reAlertMinutes: <above> }`.

---

# SLICE 1 — Server core

### Task 1: `Notification` model

**Files:** Create `server/src/models/Notification.js`; Test `server/src/models/Notification.test.js`
**Interfaces — Produces:** `Notification` Mongoose model with fields `{restaurantId, type, title, body, severity, refType, refId, deepLink, status, createdAt, readAt, resolvedAt, lastAlertedAt, meta}`.

- [ ] **Step 1: Write the failing test** — `server/src/models/Notification.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Notification from './Notification.js';

test('Notification model: defaults + enums', async () => {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  const rid = new mongoose.Types.ObjectId();
  const n = await Notification.create({ restaurantId: rid, type: 'bill_asked', title: 'Bill — T5', severity: 'high' });
  assert.equal(n.status, 'unread');
  assert.ok(n.createdAt instanceof Date);
  await assert.rejects(Notification.create({ restaurantId: rid, type: 'nope', title: 'x' }));
  await mongoose.disconnect(); await mongod.stop();
});
```
- [ ] **Step 2: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/Notification.test.js` → FAIL (no module).
- [ ] **Step 3: Implement** `server/src/models/Notification.js`:
```js
import mongoose from 'mongoose';

const NOTIF_TYPES = ['pwa_order', 'order_punched', 'bill_asked', 'waiter_call', 'low_stock', 'expiring_stock'];

const NotificationSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  type: { type: String, enum: NOTIF_TYPES, required: true },
  title: { type: String, required: true },
  body: { type: String, default: '' },
  severity: { type: String, enum: ['info', 'warning', 'high'], default: 'info' },
  refType: { type: String, enum: ['order', 'session', 'ingredient', 'table', null], default: null },
  refId: { type: mongoose.Schema.Types.ObjectId, default: null },
  deepLink: { type: String, default: null },
  status: { type: String, enum: ['unread', 'read', 'resolved'], default: 'unread', index: true },
  readAt: { type: Date, default: null },
  resolvedAt: { type: Date, default: null },
  lastAlertedAt: { type: Date, default: null },
  meta: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: { createdAt: true, updatedAt: false } });

NotificationSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
// 7-day retention
NotificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

export const NOTIFICATION_TYPES = NOTIF_TYPES;
export default mongoose.models.Notification || mongoose.model('Notification', NotificationSchema);
```
- [ ] **Step 4: Run** the test → PASS.
- [ ] **Step 5: Commit** — `git add server/src/models/Notification.js server/src/models/Notification.test.js && git commit -m "feat(notifications): Notification model"`

---

### Task 2: `notification.service.js` (create/dedupe/resolve/markRead/list + emit)

**Files:** Create `server/src/services/notification.service.js`; Test `server/src/services/notification.service.test.js`
**Interfaces — Consumes:** `Notification` (Task 1). **Produces:**
- `createNotification(io, { restaurantId, type, title, body?, severity?, refType?, refId?, deepLink?, meta?, dedupeKey? })` → doc (or existing open doc if deduped). Emits `notification:new`.
- `markRead(io, id)`, `markAllRead(io, restaurantId)` → emit `notification:updated`.
- `resolveByRef(io, { restaurantId, type, refId })` → resolves matching open doc, emits `notification:updated`. Returns count.
- `listNotifications({ restaurantId, status?, limit? })` → array.

- [ ] **Step 1: Write the failing test** (`notification.service.test.js`): use MongoMemoryServer + a fake io `{ to: () => ({ emit: (...a) => calls.push(a) }) }`.
```js
// createNotification inserts + emits notification:new
// dedupe: two createNotification with same {type, refId} (status unread) → one doc
// resolveByRef: sets status 'resolved' + emits notification:updated, returns 1
// markAllRead: all unread → read
```
Write 4 `test(...)` cases asserting the above (count docs, check status, check `calls` contains `['notification:new', ...]` etc.).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `notification.service.js`:
```js
import Notification from '../models/Notification.js';

function emit(io, restaurantId, event, payload) {
  try { io?.to?.(`restaurant:${restaurantId}`)?.emit?.(event, payload); } catch { /* best-effort */ }
}

export async function createNotification(io, opts) {
  const { restaurantId, type, refId = null } = opts;
  // Dedupe: don't create a 2nd open notification for the same (type, refId)
  if (refId) {
    const existing = await Notification.findOne({ restaurantId, type, refId, status: { $ne: 'resolved' } });
    if (existing) return existing;
  }
  const doc = await Notification.create({
    restaurantId, type,
    title: opts.title, body: opts.body || '',
    severity: opts.severity || 'info',
    refType: opts.refType || null, refId,
    deepLink: opts.deepLink || null, meta: opts.meta || {},
    lastAlertedAt: new Date(),
  });
  emit(io, restaurantId, 'notification:new', doc.toObject());
  return doc;
}

export async function markRead(io, id) {
  const doc = await Notification.findByIdAndUpdate(id, { status: 'read', readAt: new Date() }, { new: true });
  if (doc) emit(io, doc.restaurantId, 'notification:updated', { id: String(doc._id), status: 'read' });
  return doc;
}

export async function markAllRead(io, restaurantId) {
  await Notification.updateMany({ restaurantId, status: 'unread' }, { status: 'read', readAt: new Date() });
  emit(io, restaurantId, 'notification:updated', { status: 'read', all: true });
}

export async function resolveByRef(io, { restaurantId, type, refId }) {
  const res = await Notification.updateMany(
    { restaurantId, type, refId, status: { $ne: 'resolved' } },
    { status: 'resolved', resolvedAt: new Date() }
  );
  if (res.modifiedCount > 0) emit(io, restaurantId, 'notification:updated', { type, refId: String(refId), status: 'resolved' });
  return res.modifiedCount;
}

export async function listNotifications({ restaurantId, status, limit = 50 }) {
  const q = { restaurantId };
  if (status) q.status = status;
  return Notification.find(q).sort({ createdAt: -1 }).limit(Math.min(limit, 200)).lean();
}
```
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(notifications): notification service (create/dedupe/resolve/list)`

---

### Task 3: REST API (list / read / read-all) + mount

**Files:** Create `server/src/controllers/notification.controller.js`, `server/src/routes/notification.routes.js`; Modify the route-mount site (where other `/restaurants/:rid/...` routers mount — search `app.js` / `restaurant.routes.js`); Test `server/src/controllers/notification.controller.test.js`
**Interfaces — Consumes:** Task 2 service. **Produces:** routes under `/api/v1/restaurants/:restaurantId/notifications`: `GET /`, `PATCH /:id/read`, `POST /read-all`.

- [ ] **Step 1: Write the failing test** — controller-level (supertest or direct handler call) asserting `GET` returns `{ notifications: [...] }`, `PATCH /:id/read` flips status, `POST /read-all` clears unread. (Follow the pattern in an existing `*.controller.test.js`; if controllers are tested via the service layer here, test the handlers directly with mocked `req/res`.)
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** controller:
```js
import * as svc from '../services/notification.service.js';

export async function list(req, res, next) {
  try {
    const notifications = await svc.listNotifications({
      restaurantId: req.params.restaurantId, status: req.query.status, limit: Number(req.query.limit) || 50,
    });
    res.json({ notifications });
  } catch (e) { next(e); }
}
export async function read(req, res, next) {
  try { await svc.markRead(req.app.get('io'), req.params.id); res.json({ ok: true }); } catch (e) { next(e); }
}
export async function readAll(req, res, next) {
  try { await svc.markAllRead(req.app.get('io'), req.params.restaurantId); res.json({ ok: true }); } catch (e) { next(e); }
}
```
Routes (`notification.routes.js`, mirror an existing router's auth import — use `requireOwnerOrManager`):
```js
import { Router } from 'express';
import * as ctrl from '../controllers/notification.controller.js';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
const router = Router({ mergeParams: true });
router.get('/', requireOwnerOrManager, ctrl.list);
router.patch('/:id/read', requireOwnerOrManager, ctrl.read);
router.post('/read-all', requireOwnerOrManager, ctrl.readAll);
export default router;
```
Mount it where sibling `/restaurants/:restaurantId/*` routers mount (e.g. `app.use('/api/v1/restaurants/:restaurantId/notifications', notificationRoutes)` — match the existing mounting convention found in `app.js`).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(notifications): list/read/read-all REST API`

---

# SLICE 2 — Emit wiring + cron

### Task 4: Wire realtime types at existing seams

**Files:** Modify `server/src/controllers/order.controller.js` (~line 656/664, the `order:pending_approval` / `order:new` emits in `createOrder`, and the equivalent in `createManualOrder` ~line 998), `server/src/controllers/public.controller.js` (bill `:1470`, staff `:2719`), `server/src/controllers/table.controller.js` (bill-ack `:1600`); Test `server/src/services/notification.wiring.test.js` (unit-test a small helper) — see below.
**Interfaces — Consumes:** Task 2 `createNotification` / `resolveByRef`.

To keep call sites DRY + testable, add a thin mapper in the service:
- [ ] **Step 1: Write failing test** — `notification.wiring.test.js`: test a new pure helper `orderNotificationType(order)` → returns `'pwa_order'` for a customer/PWA-sourced order and `'order_punched'` for a staff/counter order. (Decide the discriminator from the order doc: counter punches come through `createManualOrder` / `source` in `['manual','counter']`; PWA orders come through `createOrder` customer path. Assert both.)
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — add to `notification.service.js`:
```js
export function orderNotificationType(order) {
  const staffSources = ['manual', 'counter', 'upsell', 'checkout_upsell', 'reorder', 'mood', 'waiter'];
  const src = order?.source || order?.createdVia || '';
  if (order?.orderType === 'counter' || staffSources.includes(src)) return 'order_punched';
  return 'pwa_order';
}
```
Then wire the seams (each wrapped in try/catch):
- In `createOrder` after `order:new` emit (~664): 
```js
try {
  const type = orderNotificationType(order);
  await createNotification(io, {
    restaurantId, type,
    title: type === 'pwa_order' ? `New PWA order` : `Order punched`,
    body: `${order.orderNumber || ''} — ${order.tableNumber ? 'Table ' + order.tableNumber : order.orderType}`,
    severity: type === 'pwa_order' ? 'high' : 'info',
    refType: 'order', refId: order._id,
    deepLink: `/orders?focus=${order._id}`,
    meta: { orderNumber: order.orderNumber, tableNumber: order.tableNumber },
  });
} catch (e) { console.error('[notif] order create', e); }
```
  Add the same in `createManualOrder` (~998) (it will resolve to `order_punched`).
- In `public.controller.js` after `bill:requested` emit (~1470): `createNotification(io, { restaurantId, type:'bill_asked', title:`Bill requested — ${tableLabel||'Table '+tableNumber}`, severity:'high', refType:'session', refId: sessionId, deepLink:'/table-map', meta:{tableNumber} })` (wrapped in try/catch).
- In `public.controller.js` after `staff:call` emit (~2719): `createNotification(io, { restaurantId, type:'waiter_call', title:`${payload.callType==='assistance'?'Assistance':'Waiter'} call — Table ${payload.tableNumber}`, severity:'high', refType:'session', refId: payload.tableSessionId, deepLink:'/table-map', meta:{...payload} })`.
- In `table.controller.js` after `bill:acknowledged` emit (~1600): `await resolveByRef(io, { restaurantId, type:'bill_asked', refId: sessionId })` (try/catch).
- [ ] **Step 4: Run** the wiring test + the full server suite for touched files → PASS. Smoke: `node -e` not needed; rely on tests.
- [ ] **Step 5: Commit** — `feat(notifications): create notifications at order/bill/staff-call seams`

---

### Task 5: Inventory cron (low + expiring) with dedupe + auto-resolve

**Files:** Create `server/src/services/notificationCron.service.js`; Modify `server/src/server.js` (register, passing `io`); Test `server/src/services/notificationCron.service.test.js`
**Interfaces — Consumes:** `Ingredient` model, Task 2 service. **Produces:** `scanLowStock(io, restaurantId?)`, `scanExpiringStock(io, restaurantId?)`, `startNotificationCron(io)`.

- [ ] **Step 1: Write the failing test** — seed Ingredients: one `currentStock=2, minimumStock=5` (low), one healthy, one `expiryDate` 2 days out. Call `scanLowStock(io)` → one `low_stock` notification created; call again → still one (dedupe). Set the low one's stock above min + call again → the open `low_stock` is resolved. `scanExpiringStock(io)` → one `expiring_stock`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**:
```js
import cron from 'node-cron';
import Ingredient from '../models/Ingredient.js';
import Notification from '../models/Notification.js';
import { createNotification, resolveByRef } from './notification.service.js';

const EXPIRY_DAYS = 3;

export async function scanLowStock(io, restaurantId) {
  const filter = { isActive: true, minimumStock: { $gt: 0 } };
  if (restaurantId) filter.restaurantId = restaurantId;
  const ings = await Ingredient.find(filter).lean();
  for (const i of ings) {
    if (i.currentStock <= i.minimumStock) {
      await createNotification(io, {
        restaurantId: i.restaurantId, type: 'low_stock',
        title: `Low stock — ${i.name}`, body: `${i.currentStock}/${i.minimumStock} ${i.unit}`,
        severity: 'warning', refType: 'ingredient', refId: i._id,
        deepLink: '/inventory', meta: { name: i.name, currentStock: i.currentStock, minimumStock: i.minimumStock },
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
      restaurantId: i.restaurantId, type: 'expiring_stock',
      title: `Expiring — ${i.name}`, body: `expires ${new Date(i.expiryDate).toLocaleDateString('en-IN')}`,
      severity: 'warning', refType: 'ingredient', refId: i._id,
      deepLink: '/inventory', meta: { name: i.name, expiryDate: i.expiryDate },
    });
  }
}

export function startNotificationCron(io) {
  cron.schedule('*/15 * * * *', () => scanLowStock(io).catch((e) => console.error('[notif] low', e)));
  cron.schedule('0 * * * *', () => scanExpiringStock(io).catch((e) => console.error('[notif] expiring', e)));
}
```
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Register** in `server.js` where the other crons start (after `io` is created): `startNotificationCron(io)`. Verify the server boots: `cd server && node -e "import('./src/services/notificationCron.service.js').then(()=>console.log('ok'))"`.
- [ ] **Step 6: Commit** — `feat(notifications): inventory low/expiring cron with dedupe + auto-resolve`

---

# SLICE 3 — Settings (server)

### Task 6: `Restaurant.settings.notifications` + defaults + settings API

**Files:** Create `server/src/utils/notificationDefaults.js`; Modify `server/src/models/Restaurant.js` (settings.notifications subdoc), `server/src/controllers/notification.controller.js` (+ getSettings/patchSettings), `server/src/routes/notification.routes.js` (+ settings routes); Test `server/src/utils/notificationDefaults.test.js`
**Interfaces — Produces:** `NOTIFICATION_DEFAULTS` (per-type), `mergeNotificationSettings(stored)` → full settings with defaults merged; `GET/PATCH /notifications/settings`.

- [ ] **Step 1: Write the failing test** — `mergeNotificationSettings({})` returns all 6 types with default `enabled/sound/volume/tone/reAlertMinutes` per the catalog; `mergeNotificationSettings({ muteAll:true, types:{ bill_asked:{ sound:false } } })` keeps `bill_asked.enabled` default true but `sound:false`, and `muteAll:true`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `notificationDefaults.js`:
```js
export const NOTIFICATION_DEFAULTS = {
  pwa_order:      { enabled: true, sound: true, volume: 0.7, tone: 'rising',     reAlertMinutes: 1 },
  order_punched:  { enabled: true, sound: true, volume: 0.7, tone: 'soft',       reAlertMinutes: null },
  bill_asked:     { enabled: true, sound: true, volume: 0.7, tone: 'triple',     reAlertMinutes: 2 },
  waiter_call:    { enabled: true, sound: true, volume: 0.7, tone: 'chime',      reAlertMinutes: 1 },
  low_stock:      { enabled: true, sound: true, volume: 0.7, tone: 'lowdouble',  reAlertMinutes: 30 },
  expiring_stock: { enabled: true, sound: true, volume: 0.7, tone: 'descending', reAlertMinutes: 1440 },
};

export function mergeNotificationSettings(stored = {}) {
  const types = {};
  for (const [k, d] of Object.entries(NOTIFICATION_DEFAULTS)) {
    types[k] = { ...d, ...(stored?.types?.[k] || {}) };
  }
  return { muteAll: !!stored?.muteAll, types };
}
```
  Add to `Restaurant.js` settings: `notifications: { type: mongoose.Schema.Types.Mixed, default: {} }` (Mixed keeps it flexible; defaults applied on read via the merge helper).
  Add controller handlers:
```js
import { mergeNotificationSettings } from '../utils/notificationDefaults.js';
import Restaurant from '../models/Restaurant.js';
export async function getSettings(req, res, next) {
  try { const r = await Restaurant.findById(req.params.restaurantId).select('settings.notifications').lean();
    res.json({ settings: mergeNotificationSettings(r?.settings?.notifications) }); } catch (e) { next(e); }
}
export async function patchSettings(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId);
    r.settings = r.settings || {};
    r.settings.notifications = { ...(r.settings.notifications || {}), ...req.body,
      types: { ...((r.settings.notifications||{}).types||{}), ...(req.body.types||{}) } };
    r.markModified('settings.notifications'); await r.save();
    res.json({ settings: mergeNotificationSettings(r.settings.notifications) });
  } catch (e) { next(e); }
}
```
  Routes: `router.get('/settings', requireOwnerOrManager, ctrl.getSettings); router.patch('/settings', requireOwnerOrManager, ctrl.patchSettings);` (register BEFORE `/:id/read` to avoid `:id` capturing `settings`).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(notifications): per-type settings model + defaults + settings API`

---

# SLICE 4 — Client core

### Task 7: `notificationSounds.js` — synthesized tone library

**Files:** Create `client/src/services/notificationSounds.js`; Test `client/src/services/__tests__/notificationSounds.test.js`
**Interfaces — Produces:** `TONES` (keys: rising, soft, triple, chime, lowdouble, descending), `playTone(toneKey, { volume })`, `isMuted()/setMuted(bool)` (localStorage `rb_notif_muted`).

- [ ] **Step 1: Write the failing test** — mock `window.AudioContext` (a fake with `createOscillator`/`createGain`/`destination`); assert `playTone('rising', {volume:0.5})` creates an oscillator and does NOT throw; `setMuted(true)` then `playTone` does not create an oscillator; unknown tone key falls back to `soft` without throwing.
- [ ] **Step 2: Run** `cd client && npx vitest run src/services/__tests__/notificationSounds.test.js` → FAIL.
- [ ] **Step 3: Implement** — a small Web-Audio synth (mirror the existing chime pattern in `StaffCallListener.jsx` lines 6-20). Each `TONES[key]` is an array of `{freq, durMs, delayMs, type}` steps; `playTone` builds oscillator+gain per step, respects `isMuted()` + the audio-unlock state. Keep one shared `AudioContext` (lazy). Guard all in try/catch (never throw).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5:** `npm run build` (clean).
- [ ] **Step 6: Commit** — `feat(notifications): synthesized per-type tone library`

---

### Task 8: `notificationStore.js` (Zustand) + `api/notifications.js`

**Files:** Create `client/src/store/notificationStore.js`, `client/src/api/notifications.js`; Test `client/src/store/__tests__/notificationStore.test.js`
**Interfaces — Produces:** store with `{ items, settings, unreadCount }` + actions `hydrate(list)`, `addOne(notif)`, `applyUpdate({id?,type?,refId?,status,all?})`, `markReadLocal(id)`, `markAllReadLocal()`, `setSettings(s)`. `api/notifications.js`: `fetchNotifications(rid)`, `markRead(rid,id)`, `markAllRead(rid)`, `fetchSettings(rid)`, `saveSettings(rid, patch)`.

- [ ] **Step 1: Write the failing test** — `hydrate([a,b])` sets items + `unreadCount`; `addOne(unread)` prepends + increments; `applyUpdate({id, status:'read'})` decrements; `applyUpdate({status:'read', all:true})` zeroes unread; `applyUpdate({type,refId,status:'resolved'})` removes/flags the matching item.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the Zustand store (computed `unreadCount = items.filter(i=>i.status==='unread').length`; dedupe `addOne` by `_id`; `applyUpdate` handles id-based and (type,refId)-based + `all`) + the axios api helpers (use `client/src/api/axiosInstance.js`).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5:** `npm run build`.
- [ ] **Step 6: Commit** — `feat(notifications): client store + api helpers`

---

### Task 9: `useNotifications.js` — hydrate + socket + re-alert timers

**Files:** Create `client/src/hooks/useNotifications.js`; Test `client/src/hooks/__tests__/useNotifications.test.jsx`
**Interfaces — Consumes:** `useSocket()` (returns a socket), the store (Task 8), `playTone` + settings (Tasks 7/6). **Produces:** `useNotifications(restaurantId)` → `{ items, unreadCount, settings, markRead, markAllRead, muted, setMuted }`.

- [ ] **Step 1: Write the failing test** — render the hook (RTL `renderHook`) with mocked `useSocket` (a fake emitter), mocked api (hydrate + settings). Assert: on mount it hydrates from `fetchNotifications` + `fetchSettings`; a fake `notification:new` event with type `bill_asked` adds to the store AND calls `playTone` (mock the sounds module) when that type's `sound` is enabled; with `enabled:false` it does NOT add; with fake timers, an unread `bill_asked` re-plays its tone after `reAlertMinutes` (2 min) elapses.
- [ ] **Step 2: Run** `cd client && npx vitest run src/hooks/__tests__/useNotifications.test.jsx` → FAIL.
- [ ] **Step 3: Implement** — on mount: `fetchNotifications` → `hydrate`, `fetchSettings` → `setSettings`. Subscribe to `notification:new` (respect `settings.types[type].enabled`; if `!muteAll && type.sound` → `playTone(type.tone, {volume})`; `addOne`) and `notification:updated` (`applyUpdate`). A `setInterval` (every 30s) checks unread items whose `(now - lastClientAlert) >= reAlertMinutes*60000` and re-plays + bumps (track last-alert in a ref; null `reAlertMinutes` = never). Clean up listeners + interval on unmount.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5:** `npm run build`.
- [ ] **Step 6: Commit** — `feat(notifications): useNotifications hook (hydrate + socket + re-alert)`

---

# SLICE 5 — Header UI

### Task 10: `NotificationBell` + badge

**Files:** Create `client/src/components/notifications/NotificationBell.jsx`; Test `client/src/components/notifications/__tests__/NotificationBell.test.jsx`
**Interfaces — Consumes:** `useNotifications`. **Produces:** `<NotificationBell restaurantId />` — bell (inline SVG) + unread badge; click toggles the panel (Task 11).

- [ ] **Step 1: Write the failing test** — with mocked `useNotifications` returning `unreadCount: 3`, the bell shows badge "3"; `unreadCount:0` → no badge; clicking the button opens the panel (assert `NotificationPanel` testid appears). Mock `NotificationPanel` as a stub.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — a button (`aria-label="Notifications"`, `focus-visible:ring-2`) with an inline bell SVG + a red count badge (`tabular-nums`, `99+` cap) when `unreadCount>0`; local `open` state renders `<NotificationPanel ... onClose=... />`.
- [ ] **Step 4: Run** → PASS. **Step 5:** `npm run build`. **Step 6: Commit** — `feat(notifications): NotificationBell + unread badge`

---

### Task 11: `NotificationPanel`

**Files:** Create `client/src/components/notifications/NotificationPanel.jsx`; Test `.../__tests__/NotificationPanel.test.jsx`
**Interfaces — Consumes:** `useNotifications` slices passed as props (`items, markRead, markAllRead, muted, setMuted`). **Produces:** `<NotificationPanel items markRead markAllRead muted setMuted onClose />`.

- [ ] **Step 1: Write the failing test** — renders a list of items with relative time + title; clicking an item calls `markRead(id)` and (if `deepLink`) navigates; "Mark all read" calls `markAllRead`; the mute toggle calls `setMuted`; empty state shows "No notifications". (Mock `react-router` navigate.)
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — a dropdown panel (absolute, `z-` above header): header row (title + mute toggle SVG + "Mark all read"); scrollable list grouped by `severity`/recency, each item: severity dot, title, body, relative time (`Intl.RelativeTimeFormat` or a tiny `timeAgo` helper), unread highlight; click → `markRead` + navigate(deepLink). Empty state. NO emoji.
- [ ] **Step 4: Run** → PASS. **Step 5:** build. **Step 6: Commit** — `feat(notifications): NotificationPanel feed`

---

### Task 12: `NotificationTicker`

**Files:** Create `client/src/components/notifications/NotificationTicker.jsx`; Test `.../__tests__/NotificationTicker.test.jsx`
**Interfaces — Consumes:** `items` (props). **Produces:** `<NotificationTicker items onOpen />`.

- [ ] **Step 1: Write the failing test** — given items with mixed severity, the ticker renders only `high`-severity unread; with none, renders nothing (null); auto-rotation advances index on fake timer; clicking calls `onOpen`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — filter `items` to `status==='unread' && severity==='high'`; if empty return null; a thin strip (fixed under header, `h-8`, amber/orange bg) showing one item, rotating every ~5s (`setInterval`, cleared on unmount), dismissible (local hide), click → `onOpen`. `motion-reduce` safe.
- [ ] **Step 4: Run** → PASS. **Step 5:** build. **Step 6: Commit** — `feat(notifications): urgent NotificationTicker`

---

### Task 13: Mount in `OwnerLayout` + retire `StaffCallListener`

**Files:** Modify `client/src/layouts/OwnerLayout.jsx` (import + mount bell+ticker in header; remove `StaffCallListener` import at line 7 + mount at line 157); Test `client/src/layouts/__tests__/OwnerLayout.notifications.test.jsx` (or extend existing)
**Interfaces — Consumes:** `NotificationBell`, `NotificationTicker`, `useNotifications`.

- [ ] **Step 1: Write the failing test** — render `OwnerLayout` (auth + restaurant context mocked like sibling tests); assert the `NotificationBell` (`aria-label="Notifications"`) is present in the header AND `StaffCallListener` is no longer rendered (its bell testid/aria absent). (Mock `useNotifications`.)
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — in `OwnerLayout`, call `useNotifications(restaurant?._id)` once; render `<NotificationTicker items onOpen=... />` under the header bar and `<NotificationBell restaurantId={restaurant?._id} />` in the top header (near the old bell location). Remove the `StaffCallListener` import + mount. (Pass the hook slices down to bell/panel via props, or have the bell call the hook — pick one; the test asserts presence + that waiter_call still surfaces via the feed.)
- [ ] **Step 4: Run** the test + the full spotmap/layout suite → PASS. **Step 5:** `npm run build`. **Step 6: Commit** — `feat(notifications): mount center in OwnerLayout, retire StaffCallListener bell`

---

# SLICE 6 — Settings UI

### Task 14: `NotificationSettings` section

**Files:** Create `client/src/components/owner/NotificationSettings.jsx`; Modify the Settings page (add the section — find the owner Settings page that renders other `settings.*` sections); Test `.../__tests__/NotificationSettings.test.jsx`
**Interfaces — Consumes:** `fetchSettings`/`saveSettings` (Task 8 api), `playTone` (Task 7), `NOTIFICATION_DEFAULTS` labels.

- [ ] **Step 1: Write the failing test** — renders one row per type (6 rows) with: enable toggle, sound toggle, volume slider, tone `<select>`, re-alert input, and a "Test" button; toggling enable + clicking Save calls `saveSettings(rid, patch)` with the changed value; clicking "Test" calls `playTone(tone, {volume})`; a global mute toggle is present. (Mock api + sounds.)
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — fetch settings on mount; local editable copy; per-type row UI (labels: "PWA order", "Order punched", "Bill asked", "Waiter call", "Low stock", "Expiring stock"); Save → `saveSettings`; Test ▶ → `playTone`. Tailwind orange/slate, inline SVG, `focus-visible` rings, `tabular-nums` on the numeric inputs. Mount the section in the owner Settings page.
- [ ] **Step 4: Run** → PASS. **Step 5:** `npm run build`. **Step 6: Commit** — `feat(notifications): per-type notification settings UI`

---

## Self-Review (author)

**Spec coverage:** server model (T1) · service create/dedupe/resolve (T2) · REST API (T3) · 6-type emit wiring incl. staff-call fold-in + bill auto-resolve (T4) · inventory low/expiring cron + auto-resolve (T5) · per-type settings + defaults + API (T6) · sound library (T7) · store (T8) · hook hydrate+socket+re-alert (T9) · bell (T10) · panel (T11) · ticker (T12) · mount + retire StaffCallListener (T13) · settings UI (T14). All spec sections mapped.

**Placeholder scan:** No TBD/TODO. Two seam details are intentionally "match the existing convention" (route-mount site in T3, Settings-page host in T14) because the exact host file is discovered at execution — each names how to find it and the exact code to add.

**Type consistency:** `createNotification(io, opts)` / `resolveByRef(io, {restaurantId,type,refId})` / `markRead(io,id)` / `markAllRead(io,rid)` used consistently T2→T3→T4→T5. Tone keys (rising/soft/triple/chime/lowdouble/descending) match across the catalog, `NOTIFICATION_DEFAULTS` (T6), `TONES` (T7), and settings UI (T14). Store actions (hydrate/addOne/applyUpdate/markReadLocal/markAllReadLocal/setSettings) consistent T8→T9. Socket events `notification:new` / `notification:updated` consistent server (T2) ↔ client (T9).

**Risks:** (1) the order source discriminator (`orderNotificationType`) — T4 Step 1 tests both branches; verify against real order docs at execution. (2) settings route ordering — `/settings` must register before `/:id/read` (noted in T6). (3) re-alert timers are client-side/best-effort (per spec).
