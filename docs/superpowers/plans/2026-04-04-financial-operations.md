# Financial Operations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add manual payment tracking, invoice generation, MRR analytics, and overdue detection to the superadmin panel.

**Architecture:** New `Payment` and `MrrSnapshot` models. Payment CRUD via superadmin routes with audit logging. Overdue detection and MRR snapshots via daily/monthly crons in `cron.service.js`. Revenue analytics page (root only) with MRR trend, segment/tier breakdown, and overdue list. Client-side: PaymentsPage (table + filters + record form) and RevenuePage (metrics + charts).

**Tech Stack:** MongoDB/Mongoose, Express, React, Tailwind CSS, Recharts (for MRR chart), node-cron

---

## File Structure

| File | Responsibility |
|------|---------------|
| `server/src/models/Payment.js` | Payment schema (amount, method, reference, period, invoice) |
| `server/src/models/MrrSnapshot.js` | Monthly MRR snapshot (month, mrr, counts, breakdowns) |
| `server/src/controllers/payment.controller.js` | Record/list/delete payments, revenue analytics |
| `server/src/services/overdueCron.service.js` | Daily overdue detection + monthly MRR snapshot |
| `server/src/routes/superadmin.routes.js` | Mount payment + revenue routes (modify) |
| `server/src/services/cron.service.js` | Start overdue + MRR crons (modify) |
| `server/server.js` | Import + call new cron starters (modify) |
| `client/src/pages/superadmin/PaymentsPage.jsx` | Payments list + record form |
| `client/src/pages/superadmin/RevenuePage.jsx` | MRR analytics (root only) |
| `client/src/layouts/SuperadminLayout.jsx` | Add Payments + Revenue nav links (modify) |
| `client/src/App.jsx` | Add routes for payments + revenue pages (modify) |

---

### Task 1: Payment Model

**Files:**
- Create: `server/src/models/Payment.js`

- [ ] **Step 1: Create the Payment model**

```js
// server/src/models/Payment.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const PaymentSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  amount: { type: Number, required: true },
  method: {
    type: String,
    enum: ['bank_transfer', 'upi', 'cash', 'cheque', 'other'],
    required: true,
  },
  reference: { type: String },
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },
  receivedDate: { type: Date, required: true },
  notes: { type: String },
  recordedBy: { type: Schema.Types.ObjectId, ref: 'Admin', required: true },
  recordedByName: { type: String, required: true },
  invoiceNumber: { type: String },
  invoiceUrl: { type: String },
  createdAt: { type: Date, default: Date.now },
});

PaymentSchema.index({ restaurantId: 1, periodStart: 1 });

export default mongoose.model('Payment', PaymentSchema);
```

- [ ] **Step 2: Create the MrrSnapshot model**

```js
// server/src/models/MrrSnapshot.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const MrrSnapshotSchema = new Schema({
  month: { type: String, required: true, unique: true }, // 'YYYY-MM'
  mrr: { type: Number, required: true },
  restaurantCount: { type: Number, required: true },
  bySegment: { type: Schema.Types.Mixed, default: {} },
  byTier: { type: Schema.Types.Mixed, default: {} },
  createdAt: { type: Date, default: Date.now },
});

export default mongoose.model('MrrSnapshot', MrrSnapshotSchema);
```

- [ ] **Step 3: Verify models load**

Run: `cd server && node -e "import('./src/models/Payment.js').then(() => import('./src/models/MrrSnapshot.js')).then(() => console.log('OK')).catch(e => console.error(e))"`
Expected: `OK`

- [ ] **Step 4: Commit**

```bash
git add server/src/models/Payment.js server/src/models/MrrSnapshot.js
git commit -m "feat: add Payment and MrrSnapshot models"
```

---

### Task 2: Payment Controller

**Files:**
- Create: `server/src/controllers/payment.controller.js`

- [ ] **Step 1: Create the payment controller**

```js
// server/src/controllers/payment.controller.js
import Payment from '../models/Payment.js';
import Restaurant from '../models/Restaurant.js';

export async function recordPayment(req, res, next) {
  try {
    const { restaurantId, amount, method, reference, periodStart, periodEnd, receivedDate, notes } = req.body;
    if (!restaurantId || !amount || !method || !periodStart || !periodEnd) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const payment = await Payment.create({
      restaurantId,
      amount,
      method,
      reference,
      periodStart,
      periodEnd,
      receivedDate: receivedDate || new Date(),
      notes,
      recordedBy: req.user.id,
      recordedByName: req.user.displayName || req.user.email || 'Admin',
    });

    // Auto-update paymentStatus if overdue/grace and payment covers the period
    if (restaurant.paymentStatus === 'overdue' || restaurant.paymentStatus === 'grace') {
      const pEnd = new Date(periodEnd);
      const currentEnd = restaurant.plan?.currentPeriodEndsAt;
      if (currentEnd && pEnd >= currentEnd) {
        restaurant.paymentStatus = 'current';
      }
    }

    // Extend currentPeriodEndsAt if payment covers a later period
    const pEnd = new Date(periodEnd);
    if (!restaurant.plan.currentPeriodEndsAt || pEnd > restaurant.plan.currentPeriodEndsAt) {
      restaurant.plan.currentPeriodEndsAt = pEnd;
    }

    // Add to activity timeline
    restaurant.activityTimeline = restaurant.activityTimeline || [];
    const timelineEntry = {
      type: 'payment_recorded',
      description: `Payment ₹${amount} via ${method}${reference ? ` (${reference})` : ''}`,
      adminId: req.user.id,
      adminName: req.user.displayName || req.user.email || 'Admin',
      timestamp: new Date(),
      details: { amount, method, reference, periodStart, periodEnd },
    };
    await Restaurant.updateOne(
      { _id: restaurant._id },
      {
        $set: {
          paymentStatus: restaurant.paymentStatus,
          'plan.currentPeriodEndsAt': restaurant.plan.currentPeriodEndsAt,
        },
        $push: { activityTimeline: { $each: [timelineEntry], $slice: -50 } },
      }
    );

    await req.audit('payment.record', 'financial', 'restaurant', restaurantId, restaurant.name, {
      after: { paymentId: payment._id, amount, method },
    });

    res.status(201).json(payment);
  } catch (err) { next(err); }
}

export async function listPayments(req, res, next) {
  try {
    const { restaurantId, method, startDate, endDate } = req.query;
    const filter = {};
    if (restaurantId) filter.restaurantId = restaurantId;
    if (method) filter.method = method;
    if (startDate || endDate) {
      filter.receivedDate = {};
      if (startDate) filter.receivedDate.$gte = new Date(startDate);
      if (endDate) filter.receivedDate.$lte = new Date(endDate);
    }

    const payments = await Payment.find(filter)
      .populate('restaurantId', 'name')
      .sort({ receivedDate: -1 })
      .lean();

    const total = payments.reduce((sum, p) => sum + p.amount, 0);
    res.json({ payments, total });
  } catch (err) { next(err); }
}

export async function deletePayment(req, res, next) {
  try {
    const payment = await Payment.findById(req.params.paymentId);
    if (!payment) return res.status(404).json({ error: 'Payment not found' });

    await Payment.deleteOne({ _id: payment._id });

    await req.audit('payment.delete', 'financial', 'restaurant', payment.restaurantId, '', {
      after: { paymentId: payment._id, amount: payment.amount },
    });

    res.json({ ok: true });
  } catch (err) { next(err); }
}

export async function getRevenue(req, res, next) {
  try {
    // MRR: sum of customMonthlyPrice for active non-test restaurants
    const restaurants = await Restaurant.find({
      'plan.isActive': true,
      isTestStore: { $ne: true },
    }).select('plan segment').lean();

    let mrr = 0;
    let trialPotentialMrr = 0;
    const bySegment = {};
    const byTier = {};

    for (const r of restaurants) {
      const tier = r.plan?.tier || 'starter';
      const price = r.plan?.customMonthlyPrice || 0;
      const monthly = r.plan?.billingInterval === 'yearly' ? Math.round(price / 12) : price;
      const isTrial = r.plan?.trialEndsAt && new Date(r.plan.trialEndsAt) > new Date();

      if (isTrial) {
        trialPotentialMrr += monthly;
        continue;
      }
      mrr += monthly;
      const seg = r.segment || 'other';
      bySegment[seg] = (bySegment[seg] || 0) + monthly;
      byTier[tier] = (byTier[tier] || 0) + monthly;
    }

    // MRR snapshots for trend chart
    const { default: MrrSnapshot } = await import('../models/MrrSnapshot.js');
    const snapshots = await MrrSnapshot.find().sort({ month: -1 }).limit(6).lean();

    // Overdue restaurants
    const overdue = await Restaurant.find({
      paymentStatus: { $in: ['overdue', 'grace'] },
      isTestStore: { $ne: true },
    }).select('name segment plan.tier plan.currentPeriodEndsAt paymentStatus').lean();

    res.json({
      mrr,
      trialPotentialMrr,
      bySegment,
      byTier,
      snapshots: snapshots.reverse(),
      overdue,
      restaurantCount: restaurants.length,
    });
  } catch (err) { next(err); }
}
```

- [ ] **Step 2: Commit**

```bash
git add server/src/controllers/payment.controller.js
git commit -m "feat: payment controller — record, list, delete, revenue analytics"
```

---

### Task 3: Overdue Detection & MRR Snapshot Crons

**Files:**
- Create: `server/src/services/overdueCron.service.js`
- Modify: `server/src/services/cron.service.js`
- Modify: `server/server.js`

- [ ] **Step 1: Create the overdue cron service**

```js
// server/src/services/overdueCron.service.js
import Restaurant from '../models/Restaurant.js';
import MrrSnapshot from '../models/MrrSnapshot.js';

/**
 * Daily: check each active restaurant's payment period.
 * If currentPeriodEndsAt < today and no recent payment → mark overdue.
 * After 15 days of overdue → mark grace.
 */
export async function runOverdueCron() {
  const now = new Date();
  const restaurants = await Restaurant.find({
    'plan.isActive': true,
    isTestStore: { $ne: true },
  }).select('_id plan paymentStatus').lean();

  let overdueCount = 0;
  let graceCount = 0;

  for (const r of restaurants) {
    const periodEnd = r.plan?.currentPeriodEndsAt;
    if (!periodEnd) continue;
    if (new Date(periodEnd) >= now) {
      // Period still valid — ensure status is current
      if (r.paymentStatus !== 'current') {
        await Restaurant.updateOne({ _id: r._id }, { $set: { paymentStatus: 'current' } });
      }
      continue;
    }

    // Period expired
    const daysPastDue = Math.floor((now - new Date(periodEnd)) / (24 * 60 * 60 * 1000));

    if (daysPastDue >= 15 && r.paymentStatus !== 'grace') {
      await Restaurant.updateOne({ _id: r._id }, { $set: { paymentStatus: 'grace' } });
      graceCount++;
    } else if (daysPastDue < 15 && r.paymentStatus !== 'overdue') {
      await Restaurant.updateOne({ _id: r._id }, { $set: { paymentStatus: 'overdue' } });
      overdueCount++;
    }
  }

  if (overdueCount > 0 || graceCount > 0) {
    console.log(`[overdue-cron] Marked ${overdueCount} overdue, ${graceCount} grace`);
  }
}

/**
 * Monthly (1st): snapshot current MRR for trend chart.
 */
export async function runMrrSnapshotCron() {
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  // Skip if already taken this month
  const existing = await MrrSnapshot.findOne({ month });
  if (existing) return;

  const restaurants = await Restaurant.find({
    'plan.isActive': true,
    isTestStore: { $ne: true },
  }).select('plan segment').lean();

  let mrr = 0;
  const bySegment = {};
  const byTier = {};
  let count = 0;

  for (const r of restaurants) {
    const isTrial = r.plan?.trialEndsAt && new Date(r.plan.trialEndsAt) > now;
    if (isTrial) continue;

    const price = r.plan?.customMonthlyPrice || 0;
    const monthly = r.plan?.billingInterval === 'yearly' ? Math.round(price / 12) : price;
    mrr += monthly;
    count++;

    const seg = r.segment || 'other';
    bySegment[seg] = (bySegment[seg] || 0) + monthly;
    const tier = r.plan?.tier || 'starter';
    byTier[tier] = (byTier[tier] || 0) + monthly;
  }

  await MrrSnapshot.create({ month, mrr, restaurantCount: count, bySegment, byTier });
  console.log(`[mrr-snapshot] Saved ${month}: ₹${mrr} from ${count} restaurants`);
}
```

- [ ] **Step 2: Add cron starters to `cron.service.js`**

Add these two exports at the bottom of `server/src/services/cron.service.js`:

```js
import { runOverdueCron, runMrrSnapshotCron } from './overdueCron.service.js';

export function startOverdueCron() {
  // Daily at 3 AM IST (21:30 UTC)
  cron.schedule('30 21 * * *', async () => {
    try {
      await runOverdueCron();
    } catch (err) {
      console.error('[cron] Overdue detection error:', err);
    }
  });
  console.log('[cron] Overdue detection cron started (daily 3 AM IST)');
}

export function startMrrSnapshotCron() {
  // 1st of each month at 1 AM IST (19:30 UTC on last day of prev month)
  cron.schedule('30 19 1 * *', async () => {
    try {
      await runMrrSnapshotCron();
    } catch (err) {
      console.error('[cron] MRR snapshot error:', err);
    }
  });
  console.log('[cron] MRR snapshot cron started (1st of month, 1 AM IST)');
}
```

- [ ] **Step 3: Wire crons in `server.js`**

In `server/server.js`, add `startOverdueCron, startMrrSnapshotCron` to the import from `cron.service.js` and call both inside the `if (runCrons)` block, after `startAlertCron();`:

```js
startOverdueCron();
startMrrSnapshotCron();
```

- [ ] **Step 4: Verify server starts**

Run: `cd server && timeout 5 node server.js 2>&1 || true`
Expected: Console output includes `[cron] Overdue detection cron started` and `[cron] MRR snapshot cron started`

- [ ] **Step 5: Commit**

```bash
git add server/src/services/overdueCron.service.js server/src/services/cron.service.js server/server.js
git commit -m "feat: overdue detection and MRR snapshot crons"
```

---

### Task 4: Payment Routes

**Files:**
- Modify: `server/src/routes/superadmin.routes.js`

- [ ] **Step 1: Add payment + revenue routes**

In `server/src/routes/superadmin.routes.js`, add the import and routes:

```js
// Add to imports at top
import * as paymentController from '../controllers/payment.controller.js';

// Add before the admins routes, after alert routes
router.get('/payments', requireAnyAdmin, paymentController.listPayments);
router.post('/payments', requireRootAdmin, paymentController.recordPayment);
router.delete('/payments/:paymentId', requireRootAdmin, paymentController.deletePayment);
router.get('/revenue', requireRootAdmin, paymentController.getRevenue);
```

- [ ] **Step 2: Verify server starts**

Run: `cd server && timeout 5 node server.js 2>&1 || true`
Expected: No import errors

- [ ] **Step 3: Commit**

```bash
git add server/src/routes/superadmin.routes.js
git commit -m "feat: superadmin payment and revenue routes"
```

---

### Task 5: PaymentsPage (Superadmin Client)

**Files:**
- Create: `client/src/pages/superadmin/PaymentsPage.jsx`

- [ ] **Step 1: Create the PaymentsPage component**

```jsx
// client/src/pages/superadmin/PaymentsPage.jsx
import { useState, useEffect, useCallback } from 'react';
import api from '../../api/axiosInstance.js';

const METHOD_LABELS = {
  bank_transfer: 'Bank Transfer',
  upi: 'UPI',
  cash: 'Cash',
  cheque: 'Cheque',
  other: 'Other',
};

function elapsed(d) {
  if (!d) return '';
  return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function RecordPaymentForm({ restaurants, onSubmit, onCancel, saving }) {
  const [form, setForm] = useState({
    restaurantId: '', amount: '', method: 'upi', reference: '',
    periodStart: '', periodEnd: '', receivedDate: new Date().toISOString().slice(0, 10), notes: '',
  });
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onCancel}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      <div className="relative w-full max-w-lg rounded-3xl bg-white/95 p-6 shadow-2xl backdrop-blur-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-lg font-semibold text-gray-900">Record Payment</h2>
        <div className="space-y-3">
          <select value={form.restaurantId} onChange={(e) => set('restaurantId', e.target.value)}
            className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10">
            <option value="">Select restaurant…</option>
            {restaurants.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <input type="number" placeholder="Amount (₹)" value={form.amount} onChange={(e) => set('amount', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            <select value={form.method} onChange={(e) => set('method', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10">
              {Object.entries(METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <input type="text" placeholder="Reference (UTR, cheque no.)" value={form.reference} onChange={(e) => set('reference', e.target.value)}
            className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-gray-400">Period Start</label>
              <input type="date" value={form.periodStart} onChange={(e) => set('periodStart', e.target.value)}
                className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-gray-400">Period End</label>
              <input type="date" value={form.periodEnd} onChange={(e) => set('periodEnd', e.target.value)}
                className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-gray-400">Received Date</label>
            <input type="date" value={form.receivedDate} onChange={(e) => set('receivedDate', e.target.value)}
              className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
          </div>
          <input type="text" placeholder="Notes (optional)" value={form.notes} onChange={(e) => set('notes', e.target.value)}
            className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-full bg-black/[0.04] px-5 py-2 text-[13px] font-medium text-gray-600 transition hover:bg-black/[0.06]">Cancel</button>
          <button onClick={() => onSubmit(form)} disabled={saving || !form.restaurantId || !form.amount || !form.periodStart || !form.periodEnd}
            className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800 disabled:opacity-50">
            {saving ? 'Saving…' : 'Record Payment'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PaymentsPage() {
  const [data, setData] = useState({ payments: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [restaurants, setRestaurants] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [filters, setFilters] = useState({ method: '', startDate: '', endDate: '' });

  const fetchPayments = useCallback(() => {
    const params = {};
    if (filters.method) params.method = filters.method;
    if (filters.startDate) params.startDate = filters.startDate;
    if (filters.endDate) params.endDate = filters.endDate;
    api.get('/superadmin/payments', { params })
      .then(({ data: d }) => setData(d))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [filters]);

  useEffect(() => { fetchPayments(); }, [fetchPayments]);
  useEffect(() => {
    api.get('/superadmin/restaurants').then(({ data: r }) => setRestaurants(r)).catch(() => {});
  }, []);

  const handleRecord = async (form) => {
    setSaving(true);
    try {
      await api.post('/superadmin/payments', {
        ...form,
        amount: Number(form.amount),
      });
      setShowForm(false);
      fetchPayments();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  const handleDelete = async (id) => {
    if (!confirm('Delete this payment record?')) return;
    try {
      await api.delete(`/superadmin/payments/${id}`);
      fetchPayments();
    } catch { /* ignore */ }
  };

  return (
    <div className="min-h-screen space-y-6 px-8 py-8 lg:px-12 lg:py-10">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Payments</h1>
          <p className="mt-1 text-[15px] text-gray-400">
            {loading ? 'Loading…' : `${data.payments.length} record${data.payments.length !== 1 ? 's' : ''} · ₹${data.total.toLocaleString('en-IN')} total`}
          </p>
        </div>
        <button onClick={() => setShowForm(true)}
          className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800">
          Record Payment
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <select value={filters.method} onChange={(e) => setFilters((p) => ({ ...p, method: e.target.value }))}
          className={`h-8 cursor-pointer appearance-none rounded-full px-3 pr-7 text-[13px] font-medium transition focus:outline-none ${
            filters.method ? 'bg-primary-500/10 text-primary-600' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
          }`}
          style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 10px center' }}>
          <option value="">Method</option>
          {Object.entries(METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input type="date" value={filters.startDate} onChange={(e) => setFilters((p) => ({ ...p, startDate: e.target.value }))}
          className="h-8 rounded-full bg-black/[0.04] px-3 text-[13px] text-gray-500 focus:outline-none" />
        <input type="date" value={filters.endDate} onChange={(e) => setFilters((p) => ({ ...p, endDate: e.target.value }))}
          className="h-8 rounded-full bg-black/[0.04] px-3 text-[13px] text-gray-500 focus:outline-none" />
        {(filters.method || filters.startDate || filters.endDate) && (
          <button onClick={() => setFilters({ method: '', startDate: '', endDate: '' })}
            className="flex h-8 items-center gap-1 rounded-full px-3 text-[13px] text-gray-400 transition hover:bg-black/[0.04] hover:text-gray-600">
            <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
            Clear
          </button>
        )}
      </div>

      {/* Table */}
      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
        </div>
      ) : data.payments.length === 0 ? (
        <div className="flex h-52 flex-col items-center justify-center rounded-3xl bg-black/[0.02]">
          <p className="text-[15px] font-medium text-gray-400">No payments recorded</p>
          <p className="mt-1 text-[13px] text-gray-300">Click "Record Payment" to add one</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-3xl bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-black/[0.02]">
                  {['Restaurant', 'Amount', 'Method', 'Reference', 'Period', 'Received', 'Recorded By', 'Invoice', ''].map((h) => (
                    <th key={h} className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.payments.map((p) => (
                  <tr key={p._id} className="transition-colors hover:bg-black/[0.015]">
                    <td className="px-4 py-3 text-sm font-medium text-gray-900">{p.restaurantId?.name || '—'}</td>
                    <td className="px-4 py-3 text-sm font-semibold text-gray-900">₹{p.amount.toLocaleString('en-IN')}</td>
                    <td className="px-4 py-3"><span className="rounded-full bg-black/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-gray-600">{METHOD_LABELS[p.method] || p.method}</span></td>
                    <td className="px-4 py-3 text-[13px] text-gray-500">{p.reference || '—'}</td>
                    <td className="px-4 py-3 text-[12px] text-gray-500">{elapsed(p.periodStart)} — {elapsed(p.periodEnd)}</td>
                    <td className="px-4 py-3 text-[12px] text-gray-500">{elapsed(p.receivedDate)}</td>
                    <td className="px-4 py-3 text-[13px] text-gray-500">{p.recordedByName}</td>
                    <td className="px-4 py-3">
                      {p.invoiceUrl ? (
                        <a href={p.invoiceUrl} target="_blank" rel="noopener noreferrer" className="text-[12px] font-medium text-blue-600 hover:underline">{p.invoiceNumber || 'View'}</a>
                      ) : <span className="text-[12px] text-gray-300">—</span>}
                    </td>
                    <td className="px-4 py-3">
                      <button onClick={() => handleDelete(p._id)}
                        className="rounded-full bg-black/[0.04] px-3 py-1 text-[11px] font-medium text-gray-400 transition hover:bg-red-500/10 hover:text-red-600">
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showForm && (
        <RecordPaymentForm
          restaurants={restaurants}
          onSubmit={handleRecord}
          onCancel={() => setShowForm(false)}
          saving={saving}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/superadmin/PaymentsPage.jsx
git commit -m "feat: PaymentsPage with record form, filters, and table view"
```

---

### Task 6: RevenuePage (Superadmin Client — Root Only)

**Files:**
- Create: `client/src/pages/superadmin/RevenuePage.jsx`

- [ ] **Step 1: Create the RevenuePage component**

```jsx
// client/src/pages/superadmin/RevenuePage.jsx
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/axiosInstance.js';

const SEGMENT_LABELS = {
  cafe: 'Café', qsr: 'QSR', cloud_kitchen: 'Cloud Kitchen', restro: 'Restaurant',
  restro_hotel: 'Restro + Hotel', bar_restro: 'Bar + Restro', bar_restro_hotel: 'Bar + Hotel', other: 'Other',
};

function MetricCard({ label, value, sub }) {
  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm">
      <p className="text-[12px] font-medium uppercase tracking-wider text-gray-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-gray-900">{value}</p>
      {sub && <p className="mt-0.5 text-[13px] text-gray-400">{sub}</p>}
    </div>
  );
}

function BarSegment({ label, value, max, color }) {
  const pct = max > 0 ? (value / max) * 100 : 0;
  return (
    <div className="flex items-center gap-3">
      <span className="w-28 text-right text-[13px] text-gray-500 truncate">{label}</span>
      <div className="flex-1 h-6 rounded-full bg-black/[0.04] overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.max(pct, 2)}%` }} />
      </div>
      <span className="w-20 text-[13px] font-medium text-gray-700">₹{value.toLocaleString('en-IN')}</span>
    </div>
  );
}

export default function RevenuePage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    api.get('/superadmin/revenue')
      .then(({ data: d }) => setData(d))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex h-52 flex-col items-center justify-center rounded-3xl bg-black/[0.02] m-8">
        <p className="text-[15px] font-medium text-gray-400">Failed to load revenue data</p>
      </div>
    );
  }

  const segmentMax = Math.max(...Object.values(data.bySegment || {}), 1);
  const tierMax = Math.max(...Object.values(data.byTier || {}), 1);
  const TIER_COLORS = { starter: 'bg-gray-400', growth: 'bg-blue-500', pro: 'bg-violet-500', enterprise: 'bg-amber-500', custom: 'bg-emerald-500' };
  const SEG_COLORS = ['bg-orange-500', 'bg-blue-500', 'bg-emerald-500', 'bg-violet-500', 'bg-amber-500', 'bg-red-500', 'bg-cyan-500', 'bg-gray-400'];

  return (
    <div className="min-h-screen space-y-6 px-8 py-8 lg:px-12 lg:py-10">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Revenue</h1>
        <p className="mt-1 text-[15px] text-gray-400">{data.restaurantCount} active restaurant{data.restaurantCount !== 1 ? 's' : ''}</p>
      </div>

      {/* Metric cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <MetricCard label="MRR" value={`₹${data.mrr.toLocaleString('en-IN')}`} />
        <MetricCard label="Trial Potential" value={`₹${data.trialPotentialMrr.toLocaleString('en-IN')}`} sub="if all trials convert" />
        <MetricCard label="Overdue" value={data.overdue.length} sub={data.overdue.length > 0 ? 'need attention' : 'all clear'} />
        <MetricCard label="Restaurants" value={data.restaurantCount} />
      </div>

      {/* MRR Trend */}
      {data.snapshots.length > 0 && (
        <div className="rounded-2xl bg-white p-5 shadow-sm">
          <p className="mb-4 text-[12px] font-medium uppercase tracking-wider text-gray-400">MRR Trend</p>
          <div className="flex items-end gap-3 h-40">
            {data.snapshots.map((s) => {
              const maxMrr = Math.max(...data.snapshots.map((x) => x.mrr), 1);
              const pct = (s.mrr / maxMrr) * 100;
              return (
                <div key={s.month} className="flex flex-1 flex-col items-center gap-1">
                  <span className="text-[11px] font-medium text-gray-500">₹{Math.round(s.mrr / 1000)}k</span>
                  <div className="w-full rounded-t-lg bg-gray-900" style={{ height: `${Math.max(pct, 4)}%` }} />
                  <span className="text-[10px] text-gray-400">{s.month.slice(5)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* By Segment */}
        <div className="rounded-2xl bg-white p-5 shadow-sm">
          <p className="mb-4 text-[12px] font-medium uppercase tracking-wider text-gray-400">Revenue by Segment</p>
          <div className="space-y-2">
            {Object.entries(data.bySegment || {}).map(([seg, val], i) => (
              <BarSegment key={seg} label={SEGMENT_LABELS[seg] || seg} value={val} max={segmentMax} color={SEG_COLORS[i % SEG_COLORS.length]} />
            ))}
            {Object.keys(data.bySegment || {}).length === 0 && (
              <p className="text-[13px] text-gray-300">No data</p>
            )}
          </div>
        </div>

        {/* By Tier */}
        <div className="rounded-2xl bg-white p-5 shadow-sm">
          <p className="mb-4 text-[12px] font-medium uppercase tracking-wider text-gray-400">Revenue by Plan Tier</p>
          <div className="space-y-2">
            {Object.entries(data.byTier || {}).map(([tier, val]) => (
              <BarSegment key={tier} label={tier.charAt(0).toUpperCase() + tier.slice(1)} value={val} max={tierMax} color={TIER_COLORS[tier] || 'bg-gray-400'} />
            ))}
            {Object.keys(data.byTier || {}).length === 0 && (
              <p className="text-[13px] text-gray-300">No data</p>
            )}
          </div>
        </div>
      </div>

      {/* Overdue List */}
      {data.overdue.length > 0 && (
        <div className="rounded-2xl bg-white p-5 shadow-sm">
          <p className="mb-4 text-[12px] font-medium uppercase tracking-wider text-red-500">Overdue Restaurants ({data.overdue.length})</p>
          <div className="space-y-2">
            {data.overdue.map((r) => (
              <div key={r._id} className="flex items-center justify-between rounded-xl bg-red-500/5 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-gray-900">{r.name}</p>
                  <p className="text-[12px] text-gray-400">{r.segment} · {r.plan?.tier} · Period ended {new Date(r.plan?.currentPeriodEndsAt).toLocaleDateString('en-IN')}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    r.paymentStatus === 'grace' ? 'bg-red-500/10 text-red-600' : 'bg-amber-500/10 text-amber-600'
                  }`}>{r.paymentStatus}</span>
                  <button onClick={() => navigate(`/superadmin/restaurants/${r._id}`)}
                    className="rounded-full bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-600 transition hover:bg-black/[0.06]">
                    View
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/superadmin/RevenuePage.jsx
git commit -m "feat: RevenuePage with MRR metrics, trend, segment/tier breakdown, overdue list"
```

---

### Task 7: Wire Pages into Router & Layout

**Files:**
- Modify: `client/src/App.jsx`
- Modify: `client/src/layouts/SuperadminLayout.jsx`

- [ ] **Step 1: Add imports and routes to `App.jsx`**

Add these imports at the top of `client/src/App.jsx` (after the existing superadmin imports):

```js
import PaymentsPage from './pages/superadmin/PaymentsPage.jsx';
import RevenuePage from './pages/superadmin/RevenuePage.jsx';
```

Add these routes inside the `<Route path="/superadmin" element={<SuperadminLayout />}>` block, after the `alerts` route:

```jsx
<Route path="payments" element={<PaymentsPage />} />
<Route path="revenue" element={<RevenuePage />} />
```

- [ ] **Step 2: Update `SuperadminLayout.jsx` nav links**

In `client/src/layouts/SuperadminLayout.jsx`, add the Payments and Revenue links to the `links` array. The full array should become:

```js
const links = [
  { to: '/superadmin', label: 'Dashboard' },
  { to: '/superadmin/restaurants', label: 'Restaurants' },
  { to: '/superadmin/support', label: 'Support' },
  { to: '/superadmin/alerts', label: 'Alerts' },
  { to: '/superadmin/payments', label: 'Payments' },
  { to: '/superadmin/leads', label: 'Leads' },
  { to: '/superadmin/restaurants/new', label: 'Create restaurant' },
];

if (user?.role === 'root') {
  links.push({ to: '/superadmin/revenue', label: 'Revenue' });
  links.push({ to: '/superadmin/admins', label: 'Admins' });
}
```

Note: Revenue and Admins are root-only. Payments visible to all admins.

- [ ] **Step 3: Verify client builds**

Run: `cd client && npx vite build 2>&1 | tail -5`
Expected: `✓ built in` with no compilation errors

- [ ] **Step 4: Commit**

```bash
git add client/src/App.jsx client/src/layouts/SuperadminLayout.jsx
git commit -m "feat: wire PaymentsPage and RevenuePage into superadmin router + nav"
```
