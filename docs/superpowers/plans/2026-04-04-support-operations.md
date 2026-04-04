# Support Operations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a unified support system where customer complaints and owner-raised tickets flow into one superadmin queue with SLA tracking, assignment, and proactive churn-risk alerts.

**Architecture:** Three new Mongoose models (SupportTicket, Alert, plus Complaint additions). Owner dashboard gets a "Help & Support" section for raising/tracking tickets. Superadmin gets a unified queue (table + kanban views) with a detail drawer, plus an alerts page. SLA computation is a pure service function consumed by both API and UI. A daily cron generates churn-risk alerts.

**Tech Stack:** Node.js/Express (ES modules), MongoDB/Mongoose, React + Tailwind CSS, Zustand auth store, axios API client.

**Note:** This project has no server-side unit test framework. Verification steps use `curl` commands and manual checks. E2E tests live in `e2e/` using Playwright but are not required per-task.

---

## File Structure

### Server — New Files
| File | Responsibility |
|------|---------------|
| `server/src/models/SupportTicket.js` | SupportTicket schema (owner tickets with thread) |
| `server/src/models/Alert.js` | Churn-risk alert schema |
| `server/src/services/sla.service.js` | Pure SLA computation (thresholds, status, time remaining) |
| `server/src/controllers/supportTicket.controller.js` | Owner-side ticket CRUD + reply + satisfaction |
| `server/src/controllers/supportQueue.controller.js` | Superadmin unified queue + ticket/complaint management |
| `server/src/controllers/alert.controller.js` | Superadmin alert list + dismiss |
| `server/src/services/alertCron.service.js` | Daily churn-risk detection cron |
| `server/src/routes/supportTicket.routes.js` | Owner ticket routes |
| `server/src/routes/supportQueue.routes.js` | Superadmin support queue routes (sub-router) |

### Server — Modified Files
| File | Change |
|------|--------|
| `server/src/models/Complaint.js` | Add assignment, priority, SLA, resolution, internalNotes fields |
| `server/src/routes/superadmin.routes.js` | Mount supportQueue router, alert routes |
| `server/src/app.js` | Mount owner ticket routes |
| `server/server.js` | Start alert cron |
| `server/src/services/cron.service.js` | Export alert cron starter |

### Client — New Files
| File | Responsibility |
|------|---------------|
| `client/src/pages/owner/SupportPage.jsx` | Owner "Help & Support" — ticket list + raise form + detail |
| `client/src/pages/superadmin/SupportQueuePage.jsx` | Unified queue — table + kanban toggle |
| `client/src/pages/superadmin/SupportDetailDrawer.jsx` | Side drawer for complaint/ticket detail + actions |
| `client/src/pages/superadmin/AlertsPage.jsx` | Churn-risk alerts list |
| `client/src/components/superadmin/SlaIndicator.jsx` | Green/yellow/red SLA badge |

### Client — Modified Files
| File | Change |
|------|--------|
| `client/src/App.jsx` | Add owner `/support` and `/support/:id` routes, superadmin `/support` and `/alerts` routes |
| `client/src/layouts/OwnerLayout.jsx` | Add "Help & Support" nav item |
| `client/src/layouts/SuperadminLayout.jsx` | Replace "Complaints" with "Support", add "Alerts" |

---

## Task 1: Models — Complaint Additions + SupportTicket + Alert

**Files:**
- Modify: `server/src/models/Complaint.js`
- Create: `server/src/models/SupportTicket.js`
- Create: `server/src/models/Alert.js`

- [ ] **Step 1: Add new fields to Complaint schema**

Open `server/src/models/Complaint.js` and add the following fields inside the schema definition, after the `autoFlagged` field:

```js
    // Assignment
    assignedTo: { type: Schema.Types.ObjectId, ref: 'Admin' },
    assignedToName: { type: String },
    priority: {
      type: String,
      enum: ['normal', 'urgent'],
      default: 'normal',
    },
    // SLA tracking
    firstResponseAt: { type: Date },
    // Resolution
    resolutionType: {
      type: String,
      enum: ['refund', 'apology', 'warning_issued', 'bug_fixed', 'feature_noted', 'no_action'],
    },
    resolutionSummary: { type: String, maxlength: 500 },
    // Internal notes (array replaces single adminNotes string)
    internalNotes: [
      {
        body: { type: String },
        addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
        addedByName: { type: String },
        timestamp: { type: Date, default: Date.now },
      },
    ],
```

Also add a new index after the existing ones:

```js
ComplaintSchema.index({ assignedTo: 1, status: 1 });
```

**Important:** Keep the existing `adminNotes` field for backward compatibility — existing complaints may have data in it. New code will use `internalNotes` array instead.

- [ ] **Step 2: Create SupportTicket model**

Create `server/src/models/SupportTicket.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const MessageSchema = new Schema(
  {
    sender: { type: String, enum: ['owner', 'admin'], required: true },
    senderName: { type: String },
    body: { type: String, maxlength: 2000, required: true },
    attachments: [{ type: String }],
    timestamp: { type: Date, default: Date.now },
  },
  { _id: true }
);

const InternalNoteSchema = new Schema(
  {
    body: { type: String, required: true },
    addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
    addedByName: { type: String },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: true }
);

const SupportTicketSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    raisedBy: { type: String, required: true },
    raisedByName: { type: String },
    category: {
      type: String,
      enum: ['billing', 'technical', 'feature_request', 'plan_change', 'bug_report', 'other'],
      required: true,
    },
    subject: { type: String, required: true, maxlength: 150 },
    description: { type: String, required: true, maxlength: 2000 },
    screenshots: [{ type: String }],
    priority: {
      type: String,
      enum: ['normal', 'urgent'],
      default: 'normal',
    },
    status: {
      type: String,
      enum: ['open', 'in_progress', 'awaiting_reply', 'resolved', 'closed'],
      default: 'open',
    },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'Admin' },
    assignedToName: { type: String },
    messages: [MessageSchema],
    internalNotes: [InternalNoteSchema],
    firstResponseAt: { type: Date },
    resolvedAt: { type: Date },
    satisfaction: {
      rating: { type: Number, min: 1, max: 5 },
      comment: { type: String, maxlength: 500 },
    },
  },
  { timestamps: true }
);

SupportTicketSchema.index({ restaurantId: 1, status: 1 });
SupportTicketSchema.index({ assignedTo: 1, status: 1 });

export default mongoose.model('SupportTicket', SupportTicketSchema);
```

- [ ] **Step 3: Create Alert model**

Create `server/src/models/Alert.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const AlertSchema = new Schema({
  type: {
    type: String,
    enum: ['no_orders', 'volume_drop', 'no_login', 'health_decline', 'trial_expiring'],
    required: true,
  },
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  restaurantName: { type: String, required: true },
  message: { type: String, required: true },
  severity: {
    type: String,
    enum: ['warning', 'critical'],
    required: true,
  },
  dismissedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  createdAt: { type: Date, default: Date.now },
});

AlertSchema.index({ dismissedBy: 1, createdAt: -1 });
AlertSchema.index({ restaurantId: 1, type: 1 });

export default mongoose.model('Alert', AlertSchema);
```

- [ ] **Step 4: Verify models load**

```bash
cd server && node -e "
import './src/models/Complaint.js';
import './src/models/SupportTicket.js';
import './src/models/Alert.js';
console.log('All models loaded OK');
"
```

Expected: `All models loaded OK` (no syntax errors).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Complaint.js server/src/models/SupportTicket.js server/src/models/Alert.js
git commit -m "feat(models): add SupportTicket, Alert models and extend Complaint schema"
```

---

## Task 2: SLA Service

**Files:**
- Create: `server/src/services/sla.service.js`
- Create: `client/src/components/superadmin/SlaIndicator.jsx`

- [ ] **Step 1: Create SLA service**

Create `server/src/services/sla.service.js`:

```js
// SLA thresholds in milliseconds
// Format: { firstResponse: ms, resolution: ms }
const HOUR = 60 * 60 * 1000;

const SLA_THRESHOLDS = {
  complaint: {
    normal: { firstResponse: 2 * HOUR, resolution: 24 * HOUR },
    urgent: { firstResponse: 2 * HOUR, resolution: 24 * HOUR },
  },
  ticket: {
    billing_urgent: { firstResponse: 1 * HOUR, resolution: 4 * HOUR },
    technical_urgent: { firstResponse: 2 * HOUR, resolution: 8 * HOUR },
    urgent: { firstResponse: 2 * HOUR, resolution: 8 * HOUR },
    normal: { firstResponse: 4 * HOUR, resolution: 48 * HOUR },
  },
};

/**
 * Get the SLA thresholds for a given item.
 * @param {'complaint'|'ticket'} type
 * @param {string} category - ticket category (billing, technical, etc.)
 * @param {'normal'|'urgent'} priority
 * @returns {{ firstResponse: number, resolution: number }} thresholds in ms
 */
export function getThresholds(type, category, priority) {
  if (type === 'complaint') {
    return SLA_THRESHOLDS.complaint.normal;
  }
  // Ticket: check category-specific urgent thresholds first
  if (priority === 'urgent') {
    const key = `${category}_urgent`;
    return SLA_THRESHOLDS.ticket[key] || SLA_THRESHOLDS.ticket.urgent;
  }
  return SLA_THRESHOLDS.ticket.normal;
}

/**
 * Compute SLA status for an item.
 * @param {Object} params
 * @param {'complaint'|'ticket'} params.type
 * @param {string} params.category
 * @param {'normal'|'urgent'} params.priority
 * @param {Date|string} params.createdAt
 * @param {Date|string|null} params.firstResponseAt
 * @param {Date|string|null} params.resolvedAt
 * @returns {{ firstResponse: { status: string, elapsed: number, threshold: number }, resolution: { status: string, elapsed: number, threshold: number } }}
 */
export function computeSlaStatus({ type, category, priority, createdAt, firstResponseAt, resolvedAt }) {
  const thresholds = getThresholds(type, category, priority);
  const created = new Date(createdAt).getTime();
  const now = Date.now();

  const frElapsed = firstResponseAt ? new Date(firstResponseAt).getTime() - created : now - created;
  const frDone = !!firstResponseAt;
  let frStatus = 'green';
  if (!frDone && frElapsed > thresholds.firstResponse) frStatus = 'red';
  else if (!frDone && frElapsed > thresholds.firstResponse * 0.75) frStatus = 'yellow';

  const resElapsed = resolvedAt ? new Date(resolvedAt).getTime() - created : now - created;
  const resDone = !!resolvedAt;
  let resStatus = 'green';
  if (!resDone && resElapsed > thresholds.resolution) resStatus = 'red';
  else if (!resDone && resElapsed > thresholds.resolution * 0.75) resStatus = 'yellow';

  return {
    firstResponse: { status: frDone ? 'done' : frStatus, elapsed: frElapsed, threshold: thresholds.firstResponse },
    resolution: { status: resDone ? 'done' : resStatus, elapsed: resElapsed, threshold: thresholds.resolution },
  };
}
```

- [ ] **Step 2: Create SLA indicator component**

Create `client/src/components/superadmin/SlaIndicator.jsx`:

```jsx
const COLORS = {
  green: 'bg-emerald-500/10 text-emerald-600',
  yellow: 'bg-amber-500/10 text-amber-600',
  red: 'bg-red-500/10 text-red-600',
  done: 'bg-gray-100 text-gray-400',
};

function formatMs(ms) {
  const hours = Math.floor(ms / (60 * 60 * 1000));
  if (hours < 1) return `${Math.floor(ms / 60000)}m`;
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export default function SlaIndicator({ sla }) {
  if (!sla) return null;
  // Use the worse of the two statuses
  const worst = sla.resolution.status === 'red' || sla.firstResponse.status === 'red'
    ? 'red'
    : sla.resolution.status === 'yellow' || sla.firstResponse.status === 'yellow'
      ? 'yellow'
      : sla.resolution.status === 'done' && sla.firstResponse.status === 'done'
        ? 'done'
        : 'green';

  const label = worst === 'done'
    ? 'Resolved'
    : worst === 'red'
      ? `SLA breached`
      : worst === 'yellow'
        ? `SLA at risk`
        : `Within SLA`;

  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${COLORS[worst]}`}>
      {worst !== 'done' && (
        <span className={`mr-1 h-1.5 w-1.5 rounded-full ${
          worst === 'red' ? 'bg-red-500' : worst === 'yellow' ? 'bg-amber-500' : 'bg-emerald-500'
        }`} />
      )}
      {label}
    </span>
  );
}
```

- [ ] **Step 3: Verify SLA service loads**

```bash
cd server && node -e "
import { computeSlaStatus } from './src/services/sla.service.js';
const result = computeSlaStatus({
  type: 'complaint', category: 'food_quality', priority: 'normal',
  createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000), firstResponseAt: null, resolvedAt: null
});
console.log('SLA result:', JSON.stringify(result));
"
```

Expected: JSON with `firstResponse.status: 'red'` (3h > 2h threshold).

- [ ] **Step 4: Commit**

```bash
git add server/src/services/sla.service.js client/src/components/superadmin/SlaIndicator.jsx
git commit -m "feat(sla): add SLA computation service and indicator component"
```

---

## Task 3: Owner Support Ticket API

**Files:**
- Create: `server/src/controllers/supportTicket.controller.js`
- Create: `server/src/routes/supportTicket.routes.js`
- Modify: `server/src/app.js` (mount routes)

- [ ] **Step 1: Create owner ticket controller**

Create `server/src/controllers/supportTicket.controller.js`:

```js
import SupportTicket from '../models/SupportTicket.js';

/** POST /restaurants/:restaurantId/support/tickets — raise a ticket */
export async function createTicket(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { category, subject, description, screenshots, priority } = req.body;

    if (!category || !subject?.trim() || !description?.trim()) {
      return res.status(400).json({ error: 'Category, subject, and description are required' });
    }

    const ticket = await SupportTicket.create({
      restaurantId,
      raisedBy: req.user.id,
      raisedByName: req.user.displayName || req.user.email || 'Owner',
      category,
      subject: String(subject).trim().slice(0, 150),
      description: String(description).trim().slice(0, 2000),
      screenshots: Array.isArray(screenshots) ? screenshots.slice(0, 3) : [],
      priority: priority === 'urgent' ? 'urgent' : 'normal',
    });

    res.status(201).json(ticket);
  } catch (err) {
    next(err);
  }
}

/** GET /restaurants/:restaurantId/support/tickets — list own tickets */
export async function listTickets(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { status } = req.query;

    const filter = { restaurantId };
    if (status) filter.status = status;

    const tickets = await SupportTicket.find(filter)
      .sort({ updatedAt: -1 })
      .select('subject category status priority createdAt updatedAt assignedToName satisfaction')
      .lean();

    // Mark tickets with unread admin messages
    // (messages where sender=admin and timestamp > last owner message timestamp)
    const enriched = tickets.map((t) => {
      const hasUnread = t.status === 'awaiting_reply' || t.status === 'in_progress';
      return { ...t, hasUnread };
    });

    res.json(enriched);
  } catch (err) {
    next(err);
  }
}

/** GET /restaurants/:restaurantId/support/tickets/:ticketId — ticket detail */
export async function getTicket(req, res, next) {
  try {
    const { restaurantId, ticketId } = req.params;
    const ticket = await SupportTicket.findOne({ _id: ticketId, restaurantId })
      .select('-internalNotes')
      .lean();

    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
    res.json(ticket);
  } catch (err) {
    next(err);
  }
}

/** POST /restaurants/:restaurantId/support/tickets/:ticketId/reply — owner reply */
export async function replyToTicket(req, res, next) {
  try {
    const { restaurantId, ticketId } = req.params;
    const { body, attachments } = req.body;

    if (!body?.trim()) return res.status(400).json({ error: 'Message body is required' });

    const message = {
      sender: 'owner',
      senderName: req.user.displayName || req.user.email || 'Owner',
      body: String(body).trim().slice(0, 2000),
      attachments: Array.isArray(attachments) ? attachments.slice(0, 3) : [],
      timestamp: new Date(),
    };

    // Push message and flip status back to open if it was awaiting_reply
    const update = {
      $push: { messages: message },
      $set: { updatedAt: new Date() },
    };

    const ticket = await SupportTicket.findOneAndUpdate(
      { _id: ticketId, restaurantId },
      update,
      { new: true }
    ).select('-internalNotes').lean();

    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

    // If status was awaiting_reply, flip to open
    if (ticket.status === 'awaiting_reply') {
      await SupportTicket.updateOne({ _id: ticketId }, { $set: { status: 'open' } });
      ticket.status = 'open';
    }

    res.json(ticket);
  } catch (err) {
    next(err);
  }
}

/** POST /restaurants/:restaurantId/support/tickets/:ticketId/satisfaction — submit rating */
export async function submitSatisfaction(req, res, next) {
  try {
    const { restaurantId, ticketId } = req.params;
    const { rating, comment } = req.body;

    if (!rating || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Rating must be 1-5' });
    }

    const ticket = await SupportTicket.findOneAndUpdate(
      { _id: ticketId, restaurantId, status: { $in: ['resolved', 'closed'] } },
      {
        $set: {
          satisfaction: {
            rating: Number(rating),
            comment: comment ? String(comment).trim().slice(0, 500) : undefined,
          },
        },
      },
      { new: true }
    ).select('-internalNotes').lean();

    if (!ticket) return res.status(404).json({ error: 'Ticket not found or not resolved' });
    res.json(ticket);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Create owner ticket routes**

Create `server/src/routes/supportTicket.routes.js`:

```js
import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as ctrl from '../controllers/supportTicket.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'ticketId'));

router.post('/:restaurantId/support/tickets', requireOwnerOrManager, requireActivePlan, ctrl.createTicket);
router.get('/:restaurantId/support/tickets', requireOwnerOrManager, requireActivePlan, ctrl.listTickets);
router.get('/:restaurantId/support/tickets/:ticketId', requireOwnerOrManager, requireActivePlan, ctrl.getTicket);
router.post('/:restaurantId/support/tickets/:ticketId/reply', requireOwnerOrManager, requireActivePlan, ctrl.replyToTicket);
router.post('/:restaurantId/support/tickets/:ticketId/satisfaction', requireOwnerOrManager, requireActivePlan, ctrl.submitSatisfaction);

export default router;
```

- [ ] **Step 3: Mount routes in app.js**

In `server/src/app.js`, add the import near the other route imports:

```js
import supportTicketRouter from './routes/supportTicket.routes.js';
```

And mount it alongside the existing restaurant routes (near where `complaintRouter` is mounted):

```js
app.use('/api/v1/restaurants', supportTicketRouter);
```

- [ ] **Step 4: Verify routes load**

```bash
cd server && npm run dev
```

Expected: Server starts without errors. Check the console for no import/syntax errors.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/supportTicket.controller.js server/src/routes/supportTicket.routes.js server/src/app.js
git commit -m "feat(api): add owner support ticket endpoints"
```

---

## Task 4: Superadmin Unified Support Queue API

**Files:**
- Create: `server/src/controllers/supportQueue.controller.js`
- Create: `server/src/routes/supportQueue.routes.js`
- Modify: `server/src/routes/superadmin.routes.js`

- [ ] **Step 1: Create support queue controller**

Create `server/src/controllers/supportQueue.controller.js`:

```js
import Complaint from '../models/Complaint.js';
import SupportTicket from '../models/SupportTicket.js';
import { computeSlaStatus } from '../services/sla.service.js';

/** GET /superadmin/support-queue — unified complaint + ticket queue */
export async function getSupportQueue(req, res, next) {
  try {
    const { status, priority, assignedTo, type: typeFilter } = req.query;

    // Build filters
    const complaintFilter = {};
    const ticketFilter = {};

    if (status) {
      // Map unified statuses to model-specific statuses
      if (status === 'open') {
        complaintFilter.status = 'open';
        ticketFilter.status = 'open';
      } else if (status === 'in_progress') {
        complaintFilter.status = 'investigating';
        ticketFilter.status = 'in_progress';
      } else if (status === 'escalated_or_awaiting') {
        complaintFilter.status = 'escalated';
        ticketFilter.status = 'awaiting_reply';
      } else if (status === 'resolved') {
        complaintFilter.status = 'resolved';
        ticketFilter.status = { $in: ['resolved', 'closed'] };
      }
    } else {
      // Default: exclude resolved
      complaintFilter.status = { $ne: 'resolved' };
      ticketFilter.status = { $nin: ['resolved', 'closed'] };
    }

    if (priority) {
      complaintFilter.priority = priority;
      ticketFilter.priority = priority;
    }
    if (assignedTo) {
      complaintFilter.assignedTo = assignedTo;
      ticketFilter.assignedTo = assignedTo;
    }

    // Fetch both in parallel
    const [complaints, tickets] = await Promise.all([
      typeFilter === 'ticket' ? [] : Complaint.find(complaintFilter)
        .populate('restaurantId', 'name healthScore warningCount')
        .populate('orderId', 'orderNumber total')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
      typeFilter === 'complaint' ? [] : SupportTicket.find(ticketFilter)
        .populate('restaurantId', 'name healthScore warningCount')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);

    // Map to unified format
    const unified = [
      ...complaints.map((c) => ({
        _id: c._id,
        type: 'complaint',
        restaurantId: c.restaurantId?._id || c.restaurantId,
        restaurantName: c.restaurantId?.name || 'Unknown',
        restaurantHealth: c.restaurantId?.healthScore,
        status: c.status,
        priority: c.priority || 'normal',
        assignedTo: c.assignedTo,
        assignedToName: c.assignedToName,
        category: c.category,
        description: c.description,
        createdAt: c.createdAt,
        firstResponseAt: c.firstResponseAt,
        resolvedAt: c.resolvedAt,
        sla: computeSlaStatus({
          type: 'complaint',
          category: c.category,
          priority: c.priority || 'normal',
          createdAt: c.createdAt,
          firstResponseAt: c.firstResponseAt,
          resolvedAt: c.resolvedAt,
        }),
        complaint: {
          orderId: c.orderId?._id || c.orderId,
          orderNumber: c.orderId?.orderNumber,
          orderTotal: c.orderId?.total,
          photos: c.photos,
          autoFlagged: c.autoFlagged,
          ownerResponse: c.ownerResponse,
        },
      })),
      ...tickets.map((t) => ({
        _id: t._id,
        type: 'ticket',
        restaurantId: t.restaurantId?._id || t.restaurantId,
        restaurantName: t.restaurantId?.name || 'Unknown',
        restaurantHealth: t.restaurantId?.healthScore,
        status: t.status,
        priority: t.priority,
        assignedTo: t.assignedTo,
        assignedToName: t.assignedToName,
        category: t.category,
        subject: t.subject,
        description: t.description,
        createdAt: t.createdAt,
        firstResponseAt: t.firstResponseAt,
        resolvedAt: t.resolvedAt,
        sla: computeSlaStatus({
          type: 'ticket',
          category: t.category,
          priority: t.priority,
          createdAt: t.createdAt,
          firstResponseAt: t.firstResponseAt,
          resolvedAt: t.resolvedAt,
        }),
        ticket: {
          subject: t.subject,
          screenshots: t.screenshots,
          raisedByName: t.raisedByName,
          messageCount: t.messages?.length || 0,
          satisfaction: t.satisfaction,
        },
      })),
    ].sort((a, b) => {
      // Sort: SLA breached first, then by priority, then by date
      const slaOrder = { red: 0, yellow: 1, green: 2, done: 3 };
      const aWorst = Math.min(slaOrder[a.sla.firstResponse.status] ?? 3, slaOrder[a.sla.resolution.status] ?? 3);
      const bWorst = Math.min(slaOrder[b.sla.firstResponse.status] ?? 3, slaOrder[b.sla.resolution.status] ?? 3);
      if (aWorst !== bWorst) return aWorst - bWorst;
      if (a.priority !== b.priority) return a.priority === 'urgent' ? -1 : 1;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });

    res.json(unified);
  } catch (err) {
    next(err);
  }
}

/** GET /superadmin/support-queue/complaints/:id — full complaint detail */
export async function getComplaintDetail(req, res, next) {
  try {
    const complaint = await Complaint.findById(req.params.id)
      .populate('restaurantId', 'name healthScore warningCount plan.tier plan.isActive')
      .populate('orderId', 'orderNumber total items createdAt tableToken')
      .lean();

    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    // Pattern detection: same category, same restaurant, last 14 days
    const patternCount = await Complaint.countDocuments({
      restaurantId: complaint.restaurantId?._id || complaint.restaurantId,
      category: complaint.category,
      createdAt: { $gte: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000) },
    });

    complaint.sla = computeSlaStatus({
      type: 'complaint',
      category: complaint.category,
      priority: complaint.priority || 'normal',
      createdAt: complaint.createdAt,
      firstResponseAt: complaint.firstResponseAt,
      resolvedAt: complaint.resolvedAt,
    });
    complaint.patternCount = patternCount;

    res.json(complaint);
  } catch (err) {
    next(err);
  }
}

/** GET /superadmin/support-queue/tickets/:id — full ticket detail */
export async function getTicketDetail(req, res, next) {
  try {
    const ticket = await SupportTicket.findById(req.params.id)
      .populate('restaurantId', 'name healthScore warningCount plan.tier plan.isActive')
      .lean();

    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

    ticket.sla = computeSlaStatus({
      type: 'ticket',
      category: ticket.category,
      priority: ticket.priority,
      createdAt: ticket.createdAt,
      firstResponseAt: ticket.firstResponseAt,
      resolvedAt: ticket.resolvedAt,
    });

    res.json(ticket);
  } catch (err) {
    next(err);
  }
}

/** PATCH /superadmin/support-queue/complaints/:id — update complaint */
export async function updateComplaint(req, res, next) {
  try {
    const { status, priority, assignedTo, assignedToName, resolutionType, resolutionSummary } = req.body;
    const update = {};

    if (status) update.status = status;
    if (priority) update.priority = priority;
    if (assignedTo !== undefined) {
      update.assignedTo = assignedTo || null;
      update.assignedToName = assignedToName || null;
    }
    if (resolutionType) update.resolutionType = resolutionType;
    if (resolutionSummary !== undefined) update.resolutionSummary = String(resolutionSummary).slice(0, 500);

    // Set firstResponseAt on first status change or note
    const complaint = await Complaint.findById(req.params.id);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    if (!complaint.firstResponseAt && (status || assignedTo)) {
      update.firstResponseAt = new Date();
    }
    if (status === 'resolved' && !complaint.resolvedAt) {
      update.resolvedAt = new Date();
    }

    const updated = await Complaint.findByIdAndUpdate(req.params.id, { $set: update }, { new: true })
      .populate('restaurantId', 'name')
      .populate('orderId', 'orderNumber')
      .lean();

    await req.audit('complaint.update', 'support', 'complaint', req.params.id, updated.restaurantId?.name, {
      after: update,
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
}

/** POST /superadmin/support-queue/complaints/:id/notes — add internal note */
export async function addComplaintNote(req, res, next) {
  try {
    const { body } = req.body;
    if (!body?.trim()) return res.status(400).json({ error: 'Note body is required' });

    const note = {
      body: String(body).trim().slice(0, 2000),
      addedBy: req.user.id,
      addedByName: req.user.displayName || req.user.email || 'Admin',
      timestamp: new Date(),
    };

    const complaint = await Complaint.findById(req.params.id);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    // Set firstResponseAt if not set
    const update = { $push: { internalNotes: note } };
    if (!complaint.firstResponseAt) {
      update.$set = { firstResponseAt: new Date() };
    }

    await Complaint.updateOne({ _id: req.params.id }, update);
    res.status(201).json(note);
  } catch (err) {
    next(err);
  }
}

/** PATCH /superadmin/support-queue/tickets/:id — update ticket */
export async function updateTicket(req, res, next) {
  try {
    const { status, priority, assignedTo, assignedToName } = req.body;
    const update = {};

    if (status) update.status = status;
    if (priority) update.priority = priority;
    if (assignedTo !== undefined) {
      update.assignedTo = assignedTo || null;
      update.assignedToName = assignedToName || null;
    }

    const ticket = await SupportTicket.findById(req.params.id);
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

    if (!ticket.firstResponseAt && (status || assignedTo)) {
      update.firstResponseAt = new Date();
    }
    if (status === 'resolved' && !ticket.resolvedAt) {
      update.resolvedAt = new Date();
    }

    const updated = await SupportTicket.findByIdAndUpdate(req.params.id, { $set: update }, { new: true })
      .populate('restaurantId', 'name')
      .lean();

    await req.audit('ticket.update', 'support', 'ticket', req.params.id, updated.restaurantId?.name, {
      after: update,
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
}

/** POST /superadmin/support-queue/tickets/:id/reply — admin reply to ticket */
export async function adminReplyToTicket(req, res, next) {
  try {
    const { body, attachments } = req.body;
    if (!body?.trim()) return res.status(400).json({ error: 'Message body is required' });

    const message = {
      sender: 'admin',
      senderName: req.user.displayName || req.user.email || 'Admin',
      body: String(body).trim().slice(0, 2000),
      attachments: Array.isArray(attachments) ? attachments.slice(0, 3) : [],
      timestamp: new Date(),
    };

    const ticket = await SupportTicket.findById(req.params.id);
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

    const updateOp = {
      $push: { messages: message },
      $set: { status: 'awaiting_reply', updatedAt: new Date() },
    };
    if (!ticket.firstResponseAt) {
      updateOp.$set.firstResponseAt = new Date();
    }

    const updated = await SupportTicket.findByIdAndUpdate(req.params.id, updateOp, { new: true })
      .select('-internalNotes')
      .lean();

    await req.audit('ticket.reply', 'support', 'ticket', req.params.id, null, {
      after: { messagePreview: message.body.slice(0, 80) },
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
}

/** POST /superadmin/support-queue/tickets/:id/notes — add internal note */
export async function addTicketNote(req, res, next) {
  try {
    const { body } = req.body;
    if (!body?.trim()) return res.status(400).json({ error: 'Note body is required' });

    const note = {
      body: String(body).trim().slice(0, 2000),
      addedBy: req.user.id,
      addedByName: req.user.displayName || req.user.email || 'Admin',
      timestamp: new Date(),
    };

    const ticket = await SupportTicket.findById(req.params.id);
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

    const update = { $push: { internalNotes: note } };
    if (!ticket.firstResponseAt) {
      update.$set = { firstResponseAt: new Date() };
    }

    await SupportTicket.updateOne({ _id: req.params.id }, update);
    res.status(201).json(note);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Create support queue routes**

Create `server/src/routes/supportQueue.routes.js`:

```js
import express from 'express';
import { requireRootOrSupport } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { injectAuditHelper } from '../middleware/adminAudit.middleware.js';
import * as ctrl from '../controllers/supportQueue.controller.js';

const router = express.Router();
router.use(injectAuditHelper);
router.use(validateObjectId('id'));

router.get('/', requireRootOrSupport, ctrl.getSupportQueue);

// Complaint endpoints
router.get('/complaints/:id', requireRootOrSupport, ctrl.getComplaintDetail);
router.patch('/complaints/:id', requireRootOrSupport, ctrl.updateComplaint);
router.post('/complaints/:id/notes', requireRootOrSupport, ctrl.addComplaintNote);

// Ticket endpoints
router.get('/tickets/:id', requireRootOrSupport, ctrl.getTicketDetail);
router.patch('/tickets/:id', requireRootOrSupport, ctrl.updateTicket);
router.post('/tickets/:id/reply', requireRootOrSupport, ctrl.adminReplyToTicket);
router.post('/tickets/:id/notes', requireRootOrSupport, ctrl.addTicketNote);

export default router;
```

- [ ] **Step 3: Mount in superadmin routes**

In `server/src/routes/superadmin.routes.js`, add the import:

```js
import supportQueueRouter from './supportQueue.routes.js';
```

And mount it after the existing complaint routes:

```js
router.use('/support-queue', supportQueueRouter);
```

- [ ] **Step 4: Verify server starts**

```bash
cd server && npm run dev
```

Expected: Server starts with no errors.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/supportQueue.controller.js server/src/routes/supportQueue.routes.js server/src/routes/superadmin.routes.js
git commit -m "feat(api): add superadmin unified support queue endpoints"
```

---

## Task 5: Alert Cron + Alert API

**Files:**
- Create: `server/src/services/alertCron.service.js`
- Create: `server/src/controllers/alert.controller.js`
- Modify: `server/src/services/cron.service.js`
- Modify: `server/server.js`
- Modify: `server/src/routes/superadmin.routes.js`

- [ ] **Step 1: Create alert cron service**

Create `server/src/services/alertCron.service.js`:

```js
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import Alert from '../models/Alert.js';

/**
 * Runs daily. Detects churn-risk signals and creates Alert documents.
 * Skips test stores and already-dismissed alerts.
 */
export async function runAlertCron() {
  const now = new Date();
  const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000);
  const fourteenDaysAgo = new Date(now - 14 * 24 * 60 * 60 * 1000);
  const threeDaysFromNow = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

  const restaurants = await Restaurant.find({ isTestStore: { $ne: true }, isSuspended: { $ne: true } })
    .select('name plan healthScore healthScoreHistory ownerLastLoginAt')
    .lean();

  const alerts = [];

  for (const r of restaurants) {
    const rid = r._id;

    // 1. No orders in 7 days (only if restaurant had orders before)
    const recentOrderCount = await Order.countDocuments({
      restaurantId: rid,
      createdAt: { $gte: sevenDaysAgo },
    });
    if (recentOrderCount === 0) {
      const hasAnyOrders = await Order.exists({ restaurantId: rid });
      if (hasAnyOrders) {
        alerts.push({
          type: 'no_orders',
          restaurantId: rid,
          restaurantName: r.name,
          message: `${r.name} went silent — 0 orders in 7 days`,
          severity: 'critical',
        });
      }
    }

    // 2. Order volume drop >50% week-over-week
    if (recentOrderCount > 0) {
      const prevWeekCount = await Order.countDocuments({
        restaurantId: rid,
        createdAt: { $gte: fourteenDaysAgo, $lt: sevenDaysAgo },
      });
      if (prevWeekCount > 0 && recentOrderCount < prevWeekCount * 0.5) {
        const dropPct = Math.round((1 - recentOrderCount / prevWeekCount) * 100);
        alerts.push({
          type: 'volume_drop',
          restaurantId: rid,
          restaurantName: r.name,
          message: `Orders dropped ${dropPct}% at ${r.name}`,
          severity: 'warning',
        });
      }
    }

    // 3. Owner not logging in for 14 days
    if (r.ownerLastLoginAt && new Date(r.ownerLastLoginAt) < fourteenDaysAgo) {
      alerts.push({
        type: 'no_login',
        restaurantId: rid,
        restaurantName: r.name,
        message: `Owner hasn't logged in for 2+ weeks`,
        severity: 'warning',
      });
    }

    // 4. Health score decline (green to red)
    if (r.healthScoreHistory?.length >= 2) {
      const latest = r.healthScoreHistory[r.healthScoreHistory.length - 1];
      const previous = r.healthScoreHistory[r.healthScoreHistory.length - 2];
      if (previous.score >= 70 && latest.score < 40) {
        alerts.push({
          type: 'health_decline',
          restaurantId: rid,
          restaurantName: r.name,
          message: `Health score dropped to ${latest.score} (was ${previous.score})`,
          severity: 'critical',
        });
      }
    }

    // 5. Trial expiring in 3 days, not converted
    if (r.plan?.trialEndsAt && !r.plan?.isActive) {
      const trialEnd = new Date(r.plan.trialEndsAt);
      if (trialEnd > now && trialEnd <= threeDaysFromNow) {
        const daysLeft = Math.ceil((trialEnd - now) / (24 * 60 * 60 * 1000));
        alerts.push({
          type: 'trial_expiring',
          restaurantId: rid,
          restaurantName: r.name,
          message: `Trial expires in ${daysLeft} day${daysLeft !== 1 ? 's' : ''}, no conversion signal`,
          severity: 'warning',
        });
      }
    }
  }

  // Deduplicate: don't create if the same type+restaurant alert already exists (undismissed, last 24h)
  const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);
  let created = 0;
  for (const alert of alerts) {
    const exists = await Alert.exists({
      type: alert.type,
      restaurantId: alert.restaurantId,
      dismissedBy: null,
      createdAt: { $gte: oneDayAgo },
    });
    if (!exists) {
      await Alert.create(alert);
      created++;
    }
  }

  console.log(`[AlertCron] Evaluated ${restaurants.length} restaurants, created ${created} new alerts`);
}
```

- [ ] **Step 2: Wire cron into cron.service.js**

In `server/src/services/cron.service.js`, add the import at the top:

```js
import { runAlertCron } from './alertCron.service.js';
```

Add a new exported function:

```js
export function startAlertCron() {
  // Run daily at 6 AM IST (00:30 UTC)
  const targetHourUTC = 0;
  const targetMinuteUTC = 30;
  const now = new Date();
  let first = new Date(now);
  first.setUTCHours(targetHourUTC, targetMinuteUTC, 0, 0);
  if (first <= now) first.setUTCDate(first.getUTCDate() + 1);
  const delay = first - now;

  setTimeout(() => {
    runAlertCron().catch((err) => console.error('[AlertCron] Error:', err));
    setInterval(() => {
      runAlertCron().catch((err) => console.error('[AlertCron] Error:', err));
    }, 24 * 60 * 60 * 1000);
  }, delay);

  console.log(`[AlertCron] Scheduled — first run in ${Math.round(delay / 60000)} min`);
}
```

- [ ] **Step 3: Start cron in server.js**

In `server/server.js`, add `startAlertCron` to the import from cron.service.js, and call it in the `if (runCrons)` block:

```js
startAlertCron();
```

- [ ] **Step 4: Create alert controller**

Create `server/src/controllers/alert.controller.js`:

```js
import Alert from '../models/Alert.js';

/** GET /superadmin/alerts — list active (undismissed) alerts */
export async function listAlerts(req, res, next) {
  try {
    const { includeDismissed } = req.query;
    const filter = includeDismissed === 'true' ? {} : { dismissedBy: null };

    const alerts = await Alert.find(filter)
      .sort({ severity: 1, createdAt: -1 })
      .limit(200)
      .lean();

    // Sort: critical first, then warning, within each group by date desc
    const sorted = alerts.sort((a, b) => {
      if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });

    res.json(sorted);
  } catch (err) {
    next(err);
  }
}

/** GET /superadmin/alerts/count — count of active alerts (for sidebar badge) */
export async function getAlertCount(req, res, next) {
  try {
    const count = await Alert.countDocuments({ dismissedBy: null });
    res.json({ count });
  } catch (err) {
    next(err);
  }
}

/** PATCH /superadmin/alerts/:id/dismiss — dismiss an alert */
export async function dismissAlert(req, res, next) {
  try {
    const alert = await Alert.findByIdAndUpdate(
      req.params.id,
      { $set: { dismissedBy: req.user.id } },
      { new: true }
    ).lean();

    if (!alert) return res.status(404).json({ error: 'Alert not found' });
    res.json(alert);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 5: Add alert routes to superadmin.routes.js**

In `server/src/routes/superadmin.routes.js`, add the import:

```js
import * as alertController from '../controllers/alert.controller.js';
```

Add the routes (after the support-queue mount):

```js
router.get('/alerts', requireRootOrSupport, alertController.listAlerts);
router.get('/alerts/count', requireRootOrSupport, alertController.getAlertCount);
router.patch('/alerts/:id/dismiss', requireRootOrSupport, alertController.dismissAlert);
```

- [ ] **Step 6: Verify server starts**

```bash
cd server && npm run dev
```

Expected: Server starts, alert cron schedule message in console.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/alertCron.service.js server/src/controllers/alert.controller.js server/src/services/cron.service.js server/server.js server/src/routes/superadmin.routes.js
git commit -m "feat(alerts): add churn-risk alert cron and alert API endpoints"
```

---

## Task 6: Owner Help & Support Page + Route Wiring

**Files:**
- Create: `client/src/pages/owner/SupportPage.jsx`
- Modify: `client/src/App.jsx`
- Modify: `client/src/layouts/OwnerLayout.jsx`

- [ ] **Step 1: Create owner support page**

Create `client/src/pages/owner/SupportPage.jsx`:

```jsx
import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';

const CATEGORIES = [
  { value: 'billing', label: 'Billing' },
  { value: 'technical', label: 'Technical Issue' },
  { value: 'feature_request', label: 'Feature Request' },
  { value: 'plan_change', label: 'Plan Change' },
  { value: 'bug_report', label: 'Bug Report' },
  { value: 'other', label: 'Other' },
];

const STATUS_STYLES = {
  open: 'bg-blue-50 text-blue-600',
  in_progress: 'bg-amber-50 text-amber-600',
  awaiting_reply: 'bg-violet-50 text-violet-600',
  resolved: 'bg-emerald-50 text-emerald-600',
  closed: 'bg-gray-100 text-gray-500',
};

function elapsed(d) {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60000))}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/* ─── Ticket List ────────────────────────────────────────── */
function TicketList({ restaurantId, onSelect, onCreate }) {
  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get(`/restaurants/${restaurantId}/support/tickets`)
      .then(({ data }) => setTickets(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [restaurantId]);

  if (loading) return <div className="py-12 text-center text-gray-400">Loading...</div>;

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Help & Support</h1>
          <p className="mt-0.5 text-sm text-gray-400">{tickets.length} ticket{tickets.length !== 1 ? 's' : ''}</p>
        </div>
        <button
          onClick={onCreate}
          className="flex h-9 items-center gap-2 rounded-full bg-gray-900 px-5 text-[13px] font-medium text-white transition hover:bg-gray-800 active:scale-[0.97]"
        >
          <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
          New Ticket
        </button>
      </div>

      {tickets.length === 0 ? (
        <div className="rounded-2xl bg-black/[0.02] py-16 text-center">
          <p className="text-sm text-gray-400">No support tickets yet</p>
          <p className="mt-1 text-xs text-gray-300">Raise one if you need help</p>
        </div>
      ) : (
        <div className="space-y-2">
          {tickets.map((t) => (
            <button
              key={t._id}
              onClick={() => onSelect(t._id)}
              className="flex w-full items-center gap-4 rounded-2xl bg-white p-4 text-left shadow-sm transition hover:shadow-md"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-medium text-gray-900">{t.subject}</p>
                  {t.hasUnread && <span className="h-2 w-2 rounded-full bg-blue-500" />}
                </div>
                <div className="mt-1 flex items-center gap-2 text-xs text-gray-400">
                  <span className="capitalize">{t.category?.replace(/_/g, ' ')}</span>
                  <span>·</span>
                  <span>{elapsed(t.createdAt)}</span>
                </div>
              </div>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${STATUS_STYLES[t.status] || STATUS_STYLES.open}`}>
                {t.status?.replace(/_/g, ' ')}
              </span>
              <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24" className="flex-shrink-0 text-gray-300"><path strokeLinecap="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" /></svg>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ─── New Ticket Form ─────────────────────────────────────── */
function NewTicketForm({ restaurantId, onBack, onCreated }) {
  const [form, setForm] = useState({ category: 'technical', subject: '', description: '', priority: 'normal' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.subject.trim() || !form.description.trim()) return;
    setSaving(true);
    setError('');
    try {
      await api.post(`/restaurants/${restaurantId}/support/tickets`, form);
      onCreated();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create ticket');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <button onClick={onBack} className="mb-4 flex items-center gap-1 text-xs text-gray-400 hover:text-gray-600">
        <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
        Back
      </button>
      <h2 className="mb-6 text-xl font-semibold text-gray-900">Raise a Ticket</h2>

      {error && <div className="mb-4 rounded-2xl bg-red-50 px-4 py-3 text-[13px] text-red-600">{error}</div>}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Category</label>
          <select
            value={form.category}
            onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
            className="w-full rounded-xl bg-black/[0.03] px-4 py-3 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
          >
            {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </div>

        <div>
          <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Subject</label>
          <input
            type="text"
            maxLength={150}
            value={form.subject}
            onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
            placeholder="Brief summary of your issue"
            className="w-full rounded-xl bg-black/[0.03] px-4 py-3 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
            required
          />
        </div>

        <div>
          <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Description</label>
          <textarea
            maxLength={2000}
            rows={5}
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            placeholder="Describe the issue in detail..."
            className="w-full rounded-xl bg-black/[0.03] px-4 py-3 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
            required
          />
        </div>

        <div>
          <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Priority</label>
          <div className="flex gap-3">
            {['normal', 'urgent'].map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setForm((f) => ({ ...f, priority: p }))}
                className={`rounded-full px-4 py-2 text-[13px] font-medium capitalize transition ${
                  form.priority === p
                    ? p === 'urgent' ? 'bg-red-500/10 text-red-600' : 'bg-gray-900 text-white'
                    : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full rounded-full bg-gray-900 py-3 text-sm font-medium text-white transition hover:bg-gray-800 active:scale-[0.99] disabled:opacity-50"
        >
          {saving ? 'Submitting...' : 'Submit Ticket'}
        </button>
      </form>
    </div>
  );
}

/* ─── Ticket Detail ───────────────────────────────────────── */
function TicketDetail({ restaurantId, ticketId, onBack }) {
  const [ticket, setTicket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [showSatisfaction, setShowSatisfaction] = useState(false);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');

  const fetchTicket = () => {
    api.get(`/restaurants/${restaurantId}/support/tickets/${ticketId}`)
      .then(({ data }) => setTicket(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchTicket(); }, [ticketId]);

  const handleReply = async (e) => {
    e.preventDefault();
    if (!reply.trim()) return;
    setSending(true);
    try {
      await api.post(`/restaurants/${restaurantId}/support/tickets/${ticketId}/reply`, { body: reply });
      setReply('');
      fetchTicket();
    } catch { /* ignore */ }
    finally { setSending(false); }
  };

  const handleSatisfaction = async () => {
    if (rating < 1) return;
    try {
      await api.post(`/restaurants/${restaurantId}/support/tickets/${ticketId}/satisfaction`, { rating, comment });
      fetchTicket();
      setShowSatisfaction(false);
    } catch { /* ignore */ }
  };

  if (loading) return <div className="py-12 text-center text-gray-400">Loading...</div>;
  if (!ticket) return <div className="py-12 text-center text-gray-400">Ticket not found</div>;

  const isResolved = ticket.status === 'resolved' || ticket.status === 'closed';

  return (
    <div>
      <button onClick={onBack} className="mb-4 flex items-center gap-1 text-xs text-gray-400 hover:text-gray-600">
        <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
        Back
      </button>

      <div className="mb-6">
        <div className="flex items-start justify-between">
          <h2 className="text-lg font-semibold text-gray-900">{ticket.subject}</h2>
          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${STATUS_STYLES[ticket.status] || ''}`}>
            {ticket.status?.replace(/_/g, ' ')}
          </span>
        </div>
        <div className="mt-1 flex items-center gap-2 text-xs text-gray-400">
          <span className="capitalize">{ticket.category?.replace(/_/g, ' ')}</span>
          <span>·</span>
          <span>{ticket.priority}</span>
          <span>·</span>
          <span>{elapsed(ticket.createdAt)}</span>
          {ticket.assignedToName && <><span>·</span><span>Agent: {ticket.assignedToName}</span></>}
        </div>
      </div>

      {/* Description */}
      <div className="mb-6 rounded-2xl bg-black/[0.02] p-5">
        <p className="whitespace-pre-wrap text-sm text-gray-700">{ticket.description}</p>
        {ticket.screenshots?.length > 0 && (
          <div className="mt-3 flex gap-2">
            {ticket.screenshots.map((url, i) => (
              <a key={i} href={url} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-500 underline">
                Screenshot {i + 1}
              </a>
            ))}
          </div>
        )}
      </div>

      {/* Message thread */}
      {ticket.messages?.length > 0 && (
        <div className="mb-6 space-y-3">
          {ticket.messages.map((m, i) => (
            <div key={i} className={`rounded-2xl p-4 ${m.sender === 'owner' ? 'bg-black/[0.02]' : 'bg-blue-50'}`}>
              <p className="mb-1 text-xs font-medium text-gray-500">
                {m.senderName || m.sender} · {elapsed(m.timestamp)}
              </p>
              <p className="whitespace-pre-wrap text-sm text-gray-700">{m.body}</p>
            </div>
          ))}
        </div>
      )}

      {/* Reply form (only if not resolved) */}
      {!isResolved && (
        <form onSubmit={handleReply} className="flex gap-3">
          <input
            type="text"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            placeholder="Type your reply..."
            className="flex-1 rounded-full bg-black/[0.04] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
            required
          />
          <button
            type="submit"
            disabled={sending}
            className="rounded-full bg-gray-900 px-5 py-2.5 text-[13px] font-medium text-white transition hover:bg-gray-800 disabled:opacity-50"
          >
            {sending ? 'Sending...' : 'Reply'}
          </button>
        </form>
      )}

      {/* Satisfaction survey */}
      {isResolved && !ticket.satisfaction?.rating && !showSatisfaction && (
        <button
          onClick={() => setShowSatisfaction(true)}
          className="mt-4 w-full rounded-2xl bg-emerald-50 py-4 text-center text-sm font-medium text-emerald-600 transition hover:bg-emerald-100"
        >
          Rate your support experience
        </button>
      )}

      {showSatisfaction && (
        <div className="mt-4 rounded-2xl bg-black/[0.02] p-5">
          <p className="mb-3 text-sm font-medium text-gray-700">How was your support experience?</p>
          <div className="mb-3 flex gap-1">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                onClick={() => setRating(star)}
                className={`text-2xl transition ${star <= rating ? 'text-amber-400' : 'text-gray-200 hover:text-amber-300'}`}
              >
                ★
              </button>
            ))}
          </div>
          <textarea
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Optional comment..."
            className="mb-3 w-full rounded-xl bg-white px-4 py-2 text-sm text-gray-700 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900/10"
          />
          <button
            onClick={handleSatisfaction}
            disabled={rating < 1}
            className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800 disabled:opacity-50"
          >
            Submit Rating
          </button>
        </div>
      )}

      {ticket.satisfaction?.rating && (
        <div className="mt-4 rounded-2xl bg-black/[0.02] p-4 text-center">
          <p className="text-sm text-gray-500">You rated this {'★'.repeat(ticket.satisfaction.rating)}{'☆'.repeat(5 - ticket.satisfaction.rating)}</p>
          {ticket.satisfaction.comment && <p className="mt-1 text-xs text-gray-400">"{ticket.satisfaction.comment}"</p>}
        </div>
      )}
    </div>
  );
}

/* ─── Main Page (Router) ──────────────────────────────────── */
export default function SupportPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const { ticketId } = useParams();
  const navigate = useNavigate();
  const [view, setView] = useState(ticketId ? 'detail' : 'list');
  const [selectedTicketId, setSelectedTicketId] = useState(ticketId || null);

  // Sync with URL param
  useEffect(() => {
    if (ticketId) {
      setView('detail');
      setSelectedTicketId(ticketId);
    }
  }, [ticketId]);

  if (!restaurantId) return <div className="p-8 text-gray-400">No restaurant found</div>;

  if (view === 'new') {
    return (
      <div className="mx-auto max-w-xl px-4 py-8">
        <NewTicketForm
          restaurantId={restaurantId}
          onBack={() => setView('list')}
          onCreated={() => setView('list')}
        />
      </div>
    );
  }

  if (view === 'detail' && selectedTicketId) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-8">
        <TicketDetail
          restaurantId={restaurantId}
          ticketId={selectedTicketId}
          onBack={() => { setView('list'); setSelectedTicketId(null); navigate('/support'); }}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <TicketList
        restaurantId={restaurantId}
        onSelect={(id) => { setSelectedTicketId(id); setView('detail'); }}
        onCreate={() => setView('new')}
      />
    </div>
  );
}
```

- [ ] **Step 2: Add routes to App.jsx**

In `client/src/App.jsx`, add the import:

```js
import SupportPage from './pages/owner/SupportPage.jsx';
```

Add these routes inside the `<Route path="/" element={<OwnerLayout />}>` block, after the `complaints` route:

```jsx
<Route path="support" element={<SupportPage />} />
<Route path="support/:ticketId" element={<SupportPage />} />
```

- [ ] **Step 3: Add nav item to OwnerLayout**

In `client/src/layouts/OwnerLayout.jsx`, find the `NAV_GROUPS` array and add a "Help & Support" link in the appropriate section. Look for the section that contains the complaints link and add after it:

```js
{ to: '/support', label: 'Help & Support', roles: ['owner', 'manager'] },
```

- [ ] **Step 4: Verify client builds**

```bash
cd client && npm run build
```

Expected: Build completes without errors.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/SupportPage.jsx client/src/App.jsx client/src/layouts/OwnerLayout.jsx
git commit -m "feat(owner): add Help & Support page for raising and tracking tickets"
```

---

## Task 7: Superadmin Unified Support Queue Page

**Files:**
- Create: `client/src/pages/superadmin/SupportQueuePage.jsx`

- [ ] **Step 1: Create the unified support queue page**

Create `client/src/pages/superadmin/SupportQueuePage.jsx`:

```jsx
import { useState, useEffect, useCallback } from 'react';
import api from '../../api/axiosInstance.js';
import SlaIndicator from '../../components/superadmin/SlaIndicator.jsx';

function elapsed(d) {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60000))}m`;
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

const TYPE_STYLES = {
  complaint: 'bg-orange-500/10 text-orange-600',
  ticket: 'bg-blue-500/10 text-blue-600',
};

const PRIORITY_STYLES = {
  urgent: 'bg-red-500/10 text-red-600',
  normal: 'bg-gray-100 text-gray-500',
};

const STATUS_MAP = {
  open: { label: 'Open', color: 'bg-blue-500/10 text-blue-600' },
  investigating: { label: 'Investigating', color: 'bg-amber-500/10 text-amber-600' },
  in_progress: { label: 'In Progress', color: 'bg-amber-500/10 text-amber-600' },
  escalated: { label: 'Escalated', color: 'bg-red-500/10 text-red-600' },
  awaiting_reply: { label: 'Awaiting Reply', color: 'bg-violet-500/10 text-violet-600' },
  resolved: { label: 'Resolved', color: 'bg-emerald-500/10 text-emerald-600' },
  closed: { label: 'Closed', color: 'bg-gray-100 text-gray-500' },
};

/* ─── Kanban Card ──────────────────────────── */
function KanbanCard({ item, onClick }) {
  return (
    <button
      onClick={() => onClick(item)}
      className="w-full rounded-2xl bg-white p-4 text-left shadow-sm transition hover:shadow-md"
    >
      <div className="mb-2 flex items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${TYPE_STYLES[item.type]}`}>{item.type}</span>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${PRIORITY_STYLES[item.priority]}`}>{item.priority}</span>
        <SlaIndicator sla={item.sla} />
      </div>
      <p className="truncate text-sm font-medium text-gray-900">{item.restaurantName}</p>
      <p className="mt-0.5 truncate text-xs text-gray-400">
        {item.type === 'ticket' ? item.subject : item.category?.replace(/_/g, ' ')}
      </p>
      <div className="mt-2 flex items-center justify-between text-[11px] text-gray-400">
        <span>{elapsed(item.createdAt)} ago</span>
        {item.assignedToName && <span>{item.assignedToName}</span>}
      </div>
    </button>
  );
}

/* ─── Kanban View ──────────────────────────── */
function KanbanView({ items, onSelect }) {
  const columns = [
    { key: 'open', label: 'Open', filter: (i) => i.status === 'open' },
    { key: 'in_progress', label: 'In Progress', filter: (i) => ['investigating', 'in_progress'].includes(i.status) },
    { key: 'escalated', label: 'Escalated / Awaiting', filter: (i) => ['escalated', 'awaiting_reply'].includes(i.status) },
    { key: 'resolved', label: 'Resolved', filter: (i) => ['resolved', 'closed'].includes(i.status) },
  ];

  return (
    <div className="grid grid-cols-4 gap-4">
      {columns.map((col) => {
        const colItems = items.filter(col.filter);
        return (
          <div key={col.key}>
            <div className="mb-3 flex items-center gap-2">
              <p className="text-[12px] font-medium uppercase tracking-wider text-gray-400">{col.label}</p>
              <span className="rounded-full bg-black/[0.04] px-2 py-0.5 text-[11px] font-medium text-gray-400">{colItems.length}</span>
            </div>
            <div className="space-y-2">
              {colItems.map((item) => (
                <KanbanCard key={`${item.type}-${item._id}`} item={item} onClick={onSelect} />
              ))}
              {colItems.length === 0 && (
                <div className="rounded-2xl bg-black/[0.02] py-8 text-center text-xs text-gray-300">Empty</div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ─── Table View ──────────────────────────── */
function TableView({ items, onSelect }) {
  return (
    <div className="overflow-hidden rounded-3xl bg-white shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="bg-black/[0.02]">
              {['Type', 'Restaurant', 'Category', 'Status', 'Priority', 'SLA', 'Assigned', 'Age'].map((h) => (
                <th key={h} className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const st = STATUS_MAP[item.status] || STATUS_MAP.open;
              return (
                <tr
                  key={`${item.type}-${item._id}`}
                  onClick={() => onSelect(item)}
                  className="cursor-pointer transition-colors hover:bg-black/[0.015]"
                >
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${TYPE_STYLES[item.type]}`}>{item.type}</span>
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-sm font-medium text-gray-900">{item.restaurantName}</p>
                    {item.type === 'ticket' && <p className="mt-0.5 truncate text-xs text-gray-400 max-w-[200px]">{item.subject}</p>}
                  </td>
                  <td className="px-4 py-3 text-[13px] capitalize text-gray-600">{item.category?.replace(/_/g, ' ')}</td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${st.color}`}>{st.label}</span></td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${PRIORITY_STYLES[item.priority]}`}>{item.priority}</span></td>
                  <td className="px-4 py-3"><SlaIndicator sla={item.sla} /></td>
                  <td className="px-4 py-3 text-[13px] text-gray-500">{item.assignedToName || '—'}</td>
                  <td className="px-4 py-3 text-[12px] text-gray-400">{elapsed(item.createdAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ─── Main Page ──────────────────────────── */
export default function SupportQueuePage({ onSelectItem }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState('table');
  const [filters, setFilters] = useState({ status: '', priority: '', type: '' });

  const fetchQueue = useCallback(() => {
    const params = {};
    if (filters.status) params.status = filters.status;
    if (filters.priority) params.priority = filters.priority;
    if (filters.type) params.type = filters.type;
    api.get('/superadmin/support-queue', { params })
      .then(({ data }) => setItems(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [filters]);

  useEffect(() => { fetchQueue(); }, [fetchQueue]);

  const handleSelect = (item) => {
    if (onSelectItem) onSelectItem(item);
  };

  const activeFilters = [filters.status, filters.priority, filters.type].filter(Boolean).length;

  return (
    <div className="min-h-screen space-y-6 px-8 py-8 lg:px-12 lg:py-10">
      {/* Header */}
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Support Queue</h1>
          <p className="mt-1 text-[15px] text-gray-400">
            {loading ? 'Loading...' : `${items.length} item${items.length !== 1 ? 's' : ''}`}
            {activeFilters > 0 && <span className="ml-1.5 text-primary-500">{activeFilters} filter{activeFilters > 1 ? 's' : ''}</span>}
          </p>
        </div>
        {/* View toggle */}
        <div className="flex gap-1 rounded-full bg-black/[0.04] p-0.5">
          {['table', 'kanban'].map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={`rounded-full px-4 py-1.5 text-[13px] font-medium capitalize transition ${
                view === v ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { key: 'type', label: 'Type', options: [{ value: 'complaint', label: 'Complaints' }, { value: 'ticket', label: 'Tickets' }] },
          { key: 'status', label: 'Status', options: [
            { value: 'open', label: 'Open' },
            { value: 'in_progress', label: 'In Progress' },
            { value: 'escalated_or_awaiting', label: 'Escalated / Awaiting' },
            { value: 'resolved', label: 'Resolved' },
          ]},
          { key: 'priority', label: 'Priority', options: [{ value: 'normal', label: 'Normal' }, { value: 'urgent', label: 'Urgent' }] },
        ].map((f) => (
          <select
            key={f.key}
            value={filters[f.key]}
            onChange={(e) => setFilters((prev) => ({ ...prev, [f.key]: e.target.value }))}
            className={`h-8 cursor-pointer appearance-none rounded-full px-3 pr-7 text-[13px] font-medium transition focus:outline-none ${
              filters[f.key]
                ? 'bg-primary-500/10 text-primary-600'
                : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
            }`}
            style={{
              backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`,
              backgroundRepeat: 'no-repeat',
              backgroundPosition: 'right 10px center',
            }}
          >
            <option value="">{f.label}</option>
            {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ))}
        {activeFilters > 0 && (
          <button
            onClick={() => setFilters({ status: '', priority: '', type: '' })}
            className="flex h-8 items-center gap-1 rounded-full px-3 text-[13px] text-gray-400 transition hover:bg-black/[0.04] hover:text-gray-600"
          >
            <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
            Clear
          </button>
        )}
      </div>

      {/* Content */}
      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
        </div>
      ) : items.length === 0 ? (
        <div className="flex h-52 flex-col items-center justify-center rounded-3xl bg-black/[0.02]">
          <p className="text-[15px] font-medium text-gray-400">Queue is clear</p>
          <p className="mt-1 text-[13px] text-gray-300">No complaints or tickets match your filters</p>
        </div>
      ) : view === 'kanban' ? (
        <KanbanView items={items} onSelect={handleSelect} />
      ) : (
        <TableView items={items} onSelect={handleSelect} />
      )}
    </div>
  );
}
```

- [ ] **Step 2: Verify client builds**

```bash
cd client && npm run build
```

Expected: Build succeeds.

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/superadmin/SupportQueuePage.jsx
git commit -m "feat(superadmin): add unified support queue page with table and kanban views"
```

---

## Task 8: Superadmin Support Detail Drawer

**Files:**
- Create: `client/src/pages/superadmin/SupportDetailDrawer.jsx`
- Modify: `client/src/pages/superadmin/SupportQueuePage.jsx` (wire drawer)

- [ ] **Step 1: Create the detail drawer**

Create `client/src/pages/superadmin/SupportDetailDrawer.jsx`:

```jsx
import { useState, useEffect } from 'react';
import api from '../../api/axiosInstance.js';
import SlaIndicator from '../../components/superadmin/SlaIndicator.jsx';
import HealthBadge from '../../components/superadmin/HealthBadge.jsx';

const RESOLUTION_TYPES = [
  { value: 'refund', label: 'Refund' },
  { value: 'apology', label: 'Apology' },
  { value: 'warning_issued', label: 'Warning Issued' },
  { value: 'bug_fixed', label: 'Bug Fixed' },
  { value: 'feature_noted', label: 'Feature Noted' },
  { value: 'no_action', label: 'No Action' },
];

function elapsed(d) {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60000))}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function SupportDetailDrawer({ item, onClose, onUpdated }) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [noteBody, setNoteBody] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [resolutionType, setResolutionType] = useState('');
  const [resolutionSummary, setResolutionSummary] = useState('');

  const isTicket = item.type === 'ticket';
  const basePath = `/superadmin/support-queue/${isTicket ? 'tickets' : 'complaints'}/${item._id}`;

  const fetchDetail = () => {
    api.get(basePath)
      .then(({ data }) => setDetail(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchDetail(); }, [item._id]);

  const handleStatusChange = async (status) => {
    setSaving(true);
    try {
      await api.patch(basePath, { status });
      fetchDetail();
      onUpdated?.();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  const handleResolve = async () => {
    setSaving(true);
    try {
      const payload = { status: 'resolved' };
      if (!isTicket) {
        if (resolutionType) payload.resolutionType = resolutionType;
        if (resolutionSummary.trim()) payload.resolutionSummary = resolutionSummary.trim();
      }
      await api.patch(basePath, payload);
      fetchDetail();
      onUpdated?.();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  const handleAddNote = async () => {
    if (!noteBody.trim()) return;
    setSaving(true);
    try {
      await api.post(`${basePath}/notes`, { body: noteBody });
      setNoteBody('');
      fetchDetail();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  const handleAdminReply = async () => {
    if (!replyBody.trim()) return;
    setSaving(true);
    try {
      await api.post(`${basePath}/reply`, { body: replyBody });
      setReplyBody('');
      fetchDetail();
      onUpdated?.();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      <div
        className="relative h-full w-full max-w-xl overflow-y-auto bg-white/95 shadow-2xl backdrop-blur-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between bg-white/80 px-6 py-5 backdrop-blur-xl">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${
                isTicket ? 'bg-blue-500/10 text-blue-600' : 'bg-orange-500/10 text-orange-600'
              }`}>{item.type}</span>
              <SlaIndicator sla={detail?.sla || item.sla} />
            </div>
            <h2 className="mt-1 truncate text-lg font-semibold text-gray-900">
              {isTicket ? detail?.subject || item.subject : `${item.category?.replace(/_/g, ' ')} complaint`}
            </h2>
            <p className="text-[13px] text-gray-400">{item.restaurantName} · {elapsed(item.createdAt)}</p>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.04] text-gray-400 transition hover:bg-black/[0.08] hover:text-gray-600"
          >
            <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
          </div>
        ) : !detail ? (
          <div className="p-6 text-center text-gray-400">Failed to load details</div>
        ) : (
          <div className="space-y-5 px-6 pb-6">
            {/* Restaurant context */}
            <div className="rounded-2xl bg-black/[0.02] p-4">
              <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-gray-400">Restaurant Context</p>
              <div className="flex items-center gap-4 text-sm">
                <span className="text-gray-700">{detail.restaurantId?.name}</span>
                <HealthBadge score={detail.restaurantId?.healthScore} />
                {detail.restaurantId?.plan?.tier && (
                  <span className="text-xs text-gray-400 capitalize">{detail.restaurantId.plan.tier}</span>
                )}
              </div>
            </div>

            {/* Pattern alert for complaints */}
            {!isTicket && detail.patternCount >= 4 && (
              <div className="rounded-2xl bg-red-50 px-4 py-3">
                <p className="text-[13px] font-medium text-red-600">
                  Pattern detected: {detail.patternCount} "{detail.category?.replace(/_/g, ' ')}" complaints in 14 days
                </p>
              </div>
            )}

            {/* Description */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Description</p>
              <p className="whitespace-pre-wrap text-sm text-gray-700">{detail.description}</p>
            </div>

            {/* Complaint-specific: order info, photos */}
            {!isTicket && detail.orderId && (
              <div className="rounded-2xl bg-black/[0.02] p-4">
                <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-gray-400">Order</p>
                <p className="text-sm text-gray-700">#{detail.orderId.orderNumber} · ₹{detail.orderId.total}</p>
              </div>
            )}

            {!isTicket && detail.photos?.length > 0 && (
              <div className="flex gap-2">
                {detail.photos.map((url, i) => (
                  <a key={i} href={url} target="_blank" rel="noopener noreferrer" className="block h-20 w-20 overflow-hidden rounded-xl bg-gray-100">
                    <img src={url} alt="" className="h-full w-full object-cover" />
                  </a>
                ))}
              </div>
            )}

            {/* Ticket-specific: message thread */}
            {isTicket && detail.messages?.length > 0 && (
              <div>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Conversation</p>
                <div className="space-y-2">
                  {detail.messages.map((m, i) => (
                    <div key={i} className={`rounded-2xl p-3 ${m.sender === 'admin' ? 'bg-blue-50' : 'bg-black/[0.02]'}`}>
                      <p className="mb-1 text-[11px] font-medium text-gray-500">{m.senderName} · {elapsed(m.timestamp)}</p>
                      <p className="whitespace-pre-wrap text-sm text-gray-700">{m.body}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Admin reply (tickets only) */}
            {isTicket && detail.status !== 'resolved' && detail.status !== 'closed' && (
              <div>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Reply to Owner</p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder="Type reply..."
                    className="flex-1 rounded-full bg-black/[0.04] px-4 py-2 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                  />
                  <button
                    onClick={handleAdminReply}
                    disabled={saving || !replyBody.trim()}
                    className="rounded-full bg-blue-500 px-4 py-2 text-[13px] font-medium text-white transition hover:bg-blue-600 disabled:opacity-50"
                  >
                    Reply
                  </button>
                </div>
              </div>
            )}

            {/* Internal notes */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Internal Notes</p>
              {detail.internalNotes?.length > 0 && (
                <div className="mb-3 space-y-2">
                  {detail.internalNotes.map((n, i) => (
                    <div key={i} className="rounded-xl bg-amber-50 p-3">
                      <p className="text-sm text-gray-700">{n.body}</p>
                      <p className="mt-1 text-[11px] text-gray-400">{n.addedByName} · {elapsed(n.timestamp)}</p>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="Add internal note..."
                  className="flex-1 rounded-full bg-black/[0.04] px-4 py-2 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                />
                <button
                  onClick={handleAddNote}
                  disabled={saving || !noteBody.trim()}
                  className="rounded-full bg-gray-900 px-4 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800 disabled:opacity-50"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Actions */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Actions</p>
              <div className="flex flex-wrap gap-2">
                {detail.status === 'open' && (
                  <button
                    onClick={() => handleStatusChange(isTicket ? 'in_progress' : 'investigating')}
                    disabled={saving}
                    className="rounded-full bg-amber-500/10 px-4 py-2 text-[13px] font-medium text-amber-600 transition hover:bg-amber-500/20 disabled:opacity-50"
                  >
                    {isTicket ? 'Start Working' : 'Investigate'}
                  </button>
                )}
                {!isTicket && detail.status !== 'escalated' && detail.status !== 'resolved' && (
                  <button
                    onClick={() => handleStatusChange('escalated')}
                    disabled={saving}
                    className="rounded-full bg-red-500/10 px-4 py-2 text-[13px] font-medium text-red-600 transition hover:bg-red-500/20 disabled:opacity-50"
                  >
                    Escalate
                  </button>
                )}
                {detail.status !== 'resolved' && detail.status !== 'closed' && (
                  <button
                    onClick={handleResolve}
                    disabled={saving}
                    className="rounded-full bg-emerald-500/10 px-4 py-2 text-[13px] font-medium text-emerald-600 transition hover:bg-emerald-500/20 disabled:opacity-50"
                  >
                    Resolve
                  </button>
                )}
              </div>

              {/* Resolution form for complaints */}
              {!isTicket && detail.status !== 'resolved' && (
                <div className="mt-3 space-y-2">
                  <select
                    value={resolutionType}
                    onChange={(e) => setResolutionType(e.target.value)}
                    className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                  >
                    <option value="">Resolution type (optional)</option>
                    {RESOLUTION_TYPES.map((rt) => <option key={rt.value} value={rt.value}>{rt.label}</option>)}
                  </select>
                  <input
                    type="text"
                    value={resolutionSummary}
                    onChange={(e) => setResolutionSummary(e.target.value)}
                    placeholder="Resolution summary (optional)"
                    maxLength={500}
                    className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Wire drawer into SupportQueuePage**

In `client/src/pages/superadmin/SupportQueuePage.jsx`, make these changes:

1. Add the import at the top:
```jsx
import SupportDetailDrawer from './SupportDetailDrawer.jsx';
```

2. In the `SupportQueuePage` component, add drawer state:
```jsx
const [selectedItem, setSelectedItem] = useState(null);
```

3. Replace the `handleSelect` function:
```jsx
const handleSelect = (item) => {
  setSelectedItem(item);
};
```

4. Add the drawer before the closing `</div>` of the return:
```jsx
{selectedItem && (
  <SupportDetailDrawer
    item={selectedItem}
    onClose={() => setSelectedItem(null)}
    onUpdated={() => { setSelectedItem(null); fetchQueue(); }}
  />
)}
```

5. Remove the `onSelectItem` prop from the component signature (no longer needed).

- [ ] **Step 3: Verify client builds**

```bash
cd client && npm run build
```

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/superadmin/SupportDetailDrawer.jsx client/src/pages/superadmin/SupportQueuePage.jsx
git commit -m "feat(superadmin): add support detail drawer with actions, notes, and reply"
```

---

## Task 9: Superadmin Alerts Page + Route Wiring

**Files:**
- Create: `client/src/pages/superadmin/AlertsPage.jsx`
- Modify: `client/src/App.jsx`
- Modify: `client/src/layouts/SuperadminLayout.jsx`

- [ ] **Step 1: Create alerts page**

Create `client/src/pages/superadmin/AlertsPage.jsx`:

```jsx
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/axiosInstance.js';

const SEVERITY_STYLES = {
  critical: { bg: 'bg-red-500/10', text: 'text-red-600', dot: 'bg-red-500' },
  warning: { bg: 'bg-amber-500/10', text: 'text-amber-600', dot: 'bg-amber-500' },
};

const TYPE_LABELS = {
  no_orders: 'No Orders',
  volume_drop: 'Volume Drop',
  no_login: 'No Login',
  health_decline: 'Health Decline',
  trial_expiring: 'Trial Expiring',
};

function elapsed(d) {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60000))}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function AlertsPage() {
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  const fetchAlerts = () => {
    api.get('/superadmin/alerts')
      .then(({ data }) => setAlerts(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchAlerts(); }, []);

  const handleDismiss = async (id) => {
    try {
      await api.patch(`/superadmin/alerts/${id}/dismiss`);
      setAlerts((prev) => prev.filter((a) => a._id !== id));
    } catch { /* ignore */ }
  };

  const critical = alerts.filter((a) => a.severity === 'critical');
  const warnings = alerts.filter((a) => a.severity === 'warning');

  return (
    <div className="min-h-screen space-y-6 px-8 py-8 lg:px-12 lg:py-10">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Alerts</h1>
        <p className="mt-1 text-[15px] text-gray-400">
          {loading ? 'Loading...' : `${alerts.length} active alert${alerts.length !== 1 ? 's' : ''}`}
        </p>
      </div>

      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
        </div>
      ) : alerts.length === 0 ? (
        <div className="flex h-52 flex-col items-center justify-center rounded-3xl bg-black/[0.02]">
          <p className="text-[15px] font-medium text-gray-400">All clear</p>
          <p className="mt-1 text-[13px] text-gray-300">No active alerts</p>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Critical */}
          {critical.length > 0 && (
            <div>
              <p className="mb-3 text-[12px] font-medium uppercase tracking-wider text-red-500">Critical ({critical.length})</p>
              <div className="space-y-2">
                {critical.map((a) => (
                  <AlertCard key={a._id} alert={a} onDismiss={handleDismiss} onNavigate={navigate} />
                ))}
              </div>
            </div>
          )}

          {/* Warnings */}
          {warnings.length > 0 && (
            <div>
              <p className="mb-3 text-[12px] font-medium uppercase tracking-wider text-amber-500">Warnings ({warnings.length})</p>
              <div className="space-y-2">
                {warnings.map((a) => (
                  <AlertCard key={a._id} alert={a} onDismiss={handleDismiss} onNavigate={navigate} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AlertCard({ alert, onDismiss, onNavigate }) {
  const sev = SEVERITY_STYLES[alert.severity] || SEVERITY_STYLES.warning;
  return (
    <div className="flex items-center gap-4 rounded-2xl bg-white p-4 shadow-sm">
      <span className={`h-2.5 w-2.5 flex-shrink-0 rounded-full ${sev.dot}`} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-gray-900">{alert.message}</p>
        <div className="mt-0.5 flex items-center gap-2 text-xs text-gray-400">
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${sev.bg} ${sev.text}`}>
            {TYPE_LABELS[alert.type] || alert.type}
          </span>
          <span>{elapsed(alert.createdAt)}</span>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button
          onClick={() => onNavigate(`/superadmin/restaurants/${alert.restaurantId}`)}
          className="rounded-full bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-600 transition hover:bg-black/[0.06]"
        >
          View
        </button>
        <button
          onClick={() => onDismiss(alert._id)}
          className="rounded-full bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-400 transition hover:bg-black/[0.06] hover:text-gray-600"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Update App.jsx routes**

In `client/src/App.jsx`, add imports:

```js
import SupportQueuePage from './pages/superadmin/SupportQueuePage.jsx';
import AlertsPage from './pages/superadmin/AlertsPage.jsx';
```

Inside the `<Route path="/superadmin" element={<SuperadminLayout />}>` block, replace the complaints route and add:

```jsx
<Route path="support" element={<SupportQueuePage />} />
<Route path="alerts" element={<AlertsPage />} />
```

Keep the old `<Route path="complaints" element={<ComplaintsQueue />} />` for backward compatibility, but it will be replaced in the nav.

- [ ] **Step 3: Update SuperadminLayout nav**

In `client/src/layouts/SuperadminLayout.jsx`, replace the "Complaints" link with "Support" and add "Alerts":

```js
const links = [
  { to: '/superadmin', label: 'Dashboard' },
  { to: '/superadmin/restaurants', label: 'Restaurants' },
  { to: '/superadmin/support', label: 'Support' },
  { to: '/superadmin/alerts', label: 'Alerts' },
  { to: '/superadmin/leads', label: 'Leads' },
  { to: '/superadmin/restaurants/new', label: 'Create restaurant' },
];
```

- [ ] **Step 4: Verify client builds**

```bash
cd client && npm run build
```

Expected: Build succeeds.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/superadmin/AlertsPage.jsx client/src/App.jsx client/src/layouts/SuperadminLayout.jsx
git commit -m "feat(superadmin): add alerts page, support queue route, update nav"
```

---

## Self-Review Checklist

### Spec coverage
| Spec Section | Task(s) | Status |
|---|---|---|
| 6.1 Complaint model additions | Task 1 | Covered — all fields added |
| 6.2 SupportTicket model | Task 1 | Covered — full schema |
| 6.2 Owner Help & Support | Task 6 | Covered — raise, list, detail, reply, satisfaction |
| 6.3 Unified support queue | Tasks 4, 7, 8 | Covered — API + table + kanban + drawer |
| 6.4 SLA tracking | Task 2 | Covered — service + component |
| 6.5 Proactive monitoring | Task 5 | Covered — cron + alerts page |
| 6.6 Role visibility | Tasks 3, 4, 5 | Covered — requireRootOrSupport on all superadmin endpoints |

### Placeholder scan
- No TBD/TODO placeholders found
- All code steps include complete code blocks
- All file paths are exact

### Type consistency
- `SupportTicket` schema matches across model (Task 1), controller (Task 3), and queue controller (Task 4)
- `Alert` schema matches across model (Task 1), cron (Task 5), and controller (Task 5)
- `computeSlaStatus` signature matches between service (Task 2) and consumer (Task 4)
- Status enums consistent between models and UI components
