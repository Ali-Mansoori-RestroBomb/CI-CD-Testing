# Daily Stock Register Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a daily stock register where owners/managers log opening and closing stock per ingredient, grouped by categories (defaults + custom), with variance detection and StockLog sync.

**Architecture:** Two new models (DailyStock, IngredientCategory), a new `categoryId` field on Ingredient, a new controller for daily stock + categories, routes added to existing inventory router, a new DailyStockTab component (separate file from the 1459-line InventoryPage), and a WhatsApp reminder cron job.

**Tech Stack:** Node.js/Express, Mongoose, React + Tailwind, node-cron, existing WhatsApp service

---

## File Map

### Server — New Files
- `server/src/models/DailyStock.js` — DailyStock schema
- `server/src/models/IngredientCategory.js` — IngredientCategory schema
- `server/src/controllers/dailyStock.controller.js` — GET/PATCH/submit/reopen + category CRUD

### Server — Modified Files
- `server/src/models/Ingredient.js` — add `categoryId` field
- `server/src/routes/inventory.routes.js` — add daily-stock + category routes
- `server/src/services/cron.service.js` — add daily stock reminder cron

### Client — New Files
- `client/src/pages/owner/DailyStockTab.jsx` — full Daily Stock tab component

### Client — Modified Files
- `client/src/pages/owner/InventoryPage.jsx` — add "Daily Stock" tab entry, import DailyStockTab

---

### Task 1: DailyStock and IngredientCategory Models

**Files:**
- Create: `server/src/models/DailyStock.js`
- Create: `server/src/models/IngredientCategory.js`
- Modify: `server/src/models/Ingredient.js`

- [ ] **Step 1: Create DailyStock model**

```javascript
// server/src/models/DailyStock.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const DailyStockEntrySchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
    openingStock: { type: Number, required: true },
    closingStock: { type: Number, default: null },
    systemExpected: { type: Number, default: null },
    variance: { type: Number, default: null },
    varianceReason: {
      type: String,
      enum: ['wastage', 'theft', 'spillage', 'measurement_error', 'unrecorded_usage', 'received_unlogged', 'other', null],
      default: null,
    },
    varianceNote: { type: String, maxlength: 200, default: null },
  },
  { _id: true }
);

const DailyStockSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    date: { type: Date, required: true },
    status: { type: String, enum: ['draft', 'submitted'], default: 'draft' },
    submittedBy: { type: Schema.Types.ObjectId, default: null },
    submittedAt: { type: Date, default: null },
    entries: [DailyStockEntrySchema],
  },
  { timestamps: true }
);

DailyStockSchema.index({ restaurantId: 1, date: 1 }, { unique: true });

export default mongoose.model('DailyStock', DailyStockSchema);
```

- [ ] **Step 2: Create IngredientCategory model**

```javascript
// server/src/models/IngredientCategory.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const IngredientCategorySchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true },
    sortOrder: { type: Number, default: 0 },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true }
);

IngredientCategorySchema.index({ restaurantId: 1, name: 1 }, { unique: true });
IngredientCategorySchema.index({ restaurantId: 1, sortOrder: 1 });

export default mongoose.model('IngredientCategory', IngredientCategorySchema);
```

- [ ] **Step 3: Add categoryId to Ingredient model**

In `server/src/models/Ingredient.js`, add after the `category` field:

```javascript
categoryId: { type: Schema.Types.ObjectId, ref: 'IngredientCategory', default: null },
```

- [ ] **Step 4: Verify models load**

Run: `cd server && node -e "import('./src/models/DailyStock.js').then(() => import('./src/models/IngredientCategory.js')).then(() => console.log('OK'))"`
Expected: `OK`

- [ ] **Step 5: Commit**

```bash
git add server/src/models/DailyStock.js server/src/models/IngredientCategory.js server/src/models/Ingredient.js
git commit -m "feat: add DailyStock, IngredientCategory models and categoryId on Ingredient"
```

---

### Task 2: IngredientCategory Controller — CRUD + Lazy Migration

**Files:**
- Create: `server/src/controllers/dailyStock.controller.js` (categories section)

- [ ] **Step 1: Create the controller file with category functions**

```javascript
// server/src/controllers/dailyStock.controller.js
import mongoose from 'mongoose';
import Ingredient from '../models/Ingredient.js';
import IngredientCategory from '../models/IngredientCategory.js';
import DailyStock from '../models/DailyStock.js';
import StockLog from '../models/StockLog.js';

const DEFAULT_CATEGORIES = ['Dairy', 'Produce', 'Dry Goods', 'Beverages', 'Meat', 'Spices', 'Oils', 'Bakery', 'Other'];

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

// ---------- Lazy migration ----------

async function ensureCategories(restaurantId) {
  const existing = await IngredientCategory.countDocuments({ restaurantId });
  if (existing > 0) return;

  // Seed defaults
  const docs = DEFAULT_CATEGORIES.map((name, i) => ({
    restaurantId,
    name,
    sortOrder: i,
    isDefault: true,
  }));
  const created = await IngredientCategory.insertMany(docs, { ordered: false }).catch(() =>
    IngredientCategory.find({ restaurantId })
  );

  // Map ingredients with string category to new categoryId
  const catMap = {};
  const cats = await IngredientCategory.find({ restaurantId }).lean();
  for (const c of cats) catMap[c.name] = c._id;

  const ingredients = await Ingredient.find({ restaurantId, categoryId: null }).lean();
  const bulkOps = ingredients
    .filter((ing) => catMap[ing.category])
    .map((ing) => ({
      updateOne: {
        filter: { _id: ing._id },
        update: { $set: { categoryId: catMap[ing.category] } },
      },
    }));
  if (bulkOps.length > 0) await Ingredient.bulkWrite(bulkOps);
}

// ---------- Category CRUD ----------

export async function listCategories(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    await ensureCategories(restaurantId);
    const cats = await IngredientCategory.find({ restaurantId }).sort({ sortOrder: 1, name: 1 }).lean();
    res.json(cats);
  } catch (err) {
    next(err);
  }
}

export async function createCategory(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { name, sortOrder } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'Category name is required' });
    await ensureCategories(restaurantId);
    const cat = await IngredientCategory.create({
      restaurantId,
      name: name.trim(),
      sortOrder: sortOrder ?? 99,
      isDefault: false,
    });
    res.status(201).json(cat);
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'Category already exists' });
    next(err);
  }
}

export async function updateCategory(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const cat = await IngredientCategory.findOne({ _id: req.params.categoryId, restaurantId });
    if (!cat) return res.status(404).json({ error: 'Category not found' });
    if (cat.isDefault && req.body.name) {
      return res.status(400).json({ error: 'Cannot rename default categories' });
    }
    if (req.body.name) cat.name = req.body.name.trim();
    if (req.body.sortOrder !== undefined) cat.sortOrder = req.body.sortOrder;
    await cat.save();
    res.json(cat);
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'Category already exists' });
    next(err);
  }
}

export async function deleteCategory(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const cat = await IngredientCategory.findOne({ _id: req.params.categoryId, restaurantId });
    if (!cat) return res.status(404).json({ error: 'Category not found' });
    if (cat.isDefault) return res.status(400).json({ error: 'Cannot delete default categories' });

    // Move ingredients to "Other"
    const other = await IngredientCategory.findOne({ restaurantId, name: 'Other', isDefault: true });
    if (other) {
      await Ingredient.updateMany(
        { restaurantId, categoryId: cat._id },
        { $set: { categoryId: other._id, category: 'Other' } }
      );
    }

    await cat.deleteOne();
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Verify syntax**

Run: `cd server && node --check src/controllers/dailyStock.controller.js`
Expected: No errors

- [ ] **Step 3: Commit**

```bash
git add server/src/controllers/dailyStock.controller.js
git commit -m "feat: IngredientCategory CRUD with lazy migration"
```

---

### Task 3: Daily Stock Controller — GET (auto-create), PATCH, Submit, Reopen

**Files:**
- Modify: `server/src/controllers/dailyStock.controller.js`

- [ ] **Step 1: Add helper to calculate opening stock for an ingredient**

Append to `server/src/controllers/dailyStock.controller.js`:

```javascript
// ---------- Daily Stock helpers ----------

function toDateOnly(dateStr) {
  const raw = dateStr && String(dateStr).trim() ? String(dateStr).trim().slice(0, 10) : new Date().toISOString().slice(0, 10);
  return new Date(`${raw}T00:00:00.000Z`);
}

function prevDay(date) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() - 1);
  return d;
}

async function calcOpeningStock(restaurantId, ingredientId, date) {
  // Try yesterday's DailyStock first
  const yesterday = await DailyStock.findOne({
    restaurantId,
    date: prevDay(date),
  }).lean();
  if (yesterday) {
    const entry = yesterday.entries.find((e) => e.ingredientId.toString() === ingredientId.toString());
    if (entry && entry.closingStock !== null) return entry.closingStock;
  }

  // Fallback: aggregate StockLog up to start of date
  const rid = new mongoose.Types.ObjectId(restaurantId);
  const iid = new mongoose.Types.ObjectId(ingredientId);
  const agg = await StockLog.aggregate([
    { $match: { restaurantId: rid, ingredientId: iid, createdAt: { $lt: date } } },
    { $group: { _id: null, total: { $sum: '$quantity' } } },
  ]);
  return agg.length > 0 ? (agg[0].total || 0) : 0;
}

async function calcSystemExpected(restaurantId, ingredientId, openingStock, date) {
  const rid = new mongoose.Types.ObjectId(restaurantId);
  const iid = new mongoose.Types.ObjectId(ingredientId);
  const endOfDay = new Date(date);
  endOfDay.setUTCDate(endOfDay.getUTCDate() + 1);

  const agg = await StockLog.aggregate([
    { $match: { restaurantId: rid, ingredientId: iid, createdAt: { $gte: date, $lt: endOfDay } } },
    { $group: { _id: null, total: { $sum: '$quantity' } } },
  ]);
  const dayDelta = agg.length > 0 ? (agg[0].total || 0) : 0;
  return Math.round((openingStock + dayDelta) * 1000) / 1000;
}
```

- [ ] **Step 2: Add getDailyStock (GET — auto-create)**

```javascript
// ---------- Daily Stock CRUD ----------

export async function getDailyStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = toDateOnly(req.params.date);
    await ensureCategories(restaurantId);

    let doc = await DailyStock.findOne({ restaurantId, date });

    if (!doc) {
      // Auto-create
      const ingredients = await Ingredient.find({ restaurantId, isActive: true }).lean();
      const entries = [];
      for (const ing of ingredients) {
        const opening = await calcOpeningStock(restaurantId, ing._id, date);
        const systemExpected = await calcSystemExpected(restaurantId, ing._id, opening, date);
        entries.push({
          ingredientId: ing._id,
          openingStock: Math.round(opening * 1000) / 1000,
          systemExpected: Math.round(systemExpected * 1000) / 1000,
        });
      }
      doc = await DailyStock.create({ restaurantId, date, entries });
    } else {
      // Recalculate systemExpected on each load
      let changed = false;
      for (const entry of doc.entries) {
        const newExpected = await calcSystemExpected(restaurantId, entry.ingredientId, entry.openingStock, date);
        if (Math.abs((entry.systemExpected || 0) - newExpected) > 0.001) {
          entry.systemExpected = newExpected;
          changed = true;
        }
      }
      if (changed && doc.status === 'draft') await doc.save();
    }

    // Populate ingredient details
    const ingredients = await Ingredient.find({ restaurantId, isActive: true })
      .select('name unit category categoryId')
      .lean();
    const ingMap = Object.fromEntries(ingredients.map((i) => [i._id.toString(), i]));

    const categories = await IngredientCategory.find({ restaurantId }).sort({ sortOrder: 1, name: 1 }).lean();

    const entriesWithDetails = doc.entries.map((e) => {
      const ing = ingMap[e.ingredientId.toString()];
      return {
        ...e.toObject ? e.toObject() : e,
        ingredientName: ing?.name || 'Unknown',
        ingredientUnit: ing?.unit || '',
        categoryId: ing?.categoryId || null,
      };
    });

    res.json({
      _id: doc._id,
      restaurantId: doc.restaurantId,
      date: doc.date,
      status: doc.status,
      submittedBy: doc.submittedBy,
      submittedAt: doc.submittedAt,
      entries: entriesWithDetails,
      categories,
    });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 3: Add patchDailyStock (PATCH — save draft)**

```javascript
export async function patchDailyStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = toDateOnly(req.params.date);
    const doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'Daily stock not found for this date' });
    if (doc.status === 'submitted') return res.status(400).json({ error: 'Cannot edit a submitted register. Reopen first.' });

    const { entries } = req.body;
    if (!Array.isArray(entries)) return res.status(400).json({ error: 'entries array required' });

    for (const update of entries) {
      const entry = doc.entries.find((e) => e.ingredientId.toString() === update.ingredientId);
      if (!entry) continue;
      if (update.closingStock !== undefined) entry.closingStock = update.closingStock;
      if (update.varianceReason !== undefined) entry.varianceReason = update.varianceReason;
      if (update.varianceNote !== undefined) entry.varianceNote = update.varianceNote;
    }

    await doc.save();
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Add submitDailyStock (POST — submit day)**

```javascript
export async function submitDailyStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = toDateOnly(req.params.date);
    const doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'Daily stock not found for this date' });
    if (doc.status === 'submitted') return res.status(400).json({ error: 'Already submitted' });

    // Validate: all entries must have closingStock
    const TOLERANCE = 0.01;
    const errors = [];
    for (const entry of doc.entries) {
      if (entry.closingStock === null || entry.closingStock === undefined) {
        errors.push(`Missing closing stock for ingredient ${entry.ingredientId}`);
        continue;
      }
      const variance = entry.closingStock - (entry.systemExpected || 0);
      entry.variance = Math.round(variance * 1000) / 1000;
      if (Math.abs(variance) > TOLERANCE && !entry.varianceReason) {
        errors.push(`Variance reason required for ingredient ${entry.ingredientId}`);
      }
    }
    if (errors.length > 0) return res.status(400).json({ error: 'Validation failed', details: errors });

    // Create StockLog adjustments and update currentStock for variances
    const bulkIngUpdates = [];
    const stockLogs = [];
    for (const entry of doc.entries) {
      if (Math.abs(entry.variance) > TOLERANCE) {
        stockLogs.push({
          restaurantId,
          ingredientId: entry.ingredientId,
          type: 'adjustment',
          quantity: entry.variance,
          referenceType: 'daily_stock',
          referenceId: doc._id,
          note: [entry.varianceReason, entry.varianceNote].filter(Boolean).join(': '),
          performedBy: req.user.id,
        });
      }
      // Always update currentStock to match physical closing count
      bulkIngUpdates.push({
        updateOne: {
          filter: { _id: entry.ingredientId },
          update: { $set: { currentStock: entry.closingStock } },
        },
      });
    }

    if (stockLogs.length > 0) await StockLog.insertMany(stockLogs);
    if (bulkIngUpdates.length > 0) await Ingredient.bulkWrite(bulkIngUpdates);

    doc.status = 'submitted';
    doc.submittedBy = req.user.id;
    doc.submittedAt = new Date();
    await doc.save();

    res.json({ success: true, variances: stockLogs.length });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 5: Add reopenDailyStock (POST — reopen, owner only)**

```javascript
export async function reopenDailyStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    // Owner only — not manager
    if (req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only owner can reopen a submitted register' });
    }
    const date = toDateOnly(req.params.date);
    const doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'Daily stock not found for this date' });
    if (doc.status !== 'submitted') return res.status(400).json({ error: 'Register is not submitted' });

    // Delete adjustment StockLogs created by this submission
    await StockLog.deleteMany({ referenceType: 'daily_stock', referenceId: doc._id });

    // Recalculate currentStock for affected ingredients from remaining StockLog
    const rid = new mongoose.Types.ObjectId(restaurantId);
    for (const entry of doc.entries) {
      const iid = new mongoose.Types.ObjectId(entry.ingredientId);
      const agg = await StockLog.aggregate([
        { $match: { restaurantId: rid, ingredientId: iid } },
        { $group: { _id: null, total: { $sum: '$quantity' } } },
      ]);
      const recalculated = agg.length > 0 ? agg[0].total : 0;
      await Ingredient.updateOne({ _id: entry.ingredientId }, { $set: { currentStock: recalculated } });
    }

    doc.status = 'draft';
    doc.submittedBy = null;
    doc.submittedAt = null;
    await doc.save();

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 6: Verify syntax**

Run: `cd server && node --check src/controllers/dailyStock.controller.js`
Expected: No errors

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/dailyStock.controller.js
git commit -m "feat: daily stock controller — GET, PATCH, submit, reopen"
```

---

### Task 4: Add Routes for Daily Stock + Categories

**Files:**
- Modify: `server/src/routes/inventory.routes.js`

- [ ] **Step 1: Add imports and routes**

In `server/src/routes/inventory.routes.js`, add import after the existing `inv` import:

```javascript
import * as dailyStock from '../controllers/dailyStock.controller.js';
```

Add the `requireOwner` import (for reopen):

```javascript
import { requireOwnerOrManager, requireOwner } from '../middleware/auth.middleware.js';
```

(Replace the existing `requireOwnerOrManager` import to include `requireOwner`.)

Before the `export default router;` line, add:

```javascript
// Ingredient Categories
router.get('/:restaurantId/inventory/categories', requireOwnerOrManager, requireActivePlan, requireInventory, dailyStock.listCategories);
router.post('/:restaurantId/inventory/categories', requireOwnerOrManager, requireActivePlan, requireInventory, dailyStock.createCategory);
router.patch('/:restaurantId/inventory/categories/:categoryId', requireOwnerOrManager, requireActivePlan, requireInventory, dailyStock.updateCategory);
router.delete('/:restaurantId/inventory/categories/:categoryId', requireOwnerOrManager, requireActivePlan, requireInventory, dailyStock.deleteCategory);

// Daily Stock
router.get('/:restaurantId/inventory/daily-stock/:date', requireOwnerOrManager, requireActivePlan, requireInventory, dailyStock.getDailyStock);
router.patch('/:restaurantId/inventory/daily-stock/:date', requireOwnerOrManager, requireActivePlan, requireInventory, dailyStock.patchDailyStock);
router.post('/:restaurantId/inventory/daily-stock/:date/submit', requireOwnerOrManager, requireActivePlan, requireInventory, dailyStock.submitDailyStock);
router.post('/:restaurantId/inventory/daily-stock/:date/reopen', requireOwner, requireActivePlan, requireInventory, dailyStock.reopenDailyStock);
```

- [ ] **Step 2: Verify syntax**

Run: `cd server && node --check src/routes/inventory.routes.js`
Expected: No errors

- [ ] **Step 3: Commit**

```bash
git add server/src/routes/inventory.routes.js
git commit -m "feat: add daily stock and category routes"
```

---

### Task 5: WhatsApp Reminder Cron

**Files:**
- Modify: `server/src/services/cron.service.js`

- [ ] **Step 1: Add the daily stock reminder cron**

Add imports at top of `server/src/services/cron.service.js`:

```javascript
import DailyStock from '../models/DailyStock.js';
import Restaurant from '../models/Restaurant.js';
```

(If `Restaurant` is already imported, skip it. Check the existing imports first.)

Add a new exported function at the bottom of the file:

```javascript
export function startDailyStockReminderCron() {
  // 10:30 PM IST = 17:00 UTC
  cron.schedule('0 17 * * *', async () => {
    try {
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);

      // Find restaurants with active inventory feature
      const restaurants = await Restaurant.find({
        'plan.isActive': true,
        'plan.tier': { $in: ['growth', 'pro', 'enterprise'] },
      }).select('_id owner.phone owner.name').lean();

      for (const rest of restaurants) {
        const existing = await DailyStock.findOne({
          restaurantId: rest._id,
          date: today,
          status: 'submitted',
        }).lean();

        if (!existing && rest.owner?.phone) {
          // Send WhatsApp reminder using existing integration
          try {
            const { sendWhatsAppText } = await import('./whatsapp.service.js');
            await sendWhatsAppText(
              rest.owner.phone,
              `Hi ${rest.owner.name || 'there'}, your daily stock register for today is pending. Log your closing stock to keep inventory accurate.`
            );
          } catch {
            // WhatsApp not configured or failed — skip silently
          }
        }
      }
      console.log('[cron] Daily stock reminder check complete');
    } catch (err) {
      console.error('[cron] Daily stock reminder error:', err);
    }
  });
  console.log('[cron] Daily stock reminder cron started (10:30 PM IST / 17:00 UTC daily)');
}
```

- [ ] **Step 2: Start the cron in server.js**

Find where other crons are started in `server/src/services/cron.service.js` or in `server/server.js`. Add the call to `startDailyStockReminderCron()` alongside the existing cron starts. Read the server.js to find where `startComplaintEscalationCron` is called and add the new one next to it:

```javascript
import { startDailyStockReminderCron } from './src/services/cron.service.js';
// ... after other cron starts:
startDailyStockReminderCron();
```

- [ ] **Step 3: Verify syntax**

Run: `cd server && node --check src/services/cron.service.js`
Expected: No errors

- [ ] **Step 4: Commit**

```bash
git add server/src/services/cron.service.js server/server.js
git commit -m "feat: daily stock WhatsApp reminder cron (10:30 PM IST)"
```

---

### Task 6: DailyStockTab Component — Desktop Spreadsheet + Mobile Cards

**Files:**
- Create: `client/src/pages/owner/DailyStockTab.jsx`

- [ ] **Step 1: Create the DailyStockTab component**

```jsx
// client/src/pages/owner/DailyStockTab.jsx
import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import Badge from '../../components/ui/Badge.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';

const VARIANCE_REASONS = [
  { value: 'wastage', label: 'Wastage' },
  { value: 'theft', label: 'Theft' },
  { value: 'spillage', label: 'Spillage' },
  { value: 'measurement_error', label: 'Measurement Error' },
  { value: 'unrecorded_usage', label: 'Unrecorded Usage' },
  { value: 'received_unlogged', label: 'Received Unlogged' },
  { value: 'other', label: 'Other' },
];

const NUM_INPUT_CLASS =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none [-moz-appearance:textfield]';

export default function DailyStockTab({ restaurantId }) {
  const user = useAuthStore((s) => s.user);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [collapsed, setCollapsed] = useState({});

  const fetchData = useCallback(() => {
    setLoading(true);
    setError('');
    axios
      .get(`/restaurants/${restaurantId}/inventory/daily-stock/${date}`)
      .then(({ data: res }) => setData(res))
      .catch(() => setError('Failed to load daily stock'))
      .finally(() => setLoading(false));
  }, [restaurantId, date]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const handleBlur = (ingredientId, field, value) => {
    if (!data || data.status === 'submitted') return;
    const entry = data.entries.find((e) => e.ingredientId === ingredientId);
    if (!entry) return;
    const updates = [{ ingredientId, [field]: value }];
    axios.patch(`/restaurants/${restaurantId}/inventory/daily-stock/${date}`, { entries: updates }).catch(() => {});
    // Optimistic update
    setData((prev) => ({
      ...prev,
      entries: prev.entries.map((e) =>
        e.ingredientId === ingredientId ? { ...e, [field]: value } : e
      ),
    }));
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    setError('');
    try {
      await axios.post(`/restaurants/${restaurantId}/inventory/daily-stock/${date}/submit`);
      fetchData();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to submit');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReopen = async () => {
    setSubmitting(true);
    setError('');
    try {
      await axios.post(`/restaurants/${restaurantId}/inventory/daily-stock/${date}/reopen`);
      fetchData();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to reopen');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleCategory = (catId) => {
    setCollapsed((prev) => ({ ...prev, [catId]: !prev[catId] }));
  };

  if (loading) {
    return <div className="flex h-40 items-center justify-center"><div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" /></div>;
  }

  if (!data) {
    return <Alert variant="error">{error || 'Failed to load daily stock'}</Alert>;
  }

  // Group entries by category
  const categories = data.categories || [];
  const catMap = Object.fromEntries(categories.map((c) => [c._id, c]));
  const grouped = {};
  for (const entry of data.entries) {
    const catId = entry.categoryId || 'uncategorized';
    if (!grouped[catId]) grouped[catId] = [];
    grouped[catId].push(entry);
  }
  // Sort categories by the order they come from API (already sorted), add uncategorized at end
  const catOrder = categories.map((c) => c._id).filter((id) => grouped[id]);
  if (grouped['uncategorized']) catOrder.push('uncategorized');

  const isSubmitted = data.status === 'submitted';
  const allFilled = data.entries.every((e) => e.closingStock !== null && e.closingStock !== undefined);
  const allVariancesHandled = data.entries.every((e) => {
    if (e.closingStock === null || e.closingStock === undefined) return false;
    const variance = e.closingStock - (e.systemExpected || 0);
    if (Math.abs(variance) > 0.01 && !e.varianceReason) return false;
    return true;
  });
  const canSubmit = allFilled && allVariancesHandled && !isSubmitted;
  const varianceCount = data.entries.filter((e) => e.closingStock !== null && Math.abs((e.closingStock - (e.systemExpected || 0))) > 0.01).length;

  return (
    <div className="space-y-4">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
        />
        <Badge variant={isSubmitted ? 'success' : 'warning'}>{isSubmitted ? 'Submitted' : 'Draft'}</Badge>
        {!isSubmitted && (
          <Button variant="primary" size="sm" onClick={handleSubmit} disabled={!canSubmit || submitting}>
            {submitting ? 'Submitting...' : 'Submit Day'}
          </Button>
        )}
        {isSubmitted && user?.role === 'owner' && (
          <Button variant="secondary" size="sm" onClick={handleReopen} disabled={submitting}>
            {submitting ? 'Reopening...' : 'Reopen'}
          </Button>
        )}
      </div>

      {isSubmitted && (
        <div className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {data.entries.length} ingredients logged{varianceCount > 0 ? `, ${varianceCount} variance${varianceCount !== 1 ? 's' : ''} flagged` : ''}
        </div>
      )}

      {error && <Alert variant="error">{error}</Alert>}

      {data.entries.length === 0 ? (
        <div className="rounded-lg border-2 border-dashed border-gray-200 py-12 text-center text-sm text-gray-400">
          No ingredients yet. Add ingredients in the Ingredients tab to start tracking daily stock.
        </div>
      ) : (
        <div className="space-y-3">
          {catOrder.map((catId) => {
            const cat = catMap[catId];
            const catName = cat?.name || 'Uncategorized';
            const entries = grouped[catId] || [];
            const isCollapsed = collapsed[catId];

            return (
              <div key={catId} className="rounded-xl border border-gray-200 bg-white overflow-hidden">
                {/* Category header */}
                <button
                  onClick={() => toggleCategory(catId)}
                  className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-gray-50"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-gray-900">{catName}</span>
                    <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-500">{entries.length}</span>
                  </div>
                  <svg className={`h-4 w-4 text-gray-400 transition ${isCollapsed ? '' : 'rotate-180'}`} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M19 9l-7 7-7-7" /></svg>
                </button>

                {!isCollapsed && (
                  <>
                    {/* Desktop spreadsheet */}
                    <div className="hidden sm:block overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="border-t border-gray-100 bg-gray-50/80">
                          <tr>
                            <th className="px-4 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-gray-400">Ingredient</th>
                            <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-gray-400">Unit</th>
                            <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-wider text-gray-400">Opening</th>
                            <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-wider text-gray-400">Closing</th>
                            <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-wider text-gray-400">Expected</th>
                            <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-wider text-gray-400">Variance</th>
                            <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-gray-400">Reason</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                          {entries.map((entry) => {
                            const variance = entry.closingStock !== null && entry.closingStock !== undefined
                              ? Math.round((entry.closingStock - (entry.systemExpected || 0)) * 1000) / 1000
                              : null;
                            const hasVariance = variance !== null && Math.abs(variance) > 0.01;
                            return (
                              <tr key={entry.ingredientId} className={hasVariance ? 'bg-amber-50/50' : ''}>
                                <td className="px-4 py-2.5 font-medium text-gray-900">{entry.ingredientName}</td>
                                <td className="px-3 py-2.5 text-gray-500">{entry.ingredientUnit}</td>
                                <td className="px-3 py-2.5 text-right tabular-nums text-gray-400">{entry.openingStock}</td>
                                <td className="px-3 py-2.5 text-right">
                                  {isSubmitted ? (
                                    <span className="tabular-nums text-gray-900">{entry.closingStock}</span>
                                  ) : (
                                    <input
                                      type="number"
                                      step="any"
                                      value={entry.closingStock ?? ''}
                                      onChange={(e) => {
                                        const val = e.target.value === '' ? null : Number(e.target.value);
                                        setData((prev) => ({
                                          ...prev,
                                          entries: prev.entries.map((en) =>
                                            en.ingredientId === entry.ingredientId ? { ...en, closingStock: val } : en
                                          ),
                                        }));
                                      }}
                                      onBlur={(e) => {
                                        const val = e.target.value === '' ? null : Number(e.target.value);
                                        handleBlur(entry.ingredientId, 'closingStock', val);
                                      }}
                                      className={`w-20 rounded border border-gray-300 px-2 py-1 text-right text-sm tabular-nums focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500 ${NUM_INPUT_CLASS}`}
                                    />
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-right tabular-nums text-gray-400">{entry.systemExpected ?? '—'}</td>
                                <td className={`px-3 py-2.5 text-right tabular-nums font-medium ${hasVariance ? (variance < 0 ? 'text-red-600' : 'text-amber-600') : 'text-emerald-600'}`}>
                                  {variance !== null ? (variance > 0 ? `+${variance}` : variance) : '—'}
                                </td>
                                <td className="px-3 py-2.5">
                                  {hasVariance && (
                                    isSubmitted ? (
                                      <span className="text-xs text-gray-500 capitalize">{entry.varianceReason?.replace(/_/g, ' ')}</span>
                                    ) : (
                                      <select
                                        value={entry.varianceReason || ''}
                                        onChange={(e) => {
                                          handleBlur(entry.ingredientId, 'varianceReason', e.target.value || null);
                                        }}
                                        className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 focus:border-primary-500 focus:outline-none"
                                      >
                                        <option value="">Select...</option>
                                        {VARIANCE_REASONS.map((r) => (
                                          <option key={r.value} value={r.value}>{r.label}</option>
                                        ))}
                                      </select>
                                    )
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile cards */}
                    <div className="sm:hidden divide-y divide-gray-100 border-t border-gray-100">
                      {entries.map((entry) => {
                        const variance = entry.closingStock !== null && entry.closingStock !== undefined
                          ? Math.round((entry.closingStock - (entry.systemExpected || 0)) * 1000) / 1000
                          : null;
                        const hasVariance = variance !== null && Math.abs(variance) > 0.01;
                        return (
                          <div key={entry.ingredientId} className={`px-4 py-3 ${hasVariance ? 'bg-amber-50/50' : ''}`}>
                            <div className="flex items-center justify-between">
                              <span className="text-sm font-medium text-gray-900">{entry.ingredientName}</span>
                              <span className="text-xs text-gray-400">{entry.ingredientUnit}</span>
                            </div>
                            <div className="mt-2 flex items-center gap-3">
                              <div className="text-xs text-gray-400">
                                Open: <span className="tabular-nums text-gray-600">{entry.openingStock}</span>
                              </div>
                              <div className="flex-1">
                                {isSubmitted ? (
                                  <div className="text-xs text-gray-400">
                                    Close: <span className="tabular-nums text-gray-900 font-medium">{entry.closingStock}</span>
                                  </div>
                                ) : (
                                  <input
                                    type="number"
                                    step="any"
                                    placeholder="Closing"
                                    value={entry.closingStock ?? ''}
                                    onChange={(e) => {
                                      const val = e.target.value === '' ? null : Number(e.target.value);
                                      setData((prev) => ({
                                        ...prev,
                                        entries: prev.entries.map((en) =>
                                          en.ingredientId === entry.ingredientId ? { ...en, closingStock: val } : en
                                        ),
                                      }));
                                    }}
                                    onBlur={(e) => {
                                      const val = e.target.value === '' ? null : Number(e.target.value);
                                      handleBlur(entry.ingredientId, 'closingStock', val);
                                    }}
                                    className={`w-full rounded-lg border border-gray-300 px-3 py-2 text-sm tabular-nums focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500 ${NUM_INPUT_CLASS}`}
                                  />
                                )}
                              </div>
                            </div>
                            {hasVariance && (
                              <div className="mt-2 flex items-center gap-2">
                                <span className={`text-xs font-medium ${variance < 0 ? 'text-red-600' : 'text-amber-600'}`}>
                                  Variance: {variance > 0 ? `+${variance}` : variance}
                                </span>
                                {!isSubmitted ? (
                                  <select
                                    value={entry.varianceReason || ''}
                                    onChange={(e) => handleBlur(entry.ingredientId, 'varianceReason', e.target.value || null)}
                                    className="flex-1 rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 focus:outline-none"
                                  >
                                    <option value="">Reason...</option>
                                    {VARIANCE_REASONS.map((r) => (
                                      <option key={r.value} value={r.value}>{r.label}</option>
                                    ))}
                                  </select>
                                ) : (
                                  <span className="text-xs text-gray-500 capitalize">{entry.varianceReason?.replace(/_/g, ' ')}</span>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Verify build**

Run: `cd client && npx vite build 2>&1 | tail -5`
Expected: Build succeeds (component isn't mounted yet, but no import errors)

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/DailyStockTab.jsx
git commit -m "feat: DailyStockTab component — spreadsheet desktop, cards mobile"
```

---

### Task 7: Wire DailyStockTab into InventoryPage

**Files:**
- Modify: `client/src/pages/owner/InventoryPage.jsx`

- [ ] **Step 1: Import DailyStockTab**

At the top of `InventoryPage.jsx`, after the existing imports (around line 14), add:

```javascript
import DailyStockTab from './DailyStockTab.jsx';
```

- [ ] **Step 2: Add "Daily Stock" as the first tab**

Replace the TABS constant (around line 16):

```javascript
const TABS = [
  { key: 'daily-stock', label: 'Daily Stock' },
  { key: 'dashboard', label: 'Stock Overview' },
  { key: 'ingredients', label: 'Ingredients' },
  { key: 'suppliers', label: 'Suppliers' },
  { key: 'recipes', label: 'Recipes' },
  { key: 'preparations', label: 'Preparations' },
  { key: 'stock-report', label: 'Stock report' },
  { key: 'stock-take', label: 'Stock take' },
  { key: 'purchase-orders', label: 'Purchase Orders' },
  { key: 'waste', label: 'Waste Log' },
];
```

- [ ] **Step 3: Update default tab to 'daily-stock'**

Change the initial state (around line 80):

```javascript
const [tab, setTab] = useState('daily-stock');
```

- [ ] **Step 4: Render DailyStockTab**

In the tab rendering section (around line 106), add before the dashboard line:

```javascript
{tab === 'daily-stock' && <DailyStockTab restaurantId={restaurantId} />}
```

- [ ] **Step 5: Verify build**

Run: `cd client && npx vite build 2>&1 | tail -5`
Expected: Build succeeds

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/InventoryPage.jsx
git commit -m "feat: wire DailyStockTab into InventoryPage as first tab"
```

---

## Self-Review

**Spec coverage check:**

| Spec Requirement | Task |
|---|---|
| DailyStock model | Task 1 |
| IngredientCategory model | Task 1 |
| categoryId on Ingredient | Task 1 |
| Lazy migration | Task 2 |
| Category CRUD | Task 2 |
| GET daily-stock (auto-create + opening calc) | Task 3 |
| PATCH daily-stock (save draft) | Task 3 |
| POST submit (validation + StockLog sync) | Task 3 |
| POST reopen (owner only + reversal) | Task 3 |
| Routes with correct middleware | Task 4 |
| WhatsApp reminder cron | Task 5 |
| Desktop spreadsheet view | Task 6 |
| Mobile card view | Task 6 |
| Category collapsible sections | Task 6 |
| Variance highlighting + required reason | Task 6 |
| Auto-save on blur | Task 6 |
| Submitted read-only state | Task 6 |
| Empty state | Task 6 |
| Submit/Reopen buttons | Task 6 |
| Daily Stock as first tab | Task 7 |

All spec requirements covered. No placeholders found. Type names consistent across tasks (DailyStock, IngredientCategory, ensureCategories, assertRestaurantMatch, toDateOnly, etc.).
