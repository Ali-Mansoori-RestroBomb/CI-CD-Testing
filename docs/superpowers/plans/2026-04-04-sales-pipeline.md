# Sales Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transform the basic leads list into a full sales pipeline with Kanban board, lead detail drawer, follow-up system, and conversion analytics.

**Architecture:** Enhance the existing `Lead` model with pipeline stages, follow-ups, notes list, lost tracking, and assignment. Replace the old `listLeads`/`updateLead` controller functions with a new `lead.controller.js` for pipeline operations. New `PipelinePage.jsx` with Kanban view (7 columns), detail drawer, follow-up widget, and funnel metrics. Existing `LeadsPage.jsx` replaced entirely.

**Tech Stack:** MongoDB/Mongoose, Express, React, Tailwind CSS

---

## File Structure

| File | Responsibility |
|------|---------------|
| `server/src/models/Lead.js` | Enhanced Lead schema (pipeline stages, follow-ups, notesList, lost tracking) |
| `server/src/controllers/lead.controller.js` | Full pipeline CRUD: list, create, update stage, notes, follow-ups, convert, lost |
| `server/src/routes/superadmin.routes.js` | Replace old lead routes with new lead controller (modify) |
| `client/src/pages/superadmin/PipelinePage.jsx` | Kanban pipeline board with filters + funnel metrics |
| `client/src/pages/superadmin/LeadDetailDrawer.jsx` | Side drawer with contact info, notes, follow-ups, conversion |
| `client/src/pages/superadmin/LeadsPage.jsx` | Replaced — redirect to PipelinePage (modify) |
| `client/src/layouts/SuperadminLayout.jsx` | Rename "Leads" to "Pipeline" (modify) |
| `client/src/App.jsx` | Add pipeline route, keep leads as redirect (modify) |

---

### Task 1: Enhance Lead Model

**Files:**
- Modify: `server/src/models/Lead.js`

- [ ] **Step 1: Replace the Lead model with the enhanced schema**

Replace the entire contents of `server/src/models/Lead.js` with:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const NoteSchema = new Schema({
  body: { type: String, required: true },
  addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  addedByName: { type: String },
  timestamp: { type: Date, default: Date.now },
}, { _id: true });

const FollowUpSchema = new Schema({
  scheduledAt: { type: Date, required: true },
  type: { type: String, enum: ['call', 'email', 'whatsapp', 'demo'], required: true },
  completed: { type: Boolean, default: false },
  completedAt: { type: Date },
  outcome: { type: String },
  addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  addedByName: { type: String },
}, { _id: true });

const LeadSchema = new Schema(
  {
    name: { type: String },
    restaurantName: { type: String },
    city: { type: String },
    phone: { type: String },
    email: { type: String },
    tableCount: { type: Number },
    segment: {
      type: String,
      enum: ['cafe', 'qsr', 'cloud_kitchen', 'restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel', 'other'],
    },
    estimatedMonthlyRevenue: { type: Number },
    source: {
      type: String,
      enum: ['website', 'manual', 'referral', 'event', 'social', 'other'],
      default: 'website',
    },
    referredBy: { type: Schema.Types.ObjectId, ref: 'Restaurant' },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'Admin' },
    assignedToName: { type: String },
    pipelineStatus: {
      type: String,
      enum: ['new', 'contacted', 'demo_scheduled', 'demo_done', 'negotiating', 'converted', 'lost'],
      default: 'new',
    },
    // Deprecated — kept for backward compat with old data
    status: { type: String },
    notes: { type: String },

    notesList: [NoteSchema],
    followUps: [FollowUpSchema],
    convertedToRestaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant' },
    convertedAt: { type: Date },
    lostAt: { type: Date },
    lostReason: {
      type: String,
      enum: ['too_expensive', 'not_ready', 'chose_competitor', 'no_response', 'not_a_fit', 'other'],
    },
    lostComment: { type: String },
    stageEnteredAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

LeadSchema.index({ pipelineStatus: 1, assignedTo: 1 });
LeadSchema.index({ createdAt: -1 });

export default mongoose.model('Lead', LeadSchema);
```

- [ ] **Step 2: Verify model loads**

Run: `cd server && node -e "import('./src/models/Lead.js').then(() => console.log('OK')).catch(e => console.error(e))"`
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add server/src/models/Lead.js
git commit -m "feat: enhance Lead model with pipeline stages, follow-ups, notes, lost tracking"
```

---

### Task 2: Lead Controller

**Files:**
- Create: `server/src/controllers/lead.controller.js`

- [ ] **Step 1: Create the lead pipeline controller**

```js
// server/src/controllers/lead.controller.js
import Lead from '../models/Lead.js';

export async function listLeads(req, res, next) {
  try {
    const { pipelineStatus, assignedTo, segment, source } = req.query;
    const filter = {};
    if (pipelineStatus) filter.pipelineStatus = pipelineStatus;
    if (assignedTo) filter.assignedTo = assignedTo;
    if (segment) filter.segment = segment;
    if (source) filter.source = source;
    // Migrate: if pipelineStatus not set, fall back to old status field
    const leads = await Lead.find(filter).sort({ stageEnteredAt: -1, createdAt: -1 }).lean();

    // Enrich with computed fields
    const now = Date.now();
    const enriched = leads.map((l) => ({
      ...l,
      // For old leads without pipelineStatus, infer from status
      pipelineStatus: l.pipelineStatus || l.status || 'new',
      daysInStage: l.stageEnteredAt ? Math.floor((now - new Date(l.stageEnteredAt).getTime()) / 86400000) : null,
      nextFollowUp: (l.followUps || []).filter((f) => !f.completed).sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt))[0] || null,
    }));

    res.json(enriched);
  } catch (err) { next(err); }
}

export async function createLead(req, res, next) {
  try {
    const { name, restaurantName, email, phone, city, tableCount, segment, estimatedMonthlyRevenue, source } = req.body;
    if (!name && !restaurantName) return res.status(400).json({ error: 'Name or restaurant name required' });

    const lead = await Lead.create({
      name, restaurantName, email, phone, city, tableCount, segment, estimatedMonthlyRevenue,
      source: source || 'manual',
      pipelineStatus: 'new',
      stageEnteredAt: new Date(),
    });

    await req.audit('lead.create', 'sales', 'lead', lead._id, restaurantName || name, {});
    res.status(201).json(lead);
  } catch (err) { next(err); }
}

export async function updateStage(req, res, next) {
  try {
    const { id } = req.params;
    const { pipelineStatus, lostReason, lostComment } = req.body;
    if (!pipelineStatus) return res.status(400).json({ error: 'pipelineStatus required' });

    const lead = await Lead.findById(id);
    if (!lead) return res.status(404).json({ error: 'Lead not found' });

    const oldStatus = lead.pipelineStatus || lead.status || 'new';
    lead.pipelineStatus = pipelineStatus;
    lead.stageEnteredAt = new Date();

    if (pipelineStatus === 'converted') {
      lead.convertedAt = new Date();
    } else if (pipelineStatus === 'lost') {
      lead.lostAt = new Date();
      if (lostReason) lead.lostReason = lostReason;
      if (lostComment) lead.lostComment = String(lostComment).slice(0, 500);
    }

    await lead.save();

    await req.audit('lead.stage_change', 'sales', 'lead', lead._id, lead.restaurantName || lead.name, {
      before: { pipelineStatus: oldStatus },
      after: { pipelineStatus },
    });

    res.json(lead);
  } catch (err) { next(err); }
}

export async function updateLead(req, res, next) {
  try {
    const { id } = req.params;
    const allowed = ['name', 'restaurantName', 'email', 'phone', 'city', 'tableCount', 'segment', 'estimatedMonthlyRevenue', 'source', 'assignedTo', 'assignedToName', 'convertedToRestaurantId'];
    const update = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) update[key] = req.body[key];
    }
    const lead = await Lead.findByIdAndUpdate(id, { $set: update }, { new: true }).lean();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    res.json(lead);
  } catch (err) { next(err); }
}

export async function addNote(req, res, next) {
  try {
    const { id } = req.params;
    const { body } = req.body;
    if (!body?.trim()) return res.status(400).json({ error: 'Note body required' });

    const lead = await Lead.findByIdAndUpdate(id, {
      $push: { notesList: {
        body: String(body).trim().slice(0, 2000),
        addedBy: req.user.id,
        addedByName: req.user.displayName || req.user.email || 'Admin',
      }},
    }, { new: true }).lean();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    res.json(lead);
  } catch (err) { next(err); }
}

export async function addFollowUp(req, res, next) {
  try {
    const { id } = req.params;
    const { scheduledAt, type } = req.body;
    if (!scheduledAt || !type) return res.status(400).json({ error: 'scheduledAt and type required' });

    const lead = await Lead.findByIdAndUpdate(id, {
      $push: { followUps: {
        scheduledAt,
        type,
        addedBy: req.user.id,
        addedByName: req.user.displayName || req.user.email || 'Admin',
      }},
    }, { new: true }).lean();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    res.json(lead);
  } catch (err) { next(err); }
}

export async function completeFollowUp(req, res, next) {
  try {
    const { id, followUpId } = req.params;
    const { outcome } = req.body;

    const lead = await Lead.findOneAndUpdate(
      { _id: id, 'followUps._id': followUpId },
      { $set: {
        'followUps.$.completed': true,
        'followUps.$.completedAt': new Date(),
        'followUps.$.outcome': outcome ? String(outcome).slice(0, 500) : '',
      }},
      { new: true }
    ).lean();
    if (!lead) return res.status(404).json({ error: 'Lead or follow-up not found' });
    res.json(lead);
  } catch (err) { next(err); }
}

export async function getLeadDetail(req, res, next) {
  try {
    const lead = await Lead.findById(req.params.id)
      .populate('convertedToRestaurantId', 'name')
      .lean();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    // Enrich
    lead.pipelineStatus = lead.pipelineStatus || lead.status || 'new';
    res.json(lead);
  } catch (err) { next(err); }
}

export async function getFunnelMetrics(req, res, next) {
  try {
    const leads = await Lead.find().select('pipelineStatus status createdAt convertedAt stageEnteredAt lostReason segment source').lean();

    const total = leads.length;
    const converted = leads.filter((l) => (l.pipelineStatus || l.status) === 'converted').length;
    const lost = leads.filter((l) => (l.pipelineStatus || l.status) === 'lost').length;
    const conversionRate = (converted + lost) > 0 ? Math.round((converted / (converted + lost)) * 100) : 0;

    // Avg days to convert
    const convertedLeads = leads.filter((l) => l.convertedAt && l.createdAt);
    const avgDaysToConvert = convertedLeads.length > 0
      ? Math.round(convertedLeads.reduce((sum, l) => sum + (new Date(l.convertedAt) - new Date(l.createdAt)) / 86400000, 0) / convertedLeads.length)
      : 0;

    // By source
    const bySource = {};
    for (const l of leads) {
      const src = l.source || 'other';
      bySource[src] = (bySource[src] || 0) + 1;
    }

    // Lost reasons
    const lostReasons = {};
    for (const l of leads.filter((l) => l.lostReason)) {
      lostReasons[l.lostReason] = (lostReasons[l.lostReason] || 0) + 1;
    }

    // Pipeline counts
    const pipelineCounts = {};
    for (const l of leads) {
      const stage = l.pipelineStatus || l.status || 'new';
      pipelineCounts[stage] = (pipelineCounts[stage] || 0) + 1;
    }

    res.json({ total, converted, lost, conversionRate, avgDaysToConvert, bySource, lostReasons, pipelineCounts });
  } catch (err) { next(err); }
}
```

- [ ] **Step 2: Commit**

```bash
git add server/src/controllers/lead.controller.js
git commit -m "feat: lead pipeline controller with CRUD, notes, follow-ups, funnel metrics"
```

---

### Task 3: Lead Pipeline Routes

**Files:**
- Modify: `server/src/routes/superadmin.routes.js`

- [ ] **Step 1: Replace old lead routes with new lead controller routes**

In `server/src/routes/superadmin.routes.js`:

1. Add the import at the top:
```js
import * as leadController from '../controllers/lead.controller.js';
```

2. Replace the two existing lead routes:
```js
router.get('/leads', requireAnyAdmin, superadminController.listLeads);
router.patch('/leads/:id', requireAnyAdmin, superadminController.updateLead);
```

With:
```js
router.get('/leads', requireRootOrSales, leadController.listLeads);
router.post('/leads', requireRootOrSales, leadController.createLead);
router.get('/leads/funnel', requireRootOrSales, leadController.getFunnelMetrics);
router.get('/leads/:id', requireRootOrSales, leadController.getLeadDetail);
router.patch('/leads/:id', requireRootOrSales, leadController.updateLead);
router.patch('/leads/:id/stage', requireRootOrSales, leadController.updateStage);
router.post('/leads/:id/notes', requireRootOrSales, leadController.addNote);
router.post('/leads/:id/follow-ups', requireRootOrSales, leadController.addFollowUp);
router.patch('/leads/:id/follow-ups/:followUpId/complete', requireRootOrSales, leadController.completeFollowUp);
```

Note: `requireRootOrSales` — support role has no access to sales pipeline per spec.

- [ ] **Step 2: Verify server starts**

Run: `cd server && timeout 5 node server.js 2>&1 || true`
Expected: No import errors

- [ ] **Step 3: Commit**

```bash
git add server/src/routes/superadmin.routes.js
git commit -m "feat: lead pipeline routes with notes, follow-ups, funnel metrics"
```

---

### Task 4: PipelinePage (Kanban Board)

**Files:**
- Create: `client/src/pages/superadmin/PipelinePage.jsx`

- [ ] **Step 1: Create the PipelinePage component**

```jsx
// client/src/pages/superadmin/PipelinePage.jsx
import { useState, useEffect, useCallback } from 'react';
import api from '../../api/axiosInstance.js';
import LeadDetailDrawer from './LeadDetailDrawer.jsx';

const STAGES = [
  { key: 'new', label: 'New', color: 'bg-gray-400' },
  { key: 'contacted', label: 'Contacted', color: 'bg-blue-500' },
  { key: 'demo_scheduled', label: 'Demo Scheduled', color: 'bg-violet-500' },
  { key: 'demo_done', label: 'Demo Done', color: 'bg-indigo-500' },
  { key: 'negotiating', label: 'Negotiating', color: 'bg-amber-500' },
  { key: 'converted', label: 'Converted', color: 'bg-emerald-500' },
  { key: 'lost', label: 'Lost', color: 'bg-red-500' },
];

const SEGMENT_LABELS = {
  cafe: 'Café', qsr: 'QSR', cloud_kitchen: 'Cloud', restro: 'Restro',
  restro_hotel: 'R+Hotel', bar_restro: 'Bar+R', bar_restro_hotel: 'B+R+H', other: 'Other',
};

const SEGMENT_COLORS = {
  cafe: 'bg-orange-500/10 text-orange-600',
  qsr: 'bg-blue-500/10 text-blue-600',
  cloud_kitchen: 'bg-violet-500/10 text-violet-600',
  restro: 'bg-emerald-500/10 text-emerald-600',
  other: 'bg-gray-100 text-gray-500',
};

const LOST_REASONS = [
  { value: 'too_expensive', label: 'Too Expensive' },
  { value: 'not_ready', label: 'Not Ready' },
  { value: 'chose_competitor', label: 'Chose Competitor' },
  { value: 'no_response', label: 'No Response' },
  { value: 'not_a_fit', label: 'Not a Fit' },
  { value: 'other', label: 'Other' },
];

function FunnelBar({ metrics }) {
  if (!metrics) return null;
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
      {[
        { label: 'Total Leads', value: metrics.total },
        { label: 'Conversion Rate', value: `${metrics.conversionRate}%` },
        { label: 'Avg Days to Convert', value: metrics.avgDaysToConvert || '—' },
        { label: 'Converted', value: metrics.converted },
        { label: 'Lost', value: metrics.lost },
      ].map((m) => (
        <div key={m.label} className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-[11px] font-medium uppercase tracking-wider text-gray-400">{m.label}</p>
          <p className="mt-1 text-xl font-semibold text-gray-900">{m.value}</p>
        </div>
      ))}
    </div>
  );
}

function LeadCard({ lead, onClick }) {
  const isOverdue = lead.nextFollowUp && !lead.nextFollowUp.completed && new Date(lead.nextFollowUp.scheduledAt) < new Date();
  return (
    <button onClick={() => onClick(lead)} className="w-full rounded-2xl bg-white p-4 text-left shadow-sm transition hover:shadow-md">
      <p className="truncate text-sm font-medium text-gray-900">{lead.restaurantName || lead.name}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {lead.segment && (
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${SEGMENT_COLORS[lead.segment] || SEGMENT_COLORS.other}`}>
            {SEGMENT_LABELS[lead.segment] || lead.segment}
          </span>
        )}
        {lead.city && <span className="text-[11px] text-gray-400">{lead.city}</span>}
      </div>
      <div className="mt-2 flex items-center justify-between text-[11px] text-gray-400">
        <span>{lead.daysInStage != null ? `${lead.daysInStage}d in stage` : ''}</span>
        {lead.nextFollowUp && (
          <span className={isOverdue ? 'font-medium text-red-500' : ''}>
            {lead.nextFollowUp.type} {isOverdue ? 'overdue' : new Date(lead.nextFollowUp.scheduledAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
          </span>
        )}
      </div>
      {lead.assignedToName && <p className="mt-1 text-[11px] text-gray-300">{lead.assignedToName}</p>}
    </button>
  );
}

function LostReasonModal({ onSubmit, onCancel }) {
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onCancel}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      <div className="relative w-full max-w-sm rounded-3xl bg-white/95 p-6 shadow-2xl backdrop-blur-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="mb-3 text-lg font-semibold text-gray-900">Mark as Lost</h3>
        <select value={reason} onChange={(e) => setReason(e.target.value)}
          className="mb-3 w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10">
          <option value="">Select reason…</option>
          {LOST_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
        <input type="text" placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500}
          className="mb-4 w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-full bg-black/[0.04] px-5 py-2 text-[13px] font-medium text-gray-600">Cancel</button>
          <button onClick={() => onSubmit(reason, comment)} disabled={!reason}
            className="rounded-full bg-red-500 px-5 py-2 text-[13px] font-medium text-white disabled:opacity-50">Mark Lost</button>
        </div>
      </div>
    </div>
  );
}

function CreateLeadModal({ onSubmit, onCancel, saving }) {
  const [form, setForm] = useState({ name: '', restaurantName: '', email: '', phone: '', city: '', tableCount: '', segment: '', source: 'manual' });
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onCancel}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      <div className="relative w-full max-w-lg rounded-3xl bg-white/95 p-6 shadow-2xl backdrop-blur-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-lg font-semibold text-gray-900">New Lead</h2>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <input type="text" placeholder="Contact name" value={form.name} onChange={(e) => set('name', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            <input type="text" placeholder="Restaurant name" value={form.restaurantName} onChange={(e) => set('restaurantName', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <input type="email" placeholder="Email" value={form.email} onChange={(e) => set('email', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            <input type="tel" placeholder="Phone" value={form.phone} onChange={(e) => set('phone', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <input type="text" placeholder="City" value={form.city} onChange={(e) => set('city', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            <input type="number" placeholder="Tables" value={form.tableCount} onChange={(e) => set('tableCount', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            <select value={form.segment} onChange={(e) => set('segment', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10">
              <option value="">Segment</option>
              {Object.entries(SEGMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <select value={form.source} onChange={(e) => set('source', e.target.value)}
            className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10">
            {['website', 'manual', 'referral', 'event', 'social', 'other'].map((s) => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
          </select>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-full bg-black/[0.04] px-5 py-2 text-[13px] font-medium text-gray-600">Cancel</button>
          <button onClick={() => onSubmit({ ...form, tableCount: form.tableCount ? Number(form.tableCount) : undefined })} disabled={saving || (!form.name && !form.restaurantName)}
            className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white disabled:opacity-50">{saving ? 'Saving…' : 'Create Lead'}</button>
        </div>
      </div>
    </div>
  );
}

export default function PipelinePage() {
  const [leads, setLeads] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedLead, setSelectedLead] = useState(null);
  const [lostTarget, setLostTarget] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [filters, setFilters] = useState({ segment: '', source: '' });

  const fetchLeads = useCallback(() => {
    const params = {};
    if (filters.segment) params.segment = filters.segment;
    if (filters.source) params.source = filters.source;
    Promise.all([
      api.get('/superadmin/leads', { params }),
      api.get('/superadmin/leads/funnel'),
    ]).then(([{ data: l }, { data: m }]) => {
      setLeads(l);
      setMetrics(m);
    }).catch(() => {}).finally(() => setLoading(false));
  }, [filters]);

  useEffect(() => { fetchLeads(); }, [fetchLeads]);

  const handleStageChange = async (leadId, newStage) => {
    if (newStage === 'lost') {
      setLostTarget(leadId);
      return;
    }
    try {
      await api.patch(`/superadmin/leads/${leadId}/stage`, { pipelineStatus: newStage });
      fetchLeads();
    } catch { /* ignore */ }
  };

  const handleLost = async (reason, comment) => {
    if (!lostTarget) return;
    try {
      await api.patch(`/superadmin/leads/${lostTarget}/stage`, { pipelineStatus: 'lost', lostReason: reason, lostComment: comment });
      setLostTarget(null);
      fetchLeads();
    } catch { /* ignore */ }
  };

  const handleCreate = async (form) => {
    setSaving(true);
    try {
      await api.post('/superadmin/leads', form);
      setShowCreate(false);
      fetchLeads();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  return (
    <div className="min-h-screen space-y-6 px-8 py-8 lg:px-12 lg:py-10">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Pipeline</h1>
          <p className="mt-1 text-[15px] text-gray-400">{loading ? 'Loading…' : `${leads.length} lead${leads.length !== 1 ? 's' : ''}`}</p>
        </div>
        <button onClick={() => setShowCreate(true)}
          className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800">
          Add Lead
        </button>
      </div>

      <FunnelBar metrics={metrics} />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { key: 'segment', label: 'Segment', options: Object.entries(SEGMENT_LABELS).map(([k, v]) => ({ value: k, label: v })) },
          { key: 'source', label: 'Source', options: ['website', 'manual', 'referral', 'event', 'social', 'other'].map((s) => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) })) },
        ].map((f) => (
          <select key={f.key} value={filters[f.key]} onChange={(e) => setFilters((p) => ({ ...p, [f.key]: e.target.value }))}
            className={`h-8 cursor-pointer appearance-none rounded-full px-3 pr-7 text-[13px] font-medium transition focus:outline-none ${
              filters[f.key] ? 'bg-primary-500/10 text-primary-600' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
            }`}
            style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 10px center' }}>
            <option value="">{f.label}</option>
            {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ))}
      </div>

      {/* Kanban Board */}
      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
        </div>
      ) : (
        <div className="grid grid-cols-7 gap-3 overflow-x-auto pb-4">
          {STAGES.map((stage) => {
            const stageLeads = leads.filter((l) => l.pipelineStatus === stage.key);
            return (
              <div key={stage.key} className="min-w-[180px]">
                <div className="mb-3 flex items-center gap-2">
                  <span className={`h-2 w-2 rounded-full ${stage.color}`} />
                  <p className="text-[12px] font-medium uppercase tracking-wider text-gray-400">{stage.label}</p>
                  <span className="rounded-full bg-black/[0.04] px-2 py-0.5 text-[11px] font-medium text-gray-400">{stageLeads.length}</span>
                </div>
                <div className="space-y-2">
                  {stageLeads.map((lead) => (
                    <div key={lead._id}>
                      <LeadCard lead={lead} onClick={setSelectedLead} />
                      {/* Quick stage buttons */}
                      {stage.key !== 'converted' && stage.key !== 'lost' && (
                        <div className="mt-1 flex gap-1">
                          {STAGES.filter((s) => s.key !== stage.key && s.key !== 'new').slice(0, 3).map((s) => (
                            <button key={s.key} onClick={() => handleStageChange(lead._id, s.key)}
                              className="flex-1 rounded-lg bg-black/[0.03] py-1 text-[9px] font-medium text-gray-400 transition hover:bg-black/[0.06] hover:text-gray-600 truncate">
                              {s.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  {stageLeads.length === 0 && (
                    <div className="rounded-2xl bg-black/[0.02] py-8 text-center text-xs text-gray-300">Empty</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectedLead && (
        <LeadDetailDrawer
          leadId={selectedLead._id}
          onClose={() => setSelectedLead(null)}
          onUpdated={() => { setSelectedLead(null); fetchLeads(); }}
        />
      )}
      {lostTarget && <LostReasonModal onSubmit={handleLost} onCancel={() => setLostTarget(null)} />}
      {showCreate && <CreateLeadModal onSubmit={handleCreate} onCancel={() => setShowCreate(false)} saving={saving} />}
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/superadmin/PipelinePage.jsx
git commit -m "feat: PipelinePage with Kanban board, funnel metrics, create/lost modals"
```

---

### Task 5: LeadDetailDrawer

**Files:**
- Create: `client/src/pages/superadmin/LeadDetailDrawer.jsx`

- [ ] **Step 1: Create the LeadDetailDrawer component**

```jsx
// client/src/pages/superadmin/LeadDetailDrawer.jsx
import { useState, useEffect } from 'react';
import api from '../../api/axiosInstance.js';

const FOLLOW_UP_TYPES = ['call', 'email', 'whatsapp', 'demo'];
const FOLLOW_UP_COLORS = { call: 'bg-blue-500/10 text-blue-600', email: 'bg-violet-500/10 text-violet-600', whatsapp: 'bg-emerald-500/10 text-emerald-600', demo: 'bg-amber-500/10 text-amber-600' };

const SEGMENT_LABELS = {
  cafe: 'Café', qsr: 'QSR', cloud_kitchen: 'Cloud Kitchen', restro: 'Restaurant',
  restro_hotel: 'Restro + Hotel', bar_restro: 'Bar + Restro', bar_restro_hotel: 'Bar + Hotel', other: 'Other',
};

const LOST_LABELS = {
  too_expensive: 'Too Expensive', not_ready: 'Not Ready', chose_competitor: 'Chose Competitor',
  no_response: 'No Response', not_a_fit: 'Not a Fit', other: 'Other',
};

function elapsed(d) {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60000))}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function LeadDetailDrawer({ leadId, onClose, onUpdated }) {
  const [lead, setLead] = useState(null);
  const [loading, setLoading] = useState(true);
  const [noteBody, setNoteBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [showFollowUp, setShowFollowUp] = useState(false);
  const [fuForm, setFuForm] = useState({ scheduledAt: '', type: 'call' });
  const [outcomeId, setOutcomeId] = useState(null);
  const [outcomeText, setOutcomeText] = useState('');

  const fetchLead = () => {
    api.get(`/superadmin/leads/${leadId}`)
      .then(({ data }) => setLead(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchLead(); }, [leadId]);

  const handleAddNote = async () => {
    if (!noteBody.trim()) return;
    setSaving(true);
    try {
      await api.post(`/superadmin/leads/${leadId}/notes`, { body: noteBody });
      setNoteBody('');
      fetchLead();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  const handleAddFollowUp = async () => {
    if (!fuForm.scheduledAt) return;
    setSaving(true);
    try {
      await api.post(`/superadmin/leads/${leadId}/follow-ups`, fuForm);
      setShowFollowUp(false);
      setFuForm({ scheduledAt: '', type: 'call' });
      fetchLead();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  const handleCompleteFollowUp = async (fuId) => {
    setSaving(true);
    try {
      await api.patch(`/superadmin/leads/${leadId}/follow-ups/${fuId}/complete`, { outcome: outcomeText });
      setOutcomeId(null);
      setOutcomeText('');
      fetchLead();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      <div className="relative h-full w-full max-w-xl overflow-y-auto bg-white/95 shadow-2xl backdrop-blur-xl" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between bg-white/80 px-6 py-5 backdrop-blur-xl">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-semibold text-gray-900">{lead?.restaurantName || lead?.name || 'Lead'}</h2>
            <p className="text-[13px] text-gray-400">{lead?.city} · {lead?.pipelineStatus?.replace(/_/g, ' ')}</p>
          </div>
          <button onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.04] text-gray-400 transition hover:bg-black/[0.08] hover:text-gray-600">
            <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
          </div>
        ) : !lead ? (
          <div className="p-6 text-center text-gray-400">Failed to load lead</div>
        ) : (
          <div className="space-y-5 px-6 pb-6">
            {/* Contact info */}
            <div className="rounded-2xl bg-black/[0.02] p-4">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Contact Info</p>
              <div className="grid grid-cols-2 gap-2 text-sm">
                {lead.name && <div><span className="text-gray-400">Name:</span> <span className="text-gray-700">{lead.name}</span></div>}
                {lead.restaurantName && <div><span className="text-gray-400">Restaurant:</span> <span className="text-gray-700">{lead.restaurantName}</span></div>}
                {lead.email && <div><span className="text-gray-400">Email:</span> <span className="text-gray-700">{lead.email}</span></div>}
                {lead.phone && <div><span className="text-gray-400">Phone:</span> <span className="text-gray-700">{lead.phone}</span></div>}
                {lead.city && <div><span className="text-gray-400">City:</span> <span className="text-gray-700">{lead.city}</span></div>}
                {lead.tableCount && <div><span className="text-gray-400">Tables:</span> <span className="text-gray-700">{lead.tableCount}</span></div>}
                {lead.segment && <div><span className="text-gray-400">Segment:</span> <span className="text-gray-700">{SEGMENT_LABELS[lead.segment] || lead.segment}</span></div>}
                {lead.source && <div><span className="text-gray-400">Source:</span> <span className="text-gray-700 capitalize">{lead.source}</span></div>}
              </div>
            </div>

            {/* Lost info */}
            {lead.pipelineStatus === 'lost' && lead.lostReason && (
              <div className="rounded-2xl bg-red-50 px-4 py-3">
                <p className="text-[13px] font-medium text-red-600">Lost: {LOST_LABELS[lead.lostReason] || lead.lostReason}</p>
                {lead.lostComment && <p className="mt-1 text-[13px] text-red-500">{lead.lostComment}</p>}
              </div>
            )}

            {/* Converted info */}
            {lead.pipelineStatus === 'converted' && lead.convertedToRestaurantId && (
              <div className="rounded-2xl bg-emerald-50 px-4 py-3">
                <p className="text-[13px] font-medium text-emerald-600">
                  Converted to: {lead.convertedToRestaurantId.name || 'Restaurant'}
                </p>
              </div>
            )}

            {/* Follow-ups */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[11px] font-medium uppercase tracking-wider text-gray-400">Follow-ups</p>
                <button onClick={() => setShowFollowUp(true)}
                  className="rounded-full bg-black/[0.04] px-3 py-1 text-[11px] font-medium text-gray-500 transition hover:bg-black/[0.06]">
                  + Schedule
                </button>
              </div>
              {(lead.followUps || []).length > 0 ? (
                <div className="space-y-2">
                  {[...lead.followUps].sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt)).map((fu) => {
                    const isOverdue = !fu.completed && new Date(fu.scheduledAt) < new Date();
                    return (
                      <div key={fu._id} className={`rounded-xl p-3 ${fu.completed ? 'bg-black/[0.02]' : isOverdue ? 'bg-red-50' : 'bg-blue-50'}`}>
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${FOLLOW_UP_COLORS[fu.type] || 'bg-gray-100 text-gray-500'}`}>{fu.type}</span>
                            <span className="text-[12px] text-gray-500">{new Date(fu.scheduledAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                            {isOverdue && <span className="text-[10px] font-medium text-red-500">OVERDUE</span>}
                            {fu.completed && <span className="text-[10px] font-medium text-emerald-600">DONE</span>}
                          </div>
                          {!fu.completed && (
                            outcomeId === fu._id ? (
                              <div className="flex gap-1">
                                <input type="text" placeholder="Outcome…" value={outcomeText} onChange={(e) => setOutcomeText(e.target.value)}
                                  className="w-32 rounded-lg bg-white px-2 py-1 text-[12px] text-gray-700 focus:outline-none focus:ring-1 focus:ring-gray-900/10" />
                                <button onClick={() => handleCompleteFollowUp(fu._id)} disabled={saving}
                                  className="rounded-lg bg-emerald-500 px-2 py-1 text-[11px] font-medium text-white">Done</button>
                              </div>
                            ) : (
                              <button onClick={() => setOutcomeId(fu._id)}
                                className="rounded-full bg-black/[0.04] px-3 py-1 text-[11px] font-medium text-gray-500 hover:bg-black/[0.06]">
                                Mark Done
                              </button>
                            )
                          )}
                        </div>
                        {fu.outcome && <p className="mt-1 text-[12px] text-gray-500">Outcome: {fu.outcome}</p>}
                        {fu.addedByName && <p className="mt-0.5 text-[11px] text-gray-300">{fu.addedByName}</p>}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[13px] text-gray-300">No follow-ups scheduled</p>
              )}

              {showFollowUp && (
                <div className="mt-2 flex items-center gap-2">
                  <select value={fuForm.type} onChange={(e) => setFuForm((p) => ({ ...p, type: e.target.value }))}
                    className="rounded-xl bg-black/[0.03] px-3 py-2 text-sm text-gray-700 focus:outline-none">
                    {FOLLOW_UP_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  <input type="datetime-local" value={fuForm.scheduledAt} onChange={(e) => setFuForm((p) => ({ ...p, scheduledAt: e.target.value }))}
                    className="flex-1 rounded-xl bg-black/[0.03] px-3 py-2 text-sm text-gray-700 focus:outline-none" />
                  <button onClick={handleAddFollowUp} disabled={saving || !fuForm.scheduledAt}
                    className="rounded-full bg-gray-900 px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50">Add</button>
                  <button onClick={() => setShowFollowUp(false)}
                    className="rounded-full bg-black/[0.04] px-3 py-2 text-[13px] text-gray-400">Cancel</button>
                </div>
              )}
            </div>

            {/* Notes */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Notes</p>
              {(lead.notesList || []).length > 0 && (
                <div className="mb-3 space-y-2">
                  {[...lead.notesList].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).map((n) => (
                    <div key={n._id} className="rounded-xl bg-amber-50 p-3">
                      <p className="text-sm text-gray-700">{n.body}</p>
                      <p className="mt-1 text-[11px] text-gray-400">{n.addedByName} · {elapsed(n.timestamp)}</p>
                    </div>
                  ))}
                </div>
              )}
              {/* Legacy single note */}
              {lead.notes && !lead.notesList?.length && (
                <div className="mb-3 rounded-xl bg-gray-50 p-3">
                  <p className="text-sm text-gray-700">{lead.notes}</p>
                  <p className="mt-1 text-[11px] text-gray-400">Legacy note</p>
                </div>
              )}
              <div className="flex gap-2">
                <input type="text" value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="Add note…"
                  className="flex-1 rounded-full bg-black/[0.04] px-4 py-2 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
                <button onClick={handleAddNote} disabled={saving || !noteBody.trim()}
                  className="rounded-full bg-gray-900 px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50">Add</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/superadmin/LeadDetailDrawer.jsx
git commit -m "feat: LeadDetailDrawer with contact info, follow-ups, notes"
```

---

### Task 6: Wire Pipeline into Router & Layout

**Files:**
- Modify: `client/src/App.jsx`
- Modify: `client/src/layouts/SuperadminLayout.jsx`
- Modify: `client/src/pages/superadmin/LeadsPage.jsx`

- [ ] **Step 1: Add imports and routes to `App.jsx`**

Add this import at the top of `client/src/App.jsx`:

```js
import PipelinePage from './pages/superadmin/PipelinePage.jsx';
```

Inside the `<Route path="/superadmin" element={<SuperadminLayout />}>` block, add this route (keep the existing `leads` route pointing to `LeadsPage` for backward compat, but add pipeline route):

```jsx
<Route path="pipeline" element={<PipelinePage />} />
```

- [ ] **Step 2: Update `SuperadminLayout.jsx` nav**

In `client/src/layouts/SuperadminLayout.jsx`, change the Leads link label and add Pipeline. Replace:

```js
{ to: '/superadmin/leads', label: 'Leads' },
```

With:

```js
{ to: '/superadmin/pipeline', label: 'Pipeline' },
```

- [ ] **Step 3: Update `LeadsPage.jsx` to redirect**

Replace the entire content of `client/src/pages/superadmin/LeadsPage.jsx` with:

```jsx
import { Navigate } from 'react-router-dom';

export default function LeadsPage() {
  return <Navigate to="/superadmin/pipeline" replace />;
}
```

- [ ] **Step 4: Verify client builds**

Run: `cd client && npx vite build 2>&1 | tail -5`
Expected: `✓ built in` with no compilation errors

- [ ] **Step 5: Commit**

```bash
git add client/src/App.jsx client/src/layouts/SuperadminLayout.jsx client/src/pages/superadmin/LeadsPage.jsx
git commit -m "feat: wire PipelinePage into router, redirect old LeadsPage"
```
