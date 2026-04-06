# Inventory Alerts AI — Node.js Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Node.js integration layer for inventory alerts: model, Brain client methods, action endpoints (create deal, send WhatsApp, dismiss), Brain trigger on daily stock submit + cron, alert cards UI in DailyStockTab, and updated InventoryAlertBanner.

**Architecture:** Brain-first. Brain (FastAPI) computes alerts and generates offers. Node.js triggers scans, caches alerts in MongoDB, executes owner actions (create Offer, send WhatsApp), and feeds action patterns back to Brain. Client displays alert cards in the existing DailyStockTab.

**Tech Stack:** Node.js/Express, Mongoose, React + Tailwind, node-cron, existing brainClient.js + whatsapp.service.js

---

## File Map

### Server — New Files
- `server/src/models/InventoryAlert.js` — InventoryAlert cache model
- `server/src/controllers/inventoryAlert.controller.js` — alert retrieval + owner actions

### Server — Modified Files
- `server/src/models/Ingredient.js` — add `offerEligible` field
- `server/src/services/brainClient.js` — add `scanInventory` and `inventoryAction` methods
- `server/src/controllers/dailyStock.controller.js` — trigger Brain scan after submit
- `server/src/routes/inventory.routes.js` — add alert action routes
- `server/src/services/cron.service.js` — add 8 AM IST inventory alert scan cron

### Client — Modified Files
- `client/src/pages/owner/DailyStockTab.jsx` — add alert cards section at top
- `client/src/components/owner/InventoryAlertBanner.jsx` — use cached MongoDB alerts

---

### Task 1: InventoryAlert Model + offerEligible on Ingredient

**Files:**
- Create: `server/src/models/InventoryAlert.js`
- Modify: `server/src/models/Ingredient.js`

- [ ] **Step 1: Create InventoryAlert model**

```javascript
// server/src/models/InventoryAlert.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const OfferMenuItemSchema = new Schema(
  {
    menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true },
    name: { type: String, required: true },
    originalPrice: { type: Number, required: true },
  },
  { _id: false }
);

const InventoryAlertSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
    ingredientName: { type: String, required: true },
    alertType: {
      type: String,
      enum: ['expiring', 'low_stock', 'overstock', 'waste_pattern'],
      required: true,
    },
    severity: {
      type: String,
      enum: ['info', 'warning', 'critical'],
      default: 'info',
    },
    details: { type: Schema.Types.Mixed, default: {} },
    suggestedAction: { type: String },
    status: {
      type: String,
      enum: ['pending', 'seen', 'acted', 'dismissed'],
      default: 'pending',
    },
    offer: {
      menuItems: [OfferMenuItemSchema],
      discountPercent: Number,
      title: String,
      description: String,
      validFrom: Date,
      validUntil: Date,
    },
    offerStatus: {
      type: String,
      enum: ['suggested', 'approved', 'rejected'],
      default: null,
    },
    brainAlertId: { type: String },
    actedAt: { type: Date },
  },
  { timestamps: true }
);

InventoryAlertSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
InventoryAlertSchema.index({ restaurantId: 1, ingredientId: 1, alertType: 1, status: 1 });
InventoryAlertSchema.index({ brainAlertId: 1 }, { sparse: true });

export default mongoose.model('InventoryAlert', InventoryAlertSchema);
```

- [ ] **Step 2: Add offerEligible to Ingredient model**

In `server/src/models/Ingredient.js`, find the `categoryId` field (added in the daily stock feature) and add after it:

```javascript
offerEligible: { type: Boolean, default: null },
```

- [ ] **Step 3: Verify syntax**

Run: `cd server && node --check src/models/InventoryAlert.js && node --check src/models/Ingredient.js`
Expected: No errors

- [ ] **Step 4: Commit**

```bash
git add server/src/models/InventoryAlert.js server/src/models/Ingredient.js
git commit -m "feat: InventoryAlert model + offerEligible field on Ingredient"
```

---

### Task 2: brainClient.js — Add scanInventory and inventoryAction

**Files:**
- Modify: `server/src/services/brainClient.js`

- [ ] **Step 1: Add timeout constant**

After the existing `BRAIN_INVENTORY_ALERTS_TIMEOUT_MS` line (line 16), add:

```javascript
/** Inventory scan triggers full alert recomputation. */
const BRAIN_INVENTORY_SCAN_TIMEOUT_MS = 120000;
```

- [ ] **Step 2: Add methods to the brain export object**

In the `export const brain = { ... }` object, after the `inventoryAlerts` line (around line 132), add:

```javascript
  scanInventory: (data) => post('/brain/inventory/scan', data, BRAIN_INVENTORY_SCAN_TIMEOUT_MS),
  inventoryAction: (data) => post('/brain/inventory/action', data),
```

- [ ] **Step 3: Verify syntax**

Run: `cd server && node --check src/services/brainClient.js`
Expected: No errors

- [ ] **Step 4: Commit**

```bash
git add server/src/services/brainClient.js
git commit -m "feat: brainClient scanInventory + inventoryAction methods"
```

---

### Task 3: inventoryAlert.controller.js — Retrieval + Owner Actions

**Files:**
- Create: `server/src/controllers/inventoryAlert.controller.js`

- [ ] **Step 1: Create the controller**

```javascript
// server/src/controllers/inventoryAlert.controller.js
import mongoose from 'mongoose';
import InventoryAlert from '../models/InventoryAlert.js';
import Offer from '../models/Offer.js';
import MenuItem from '../models/MenuItem.js';
import Order from '../models/Order.js';
import { brain } from '../services/brainClient.js';
import { sendWhatsApp } from '../services/whatsapp.service.js';

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/**
 * GET /restaurants/:restaurantId/inventory/alerts
 * Fetch alerts from Brain, sync into MongoDB cache, return to client.
 * Falls back to cached alerts if Brain is unavailable.
 */
export async function listAlerts(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    // Try Brain first
    const brainData = await brain.inventoryAlerts(restaurantId);

    if (brainData?.alerts?.length) {
      // Sync Brain alerts into MongoDB cache
      for (const ba of brainData.alerts) {
        const brainAlertId = ba.id || ba.alert_id;
        if (!brainAlertId) continue;
        await InventoryAlert.findOneAndUpdate(
          { brainAlertId },
          {
            $setOnInsert: { restaurantId, status: 'pending', createdAt: new Date() },
            $set: {
              ingredientId: mongoose.Types.ObjectId.isValid(ba.mongo_ingredient_id)
                ? new mongoose.Types.ObjectId(ba.mongo_ingredient_id)
                : undefined,
              ingredientName: ba.ingredient_name,
              alertType: ba.alert_type,
              severity: ba.severity || 'info',
              details: ba.details || {},
              suggestedAction: ba.suggested_action,
              offer: ba.offer || undefined,
              offerStatus: ba.offer ? 'suggested' : undefined,
            },
          },
          { upsert: true, new: true }
        );
      }
    }

    // Return cached alerts (includes both synced + any locally created)
    const alerts = await InventoryAlert.find({
      restaurantId,
      status: { $in: ['pending', 'seen'] },
    })
      .sort({ severity: -1, createdAt: -1 })
      .lean();

    // Sort by severity priority: critical > warning > info
    const severityOrder = { critical: 0, warning: 1, info: 2 };
    alerts.sort((a, b) => (severityOrder[a.severity] ?? 2) - (severityOrder[b.severity] ?? 2));

    res.json({
      total: alerts.length,
      critical: alerts.filter((a) => a.severity === 'critical').length,
      alerts,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/:restaurantId/inventory/alerts/:alertId/create-deal
 * Create a time-limited Offer from the alert's offer suggestion.
 */
export async function createDeal(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const alert = await InventoryAlert.findOne({
      _id: req.params.alertId,
      restaurantId,
    });
    if (!alert) return res.status(404).json({ error: 'Alert not found' });
    if (!alert.offer?.menuItems?.length) {
      return res.status(400).json({ error: 'This alert has no offer suggestion' });
    }

    const itemIds = alert.offer.menuItems
      .map((m) => m.menuItemId)
      .filter((id) => mongoose.Types.ObjectId.isValid(id));

    // Validate menu items belong to this restaurant
    if (itemIds.length) {
      const count = await MenuItem.countDocuments({ restaurantId, _id: { $in: itemIds } });
      if (count !== itemIds.length) {
        return res.status(400).json({ error: 'Some menu items are invalid for this restaurant' });
      }
    }

    const now = new Date();
    const endAt = alert.offer.validUntil || new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const code = `RB_INV_${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

    const newOffer = await Offer.create({
      restaurantId,
      label: alert.offer.title || `${alert.ingredientName} Special`,
      type: 'percentage',
      value: alert.offer.discountPercent || 15,
      itemIds,
      code,
      startAt: now,
      endAt,
      isActive: true,
      maxUses: 200,
      usageCount: 0,
      autoSource: 'expiring_stock',
      autoGenerated: true,
      autoApproved: false,
    });

    alert.offerStatus = 'approved';
    alert.status = 'acted';
    alert.actedAt = now;
    await alert.save();

    // Feed action back to Brain (fire-and-forget)
    brain.inventoryAction({
      restaurant_id: restaurantId,
      alert_id: alert.brainAlertId,
      action_type: 'create_deal',
      alert_type: alert.alertType,
      ingredient_id: alert.ingredientId?.toString(),
      ingredient_name: alert.ingredientName,
      offer_approved: true,
    }).catch(() => {});

    res.json({ offer_id: newOffer._id.toString(), code: newOffer.code });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/:restaurantId/inventory/alerts/:alertId/send-whatsapp
 * Send the offer to customers who ordered in the last 30 days.
 */
export async function sendWhatsAppOffer(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const alert = await InventoryAlert.findOne({
      _id: req.params.alertId,
      restaurantId,
    });
    if (!alert) return res.status(404).json({ error: 'Alert not found' });
    if (!alert.offer?.title) {
      return res.status(400).json({ error: 'This alert has no offer suggestion' });
    }

    // Get unique customer phones from last 30 days
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const phones = await Order.distinct('customerPhone', {
      restaurantId,
      customerPhone: { $exists: true, $ne: '' },
      createdAt: { $gte: thirtyDaysAgo },
      status: { $in: ['served', 'delivered'] },
    });

    const msg = `${alert.offer.title}\n${alert.offer.description || ''}\n\nOrder now and save ${alert.offer.discountPercent || 15}%!`;
    let sent = 0;
    for (const phone of phones) {
      try {
        await sendWhatsApp(phone, msg);
        sent++;
      } catch {
        // Skip failed sends
      }
    }

    alert.offerStatus = 'approved';
    alert.status = 'acted';
    alert.actedAt = new Date();
    await alert.save();

    // Feed action back to Brain (fire-and-forget)
    brain.inventoryAction({
      restaurant_id: restaurantId,
      alert_id: alert.brainAlertId,
      action_type: 'send_whatsapp',
      alert_type: alert.alertType,
      ingredient_id: alert.ingredientId?.toString(),
      ingredient_name: alert.ingredientName,
      offer_approved: true,
    }).catch(() => {});

    res.json({ sent, total_phones: phones.length });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/:restaurantId/inventory/alerts/:alertId/create-deal-and-whatsapp
 * Combined: create deal + send WhatsApp.
 */
export async function createDealAndWhatsApp(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const alert = await InventoryAlert.findOne({
      _id: req.params.alertId,
      restaurantId,
    });
    if (!alert) return res.status(404).json({ error: 'Alert not found' });
    if (!alert.offer?.menuItems?.length) {
      return res.status(400).json({ error: 'This alert has no offer suggestion' });
    }

    // Create deal
    const itemIds = alert.offer.menuItems
      .map((m) => m.menuItemId)
      .filter((id) => mongoose.Types.ObjectId.isValid(id));
    if (itemIds.length) {
      const count = await MenuItem.countDocuments({ restaurantId, _id: { $in: itemIds } });
      if (count !== itemIds.length) {
        return res.status(400).json({ error: 'Some menu items are invalid for this restaurant' });
      }
    }

    const now = new Date();
    const endAt = alert.offer.validUntil || new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const code = `RB_INV_${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

    const newOffer = await Offer.create({
      restaurantId,
      label: alert.offer.title || `${alert.ingredientName} Special`,
      type: 'percentage',
      value: alert.offer.discountPercent || 15,
      itemIds,
      code,
      startAt: now,
      endAt,
      isActive: true,
      maxUses: 200,
      usageCount: 0,
      autoSource: 'expiring_stock',
      autoGenerated: true,
      autoApproved: false,
    });

    // Send WhatsApp
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const phones = await Order.distinct('customerPhone', {
      restaurantId,
      customerPhone: { $exists: true, $ne: '' },
      createdAt: { $gte: thirtyDaysAgo },
      status: { $in: ['served', 'delivered'] },
    });

    const msg = `${alert.offer.title}\n${alert.offer.description || ''}\n\nOrder now and save ${alert.offer.discountPercent || 15}%!`;
    let sent = 0;
    for (const phone of phones) {
      try {
        await sendWhatsApp(phone, msg);
        sent++;
      } catch {
        // Skip failed sends
      }
    }

    alert.offerStatus = 'approved';
    alert.status = 'acted';
    alert.actedAt = now;
    await alert.save();

    // Feed action back to Brain (fire-and-forget)
    brain.inventoryAction({
      restaurant_id: restaurantId,
      alert_id: alert.brainAlertId,
      action_type: 'create_deal_and_whatsapp',
      alert_type: alert.alertType,
      ingredient_id: alert.ingredientId?.toString(),
      ingredient_name: alert.ingredientName,
      offer_approved: true,
    }).catch(() => {});

    res.json({ offer_id: newOffer._id.toString(), code: newOffer.code, sent, total_phones: phones.length });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /restaurants/:restaurantId/inventory/alerts/:alertId/dismiss
 */
export async function dismissAlert(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const alert = await InventoryAlert.findOne({
      _id: req.params.alertId,
      restaurantId,
    });
    if (!alert) return res.status(404).json({ error: 'Alert not found' });

    alert.status = 'dismissed';
    if (alert.offer) alert.offerStatus = 'rejected';
    await alert.save();

    brain.inventoryAction({
      restaurant_id: restaurantId,
      alert_id: alert.brainAlertId,
      action_type: 'dismiss',
      alert_type: alert.alertType,
      ingredient_id: alert.ingredientId?.toString(),
      ingredient_name: alert.ingredientName,
      offer_approved: false,
    }).catch(() => {});

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /restaurants/:restaurantId/inventory/alerts/:alertId/mark-acted
 */
export async function markActed(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const alert = await InventoryAlert.findOne({
      _id: req.params.alertId,
      restaurantId,
    });
    if (!alert) return res.status(404).json({ error: 'Alert not found' });

    alert.status = 'acted';
    alert.actedAt = new Date();
    await alert.save();

    brain.inventoryAction({
      restaurant_id: restaurantId,
      alert_id: alert.brainAlertId,
      action_type: 'manual_action',
      alert_type: alert.alertType,
      ingredient_id: alert.ingredientId?.toString(),
      ingredient_name: alert.ingredientName,
      offer_approved: false,
    }).catch(() => {});

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Verify syntax**

Run: `cd server && node --check src/controllers/inventoryAlert.controller.js`
Expected: No errors

- [ ] **Step 3: Commit**

```bash
git add server/src/controllers/inventoryAlert.controller.js
git commit -m "feat: inventoryAlert controller — retrieval, create deal, WhatsApp, dismiss, mark acted"
```

---

### Task 4: Add Alert Action Routes

**Files:**
- Modify: `server/src/routes/inventory.routes.js`

- [ ] **Step 1: Add imports and routes**

In `server/src/routes/inventory.routes.js`, add import after the existing `dailyStock` import:

```javascript
import * as inventoryAlert from '../controllers/inventoryAlert.controller.js';
```

Before the `export default router;` line, add:

```javascript
// Inventory Alerts
router.get('/:restaurantId/inventory/alerts', requireOwnerOrManager, requireActivePlan, requireInventory, inventoryAlert.listAlerts);
router.post('/:restaurantId/inventory/alerts/:alertId/create-deal', requireOwnerOrManager, requireActivePlan, requireInventory, inventoryAlert.createDeal);
router.post('/:restaurantId/inventory/alerts/:alertId/send-whatsapp', requireOwner, requireActivePlan, requireInventory, inventoryAlert.sendWhatsAppOffer);
router.post('/:restaurantId/inventory/alerts/:alertId/create-deal-and-whatsapp', requireOwner, requireActivePlan, requireInventory, inventoryAlert.createDealAndWhatsApp);
router.patch('/:restaurantId/inventory/alerts/:alertId/dismiss', requireOwnerOrManager, requireActivePlan, requireInventory, inventoryAlert.dismissAlert);
router.patch('/:restaurantId/inventory/alerts/:alertId/mark-acted', requireOwnerOrManager, requireActivePlan, requireInventory, inventoryAlert.markActed);
```

Note: `send-whatsapp` and `create-deal-and-whatsapp` use `requireOwner` (not `requireOwnerOrManager`) since sending WhatsApp to customers is owner-only per spec.

- [ ] **Step 2: Verify syntax**

Run: `cd server && node --check src/routes/inventory.routes.js`
Expected: No errors

- [ ] **Step 3: Commit**

```bash
git add server/src/routes/inventory.routes.js
git commit -m "feat: add inventory alert action routes"
```

---

### Task 5: Trigger Brain Scan on Daily Stock Submit + Morning Cron

**Files:**
- Modify: `server/src/controllers/dailyStock.controller.js`
- Modify: `server/src/services/cron.service.js`
- Modify: `server/server.js`

- [ ] **Step 1: Import brain in dailyStock controller**

At the top of `server/src/controllers/dailyStock.controller.js`, add after existing imports:

```javascript
import { brain } from '../services/brainClient.js';
```

- [ ] **Step 2: Trigger scan after submit**

In `server/src/controllers/dailyStock.controller.js`, find the `submitDailyStock` function. After the line `res.json({ success: true, variances: stockLogs.length });` (line 317), add before the `catch`:

```javascript
    // Trigger Brain inventory alert scan (fire-and-forget)
    brain.scanInventory({ restaurant_id: restaurantId }).catch(() => {});
```

The result should look like:

```javascript
    res.json({ success: true, variances: stockLogs.length });

    // Trigger Brain inventory alert scan (fire-and-forget)
    brain.scanInventory({ restaurant_id: restaurantId }).catch(() => {});
  } catch (err) {
    next(err);
  }
```

- [ ] **Step 3: Add morning cron**

In `server/src/services/cron.service.js`, add import at the top (if not already imported):

```javascript
import { brain } from './brainClient.js';
```

`brain` is already imported via `brainClient.js` (line 8 — `import { brain } from './brainClient.js';`). Check if it's already there and skip if so.

Add a new exported function at the bottom of the file (before or after `startDailyStockReminderCron`):

```javascript
export function startInventoryAlertScanCron() {
  // 8:00 AM IST = 2:30 UTC
  cron.schedule('30 2 * * *', async () => {
    try {
      const restaurants = await Restaurant.find({
        'plan.isActive': true,
        'plan.tier': { $in: ['growth', 'pro', 'enterprise', 'custom'] },
      }).select('_id').lean();

      for (const rest of restaurants) {
        try {
          await brain.scanInventory({ restaurant_id: rest._id.toString() });
        } catch {
          // Brain unavailable — skip silently
        }
      }
      console.log(`[cron] Inventory alert scan complete (${restaurants.length} restaurants)`);
    } catch (err) {
      console.error('[cron] Inventory alert scan error:', err);
    }
  });
  console.log('[cron] Inventory alert scan cron started (8:00 AM IST / 2:30 UTC daily)');
}
```

- [ ] **Step 4: Wire cron in server.js**

In `server/server.js`, add `startInventoryAlertScanCron` to the import from `cron.service.js`. Find the existing import line that ends with `startDailyStockReminderCron }` and add the new function:

```javascript
startDailyStockReminderCron, startInventoryAlertScanCron } from './src/services/cron.service.js';
```

Then add the call after `startDailyStockReminderCron();`:

```javascript
    startInventoryAlertScanCron();
```

- [ ] **Step 5: Verify syntax**

Run: `cd server && node --check src/controllers/dailyStock.controller.js && node --check src/services/cron.service.js && node --check server.js`
Expected: No errors

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/dailyStock.controller.js server/src/services/cron.service.js server/server.js
git commit -m "feat: trigger Brain inventory scan on daily stock submit + 8AM cron"
```

---

### Task 6: Alert Cards UI in DailyStockTab

**Files:**
- Modify: `client/src/pages/owner/DailyStockTab.jsx`

- [ ] **Step 1: Add alert fetching and action handlers**

In `client/src/pages/owner/DailyStockTab.jsx`, inside the `DailyStockTab` component function, after the existing state declarations (around line 357), add:

```javascript
  const [alerts, setAlerts] = useState([]);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertActionLoading, setAlertActionLoading] = useState(null); // alertId being acted on

  const fetchAlerts = useCallback(async () => {
    if (!restaurantId) return;
    setAlertsLoading(true);
    try {
      const { data } = await axios.get(`/restaurants/${restaurantId}/inventory/alerts`);
      setAlerts(data.alerts || []);
    } catch {
      setAlerts([]);
    } finally {
      setAlertsLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => {
    fetchAlerts();
  }, [fetchAlerts]);

  async function handleAlertAction(alertId, action) {
    setAlertActionLoading(alertId);
    try {
      await axios[action.method](
        `/restaurants/${restaurantId}/inventory/alerts/${alertId}/${action.path}`
      );
      await fetchAlerts();
    } catch {
      // Silently fail — alert stays visible
    } finally {
      setAlertActionLoading(null);
    }
  }
```

- [ ] **Step 2: Add AlertCard sub-component**

Before the `export default function DailyStockTab` line, add:

```jsx
const SEVERITY_STYLES = {
  critical: 'border-red-200 bg-red-50',
  warning: 'border-amber-200 bg-amber-50',
  info: 'border-blue-200 bg-blue-50',
};

const SEVERITY_BAR = {
  critical: 'bg-red-500',
  warning: 'bg-amber-500',
  info: 'bg-blue-500',
};

const ALERT_TYPE_LABELS = {
  expiring: 'Expiring',
  low_stock: 'Low Stock',
  overstock: 'Overstock',
  waste_pattern: 'Waste Pattern',
};

function AlertCard({ alert, isOwner, onAction, actionLoading }) {
  const [showOffer, setShowOffer] = useState(false);
  const hasOffer = alert.offer?.menuItems?.length > 0;
  const busy = actionLoading === alert._id;

  return (
    <div className={`rounded-xl border overflow-hidden ${SEVERITY_STYLES[alert.severity] || SEVERITY_STYLES.info}`}>
      <div className="flex">
        <div className={`w-1.5 shrink-0 ${SEVERITY_BAR[alert.severity] || SEVERITY_BAR.info}`} />
        <div className="flex-1 px-4 py-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold text-gray-900">{alert.ingredientName}</span>
                <span className="rounded-full bg-white/80 border border-gray-200 px-2 py-0.5 text-[11px] font-medium text-gray-600">
                  {ALERT_TYPE_LABELS[alert.alertType] || alert.alertType}
                </span>
              </div>
              {alert.suggestedAction && (
                <p className="mt-1 text-xs text-gray-600">{alert.suggestedAction}</p>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => onAction(alert._id, { method: 'patch', path: 'mark-acted' })}
                disabled={busy}
                className="rounded-md px-2 py-1 text-xs text-gray-500 hover:bg-white/60 disabled:opacity-50"
              >
                Done
              </button>
              <button
                onClick={() => onAction(alert._id, { method: 'patch', path: 'dismiss' })}
                disabled={busy}
                className="rounded-md px-2 py-1 text-xs text-gray-400 hover:bg-white/60 disabled:opacity-50"
              >
                Dismiss
              </button>
            </div>
          </div>

          {hasOffer && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setShowOffer((o) => !o)}
                className="text-xs font-medium text-primary-600 hover:underline"
              >
                {showOffer ? 'Hide offer suggestion' : 'View offer suggestion'}
              </button>

              {showOffer && (
                <div className="mt-2 rounded-lg border border-gray-200 bg-white p-3">
                  <p className="text-sm font-semibold text-gray-900">{alert.offer.title}</p>
                  {alert.offer.description && (
                    <p className="mt-0.5 text-xs text-gray-500">{alert.offer.description}</p>
                  )}
                  <div className="mt-2 space-y-1">
                    {alert.offer.menuItems.map((item) => (
                      <div key={item.menuItemId} className="flex items-center justify-between text-xs">
                        <span className="text-gray-700">{item.name}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-gray-400 line-through">₹{item.originalPrice}</span>
                          <span className="font-medium text-emerald-600">
                            ₹{Math.round(item.originalPrice * (1 - (alert.offer.discountPercent || 15) / 100))}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      onClick={() => onAction(alert._id, { method: 'post', path: 'create-deal' })}
                      disabled={busy}
                      className="rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-700 disabled:opacity-50"
                    >
                      Create Deal
                    </button>
                    {isOwner && (
                      <>
                        <button
                          onClick={() => onAction(alert._id, { method: 'post', path: 'send-whatsapp' })}
                          disabled={busy}
                          className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                        >
                          Send WhatsApp
                        </button>
                        <button
                          onClick={() => onAction(alert._id, { method: 'post', path: 'create-deal-and-whatsapp' })}
                          disabled={busy}
                          className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                        >
                          Both
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Render alerts section in DailyStockTab return JSX**

In the `return` JSX of `DailyStockTab`, immediately inside the opening `<div className="space-y-4">` and before the `{/* ── Toolbar ── */}` comment, add:

```jsx
      {/* ── Inventory Alerts ── */}
      {alerts.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-gray-700">Inventory Alerts</h3>
          {alerts.slice(0, showAllAlerts ? alerts.length : 5).map((alert) => (
            <AlertCard
              key={alert._id}
              alert={alert}
              isOwner={isOwner}
              onAction={handleAlertAction}
              actionLoading={alertActionLoading}
            />
          ))}
          {alerts.length > 5 && !showAllAlerts && (
            <button
              type="button"
              onClick={() => setShowAllAlerts(true)}
              className="text-xs font-medium text-primary-600 hover:underline"
            >
              Show all ({alerts.length})
            </button>
          )}
        </div>
      )}
```

Also add this state at the top with the other alert states:

```javascript
  const [showAllAlerts, setShowAllAlerts] = useState(false);
```

- [ ] **Step 4: Verify build**

Run: `cd client && npx vite build 2>&1 | tail -5`
Expected: Build succeeds

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/DailyStockTab.jsx
git commit -m "feat: alert cards UI in DailyStockTab — view offers, create deals, send WhatsApp"
```

---

### Task 7: Update InventoryAlertBanner to Use Cached Alerts

**Files:**
- Modify: `client/src/components/owner/InventoryAlertBanner.jsx`

- [ ] **Step 1: Update the component to use the new inventory alerts endpoint**

Replace the entire contents of `client/src/components/owner/InventoryAlertBanner.jsx` with:

```jsx
import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';

export default function InventoryAlertBanner({ restaurantId }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/inventory/alerts`)
      .then((r) => setData(r.data))
      .catch(() => setData(null));
  }, [restaurantId]);

  if (!data || !data.total) return null;

  const alerts = data.alerts || [];

  return (
    <div
      className={`rounded-xl px-4 py-3 mb-4 flex items-start gap-3 ${
        data.critical > 0 ? 'bg-red-50 border border-red-200' : 'bg-amber-50 border border-amber-200'
      }`}
      role="region"
      aria-label="Inventory alerts"
    >
      <span className="text-sm font-bold mt-0.5 text-gray-800">{data.critical > 0 ? '!' : 'i'}</span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-sm text-gray-800">
          {data.critical > 0
            ? `${data.critical} critical inventory alert${data.critical !== 1 ? 's' : ''}`
            : `${data.total} inventory alert${data.total !== 1 ? 's' : ''}`}
        </p>
        <div className="mt-1 space-y-0.5">
          {alerts.slice(0, 3).map((a) => (
            <p key={a._id} className="text-xs text-gray-600">
              <span className="font-medium text-gray-800">{a.ingredientName}</span>
              {': '}
              {a.suggestedAction ||
                (a.alertType === 'expiring'
                  ? `expires in ${a.details?.daysUntilExpiry ?? '?'} days`
                  : a.alertType === 'low_stock'
                    ? 'low stock'
                    : a.alertType === 'overstock'
                      ? 'overstocked'
                      : 'waste pattern detected')}
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Verify build**

Run: `cd client && npx vite build 2>&1 | tail -5`
Expected: Build succeeds

- [ ] **Step 3: Commit**

```bash
git add client/src/components/owner/InventoryAlertBanner.jsx
git commit -m "feat: update InventoryAlertBanner to use cached MongoDB alerts"
```

---

## Self-Review

**Spec coverage check:**

| Spec Requirement | Task |
|---|---|
| InventoryAlert MongoDB model | Task 1 |
| offerEligible field on Ingredient | Task 1 |
| brainClient scanInventory + inventoryAction | Task 2 |
| Alert retrieval (Brain → cache → client) | Task 3 |
| Create deal action | Task 3 |
| Send WhatsApp action | Task 3 |
| Combined deal + WhatsApp action | Task 3 |
| Dismiss action | Task 3 |
| Mark acted action | Task 3 |
| Brain action feedback (fire-and-forget) | Task 3 |
| Alert action routes with correct middleware | Task 4 |
| Brain trigger on daily stock submit | Task 5 |
| Morning cron (8 AM IST) | Task 5 |
| Alert cards UI in DailyStockTab | Task 6 |
| Offer preview with action buttons | Task 6 |
| Show all / collapse for >5 alerts | Task 6 |
| WhatsApp routes owner-only | Task 4 |
| Update InventoryAlertBanner | Task 7 |

**Placeholder scan:** No TBDs or TODOs. All code is complete.

**Type consistency:** `alert._id`, `alert.brainAlertId`, `alert.offer`, `alert.ingredientName` used consistently across controller, routes, and UI. `handleAlertAction` uses `{ method, path }` pattern consistently.
