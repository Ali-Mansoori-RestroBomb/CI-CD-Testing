# Communication & Configuration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add admin-to-owner messaging (direct + broadcast), owner messages inbox, PlatformConfig singleton with settings UI (root only), and feature flags.

**Architecture:** New `AdminMessage` and `PlatformConfig` models. Admin message controller handles send (direct/broadcast), list, and mark-as-read. Owner-side messages page reads messages for their restaurant. PlatformConfig is a singleton document (`_id: 'global'`) with SLA, trial, overdue, health score, maintenance, branding, and feature flag settings. Root-only settings page with per-section save. Feature flag service checked alongside plan features.

**Tech Stack:** MongoDB/Mongoose, Express, React, Tailwind CSS

---

## File Structure

| File | Responsibility |
|------|---------------|
| `server/src/models/AdminMessage.js` | Admin message schema (recipients, channel, type, read tracking) |
| `server/src/models/PlatformConfig.js` | Singleton global config (SLA, trials, health weights, flags) |
| `server/src/controllers/adminMessage.controller.js` | Send direct/broadcast, list for admin, list for owner, mark read |
| `server/src/controllers/platformConfig.controller.js` | Get/update config sections |
| `server/src/services/featureFlag.service.js` | `isFeatureEnabled(key, restaurantId)` check |
| `server/src/routes/superadmin.routes.js` | Mount message + config routes (modify) |
| `server/src/routes/restaurant.routes.js` | Mount owner message routes (modify) |
| `client/src/pages/superadmin/MessagesPage.jsx` | Admin: send + view messages |
| `client/src/pages/superadmin/ConfigPage.jsx` | Root: platform config + feature flags |
| `client/src/pages/owner/MessagesPage.jsx` | Owner: inbox of admin messages |
| `client/src/layouts/SuperadminLayout.jsx` | Add Messages + Config nav links (modify) |
| `client/src/layouts/OwnerLayout.jsx` | Add Messages nav link (modify) |
| `client/src/App.jsx` | Add routes (modify) |

---

### Task 1: AdminMessage Model

**Files:**
- Create: `server/src/models/AdminMessage.js`

- [ ] **Step 1: Create the AdminMessage model**

```js
// server/src/models/AdminMessage.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const AdminMessageSchema = new Schema({
  restaurantIds: [{ type: Schema.Types.ObjectId, ref: 'Restaurant' }],
  isBroadcast: { type: Boolean, default: false },
  broadcastFilter: {
    segment: { type: String },
    planTier: { type: String },
    status: { type: String },
  },
  subject: { type: String, required: true, maxlength: 200 },
  body: { type: String, required: true, maxlength: 5000 },
  type: {
    type: String,
    enum: ['info', 'warning', 'action_required'],
    default: 'info',
  },
  channel: {
    type: String,
    enum: ['dashboard', 'email', 'both'],
    default: 'dashboard',
  },
  sentBy: { type: Schema.Types.ObjectId, ref: 'Admin', required: true },
  sentByName: { type: String },
  scheduledFor: { type: Date },
  sentAt: { type: Date },
  readBy: [{
    restaurantId: { type: Schema.Types.ObjectId },
    readAt: { type: Date },
  }],
  createdAt: { type: Date, default: Date.now },
});

AdminMessageSchema.index({ restaurantIds: 1 });
AdminMessageSchema.index({ scheduledFor: 1, sentAt: 1 });

export default mongoose.model('AdminMessage', AdminMessageSchema);
```

- [ ] **Step 2: Commit**

```bash
git add server/src/models/AdminMessage.js
git commit -m "feat: AdminMessage model for direct and broadcast messaging"
```

---

### Task 2: PlatformConfig Model

**Files:**
- Create: `server/src/models/PlatformConfig.js`

- [ ] **Step 1: Create the PlatformConfig singleton model**

```js
// server/src/models/PlatformConfig.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const FeatureFlagSchema = new Schema({
  key: { type: String, required: true },
  enabled: { type: Boolean, default: true },
  betaRestaurantIds: [{ type: Schema.Types.ObjectId }],
  description: { type: String },
}, { _id: true });

const PlatformConfigSchema = new Schema({
  _id: { type: String, default: 'global' },
  sla: {
    complaint: { firstResponse: { type: Number, default: 120 }, resolution: { type: Number, default: 1440 } },
    ticket_billing_urgent: { firstResponse: { type: Number, default: 60 }, resolution: { type: Number, default: 240 } },
    ticket_technical_urgent: { firstResponse: { type: Number, default: 120 }, resolution: { type: Number, default: 480 } },
    ticket_normal: { firstResponse: { type: Number, default: 240 }, resolution: { type: Number, default: 2880 } },
  },
  warningAutoSuspendThreshold: { type: Number, default: 3 },
  trialDefaults: {
    durationDays: { type: Number, default: 14 },
    tableLimit: { type: Number, default: 2 },
  },
  overdueGracePeriodDays: { type: Number, default: 15 },
  auditRetentionMonths: { type: Number, default: 12 },
  healthScoreWeights: {
    orderActivity: { type: Number, default: 30 },
    featureAdoption: { type: Number, default: 25 },
    lastLogin: { type: Number, default: 20 },
    paymentStatus: { type: Number, default: 15 },
    complaintRate: { type: Number, default: 10 },
  },
  maintenanceMode: {
    enabled: { type: Boolean, default: false },
    message: { type: String, default: 'We are currently undergoing maintenance. Please check back shortly.' },
  },
  branding: {
    platformName: { type: String, default: 'RestroBomb' },
    supportEmail: { type: String },
    logoUrl: { type: String },
  },
  featureFlags: [FeatureFlagSchema],
  updatedAt: { type: Date },
});

/**
 * Get the singleton config. Creates it if it doesn't exist.
 */
PlatformConfigSchema.statics.getConfig = async function () {
  let config = await this.findById('global');
  if (!config) {
    config = await this.create({ _id: 'global' });
  }
  return config;
};

export default mongoose.model('PlatformConfig', PlatformConfigSchema);
```

- [ ] **Step 2: Commit**

```bash
git add server/src/models/PlatformConfig.js
git commit -m "feat: PlatformConfig singleton model with SLA, trials, health weights, feature flags"
```

---

### Task 3: Feature Flag Service

**Files:**
- Create: `server/src/services/featureFlag.service.js`

- [ ] **Step 1: Create the feature flag service**

```js
// server/src/services/featureFlag.service.js
import PlatformConfig from '../models/PlatformConfig.js';

/**
 * Check if a feature flag is enabled globally or for a specific restaurant.
 * Returns true if:
 *   - No flag exists for that key (default: enabled)
 *   - Flag exists and enabled=true and (no betaRestaurantIds OR restaurantId in beta list)
 * Returns false if:
 *   - Flag exists and enabled=false (kill switch)
 *   - Flag exists, enabled=true, betaRestaurantIds has entries, but restaurantId not in list
 */
export async function isFeatureEnabled(key, restaurantId) {
  try {
    const config = await PlatformConfig.getConfig();
    const flag = config.featureFlags.find((f) => f.key === key);

    // No flag defined → feature is enabled by default
    if (!flag) return true;

    // Kill switch: disabled globally
    if (!flag.enabled) return false;

    // If no beta list, feature is globally enabled
    if (!flag.betaRestaurantIds || flag.betaRestaurantIds.length === 0) return true;

    // Beta list exists: check if this restaurant is in it
    if (!restaurantId) return false;
    return flag.betaRestaurantIds.some((id) => id.toString() === restaurantId.toString());
  } catch {
    // If config fails to load, don't block features
    return true;
  }
}
```

- [ ] **Step 2: Commit**

```bash
git add server/src/services/featureFlag.service.js
git commit -m "feat: feature flag service with kill switch and beta restaurant support"
```

---

### Task 4: AdminMessage Controller

**Files:**
- Create: `server/src/controllers/adminMessage.controller.js`

- [ ] **Step 1: Create the admin message controller**

```js
// server/src/controllers/adminMessage.controller.js
import AdminMessage from '../models/AdminMessage.js';
import Restaurant from '../models/Restaurant.js';
import { isEmailConfigured, sendMail } from '../services/email.service.js';

export async function sendMessage(req, res, next) {
  try {
    const { restaurantIds, isBroadcast, broadcastFilter, subject, body, type, channel, scheduledFor } = req.body;
    if (!subject?.trim() || !body?.trim()) return res.status(400).json({ error: 'Subject and body required' });

    let targetIds = restaurantIds || [];

    // Broadcast: resolve filter to restaurant IDs
    if (isBroadcast) {
      const filter = { isTestStore: { $ne: true } };
      if (broadcastFilter?.segment) filter.segment = broadcastFilter.segment;
      if (broadcastFilter?.planTier) filter['plan.tier'] = broadcastFilter.planTier;
      if (broadcastFilter?.status === 'active') filter['plan.isActive'] = true;
      if (broadcastFilter?.status === 'suspended') filter.isSuspended = true;
      const restaurants = await Restaurant.find(filter).select('_id').lean();
      targetIds = restaurants.map((r) => r._id);
    }

    if (targetIds.length === 0) return res.status(400).json({ error: 'No target restaurants' });

    const message = await AdminMessage.create({
      restaurantIds: targetIds,
      isBroadcast: !!isBroadcast,
      broadcastFilter: isBroadcast ? broadcastFilter : undefined,
      subject: String(subject).trim().slice(0, 200),
      body: String(body).trim().slice(0, 5000),
      type: type || 'info',
      channel: channel || 'dashboard',
      sentBy: req.user.id,
      sentByName: req.user.displayName || req.user.email || 'Admin',
      scheduledFor: scheduledFor || null,
      sentAt: scheduledFor ? null : new Date(),
    });

    // Send email if channel is email or both (and not scheduled)
    if (!scheduledFor && (channel === 'email' || channel === 'both') && isEmailConfigured()) {
      const restaurants = await Restaurant.find({ _id: { $in: targetIds } }).select('owner.email name').lean();
      for (const r of restaurants) {
        if (r.owner?.email) {
          sendMail({
            to: r.owner.email,
            subject: `[RestroBomb] ${subject}`,
            text: body,
          }).catch(() => {});
        }
      }
    }

    await req.audit('message.send', 'communication', 'message', message._id, subject, {
      after: { targetCount: targetIds.length, isBroadcast, channel },
    });

    res.status(201).json(message);
  } catch (err) { next(err); }
}

export async function listMessages(req, res, next) {
  try {
    const messages = await AdminMessage.find()
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    res.json(messages);
  } catch (err) { next(err); }
}

/** Owner endpoint: get messages for my restaurant */
export async function listMyMessages(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(403).json({ error: 'No restaurant' });

    const messages = await AdminMessage.find({
      restaurantIds: restaurantId,
      sentAt: { $ne: null },
    })
      .sort({ sentAt: -1 })
      .select('subject body type sentAt sentByName readBy')
      .lean();

    // Enrich with read status
    const enriched = messages.map((m) => ({
      ...m,
      isRead: (m.readBy || []).some((r) => r.restaurantId?.toString() === restaurantId),
    }));

    res.json(enriched);
  } catch (err) { next(err); }
}

/** Owner endpoint: mark message as read */
export async function markRead(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { messageId } = req.params;

    await AdminMessage.updateOne(
      { _id: messageId, restaurantIds: restaurantId },
      { $addToSet: { readBy: { restaurantId, readAt: new Date() } } }
    );

    res.json({ ok: true });
  } catch (err) { next(err); }
}

/** Owner endpoint: unread count */
export async function unreadCount(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.json({ count: 0 });

    const messages = await AdminMessage.find({
      restaurantIds: restaurantId,
      sentAt: { $ne: null },
    }).select('readBy').lean();

    const unread = messages.filter((m) =>
      !(m.readBy || []).some((r) => r.restaurantId?.toString() === restaurantId)
    ).length;

    res.json({ count: unread });
  } catch (err) { next(err); }
}
```

- [ ] **Step 2: Commit**

```bash
git add server/src/controllers/adminMessage.controller.js
git commit -m "feat: admin message controller — send, list, owner inbox, mark read"
```

---

### Task 5: PlatformConfig Controller

**Files:**
- Create: `server/src/controllers/platformConfig.controller.js`

- [ ] **Step 1: Create the platform config controller**

```js
// server/src/controllers/platformConfig.controller.js
import PlatformConfig from '../models/PlatformConfig.js';

export async function getConfig(req, res, next) {
  try {
    const config = await PlatformConfig.getConfig();
    res.json(config);
  } catch (err) { next(err); }
}

export async function updateSection(req, res, next) {
  try {
    const { section } = req.params;
    const allowed = ['sla', 'trialDefaults', 'healthScoreWeights', 'maintenanceMode', 'branding'];
    const scalarAllowed = ['warningAutoSuspendThreshold', 'overdueGracePeriodDays', 'auditRetentionMonths'];

    const config = await PlatformConfig.getConfig();
    const before = config.toObject();

    if (allowed.includes(section)) {
      config[section] = { ...config[section]?.toObject?.() || config[section], ...req.body };
    } else if (scalarAllowed.includes(section)) {
      config[section] = req.body.value;
    } else {
      return res.status(400).json({ error: 'Unknown config section' });
    }

    config.updatedAt = new Date();
    await config.save();

    await req.audit('config.update', 'config', 'config', 'global', section, {
      before: { [section]: before[section] },
      after: { [section]: config[section] },
    });

    res.json(config);
  } catch (err) { next(err); }
}

export async function listFeatureFlags(req, res, next) {
  try {
    const config = await PlatformConfig.getConfig();
    res.json(config.featureFlags || []);
  } catch (err) { next(err); }
}

export async function addFeatureFlag(req, res, next) {
  try {
    const { key, description, enabled } = req.body;
    if (!key?.trim()) return res.status(400).json({ error: 'Key required' });

    const config = await PlatformConfig.getConfig();
    const exists = config.featureFlags.find((f) => f.key === key);
    if (exists) return res.status(409).json({ error: 'Flag already exists' });

    config.featureFlags.push({ key: key.trim(), description, enabled: enabled !== false });
    config.updatedAt = new Date();
    await config.save();

    await req.audit('config.flag.add', 'config', 'config', 'global', key, {});
    res.status(201).json(config.featureFlags);
  } catch (err) { next(err); }
}

export async function toggleFeatureFlag(req, res, next) {
  try {
    const { flagId } = req.params;
    const config = await PlatformConfig.getConfig();
    const flag = config.featureFlags.id(flagId);
    if (!flag) return res.status(404).json({ error: 'Flag not found' });

    flag.enabled = !flag.enabled;
    config.updatedAt = new Date();
    await config.save();

    await req.audit('config.flag.toggle', 'config', 'config', 'global', flag.key, {
      after: { enabled: flag.enabled },
    });

    res.json(config.featureFlags);
  } catch (err) { next(err); }
}

export async function updateFeatureFlagBeta(req, res, next) {
  try {
    const { flagId } = req.params;
    const { betaRestaurantIds } = req.body;
    const config = await PlatformConfig.getConfig();
    const flag = config.featureFlags.id(flagId);
    if (!flag) return res.status(404).json({ error: 'Flag not found' });

    flag.betaRestaurantIds = betaRestaurantIds || [];
    config.updatedAt = new Date();
    await config.save();

    await req.audit('config.flag.beta', 'config', 'config', 'global', flag.key, {
      after: { betaCount: flag.betaRestaurantIds.length },
    });

    res.json(config.featureFlags);
  } catch (err) { next(err); }
}

export async function deleteFeatureFlag(req, res, next) {
  try {
    const { flagId } = req.params;
    const config = await PlatformConfig.getConfig();
    const flag = config.featureFlags.id(flagId);
    if (!flag) return res.status(404).json({ error: 'Flag not found' });

    const key = flag.key;
    config.featureFlags.pull(flagId);
    config.updatedAt = new Date();
    await config.save();

    await req.audit('config.flag.delete', 'config', 'config', 'global', key, {});
    res.json(config.featureFlags);
  } catch (err) { next(err); }
}
```

- [ ] **Step 2: Commit**

```bash
git add server/src/controllers/platformConfig.controller.js
git commit -m "feat: platform config controller — get, update sections, feature flag CRUD"
```

---

### Task 6: Communication & Config Routes

**Files:**
- Modify: `server/src/routes/superadmin.routes.js`
- Modify: `server/src/routes/restaurant.routes.js`

- [ ] **Step 1: Add superadmin routes for messages and config**

In `server/src/routes/superadmin.routes.js`, add imports:

```js
import * as adminMessageController from '../controllers/adminMessage.controller.js';
import * as platformConfigController from '../controllers/platformConfig.controller.js';
```

Add routes (before the admins section):

```js
// Messages
router.get('/messages', requireAnyAdmin, adminMessageController.listMessages);
router.post('/messages', requireAnyAdmin, adminMessageController.sendMessage);

// Platform Config (root only)
router.get('/config', requireRootAdmin, platformConfigController.getConfig);
router.patch('/config/:section', requireRootAdmin, platformConfigController.updateSection);
router.get('/config/flags', requireRootAdmin, platformConfigController.listFeatureFlags);
router.post('/config/flags', requireRootAdmin, platformConfigController.addFeatureFlag);
router.patch('/config/flags/:flagId/toggle', requireRootAdmin, platformConfigController.toggleFeatureFlag);
router.patch('/config/flags/:flagId/beta', requireRootAdmin, platformConfigController.updateFeatureFlagBeta);
router.delete('/config/flags/:flagId', requireRootAdmin, platformConfigController.deleteFeatureFlag);
```

- [ ] **Step 2: Add owner routes for messages**

In `server/src/routes/restaurant.routes.js`, find where other `requireOwnerOrManager` routes are mounted and add:

```js
import * as adminMessageController from '../controllers/adminMessage.controller.js';
```

And these routes (within the `/:restaurantId` scope):

```js
router.get('/:restaurantId/messages', requireOwnerOrManager, adminMessageController.listMyMessages);
router.get('/:restaurantId/messages/unread-count', requireOwnerOrManager, adminMessageController.unreadCount);
router.patch('/:restaurantId/messages/:messageId/read', requireOwnerOrManager, adminMessageController.markRead);
```

- [ ] **Step 3: Verify server starts**

Run: `cd server && timeout 5 node server.js 2>&1 || true`
Expected: No import errors

- [ ] **Step 4: Commit**

```bash
git add server/src/routes/superadmin.routes.js server/src/routes/restaurant.routes.js
git commit -m "feat: routes for admin messages, owner inbox, platform config, feature flags"
```

---

### Task 7: Admin MessagesPage

**Files:**
- Create: `client/src/pages/superadmin/MessagesPage.jsx`

- [ ] **Step 1: Create the admin MessagesPage component**

```jsx
// client/src/pages/superadmin/MessagesPage.jsx
import { useState, useEffect } from 'react';
import api from '../../api/axiosInstance.js';

const TYPE_STYLES = {
  info: 'bg-blue-500/10 text-blue-600',
  warning: 'bg-amber-500/10 text-amber-600',
  action_required: 'bg-red-500/10 text-red-600',
};

function ComposeModal({ onSubmit, onCancel, saving }) {
  const [form, setForm] = useState({
    subject: '', body: '', type: 'info', channel: 'dashboard',
    isBroadcast: false, restaurantIds: [], broadcastFilter: { segment: '', planTier: '', status: '' },
  });
  const [restaurants, setRestaurants] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);

  useEffect(() => {
    api.get('/superadmin/restaurants').then(({ data }) => setRestaurants(data)).catch(() => {});
  }, []);

  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  const setBf = (k, v) => setForm((p) => ({ ...p, broadcastFilter: { ...p.broadcastFilter, [k]: v } }));

  const toggleRestaurant = (id) => {
    setSelectedIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onCancel}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      <div className="relative w-full max-w-lg max-h-[80vh] overflow-y-auto rounded-3xl bg-white/95 p-6 shadow-2xl backdrop-blur-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-lg font-semibold text-gray-900">Send Message</h2>
        <div className="space-y-3">
          {/* Toggle broadcast */}
          <div className="flex gap-1 rounded-full bg-black/[0.04] p-0.5 w-fit">
            {[{ key: false, label: 'Direct' }, { key: true, label: 'Broadcast' }].map((v) => (
              <button key={String(v.key)} onClick={() => set('isBroadcast', v.key)}
                className={`rounded-full px-4 py-1.5 text-[13px] font-medium capitalize transition ${
                  form.isBroadcast === v.key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
                }`}>{v.label}</button>
            ))}
          </div>

          {/* Target selection */}
          {form.isBroadcast ? (
            <div className="grid grid-cols-3 gap-2">
              <select value={form.broadcastFilter.segment} onChange={(e) => setBf('segment', e.target.value)}
                className="rounded-xl bg-black/[0.03] px-3 py-2.5 text-sm text-gray-700 focus:outline-none">
                <option value="">All segments</option>
                {['cafe', 'qsr', 'cloud_kitchen', 'restro'].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select value={form.broadcastFilter.planTier} onChange={(e) => setBf('planTier', e.target.value)}
                className="rounded-xl bg-black/[0.03] px-3 py-2.5 text-sm text-gray-700 focus:outline-none">
                <option value="">All tiers</option>
                {['starter', 'growth', 'pro', 'enterprise'].map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <select value={form.broadcastFilter.status} onChange={(e) => setBf('status', e.target.value)}
                className="rounded-xl bg-black/[0.03] px-3 py-2.5 text-sm text-gray-700 focus:outline-none">
                <option value="">All statuses</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>
            </div>
          ) : (
            <div className="max-h-32 overflow-y-auto rounded-xl bg-black/[0.02] p-2">
              {restaurants.map((r) => (
                <label key={r._id} className="flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-black/[0.03] cursor-pointer">
                  <input type="checkbox" checked={selectedIds.includes(r._id)} onChange={() => toggleRestaurant(r._id)} className="rounded" />
                  <span className="text-sm text-gray-700">{r.name}</span>
                </label>
              ))}
            </div>
          )}

          <input type="text" placeholder="Subject" value={form.subject} onChange={(e) => set('subject', e.target.value)} maxLength={200}
            className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
          <textarea placeholder="Message body…" value={form.body} onChange={(e) => set('body', e.target.value)} rows={4} maxLength={5000}
            className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />

          <div className="grid grid-cols-2 gap-3">
            <select value={form.type} onChange={(e) => set('type', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:outline-none">
              <option value="info">Info</option>
              <option value="warning">Warning</option>
              <option value="action_required">Action Required</option>
            </select>
            <select value={form.channel} onChange={(e) => set('channel', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:outline-none">
              <option value="dashboard">Dashboard only</option>
              <option value="email">Email only</option>
              <option value="both">Dashboard + Email</option>
            </select>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-full bg-black/[0.04] px-5 py-2 text-[13px] font-medium text-gray-600">Cancel</button>
          <button disabled={saving || !form.subject.trim() || !form.body.trim() || (!form.isBroadcast && selectedIds.length === 0)}
            onClick={() => onSubmit({ ...form, restaurantIds: form.isBroadcast ? undefined : selectedIds })}
            className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white disabled:opacity-50">
            {saving ? 'Sending…' : 'Send'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function MessagesPage() {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCompose, setShowCompose] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get('/superadmin/messages').then(({ data }) => setMessages(data)).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const handleSend = async (form) => {
    setSaving(true);
    try {
      await api.post('/superadmin/messages', form);
      setShowCompose(false);
      const { data } = await api.get('/superadmin/messages');
      setMessages(data);
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  return (
    <div className="min-h-screen space-y-6 px-8 py-8 lg:px-12 lg:py-10">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Messages</h1>
          <p className="mt-1 text-[15px] text-gray-400">{loading ? 'Loading…' : `${messages.length} message${messages.length !== 1 ? 's' : ''} sent`}</p>
        </div>
        <button onClick={() => setShowCompose(true)}
          className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800">
          Compose
        </button>
      </div>

      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
        </div>
      ) : messages.length === 0 ? (
        <div className="flex h-52 flex-col items-center justify-center rounded-3xl bg-black/[0.02]">
          <p className="text-[15px] font-medium text-gray-400">No messages sent</p>
        </div>
      ) : (
        <div className="space-y-2">
          {messages.map((m) => (
            <div key={m._id} className="rounded-2xl bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${TYPE_STYLES[m.type]}`}>{m.type?.replace(/_/g, ' ')}</span>
                {m.isBroadcast && <span className="rounded-full bg-violet-500/10 px-2 py-0.5 text-[10px] font-medium text-violet-600">Broadcast</span>}
                <span className="rounded-full bg-black/[0.04] px-2 py-0.5 text-[10px] font-medium text-gray-400">{m.channel}</span>
                <span className="text-[11px] text-gray-400">{m.restaurantIds?.length || 0} recipient{(m.restaurantIds?.length || 0) !== 1 ? 's' : ''}</span>
              </div>
              <p className="mt-2 text-sm font-medium text-gray-900">{m.subject}</p>
              <p className="mt-1 text-[13px] text-gray-500 line-clamp-2">{m.body}</p>
              <div className="mt-2 flex items-center gap-3 text-[11px] text-gray-400">
                <span>{m.sentByName}</span>
                <span>{m.sentAt ? new Date(m.sentAt).toLocaleString('en-IN') : 'Scheduled'}</span>
                <span>{(m.readBy?.length || 0)} read</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {showCompose && <ComposeModal onSubmit={handleSend} onCancel={() => setShowCompose(false)} saving={saving} />}
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/superadmin/MessagesPage.jsx
git commit -m "feat: admin MessagesPage with compose modal for direct and broadcast messaging"
```

---

### Task 8: ConfigPage (Root Only)

**Files:**
- Create: `client/src/pages/superadmin/ConfigPage.jsx`

- [ ] **Step 1: Create the ConfigPage component**

```jsx
// client/src/pages/superadmin/ConfigPage.jsx
import { useState, useEffect } from 'react';
import api from '../../api/axiosInstance.js';

function Section({ title, children, onSave, saving }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-2xl bg-white shadow-sm">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center justify-between px-5 py-4 text-left">
        <p className="text-[15px] font-medium text-gray-900">{title}</p>
        <svg className={`h-4 w-4 text-gray-400 transition ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M19 9l-7 7-7-7" /></svg>
      </button>
      {open && (
        <div className="border-t border-black/5 px-5 py-4">
          {children}
          <button onClick={onSave} disabled={saving}
            className="mt-4 rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white disabled:opacity-50">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      )}
    </div>
  );
}

function NumberInput({ label, value, onChange }) {
  return (
    <div>
      <label className="mb-1 block text-[12px] font-medium text-gray-500">{label}</label>
      <input type="number" value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
        className="w-full rounded-xl bg-black/[0.03] px-4 py-2 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
    </div>
  );
}

export default function ConfigPage() {
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');
  const [flagKey, setFlagKey] = useState('');
  const [flagDesc, setFlagDesc] = useState('');

  const fetchConfig = () => {
    api.get('/superadmin/config').then(({ data }) => setConfig(data)).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { fetchConfig(); }, []);

  const saveSection = async (section, data) => {
    setSaving(section);
    try {
      await api.patch(`/superadmin/config/${section}`, data);
      fetchConfig();
    } catch { /* ignore */ }
    finally { setSaving(''); }
  };

  const set = (path, value) => {
    setConfig((prev) => {
      const clone = JSON.parse(JSON.stringify(prev));
      const parts = path.split('.');
      let obj = clone;
      for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
      obj[parts[parts.length - 1]] = value;
      return clone;
    });
  };

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
      </div>
    );
  }
  if (!config) return <div className="p-8 text-gray-400">Failed to load config</div>;

  return (
    <div className="min-h-screen space-y-4 px-8 py-8 lg:px-12 lg:py-10">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Platform Config</h1>
        <p className="mt-1 text-[15px] text-gray-400">Global settings (root only)</p>
      </div>

      <Section title="SLA Thresholds (minutes)" onSave={() => saveSection('sla', config.sla)} saving={saving === 'sla'}>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ['sla.complaint.firstResponse', 'Complaint First Response'],
            ['sla.complaint.resolution', 'Complaint Resolution'],
            ['sla.ticket_billing_urgent.firstResponse', 'Billing Urgent 1st'],
            ['sla.ticket_billing_urgent.resolution', 'Billing Urgent Resolve'],
            ['sla.ticket_technical_urgent.firstResponse', 'Technical Urgent 1st'],
            ['sla.ticket_technical_urgent.resolution', 'Technical Urgent Resolve'],
            ['sla.ticket_normal.firstResponse', 'Normal 1st Response'],
            ['sla.ticket_normal.resolution', 'Normal Resolution'],
          ].map(([path, label]) => {
            const parts = path.split('.');
            let val = config;
            for (const p of parts) val = val?.[p];
            return <NumberInput key={path} label={label} value={val} onChange={(v) => set(path, v)} />;
          })}
        </div>
      </Section>

      <Section title="Trial Defaults" onSave={() => saveSection('trialDefaults', config.trialDefaults)} saving={saving === 'trialDefaults'}>
        <div className="grid grid-cols-2 gap-3">
          <NumberInput label="Duration (days)" value={config.trialDefaults?.durationDays} onChange={(v) => set('trialDefaults.durationDays', v)} />
          <NumberInput label="Table Limit" value={config.trialDefaults?.tableLimit} onChange={(v) => set('trialDefaults.tableLimit', v)} />
        </div>
      </Section>

      <Section title="Health Score Weights" onSave={() => saveSection('healthScoreWeights', config.healthScoreWeights)} saving={saving === 'healthScoreWeights'}>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {['orderActivity', 'featureAdoption', 'lastLogin', 'paymentStatus', 'complaintRate'].map((key) => (
            <NumberInput key={key} label={key.replace(/([A-Z])/g, ' $1').trim()} value={config.healthScoreWeights?.[key]} onChange={(v) => set(`healthScoreWeights.${key}`, v)} />
          ))}
        </div>
        <p className="mt-2 text-[12px] text-gray-400">Total should equal 100. Current: {Object.values(config.healthScoreWeights || {}).reduce((s, v) => s + (v || 0), 0)}</p>
      </Section>

      <Section title="Maintenance Mode" onSave={() => saveSection('maintenanceMode', config.maintenanceMode)} saving={saving === 'maintenanceMode'}>
        <div className="space-y-3">
          <label className="flex items-center gap-3">
            <input type="checkbox" checked={config.maintenanceMode?.enabled || false} onChange={(e) => set('maintenanceMode.enabled', e.target.checked)} className="rounded" />
            <span className="text-sm text-gray-700">Enable maintenance mode</span>
          </label>
          <input type="text" value={config.maintenanceMode?.message || ''} onChange={(e) => set('maintenanceMode.message', e.target.value)}
            className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" placeholder="Maintenance message…" />
        </div>
      </Section>

      <Section title="Branding" onSave={() => saveSection('branding', config.branding)} saving={saving === 'branding'}>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {[
            ['branding.platformName', 'Platform Name'],
            ['branding.supportEmail', 'Support Email'],
            ['branding.logoUrl', 'Logo URL'],
          ].map(([path, label]) => {
            const val = path.split('.').reduce((o, k) => o?.[k], config);
            return (
              <div key={path}>
                <label className="mb-1 block text-[12px] font-medium text-gray-500">{label}</label>
                <input type="text" value={val || ''} onChange={(e) => set(path, e.target.value)}
                  className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
              </div>
            );
          })}
        </div>
      </Section>

      <Section title="Other" onSave={async () => {
        await saveSection('warningAutoSuspendThreshold', { value: config.warningAutoSuspendThreshold });
        await saveSection('overdueGracePeriodDays', { value: config.overdueGracePeriodDays });
        await saveSection('auditRetentionMonths', { value: config.auditRetentionMonths });
      }} saving={saving === 'warningAutoSuspendThreshold'}>
        <div className="grid grid-cols-3 gap-3">
          <NumberInput label="Warning Auto-Suspend Threshold" value={config.warningAutoSuspendThreshold} onChange={(v) => set('warningAutoSuspendThreshold', v)} />
          <NumberInput label="Overdue Grace Period (days)" value={config.overdueGracePeriodDays} onChange={(v) => set('overdueGracePeriodDays', v)} />
          <NumberInput label="Audit Retention (months)" value={config.auditRetentionMonths} onChange={(v) => set('auditRetentionMonths', v)} />
        </div>
      </Section>

      {/* Feature Flags */}
      <div className="rounded-2xl bg-white p-5 shadow-sm">
        <p className="mb-4 text-[15px] font-medium text-gray-900">Feature Flags</p>
        <div className="space-y-2">
          {(config.featureFlags || []).map((flag) => (
            <div key={flag._id} className="flex items-center justify-between rounded-xl bg-black/[0.02] px-4 py-3">
              <div>
                <p className="text-sm font-medium text-gray-900">{flag.key}</p>
                {flag.description && <p className="text-[12px] text-gray-400">{flag.description}</p>}
                {flag.betaRestaurantIds?.length > 0 && (
                  <p className="text-[11px] text-violet-500">{flag.betaRestaurantIds.length} beta restaurant{flag.betaRestaurantIds.length !== 1 ? 's' : ''}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button onClick={async () => { await api.patch(`/superadmin/config/flags/${flag._id}/toggle`); fetchConfig(); }}
                  className={`rounded-full px-3 py-1 text-[12px] font-medium transition ${flag.enabled ? 'bg-emerald-500/10 text-emerald-600' : 'bg-red-500/10 text-red-600'}`}>
                  {flag.enabled ? 'Enabled' : 'Disabled'}
                </button>
                <button onClick={async () => { if (confirm(`Delete flag "${flag.key}"?`)) { await api.delete(`/superadmin/config/flags/${flag._id}`); fetchConfig(); } }}
                  className="rounded-full bg-black/[0.04] px-3 py-1 text-[11px] font-medium text-gray-400 hover:text-red-600">
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex gap-2">
          <input type="text" placeholder="Flag key" value={flagKey} onChange={(e) => setFlagKey(e.target.value)}
            className="rounded-xl bg-black/[0.03] px-3 py-2 text-sm text-gray-700 focus:outline-none" />
          <input type="text" placeholder="Description" value={flagDesc} onChange={(e) => setFlagDesc(e.target.value)}
            className="flex-1 rounded-xl bg-black/[0.03] px-3 py-2 text-sm text-gray-700 focus:outline-none" />
          <button disabled={!flagKey.trim()} onClick={async () => {
            await api.post('/superadmin/config/flags', { key: flagKey, description: flagDesc });
            setFlagKey(''); setFlagDesc(''); fetchConfig();
          }} className="rounded-full bg-gray-900 px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50">Add Flag</button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/superadmin/ConfigPage.jsx
git commit -m "feat: ConfigPage with collapsible sections, SLA/trial/health/branding settings, feature flags"
```

---

### Task 9: Owner Messages Inbox

**Files:**
- Create: `client/src/pages/owner/OwnerMessagesPage.jsx`

- [ ] **Step 1: Create the owner messages page**

```jsx
// client/src/pages/owner/OwnerMessagesPage.jsx
import { useState, useEffect } from 'react';
import api from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';

const TYPE_STYLES = {
  info: { bg: 'bg-blue-500/10', text: 'text-blue-600', label: 'Info' },
  warning: { bg: 'bg-amber-500/10', text: 'text-amber-600', label: 'Warning' },
  action_required: { bg: 'bg-red-500/10', text: 'text-red-600', label: 'Action Required' },
};

export default function OwnerMessagesPage() {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState(null);
  const user = useAuthStore((s) => s.user);

  useEffect(() => {
    if (!user?.restaurantId) return;
    api.get(`/restaurants/${user.restaurantId}/messages`)
      .then(({ data }) => setMessages(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [user?.restaurantId]);

  const handleExpand = async (msg) => {
    setExpandedId(expandedId === msg._id ? null : msg._id);
    if (!msg.isRead && user?.restaurantId) {
      api.patch(`/restaurants/${user.restaurantId}/messages/${msg._id}/read`).catch(() => {});
      setMessages((prev) => prev.map((m) => m._id === msg._id ? { ...m, isRead: true } : m));
    }
  };

  const unreadCount = messages.filter((m) => !m.isRead).length;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="text-2xl font-semibold text-gray-900">Messages</h1>
      <p className="mt-1 text-sm text-gray-400">
        {loading ? 'Loading…' : `${messages.length} message${messages.length !== 1 ? 's' : ''}${unreadCount > 0 ? ` · ${unreadCount} unread` : ''}`}
      </p>

      {loading ? (
        <div className="flex h-40 items-center justify-center">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
        </div>
      ) : messages.length === 0 ? (
        <div className="mt-8 flex h-40 flex-col items-center justify-center rounded-2xl bg-gray-50">
          <p className="text-sm text-gray-400">No messages from the platform team</p>
        </div>
      ) : (
        <div className="mt-6 space-y-2">
          {messages.map((msg) => {
            const style = TYPE_STYLES[msg.type] || TYPE_STYLES.info;
            const isExpanded = expandedId === msg._id;
            return (
              <button key={msg._id} onClick={() => handleExpand(msg)}
                className={`w-full rounded-2xl p-4 text-left transition ${isExpanded ? 'bg-white shadow-sm' : 'bg-gray-50 hover:bg-white hover:shadow-sm'}`}>
                <div className="flex items-center gap-2">
                  {!msg.isRead && <span className="h-2 w-2 rounded-full bg-blue-500" />}
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${style.bg} ${style.text}`}>{style.label}</span>
                  <span className="text-[12px] text-gray-400">{msg.sentAt ? new Date(msg.sentAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ''}</span>
                </div>
                <p className={`mt-1.5 text-sm ${msg.isRead ? 'text-gray-700' : 'font-medium text-gray-900'}`}>{msg.subject}</p>
                {isExpanded && (
                  <div className="mt-3 border-t border-gray-100 pt-3">
                    <p className="whitespace-pre-wrap text-sm text-gray-600">{msg.body}</p>
                    {msg.sentByName && <p className="mt-2 text-[11px] text-gray-400">From: {msg.sentByName}</p>}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/owner/OwnerMessagesPage.jsx
git commit -m "feat: owner messages inbox with unread tracking and expand-to-read"
```

---

### Task 10: Wire All Pages into Router & Layout

**Files:**
- Modify: `client/src/App.jsx`
- Modify: `client/src/layouts/SuperadminLayout.jsx`
- Modify: `client/src/layouts/OwnerLayout.jsx`

- [ ] **Step 1: Add imports and routes to `App.jsx`**

Add these imports at the top of `client/src/App.jsx`:

```js
import AdminMessagesPage from './pages/superadmin/MessagesPage.jsx';
import ConfigPage from './pages/superadmin/ConfigPage.jsx';
import OwnerMessagesPage from './pages/owner/OwnerMessagesPage.jsx';
```

Inside the owner `<Route path="/" element={<OwnerLayout />}>` block, add:

```jsx
<Route path="messages" element={<OwnerMessagesPage />} />
```

Inside the `<Route path="/superadmin" element={<SuperadminLayout />}>` block, add:

```jsx
<Route path="messages" element={<AdminMessagesPage />} />
<Route path="config" element={<ConfigPage />} />
```

- [ ] **Step 2: Update `SuperadminLayout.jsx` nav**

In `client/src/layouts/SuperadminLayout.jsx`, add Messages link to the main links array and Config to the root-only section. The full links should become:

```js
const links = [
  { to: '/superadmin', label: 'Dashboard' },
  { to: '/superadmin/restaurants', label: 'Restaurants' },
  { to: '/superadmin/support', label: 'Support' },
  { to: '/superadmin/alerts', label: 'Alerts' },
  { to: '/superadmin/payments', label: 'Payments' },
  { to: '/superadmin/pipeline', label: 'Pipeline' },
  { to: '/superadmin/messages', label: 'Messages' },
  { to: '/superadmin/restaurants/new', label: 'Create restaurant' },
];

if (user?.role === 'root') {
  links.push({ to: '/superadmin/revenue', label: 'Revenue' });
  links.push({ to: '/superadmin/config', label: 'Config' });
  links.push({ to: '/superadmin/admins', label: 'Admins' });
}
```

- [ ] **Step 3: Update `OwnerLayout.jsx` nav**

In `client/src/layouts/OwnerLayout.jsx`, add the Messages link in the Guests section (in `NAV_GROUPS`), after the Help & Support link:

```js
{ to: '/messages', label: 'Messages', roles: ['owner', 'manager'] },
```

- [ ] **Step 4: Verify client builds**

Run: `cd client && npx vite build 2>&1 | tail -5`
Expected: `✓ built in` with no compilation errors

- [ ] **Step 5: Commit**

```bash
git add client/src/App.jsx client/src/layouts/SuperadminLayout.jsx client/src/layouts/OwnerLayout.jsx
git commit -m "feat: wire Messages, Config pages into superadmin and owner routers"
```
