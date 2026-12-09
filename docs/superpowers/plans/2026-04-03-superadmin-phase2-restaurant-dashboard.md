# Superadmin Panel — Phase 2: Restaurant Lifecycle + Command Center Dashboard

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add health scoring, test store handling, restaurant detail view with tabs, enhanced warnings, and a command center dashboard with role-filtered widgets — turning the superadmin panel from a flat CRUD list into an operations center.

**Architecture:** Extend the Restaurant model with `healthScore`, `isTestStore`, `activityTimeline`, `internalNotes`, and related fields. Add a daily health score cron. Build a new restaurant detail page with 5 tabs. Create a `/superadmin/dashboard` aggregation API that powers a card + chart + table layout. All new routes use the Phase 1 RBAC middleware and audit logging.

**Tech Stack:** Node.js + Express + Mongoose (server), React + Zustand + Tailwind (client). Recharts for charts (add to client deps). No new server deps.

---

## File Map

### New Files
- `server/src/services/healthScore.service.js` — health score computation logic
- `server/src/controllers/superadminDashboard.controller.js` — dashboard aggregation endpoint
- `server/src/controllers/restaurantDetail.controller.js` — restaurant detail endpoints (snapshot, timeline, notes)
- `server/src/routes/restaurantDetail.routes.js` — sub-router for `/superadmin/restaurants/:id/*`
- `client/src/pages/superadmin/RestaurantDetailPage.jsx` — detail view with tabs
- `client/src/pages/superadmin/DashboardPage.jsx` — command center dashboard (replaces placeholder)
- `client/src/components/superadmin/HealthBadge.jsx` — colored health score badge
- `client/src/components/superadmin/StatCard.jsx` — dashboard metric card

### Modified Files
- `server/src/models/Restaurant.js` — add healthScore, isTestStore, activityTimeline, internalNotes, paymentStatus, ownerLastLoginAt, scheduledSuspensionAt, healthScoreHistory
- `server/src/controllers/superadmin.controller.js` — enhance listRestaurants (filters, test store exclusion), enhance issueWarning (reason, grace period)
- `server/src/controllers/auth.controller.js` — update ownerLastLoginAt on owner login
- `server/src/services/cron.service.js` — add startHealthScoreCron
- `server/server.js` — register health score cron
- `server/src/routes/superadmin.routes.js` — mount detail routes, dashboard route
- `client/src/pages/superadmin/RestaurantsPage.jsx` — add filters bar, health badge, test store styling, link to detail
- `client/src/pages/superadmin/SuperadminDashboard.jsx` — replace placeholder with DashboardPage
- `client/src/App.jsx` — add restaurant detail route
- `client/src/layouts/SuperadminLayout.jsx` — update nav links

---

## Task 1: Restaurant Model Extensions

**Files:**
- Modify: `server/src/models/Restaurant.js`

- [ ] **Step 1: Add new fields to Restaurant schema**

Open `server/src/models/Restaurant.js`. Add these fields inside the schema definition (after the existing `printAgentToken` field or at the end of the schema, before `timestamps`):

```js
isTestStore: { type: Boolean, default: false },
healthScore: { type: Number, default: null },
healthScoreHistory: [{
  score: Number,
  date: String,
}],
activityTimeline: [{
  type: { type: String },
  description: { type: String },
  adminId: { type: Schema.Types.ObjectId },
  adminName: { type: String },
  timestamp: { type: Date, default: Date.now },
  details: { type: Schema.Types.Mixed },
}],
internalNotes: [{
  body: { type: String },
  addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  addedByName: { type: String },
  timestamp: { type: Date, default: Date.now },
}],
paymentStatus: {
  type: String,
  enum: ['current', 'overdue', 'grace'],
  default: 'current',
},
scheduledSuspensionAt: { type: Date },
ownerLastLoginAt: { type: Date },
```

- [ ] **Step 2: Verify model loads**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb/server
node --input-type=module --eval "import './src/models/Restaurant.js'; console.log('Restaurant model ok');"
```

Expected: `Restaurant model ok` (ignore any MongoDB connection errors after)

- [ ] **Step 3: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb
git add server/src/models/Restaurant.js
git commit -m "feat: extend Restaurant model with health score, test store, timeline, notes"
```

---

## Task 2: Health Score Service

**Files:**
- Create: `server/src/services/healthScore.service.js`

- [ ] **Step 1: Create health score computation**

```js
// server/src/services/healthScore.service.js
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import Complaint from '../models/Complaint.js';
import { PLAN_FEATURES } from '../config/plans.js';
import MenuItem from '../models/MenuItem.js';
import Staff from '../models/Staff.js';
import Table from '../models/Table.js';

/**
 * Compute health score (0-100) for a single restaurant.
 *
 * | Signal           | Weight |
 * |------------------|--------|
 * | Order activity   | 30%    |
 * | Feature adoption | 25%    |
 * | Last login       | 20%    |
 * | Payment status   | 15%    |
 * | Complaint rate   | 10%    |
 */
export async function computeHealthScore(restaurant) {
  const rid = restaurant._id;
  const now = new Date();
  const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);

  // --- Order activity (30%) ---
  const [recentOrders, monthOrders] = await Promise.all([
    Order.countDocuments({
      restaurantId: rid,
      status: { $in: ['served', 'delivered'] },
      createdAt: { $gte: sevenDaysAgo },
    }),
    Order.countDocuments({
      restaurantId: rid,
      status: { $in: ['served', 'delivered'] },
      createdAt: { $gte: thirtyDaysAgo },
    }),
  ]);
  const weeklyAvg = monthOrders > 0 ? (monthOrders / 30) * 7 : 0;
  let orderScore;
  if (recentOrders === 0) {
    orderScore = 0;
  } else if (weeklyAvg === 0) {
    orderScore = 100;
  } else {
    orderScore = Math.min(100, Math.round((recentOrders / weeklyAvg) * 100));
  }

  // --- Feature adoption (25%) ---
  const tier = restaurant.plan?.tier || 'starter';
  const planFeatures = PLAN_FEATURES[tier] || PLAN_FEATURES.starter;
  const overrides = restaurant.plan?.featureOverrides || {};
  const enabledFeatures = Object.keys(planFeatures).filter(
    (k) => k !== 'tableLimit' && k !== 'orderLimit' && (overrides[k] === true || (overrides[k] !== false && planFeatures[k] === true))
  );
  let usedCount = 0;
  if (enabledFeatures.length > 0) {
    const [menuCount, staffCount, tableCount] = await Promise.all([
      MenuItem.countDocuments({ restaurantId: rid }),
      Staff.countDocuments({ restaurantId: rid }),
      Table.countDocuments({ restaurantId: rid }),
    ]);
    if (menuCount > 0) usedCount++;
    if (staffCount > 0) usedCount++;
    if (tableCount > 0) usedCount++;
    if (recentOrders > 0) usedCount++;
    if (restaurant.settings?.deliveryEnabled) usedCount++;
  }
  const featureScore = enabledFeatures.length > 0
    ? Math.min(100, Math.round((usedCount / Math.min(enabledFeatures.length, 5)) * 100))
    : 50;

  // --- Last login (20%) ---
  let loginScore = 0;
  if (restaurant.ownerLastLoginAt) {
    const daysSinceLogin = (now - new Date(restaurant.ownerLastLoginAt)) / (24 * 60 * 60 * 1000);
    if (daysSinceLogin <= 1) loginScore = 100;
    else if (daysSinceLogin <= 3) loginScore = 80;
    else if (daysSinceLogin <= 7) loginScore = 60;
    else if (daysSinceLogin <= 14) loginScore = 30;
    else loginScore = 0;
  }

  // --- Payment status (15%) ---
  let paymentScore;
  const ps = restaurant.paymentStatus || 'current';
  if (ps === 'current') paymentScore = 100;
  else if (ps === 'grace') paymentScore = 50;
  else if (ps === 'overdue') paymentScore = 0;
  else paymentScore = 50; // trial

  if (!restaurant.plan?.isActive && restaurant.plan?.trialEndsAt) {
    paymentScore = 50; // trial
  }

  // --- Complaint rate (10%) ---
  const totalOrders = monthOrders || 1;
  const complaintCount = await Complaint.countDocuments({
    restaurantId: rid,
    createdAt: { $gte: thirtyDaysAgo },
  });
  const complaintRate = (complaintCount / totalOrders) * 100;
  let complaintScore;
  if (complaintRate === 0) complaintScore = 100;
  else if (complaintRate < 2) complaintScore = 80;
  else if (complaintRate < 5) complaintScore = 50;
  else complaintScore = 0;

  // --- Weighted total ---
  const total = Math.round(
    orderScore * 0.3 +
    featureScore * 0.25 +
    loginScore * 0.2 +
    paymentScore * 0.15 +
    complaintScore * 0.1
  );

  return Math.max(0, Math.min(100, total));
}

/**
 * Run health score computation for ALL non-test restaurants.
 * Called daily by cron.
 */
export async function runHealthScoreCron() {
  const today = new Date().toISOString().slice(0, 10);
  const restaurants = await Restaurant.find({ isTestStore: { $ne: true } })
    .select('_id plan settings paymentStatus ownerLastLoginAt')
    .lean();

  console.log(`[healthScore] Computing scores for ${restaurants.length} restaurants`);

  for (const r of restaurants) {
    try {
      const score = await computeHealthScore(r);
      await Restaurant.updateOne(
        { _id: r._id },
        {
          $set: { healthScore: score },
          $push: {
            healthScoreHistory: {
              $each: [{ score, date: today }],
              $slice: -30,
            },
          },
        }
      );
    } catch (err) {
      console.error(`[healthScore] Failed for ${r._id}:`, err.message);
    }
  }

  console.log('[healthScore] Cron complete');
}
```

- [ ] **Step 2: Register cron in cron.service.js**

Open `server/src/services/cron.service.js`. Add at the bottom:

```js
import { runHealthScoreCron } from './healthScore.service.js';

export function startHealthScoreCron() {
  // Run daily at 2 AM IST (20:30 UTC previous day)
  const now = new Date();
  const target = new Date(now);
  target.setUTCHours(20, 30, 0, 0);
  if (target <= now) target.setDate(target.getDate() + 1);
  const delay = target - now;

  setTimeout(() => {
    runHealthScoreCron();
    setInterval(runHealthScoreCron, 24 * 60 * 60 * 1000);
  }, delay);

  console.log(`[cron] Health score scheduled, first run in ${Math.round(delay / 60000)} min`);
}
```

- [ ] **Step 3: Register in server.js**

Open `server/server.js`. Add `startHealthScoreCron` to the import from cron.service.js, and call it in the `if (runCrons)` block:

```js
// Add to the existing import:
import { ..., startHealthScoreCron } from './src/services/cron.service.js';

// Add inside the if (runCrons) block:
startHealthScoreCron();
```

- [ ] **Step 4: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb
git add server/src/services/healthScore.service.js \
        server/src/services/cron.service.js \
        server/server.js
git commit -m "feat: health score service + daily cron"
```

---

## Task 3: Track ownerLastLoginAt

**Files:**
- Modify: `server/src/controllers/auth.controller.js`

- [ ] **Step 1: Update owner login to track last login time**

Open `server/src/controllers/auth.controller.js`. Find the `login` function (the owner/staff login, NOT superadminLogin). After successful authentication, add:

```js
// After the existing jwt signing, before res.json:
if (restaurant) {
  Restaurant.updateOne(
    { _id: restaurant._id },
    { $set: { ownerLastLoginAt: new Date() } }
  ).catch(() => {});
}
```

You'll need to import Restaurant at the top if not already imported (it is already imported: `import Restaurant from '../models/Restaurant.js'`).

- [ ] **Step 2: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb
git add server/src/controllers/auth.controller.js
git commit -m "feat: track ownerLastLoginAt on owner login"
```

---

## Task 4: Enhanced Restaurant List API (Filters + Test Store + Health)

**Files:**
- Modify: `server/src/controllers/superadmin.controller.js`

- [ ] **Step 1: Replace listRestaurants with enhanced version**

Find `listRestaurants` in `server/src/controllers/superadmin.controller.js` (starts around line 94). Replace it entirely:

```js
export async function listRestaurants(req, res, next) {
  try {
    const { segment, status, tier, healthRange, search, includeTestStores } = req.query;
    const filter = {};

    // Exclude test stores by default
    if (includeTestStores !== 'true') {
      filter.isTestStore = { $ne: true };
    }

    if (segment && segment !== 'all') filter.segment = segment;

    if (tier && tier !== 'all') filter['plan.tier'] = tier;

    if (status && status !== 'all') {
      switch (status) {
        case 'trial':
          filter['plan.isActive'] = { $ne: true };
          filter['plan.trialEndsAt'] = { $ne: null };
          filter.isSuspended = { $ne: true };
          break;
        case 'active':
          filter['plan.isActive'] = true;
          filter.isSuspended = { $ne: true };
          break;
        case 'overdue':
          filter.paymentStatus = 'overdue';
          break;
        case 'suspended':
          filter.isSuspended = true;
          break;
        case 'test':
          filter.isTestStore = true;
          break;
      }
    }

    if (search) {
      const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [
        { name: re },
        { 'owner.email': re },
        { 'owner.phone': re },
        { slug: re },
      ];
    }

    const restaurants = await Restaurant.find(filter)
      .select('name slug owner.name owner.email owner.phone city segment plan isTestStore isSuspended suspendedAt warningCount lastWarningAt healthScore paymentStatus ownerLastLoginAt createdAt')
      .sort({ createdAt: -1 })
      .lean();

    // Complaint + order counts for complaint score
    const ids = restaurants.map((r) => r._id);
    const [complaintCounts, orderCounts, lastOrderDates] = await Promise.all([
      Complaint.aggregate([
        { $match: { restaurantId: { $in: ids } } },
        { $group: { _id: '$restaurantId', count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { restaurantId: { $in: ids }, status: { $in: ['served', 'delivered'] } } },
        { $group: { _id: '$restaurantId', count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { restaurantId: { $in: ids } } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: '$restaurantId', lastOrder: { $first: '$createdAt' } } },
      ]),
    ]);

    const complaintByRest = Object.fromEntries(complaintCounts.map((c) => [c._id.toString(), c.count]));
    const orderByRest = Object.fromEntries(orderCounts.map((o) => [o._id.toString(), o.count]));
    const lastOrderByRest = Object.fromEntries(lastOrderDates.map((o) => [o._id.toString(), o.lastOrder]));

    let out = restaurants.map((r) => {
      const rid = r._id.toString();
      const orders = orderByRest[rid] || 0;
      const complaints = complaintByRest[rid] || 0;
      const complaintScore = orders > 0 ? Math.round((complaints / orders) * 1000) / 10 : 0;
      return {
        ...r,
        complaintScore,
        complaintScoreFlag: complaintScore > 5,
        totalOrders: orders,
        lastOrderAt: lastOrderByRest[rid] || null,
      };
    });

    // Health range filter (applied post-query since healthScore can be null)
    if (healthRange === 'red') out = out.filter((r) => r.healthScore != null && r.healthScore < 40);
    else if (healthRange === 'yellow') out = out.filter((r) => r.healthScore != null && r.healthScore >= 40 && r.healthScore < 70);
    else if (healthRange === 'green') out = out.filter((r) => r.healthScore != null && r.healthScore >= 70);

    res.json(out);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Enhance issueWarning with reason and grace period**

Find `issueWarning` in the same file. Replace it:

```js
export async function issueWarning(req, res, next) {
  try {
    const { id } = req.params;
    const { reason, graceDays } = req.body;
    if (!reason || !String(reason).trim()) {
      return res.status(400).json({ error: 'Warning reason is required' });
    }

    const restaurant = await Restaurant.findById(id);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    restaurant.warningCount = (restaurant.warningCount || 0) + 1;
    restaurant.lastWarningAt = new Date();

    // Push to activity timeline (capped at 50)
    const timelineEntry = {
      type: 'warning',
      description: `Warning #${restaurant.warningCount}: ${String(reason).trim().slice(0, 200)}`,
      adminId: req.user?.id,
      adminName: req.user?.displayName || req.user?.email || 'Admin',
      timestamp: new Date(),
      details: { reason: String(reason).trim(), warningNumber: restaurant.warningCount },
    };

    // Auto-suspend on 3rd warning
    if (restaurant.warningCount >= 3) {
      restaurant.isSuspended = true;
      restaurant.suspendedAt = new Date();
      timelineEntry.description += ' — AUTO-SUSPENDED';
    } else if (graceDays && Number(graceDays) > 0) {
      // Grace period: schedule suspension
      restaurant.scheduledSuspensionAt = new Date(Date.now() + Number(graceDays) * 24 * 60 * 60 * 1000);
      timelineEntry.description += ` (grace: ${graceDays} days)`;
    }

    await Restaurant.updateOne(
      { _id: restaurant._id },
      {
        $set: {
          warningCount: restaurant.warningCount,
          lastWarningAt: restaurant.lastWarningAt,
          isSuspended: restaurant.isSuspended,
          suspendedAt: restaurant.suspendedAt,
          scheduledSuspensionAt: restaurant.scheduledSuspensionAt,
        },
        $push: {
          activityTimeline: { $each: [timelineEntry], $slice: -50 },
        },
      }
    );

    await req.audit('restaurant.warn', 'restaurant', 'restaurant', restaurant._id, restaurant.name, {
      after: { reason, warningCount: restaurant.warningCount, suspended: restaurant.isSuspended },
    });

    res.json({
      warningCount: restaurant.warningCount,
      isSuspended: restaurant.isSuspended,
      scheduledSuspensionAt: restaurant.scheduledSuspensionAt,
    });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 3: Add toggleTestStore function**

Add at the bottom of `superadmin.controller.js`:

```js
export async function toggleTestStore(req, res, next) {
  try {
    const { id } = req.params;
    const restaurant = await Restaurant.findById(id).select('name isTestStore').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const newValue = !restaurant.isTestStore;
    await Restaurant.updateOne({ _id: id }, { $set: { isTestStore: newValue, healthScore: newValue ? null : restaurant.healthScore } });

    await req.audit('restaurant.toggle_test', 'restaurant', 'restaurant', restaurant._id, restaurant.name, {
      before: { isTestStore: restaurant.isTestStore },
      after: { isTestStore: newValue },
    });

    res.json({ isTestStore: newValue });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Add route for toggleTestStore**

In `server/src/routes/superadmin.routes.js`, add import and route:

```js
import { toggleTestStore } from '../controllers/superadmin.controller.js';

// Add after existing restaurant routes, before the admins mount:
router.patch('/restaurants/:id/test-store', requireRootAdmin, superadminController.toggleTestStore);
```

Wait — the controller is imported as `* as superadminController`. So the route should be:

```js
router.patch('/restaurants/:id/test-store', requireRootAdmin, superadminController.toggleTestStore);
```

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb
git add server/src/controllers/superadmin.controller.js \
        server/src/routes/superadmin.routes.js
git commit -m "feat: enhanced restaurant list filters, warnings with reason, test store toggle"
```

---

## Task 5: Restaurant Detail API

**Files:**
- Create: `server/src/controllers/restaurantDetail.controller.js`
- Create: `server/src/routes/restaurantDetail.routes.js`
- Modify: `server/src/routes/superadmin.routes.js`

- [ ] **Step 1: Create restaurant detail controller**

```js
// server/src/controllers/restaurantDetail.controller.js
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';
import Staff from '../models/Staff.js';
import Complaint from '../models/Complaint.js';
import AuditLog from '../models/AuditLog.js';

/** GET /superadmin/restaurants/:id/detail — full restaurant overview */
export async function getRestaurantDetail(req, res, next) {
  try {
    const { id } = req.params;
    const restaurant = await Restaurant.findById(id)
      .select('-owner.passwordHash -owner.otp -owner.resetOtp')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const [orderCount, menuCount, tableCount, staffCount, complaintCount, recentOrders] = await Promise.all([
      Order.countDocuments({ restaurantId: id, status: { $in: ['served', 'delivered'] } }),
      MenuItem.countDocuments({ restaurantId: id }),
      Table.countDocuments({ restaurantId: id }),
      Staff.countDocuments({ restaurantId: id }),
      Complaint.countDocuments({ restaurantId: id }),
      Order.find({ restaurantId: id })
        .sort({ createdAt: -1 })
        .limit(20)
        .select('orderNumber status total createdAt payment.status')
        .lean(),
    ]);

    const revenue = await Order.aggregate([
      { $match: { restaurantId: restaurant._id, status: { $in: ['served', 'delivered'] } } },
      { $group: { _id: null, total: { $sum: '$total' } } },
    ]);

    res.json({
      restaurant,
      stats: {
        totalOrders: orderCount,
        totalRevenue: revenue[0]?.total || 0,
        menuItems: menuCount,
        tables: tableCount,
        staff: staffCount,
        complaints: complaintCount,
      },
      recentOrders,
    });
  } catch (err) {
    next(err);
  }
}

/** GET /superadmin/restaurants/:id/timeline — activity timeline + audit log entries */
export async function getRestaurantTimeline(req, res, next) {
  try {
    const { id } = req.params;
    const restaurant = await Restaurant.findById(id).select('activityTimeline').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    // Get audit log entries for this restaurant
    const auditEntries = await AuditLog.find({ targetId: id, targetType: 'restaurant' })
      .sort({ timestamp: -1 })
      .limit(50)
      .lean();

    // Merge timeline + audit entries, sort by timestamp desc
    const timeline = [
      ...(restaurant.activityTimeline || []).map((e) => ({ ...e, source: 'timeline' })),
      ...auditEntries.map((e) => ({
        type: 'audit',
        description: `${e.adminName}: ${e.action}`,
        adminId: e.adminId,
        adminName: e.adminName,
        timestamp: e.timestamp,
        details: e.details,
        source: 'audit',
      })),
    ].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    res.json(timeline.slice(0, 50));
  } catch (err) {
    next(err);
  }
}

/** POST /superadmin/restaurants/:id/notes — add internal note */
export async function addInternalNote(req, res, next) {
  try {
    const { id } = req.params;
    const { body } = req.body;
    if (!body || !String(body).trim()) {
      return res.status(400).json({ error: 'Note body is required' });
    }

    const note = {
      body: String(body).trim().slice(0, 2000),
      addedBy: req.user.id,
      addedByName: req.user.displayName || req.user.email || 'Admin',
      timestamp: new Date(),
    };

    const restaurant = await Restaurant.findByIdAndUpdate(
      id,
      { $push: { internalNotes: { $each: [note], $slice: -100 } } },
      { new: true }
    ).select('internalNotes').lean();

    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    await req.audit('restaurant.add_note', 'restaurant', 'restaurant', id, null, {
      after: { notePreview: note.body.slice(0, 80) },
    });

    res.status(201).json(note);
  } catch (err) {
    next(err);
  }
}

/** GET /superadmin/restaurants/:id/notes — list internal notes */
export async function getInternalNotes(req, res, next) {
  try {
    const { id } = req.params;
    const restaurant = await Restaurant.findById(id).select('internalNotes').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const notes = (restaurant.internalNotes || []).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    res.json(notes);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Create restaurant detail routes**

```js
// server/src/routes/restaurantDetail.routes.js
import { Router } from 'express';
import { requireAnyAdmin, requireRootOrSupport } from '../middleware/auth.middleware.js';
import {
  getRestaurantDetail,
  getRestaurantTimeline,
  addInternalNote,
  getInternalNotes,
} from '../controllers/restaurantDetail.controller.js';

const router = Router({ mergeParams: true });

router.get('/detail', requireAnyAdmin, getRestaurantDetail);
router.get('/timeline', requireAnyAdmin, getRestaurantTimeline);
router.get('/notes', requireRootOrSupport, getInternalNotes);
router.post('/notes', requireRootOrSupport, addInternalNote);

export default router;
```

- [ ] **Step 3: Mount in superadmin.routes.js**

In `server/src/routes/superadmin.routes.js`, add:

```js
import restaurantDetailRouter from './restaurantDetail.routes.js';

// Add before the admins mount:
router.use('/restaurants/:id', restaurantDetailRouter);
```

- [ ] **Step 4: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb
git add server/src/controllers/restaurantDetail.controller.js \
        server/src/routes/restaurantDetail.routes.js \
        server/src/routes/superadmin.routes.js
git commit -m "feat: restaurant detail API — overview, timeline, internal notes"
```

---

## Task 6: Dashboard Aggregation API

**Files:**
- Create: `server/src/controllers/superadminDashboard.controller.js`
- Modify: `server/src/routes/superadmin.routes.js`

- [ ] **Step 1: Create dashboard controller**

```js
// server/src/controllers/superadminDashboard.controller.js
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import Complaint from '../models/Complaint.js';
import AuditLog from '../models/AuditLog.js';

export async function getDashboard(req, res, next) {
  try {
    const includeTest = req.query.includeTestStores === 'true';
    const testFilter = includeTest ? {} : { isTestStore: { $ne: true } };
    const role = req.user.role;

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterdayStart = new Date(todayStart - 24 * 60 * 60 * 1000);
    const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);

    // --- Key metrics ---
    const restaurants = await Restaurant.find(testFilter)
      .select('name plan segment isSuspended paymentStatus healthScore createdAt ownerLastLoginAt')
      .lean();

    const active = restaurants.filter((r) => r.plan?.isActive && !r.isSuspended);
    const trials = restaurants.filter((r) => !r.plan?.isActive && r.plan?.trialEndsAt && !r.isSuspended);
    const suspended = restaurants.filter((r) => r.isSuspended);

    const totalRestaurants = active.length + trials.length + suspended.length;
    const newThisMonth = restaurants.filter(
      (r) => new Date(r.createdAt) >= new Date(now.getFullYear(), now.getMonth(), 1)
    ).length;

    // MRR (root only)
    let mrr = 0;
    let pendingPayments = 0;
    if (role === 'root') {
      for (const r of active) {
        const price = r.plan?.customMonthlyPrice ?? 0;
        if (r.plan?.billingInterval === 'yearly') mrr += price / 12;
        else mrr += price;
      }
      pendingPayments = restaurants.filter((r) => r.paymentStatus === 'overdue').length;
    }

    // Orders today (root, support)
    let ordersToday = 0;
    let ordersYesterday = 0;
    if (role === 'root' || role === 'support') {
      const restaurantIds = restaurants.map((r) => r._id);
      [ordersToday, ordersYesterday] = await Promise.all([
        Order.countDocuments({ restaurantId: { $in: restaurantIds }, createdAt: { $gte: todayStart } }),
        Order.countDocuments({
          restaurantId: { $in: restaurantIds },
          createdAt: { $gte: yesterdayStart, $lt: todayStart },
        }),
      ]);
    }

    // Trials expiring in 7 days
    const expiringTrials = trials
      .filter((r) => r.plan?.trialEndsAt && new Date(r.plan.trialEndsAt) <= sevenDaysAgo === false &&
        new Date(r.plan.trialEndsAt) <= new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000))
      .map((r) => ({
        _id: r._id,
        name: r.name,
        daysLeft: Math.ceil((new Date(r.plan.trialEndsAt) - now) / (24 * 60 * 60 * 1000)),
      }));

    // --- Needs attention ---
    const needsAttention = [];

    // Overdue payments (root)
    if (role === 'root') {
      restaurants
        .filter((r) => r.paymentStatus === 'overdue')
        .forEach((r) => needsAttention.push({ type: 'overdue', name: r.name, _id: r._id }));
    }

    // Inactive restaurants (7 days no orders, root + support)
    if (role === 'root' || role === 'support') {
      const restaurantIds = restaurants.map((r) => r._id);
      const recentOrderRestaurants = await Order.distinct('restaurantId', {
        restaurantId: { $in: restaurantIds },
        createdAt: { $gte: sevenDaysAgo },
      });
      const recentSet = new Set(recentOrderRestaurants.map((id) => id.toString()));
      active
        .filter((r) => !recentSet.has(r._id.toString()))
        .forEach((r) => needsAttention.push({ type: 'inactive', name: r.name, _id: r._id }));
    }

    // Escalated complaints (root + support)
    if (role === 'root' || role === 'support') {
      const escalated = await Complaint.find({ status: 'escalated' })
        .populate('restaurantId', 'name')
        .select('category restaurantId createdAt')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean();
      escalated.forEach((c) =>
        needsAttention.push({
          type: 'escalated_complaint',
          name: c.restaurantId?.name || 'Unknown',
          _id: c.restaurantId?._id,
          category: c.category,
          complaintId: c._id,
        })
      );
    }

    // Low health score (root + support)
    if (role === 'root' || role === 'support') {
      restaurants
        .filter((r) => r.healthScore != null && r.healthScore < 40 && !r.isSuspended)
        .forEach((r) =>
          needsAttention.push({ type: 'low_health', name: r.name, _id: r._id, healthScore: r.healthScore })
        );
    }

    // --- Recent activity ---
    const recentActivity = await AuditLog.find()
      .sort({ timestamp: -1 })
      .limit(20)
      .select('adminName action targetLabel timestamp category')
      .lean();

    // --- Revenue by segment (root only) ---
    let revenueBySegment = [];
    if (role === 'root') {
      const segmentMap = {};
      for (const r of active) {
        const seg = r.segment || 'other';
        const price = r.plan?.customMonthlyPrice ?? 0;
        segmentMap[seg] = (segmentMap[seg] || 0) + price;
      }
      revenueBySegment = Object.entries(segmentMap)
        .map(([segment, revenue]) => ({ segment, revenue }))
        .sort((a, b) => b.revenue - a.revenue);
    }

    // --- Build response based on role ---
    const data = {
      totalRestaurants,
      newThisMonth,
      activeTrials: trials.length,
      expiringTrials: role === 'root' || role === 'sales' ? expiringTrials : [],
      needsAttention: needsAttention.slice(0, 15),
      recentActivity,
    };

    if (role === 'root') {
      data.mrr = Math.round(mrr);
      data.pendingPayments = pendingPayments;
      data.ordersToday = ordersToday;
      data.ordersYesterday = ordersYesterday;
      data.revenueBySegment = revenueBySegment;
    }
    if (role === 'support') {
      data.ordersToday = ordersToday;
      data.ordersYesterday = ordersYesterday;
    }

    res.json(data);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Add route**

In `server/src/routes/superadmin.routes.js`:

```js
import { getDashboard } from '../controllers/superadminDashboard.controller.js';

// Add before restaurant routes:
router.get('/dashboard', requireAnyAdmin, getDashboard);
```

- [ ] **Step 3: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb
git add server/src/controllers/superadminDashboard.controller.js \
        server/src/routes/superadmin.routes.js
git commit -m "feat: command center dashboard aggregation API"
```

---

## Task 7: Client — HealthBadge + StatCard Components

**Files:**
- Create: `client/src/components/superadmin/HealthBadge.jsx`
- Create: `client/src/components/superadmin/StatCard.jsx`

- [ ] **Step 1: Create HealthBadge**

```jsx
// client/src/components/superadmin/HealthBadge.jsx
export default function HealthBadge({ score }) {
  if (score == null) return <span className="text-xs text-gray-300">—</span>;

  let color, bg, label;
  if (score >= 70) {
    color = 'text-green-700';
    bg = 'bg-green-50';
    label = 'Healthy';
  } else if (score >= 40) {
    color = 'text-amber-700';
    bg = 'bg-amber-50';
    label = 'At Risk';
  } else {
    color = 'text-red-700';
    bg = 'bg-red-50';
    label = 'Critical';
  }

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold ${color} ${bg}`}>
      <span className="tabular-nums">{score}</span>
      <span className="font-normal">{label}</span>
    </span>
  );
}
```

- [ ] **Step 2: Create StatCard**

```jsx
// client/src/components/superadmin/StatCard.jsx
export default function StatCard({ label, value, subtext, accent }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-card">
      <p className="text-xs font-medium uppercase tracking-wider text-gray-400">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${accent || 'text-gray-900'}`}>{value}</p>
      {subtext && <p className="mt-1 text-xs text-gray-400">{subtext}</p>}
    </div>
  );
}
```

- [ ] **Step 3: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb
git add client/src/components/superadmin/HealthBadge.jsx \
        client/src/components/superadmin/StatCard.jsx
git commit -m "feat: HealthBadge and StatCard superadmin components"
```

---

## Task 8: Client — Command Center Dashboard Page

**Files:**
- Create: `client/src/pages/superadmin/DashboardPage.jsx`
- Modify: `client/src/pages/superadmin/SuperadminDashboard.jsx`

- [ ] **Step 1: Install recharts**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb/client
npm install recharts
```

- [ ] **Step 2: Create DashboardPage**

```jsx
// client/src/pages/superadmin/DashboardPage.jsx
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import StatCard from '../../components/superadmin/StatCard.jsx';
import Alert from '../../components/ui/Alert.jsx';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts';

const SEGMENT_COLORS = {
  cafe: '#f97316',
  qsr: '#3b82f6',
  cloud_kitchen: '#8b5cf6',
  restro: '#10b981',
  restro_hotel: '#06b6d4',
  bar_restro: '#ec4899',
  bar_restro_hotel: '#f43f5e',
  other: '#6b7280',
};

const SEGMENT_LABELS = {
  cafe: 'Cafe',
  qsr: 'QSR',
  cloud_kitchen: 'Cloud Kitchen',
  restro: 'Restaurant',
  restro_hotel: 'Restro + Hotel',
  bar_restro: 'Bar + Restro',
  bar_restro_hotel: 'Bar + Restro + Hotel',
  other: 'Other',
};

const ATTENTION_LABELS = {
  overdue: 'Overdue payment',
  inactive: 'No orders (7d)',
  escalated_complaint: 'Escalated complaint',
  low_health: 'Low health score',
};

function TimeSince({ date }) {
  if (!date) return <span className="text-gray-300">—</span>;
  const d = new Date(date);
  const now = new Date();
  const diffMin = Math.floor((now - d) / 60000);
  if (diffMin < 1) return <span>Just now</span>;
  if (diffMin < 60) return <span>{diffMin}m ago</span>;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return <span>{diffHrs}h ago</span>;
  return <span>{d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>;
}

export default function DashboardPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const role = useAuthStore((s) => s.user?.role);

  useEffect(() => {
    api.get('/superadmin/dashboard')
      .then((r) => setData(r.data))
      .catch(() => setError('Failed to load dashboard'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 border-t-gray-900" />
      </div>
    );
  }

  if (error) return <Alert variant="error" className="m-8">{error}</Alert>;
  if (!data) return null;

  const orderDelta = data.ordersYesterday > 0
    ? Math.round(((data.ordersToday - data.ordersYesterday) / data.ordersYesterday) * 100)
    : null;

  return (
    <div className="space-y-6 p-6 lg:p-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-gray-900">Command Center</h1>
        <p className="mt-0.5 text-sm text-gray-400">
          Platform overview — {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
        </p>
      </div>

      {/* Row 1: Key Metrics */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Restaurants"
          value={data.totalRestaurants}
          subtext={data.newThisMonth > 0 ? `+${data.newThisMonth} this month` : null}
        />
        {role === 'root' && (
          <StatCard
            label="MRR"
            value={`₹${(data.mrr || 0).toLocaleString('en-IN')}`}
            subtext={data.pendingPayments > 0 ? `${data.pendingPayments} pending` : 'All current'}
            accent={data.pendingPayments > 0 ? 'text-amber-600' : 'text-gray-900'}
          />
        )}
        {(role === 'root' || role === 'support') && (
          <StatCard
            label="Orders Today"
            value={data.ordersToday ?? 0}
            subtext={orderDelta != null ? `${orderDelta >= 0 ? '+' : ''}${orderDelta}% vs yesterday` : null}
          />
        )}
        {(role === 'root' || role === 'sales') && (
          <StatCard
            label="Active Trials"
            value={data.activeTrials ?? 0}
            subtext={
              data.expiringTrials?.length > 0
                ? `${data.expiringTrials.length} expiring in 7d`
                : null
            }
            accent={data.expiringTrials?.length > 0 ? 'text-amber-600' : 'text-gray-900'}
          />
        )}
      </div>

      {/* Row 2: Charts + Needs Attention */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Revenue by Segment (root only) */}
        {role === 'root' && data.revenueBySegment?.length > 0 && (
          <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-card">
            <h2 className="mb-4 text-sm font-semibold text-gray-700">Revenue by Segment</h2>
            <div className="flex items-center gap-6">
              <div className="h-48 w-48 flex-shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.revenueBySegment}
                      dataKey="revenue"
                      nameKey="segment"
                      cx="50%"
                      cy="50%"
                      innerRadius={40}
                      outerRadius={70}
                      paddingAngle={2}
                    >
                      {data.revenueBySegment.map((entry) => (
                        <Cell
                          key={entry.segment}
                          fill={SEGMENT_COLORS[entry.segment] || SEGMENT_COLORS.other}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value) => [`₹${value.toLocaleString('en-IN')}`, 'Revenue']}
                      labelFormatter={(label) => SEGMENT_LABELS[label] || label}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-2">
                {data.revenueBySegment.map((s) => (
                  <div key={s.segment} className="flex items-center gap-2 text-xs">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: SEGMENT_COLORS[s.segment] || SEGMENT_COLORS.other }}
                    />
                    <span className="text-gray-600">{SEGMENT_LABELS[s.segment] || s.segment}</span>
                    <span className="ml-auto font-medium tabular-nums text-gray-900">
                      ₹{s.revenue.toLocaleString('en-IN')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Needs Attention */}
        {data.needsAttention?.length > 0 && (
          <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-card">
            <h2 className="mb-4 text-sm font-semibold text-gray-700">Needs Attention</h2>
            <div className="space-y-1 max-h-64 overflow-y-auto">
              {data.needsAttention.map((item, i) => (
                <button
                  key={i}
                  onClick={() => item._id && navigate(`/superadmin/restaurants/${item._id}`)}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition hover:bg-gray-50"
                >
                  <span className={`h-2 w-2 flex-shrink-0 rounded-full ${
                    item.type === 'overdue' ? 'bg-red-500' :
                    item.type === 'low_health' ? 'bg-red-400' :
                    item.type === 'escalated_complaint' ? 'bg-amber-500' :
                    'bg-gray-400'
                  }`} />
                  <span className="flex-1 truncate font-medium text-gray-800">{item.name}</span>
                  <span className="flex-shrink-0 text-xs text-gray-400">
                    {ATTENTION_LABELS[item.type] || item.type}
                    {item.healthScore != null && ` (${item.healthScore})`}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Expiring Trials (root + sales) */}
        {(role === 'root' || role === 'sales') && data.expiringTrials?.length > 0 && (
          <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-card">
            <h2 className="mb-4 text-sm font-semibold text-gray-700">Trials Expiring Soon</h2>
            <div className="space-y-1">
              {data.expiringTrials.map((t) => (
                <button
                  key={t._id}
                  onClick={() => navigate(`/superadmin/restaurants/${t._id}`)}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition hover:bg-gray-50"
                >
                  <span className="flex-1 truncate font-medium text-gray-800">{t.name}</span>
                  <span className={`text-xs font-medium ${t.daysLeft <= 2 ? 'text-red-500' : 'text-amber-500'}`}>
                    {t.daysLeft}d left
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Recent Activity */}
        <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-card">
          <h2 className="mb-4 text-sm font-semibold text-gray-700">Recent Activity</h2>
          <div className="space-y-1 max-h-64 overflow-y-auto">
            {data.recentActivity?.map((a, i) => (
              <div key={i} className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm">
                <div className="flex-1 min-w-0">
                  <span className="font-medium text-gray-700">{a.adminName}</span>{' '}
                  <span className="text-gray-500">{a.action?.replace(/\./g, ' ')}</span>
                  {a.targetLabel && (
                    <span className="text-gray-800"> — {a.targetLabel}</span>
                  )}
                </div>
                <span className="flex-shrink-0 text-xs text-gray-400">
                  <TimeSince date={a.timestamp} />
                </span>
              </div>
            ))}
            {(!data.recentActivity || data.recentActivity.length === 0) && (
              <p className="py-4 text-center text-xs text-gray-300">No recent activity</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Replace SuperadminDashboard placeholder**

Open `client/src/pages/superadmin/SuperadminDashboard.jsx`. Replace entirely:

```jsx
// client/src/pages/superadmin/SuperadminDashboard.jsx
export { default } from './DashboardPage.jsx';
```

- [ ] **Step 4: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb
git add client/src/pages/superadmin/DashboardPage.jsx \
        client/src/pages/superadmin/SuperadminDashboard.jsx
git commit -m "feat: command center dashboard page with role-filtered widgets"
```

---

## Task 9: Client — Restaurant Detail Page

**Files:**
- Create: `client/src/pages/superadmin/RestaurantDetailPage.jsx`
- Modify: `client/src/App.jsx`
- Modify: `client/src/layouts/SuperadminLayout.jsx`

- [ ] **Step 1: Create RestaurantDetailPage**

```jsx
// client/src/pages/superadmin/RestaurantDetailPage.jsx
import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import HealthBadge from '../../components/superadmin/HealthBadge.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Button from '../../components/ui/Button.jsx';

const TABS = ['Overview', 'Timeline', 'Dashboard', 'Plan', 'Notes'];

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatCurrency(n) {
  if (n == null) return '—';
  return `₹${Number(n).toLocaleString('en-IN')}`;
}

function StatusBadge({ restaurant }) {
  const r = restaurant;
  let label, color;
  if (r.isTestStore) { label = 'Test'; color = 'bg-gray-100 text-gray-600'; }
  else if (r.isSuspended) { label = 'Suspended'; color = 'bg-red-50 text-red-700'; }
  else if (r.paymentStatus === 'overdue') { label = 'Overdue'; color = 'bg-amber-50 text-amber-700'; }
  else if (r.plan?.isActive) { label = 'Active'; color = 'bg-green-50 text-green-700'; }
  else if (r.plan?.trialEndsAt) { label = 'Trial'; color = 'bg-blue-50 text-blue-700'; }
  else { label = 'Inactive'; color = 'bg-gray-100 text-gray-500'; }
  return <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${color}`}>{label}</span>;
}

function OverviewTab({ detail }) {
  const { restaurant, stats } = detail;
  const r = restaurant;
  const plan = r.plan || {};
  const owner = r.owner || {};
  const checklist = r.onboarding || {};

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* Restaurant Info */}
      <div className="space-y-4">
        <div className="rounded-xl border border-gray-100 bg-white p-5">
          <h3 className="mb-3 text-sm font-semibold text-gray-700">Restaurant Info</h3>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-gray-400">Name</dt><dd className="font-medium text-gray-800">{r.name}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Segment</dt><dd className="text-gray-800">{r.segment || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">City</dt><dd className="text-gray-800">{r.city || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Slug</dt><dd className="font-mono text-xs text-gray-600">{r.slug || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Created</dt><dd className="text-gray-800">{formatDate(r.createdAt)}</dd></div>
          </dl>
        </div>

        <div className="rounded-xl border border-gray-100 bg-white p-5">
          <h3 className="mb-3 text-sm font-semibold text-gray-700">Owner</h3>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-gray-400">Name</dt><dd className="text-gray-800">{owner.name || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Email</dt><dd className="text-gray-800">{owner.email || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Phone</dt><dd className="text-gray-800">{owner.phone || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Last Login</dt><dd className="text-gray-800">{formatDate(r.ownerLastLoginAt)}</dd></div>
          </dl>
        </div>
      </div>

      {/* Stats + Plan */}
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-xl border border-gray-100 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-gray-900">{stats.totalOrders}</p>
            <p className="text-xs text-gray-400">Orders</p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-gray-900">{formatCurrency(stats.totalRevenue)}</p>
            <p className="text-xs text-gray-400">Revenue</p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-gray-900">{stats.menuItems}</p>
            <p className="text-xs text-gray-400">Menu Items</p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-gray-900">{stats.tables}</p>
            <p className="text-xs text-gray-400">Tables</p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-gray-900">{stats.staff}</p>
            <p className="text-xs text-gray-400">Staff</p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-gray-900">{stats.complaints}</p>
            <p className="text-xs text-gray-400">Complaints</p>
          </div>
        </div>

        <div className="rounded-xl border border-gray-100 bg-white p-5">
          <h3 className="mb-3 text-sm font-semibold text-gray-700">Plan</h3>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-gray-400">Tier</dt><dd className="font-medium text-gray-800 capitalize">{plan.tier || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Billing</dt><dd className="text-gray-800 capitalize">{plan.billingInterval || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Status</dt><dd>{plan.isActive ? 'Active' : 'Inactive'}</dd></div>
            {plan.trialEndsAt && <div className="flex justify-between"><dt className="text-gray-400">Trial Ends</dt><dd className="text-gray-800">{formatDate(plan.trialEndsAt)}</dd></div>}
            {plan.currentPeriodEndsAt && <div className="flex justify-between"><dt className="text-gray-400">Period Ends</dt><dd className="text-gray-800">{formatDate(plan.currentPeriodEndsAt)}</dd></div>}
            {plan.customLabel && <div className="flex justify-between"><dt className="text-gray-400">Label</dt><dd className="text-gray-800">{plan.customLabel}</dd></div>}
            {plan.customMonthlyPrice != null && <div className="flex justify-between"><dt className="text-gray-400">Price</dt><dd className="text-gray-800">{formatCurrency(plan.customMonthlyPrice)}/mo</dd></div>}
          </dl>
        </div>
      </div>
    </div>
  );
}

function TimelineTab({ restaurantId }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get(`/superadmin/restaurants/${restaurantId}/timeline`)
      .then((r) => setItems(r.data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [restaurantId]);

  if (loading) return <div className="py-8 text-center text-gray-400">Loading...</div>;
  if (items.length === 0) return <div className="py-8 text-center text-gray-300">No activity yet</div>;

  return (
    <div className="space-y-1">
      {items.map((item, i) => (
        <div key={i} className="flex gap-4 rounded-lg px-4 py-3 hover:bg-gray-50">
          <div className="mt-1 h-2 w-2 flex-shrink-0 rounded-full bg-gray-300" />
          <div className="flex-1 min-w-0">
            <p className="text-sm text-gray-800">{item.description}</p>
            <p className="mt-0.5 text-xs text-gray-400">
              {item.adminName && `${item.adminName} · `}
              {formatDate(item.timestamp)}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

function DashboardTab({ detail }) {
  const { recentOrders } = detail;
  return (
    <div>
      <h3 className="mb-3 text-sm font-semibold text-gray-700">Recent Orders</h3>
      {recentOrders?.length > 0 ? (
        <div className="rounded-xl border border-gray-100 bg-white overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                {['Order #', 'Status', 'Total', 'Date'].map((h) => (
                  <th key={h} className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-400">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {recentOrders.map((o) => (
                <tr key={o._id}>
                  <td className="px-4 py-2 font-mono text-xs text-gray-700">{o.orderNumber}</td>
                  <td className="px-4 py-2">
                    <span className={`text-xs font-medium capitalize ${
                      o.status === 'served' || o.status === 'delivered' ? 'text-green-600' :
                      o.status === 'preparing' ? 'text-amber-600' : 'text-gray-500'
                    }`}>{o.status}</span>
                  </td>
                  <td className="px-4 py-2 text-xs tabular-nums text-gray-700">{formatCurrency(o.total)}</td>
                  <td className="px-4 py-2 text-xs text-gray-400">{formatDate(o.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="py-8 text-center text-xs text-gray-300">No orders yet</p>
      )}
    </div>
  );
}

function NotesTab({ restaurantId }) {
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);

  const fetchNotes = () => {
    api.get(`/superadmin/restaurants/${restaurantId}/notes`)
      .then((r) => setNotes(r.data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchNotes(); }, [restaurantId]);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!body.trim()) return;
    setSaving(true);
    try {
      await api.post(`/superadmin/restaurants/${restaurantId}/notes`, { body });
      setBody('');
      fetchNotes();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  return (
    <div>
      <form onSubmit={handleAdd} className="mb-4 flex gap-3">
        <input
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Add an internal note..."
          className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
          required
        />
        <Button type="submit" variant="primary" size="sm" loading={saving} disabled={saving}>
          Add Note
        </Button>
      </form>
      {loading ? (
        <p className="py-8 text-center text-gray-400">Loading...</p>
      ) : notes.length === 0 ? (
        <p className="py-8 text-center text-xs text-gray-300">No notes yet</p>
      ) : (
        <div className="space-y-2">
          {notes.map((n, i) => (
            <div key={i} className="rounded-lg border border-gray-100 bg-white p-4">
              <p className="text-sm text-gray-800 whitespace-pre-wrap">{n.body}</p>
              <p className="mt-2 text-xs text-gray-400">
                {n.addedByName} · {formatDate(n.timestamp)}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function RestaurantDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState(0);

  useEffect(() => {
    api.get(`/superadmin/restaurants/${id}/detail`)
      .then((r) => setDetail(r.data))
      .catch(() => setError('Failed to load restaurant'))
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 border-t-gray-900" />
      </div>
    );
  }
  if (error) return <Alert variant="error" className="m-8">{error}</Alert>;
  if (!detail) return null;

  const r = detail.restaurant;

  return (
    <div className="space-y-6 p-6 lg:p-8">
      {/* Header */}
      <div>
        <button
          onClick={() => navigate('/superadmin/restaurants')}
          className="mb-3 flex items-center gap-1 text-xs text-gray-400 transition hover:text-gray-600"
        >
          <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
          </svg>
          Back to Restaurants
        </button>
        <div className="flex items-center gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight text-gray-900">{r.name}</h1>
              <StatusBadge restaurant={r} />
              <HealthBadge score={r.healthScore} />
            </div>
            <p className="mt-0.5 text-sm text-gray-400">
              {r.segment && <span className="capitalize">{r.segment}</span>}
              {r.city && <span> · {r.city}</span>}
              {r.owner?.email && <span> · {r.owner.email}</span>}
            </p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200">
        {TABS.map((t, i) => (
          <button
            key={t}
            onClick={() => setTab(i)}
            className={`px-4 py-2.5 text-sm font-medium transition ${
              tab === i
                ? 'border-b-2 border-gray-900 text-gray-900'
                : 'text-gray-400 hover:text-gray-600'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === 0 && <OverviewTab detail={detail} />}
      {tab === 1 && <TimelineTab restaurantId={id} />}
      {tab === 2 && <DashboardTab detail={detail} />}
      {tab === 3 && <OverviewTab detail={detail} />}
      {tab === 4 && <NotesTab restaurantId={id} />}
    </div>
  );
}
```

Note: Tab 3 (Plan) reuses OverviewTab for now since the plan editing UI is complex — the existing RestaurantsPage inline editor handles plan changes. This can be enhanced later.

- [ ] **Step 2: Add route in App.jsx**

Open `client/src/App.jsx`. Add import:

```jsx
import RestaurantDetailPage from './pages/superadmin/RestaurantDetailPage.jsx';
```

Inside the `<Route path="/superadmin" element={<SuperadminLayout />}>` block, add:

```jsx
<Route path="restaurants/:id" element={<RestaurantDetailPage />} />
```

- [ ] **Step 3: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb
git add client/src/pages/superadmin/RestaurantDetailPage.jsx \
        client/src/App.jsx
git commit -m "feat: restaurant detail page with tabs (overview, timeline, dashboard, notes)"
```

---

## Task 10: Client — Enhanced Restaurant List Page

**Files:**
- Modify: `client/src/pages/superadmin/RestaurantsPage.jsx`

- [ ] **Step 1: Add filters bar and health badge to RestaurantsPage**

Open `client/src/pages/superadmin/RestaurantsPage.jsx`. This file is large and handles plan editing inline. The changes needed are:

1. Add import for HealthBadge: `import HealthBadge from '../../components/superadmin/HealthBadge.jsx';`
2. Add filter state and pass query params to the API call
3. Add a filters bar above the restaurant table
4. Add Health Score column to the table
5. Make restaurant name a link to the detail page

Read the file first, then add the filters bar and health column. The key changes:

**Add state for filters:**
```jsx
const [filters, setFilters] = useState({ segment: '', status: '', tier: '', healthRange: '', search: '', includeTestStores: false });
```

**Update fetchRestaurants to pass filters as query params:**
```jsx
const params = {};
if (filters.segment) params.segment = filters.segment;
if (filters.status) params.status = filters.status;
if (filters.tier) params.tier = filters.tier;
if (filters.healthRange) params.healthRange = filters.healthRange;
if (filters.search) params.search = filters.search;
if (filters.includeTestStores) params.includeTestStores = 'true';
axios.get('/superadmin/restaurants', { params })
```

**Add a filters bar** above the restaurant table with dropdowns for Segment, Status, Tier, Health Range, a search input, and a "Include test stores" checkbox.

**Add HealthBadge to each restaurant row** and make the restaurant name clickable via `useNavigate`.

Since this file is large and complex (it has the full plan editing modal), the implementer should read the file first, understand its structure, then add the filters bar at the top and health column. Do NOT rewrite the entire file — only ADD the filters and health display.

- [ ] **Step 2: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb
git add client/src/pages/superadmin/RestaurantsPage.jsx
git commit -m "feat: restaurant list filters, health badge, link to detail page"
```

---

## Phase 2 Complete — Verification Checklist

- [ ] Health score cron registered and doesn't crash on startup
- [ ] `GET /superadmin/restaurants` filters by segment, status, tier, health range, search
- [ ] Test stores excluded by default from restaurant list and dashboard
- [ ] `GET /superadmin/dashboard` returns role-filtered data
- [ ] Restaurant detail page loads with 5 tabs
- [ ] Internal notes can be added and listed
- [ ] Activity timeline shows events
- [ ] Warning requires reason text
- [ ] HealthBadge shows green/yellow/red based on score
- [ ] Dashboard shows MRR for root only, orders for root+support, trials for root+sales
