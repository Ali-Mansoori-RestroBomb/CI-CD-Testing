# Superadmin Panel — Complete Redesign Spec

## Overview

Redesign the RestroBomb superadmin panel from a basic 5-page tool into a full platform operations center. Covers restaurant lifecycle, financial tracking, support operations, sales pipeline, analytics, communication, and configuration — all with role-based access, audit logging, and proactive monitoring.

**Current state:** Dashboard placeholder, basic restaurant CRUD with plan management, simple complaints table, basic leads page, create restaurant form.

**Target state:** 8-module operations center with RBAC (3 roles), audit trail, health scoring, manual billing, unified support queue (complaints + owner tickets), sales CRM, communication hub, and global configuration.

**Scale context:** Early stage — 2 restaurants onboarded, all on trial. Design for completeness but prioritize onboarding, retention, and monetization workflows.

---

## 1. Auth & Admin Management

### 1.1 Admin Model (Enhanced)

Extend existing `Admin` model in `server/src/models/Admin.js`:

```js
{
  username: { type: String, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  displayName: { type: String, required: true },
  passwordHash: { type: String, required: true },
  role: {
    type: String,
    enum: ['root', 'support', 'sales'],
    required: true
  },
  isActive: { type: Boolean, default: true },
  lastLoginAt: { type: Date },
  failedLoginAttempts: { type: Number, default: 0 },
  lockedUntil: { type: Date },
  mustChangePassword: { type: Boolean, default: true },  // true on create, false after first password change
  createdBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  createdAt: Date,
  updatedAt: Date
}
```

- Existing `role: 'superadmin'` migrated to `role: 'root'` (one-time data migration)
- Seed script updated: creates root admin with `role: 'root'`

### 1.2 Three Roles — Hardcoded

| Role | Created by | Access |
|------|-----------|--------|
| `root` | Seed script (one user only) | Everything. Can create/manage other admins. |
| `support` | Root admin | Complaints, tickets, restaurant read-only view, health monitoring, alerts, direct messages |
| `sales` | Root admin | Leads, pipeline, follow-ups, conversion tracking, create restaurant, direct messages |

No role builder UI. Roles are a simple enum. Permissions enforced via `requireRole('root')`, `requireRole('root', 'support')` etc. middleware — array check against `req.user.role`.

### 1.3 Middleware

The existing `authorize(...roles)` function in `auth.middleware.js` stays as-is for restaurant-side roles (`owner`, `manager`, `kitchen`, etc.). A new `requireRole` function is added exclusively for admin roles. They coexist — `authorize` handles restaurant JWT roles, `requireRole` handles admin JWT roles.

```js
// New middleware: requireRole(...roles) — for admin panel routes only
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}

// Replaces existing requireSuperadmin with:
export const requireAnyAdmin = [authenticate, requireRole('root', 'support', 'sales')];
export const requireRootAdmin = [authenticate, requireRole('root')];
export const requireRootOrSupport = [authenticate, requireRole('root', 'support')];
export const requireRootOrSales = [authenticate, requireRole('root', 'sales')];
```

**JWT structure:** Admin JWTs use the same structure as restaurant auth: `{ id, role, email }`. The `authenticate` middleware decodes them identically. The difference is `role` values — admin roles (`root`, `support`, `sales`) vs restaurant roles (`owner`, `manager`, etc.). No changes to `authenticate` needed.

**Migration:** Existing Admin documents with `role: 'superadmin'` are migrated to `role: 'root'` via a one-time script. The `authorize('superadmin')` call in the old `requireSuperadmin` is replaced by `requireRole('root')`.

### 1.4 Admin Management Page (Root Only)

- **List:** name, email, role, last login, status (active/inactive), created date
- **Create admin:** displayName, email, username, role, temporary password → emailed to admin
- **Deactivate admin:** soft delete (sets `isActive: false`) — preserves audit trail
- **Reset password:** generates new temporary password, emails it
- **Constraint:** cannot deactivate or delete yourself
- **Password requirements:** min 12 characters, enforced on create and change

### 1.5 Admin Self-Service

- **Change own password:** `PATCH /superadmin/admins/me/password` — accepts `{ currentPassword, newPassword }`. Available to all admin roles.
- **First login flow:** admin created with temporary password → on first login, flag `mustChangePassword: true` → client redirects to password change form before granting access.

### 1.6 Login Security

- JWT expiry: 8 hours (shorter than owner's 24h). No refresh tokens for admins.
- Failed login lockout: 5 failed attempts → 15 min lockout (`failedLoginAttempts`, `lockedUntil` on Admin model — same pattern as owner OTP lockout)
- Successful login resets `failedLoginAttempts` to 0, sets `lastLoginAt`

---

## 2. Audit Log

### 2.1 AuditLog Model (New)

```js
// server/src/models/AuditLog.js
{
  adminId: { type: Schema.Types.ObjectId, ref: 'Admin', required: true },
  adminName: { type: String, required: true },
  role: { type: String, required: true },
  action: { type: String, required: true },       // e.g., 'restaurant.suspend', 'payment.record'
  category: {
    type: String,
    enum: ['auth', 'restaurant', 'financial', 'support', 'sales', 'communication', 'config', 'admin'],
    required: true
  },
  targetType: {
    type: String,
    enum: ['restaurant', 'complaint', 'ticket', 'lead', 'payment', 'admin', 'config', 'message', 'broadcast']
  },
  targetId: { type: Schema.Types.ObjectId },
  targetLabel: { type: String },                   // human-readable: "Pizza Palace"
  details: {
    before: { type: Schema.Types.Mixed },
    after: { type: Schema.Types.Mixed }
  },
  ip: { type: String },
  userAgent: { type: String },
  timestamp: { type: Date, default: Date.now }
}
// Index: { timestamp: -1 }, { adminId: 1, timestamp: -1 }, { targetId: 1 }
```

### 2.2 What Gets Logged

| Category | Actions |
|----------|---------|
| `auth` | `admin.login`, `admin.login_failed`, `admin.logout` |
| `restaurant` | `restaurant.create`, `restaurant.plan_edit`, `restaurant.activate`, `restaurant.suspend`, `restaurant.unsuspend`, `restaurant.warn`, `restaurant.mark_test`, `restaurant.trial_extend` |
| `financial` | `payment.record`, `payment.delete`, `invoice.generate`, `restaurant.mark_overdue` |
| `support` | `complaint.status_change`, `complaint.assign`, `complaint.escalate`, `ticket.reply`, `ticket.status_change`, `ticket.assign`, `ticket.resolve` |
| `sales` | `lead.create`, `lead.status_change`, `lead.assign`, `lead.convert`, `lead.lost`, `followup.schedule`, `followup.complete` |
| `communication` | `message.send`, `broadcast.send`, `broadcast.schedule` |
| `config` | `config.update`, `feature_flag.toggle` |
| `admin` | `admin.create`, `admin.deactivate`, `admin.password_reset`, `admin.role_change` |

### 2.3 Audit Middleware

Wraps all superadmin POST/PATCH/DELETE routes automatically. Controller calls `req.audit(action, category, targetType, targetId, targetLabel, details)` helper injected by middleware. For before/after diffs, controller snapshots `before` state before mutation.

### 2.4 Audit Log Page (Root Only)

- **Table:** Timestamp, Admin, Role, Action, Target, Details
- **Filters:** admin, category, action type, target restaurant, date range
- **Expandable row:** shows full before/after diff for data changes
- **Export CSV:** for compliance/record-keeping
- **Retention:** configurable via PlatformConfig (default 12 months). Daily cron deletes entries older than the configured period. Entries are archived to a CSV export in DO Spaces before deletion.

### 2.5 Sensitive Action Confirmation

Suspend, bulk operations, config changes, admin management → require re-entering password. **API contract:** the request body includes an additional `confirmPassword` field alongside the normal payload. Server verifies the password against the authenticated admin's hash before proceeding. If verification fails, returns 403. Client shows a confirmation modal with a password input before submitting.

---

## 3. Restaurant Lifecycle Management

### 3.1 Restaurant Model Additions

```js
// New fields on Restaurant schema
isTestStore: { type: Boolean, default: false },
healthScore: { type: Number, default: null },         // 0-100, updated daily by cron
healthScoreHistory: [{                                  // last 30 daily snapshots
  score: Number,
  date: String,                                         // 'YYYY-MM-DD'
}],
onboardingChecklist: {
  menuCreated: { type: Boolean, default: false },
  firstTableAdded: { type: Boolean, default: false },
  firstOrderReceived: { type: Boolean, default: false },
  qrDownloaded: { type: Boolean, default: false },
  firstStaffAdded: { type: Boolean, default: false },
  locationSet: { type: Boolean, default: false },
},
activityTimeline: [{                                    // last 50 events, capped
  type: { type: String },                              // 'plan_change', 'warning', 'milestone', etc.
  description: { type: String },
  adminId: { type: Schema.Types.ObjectId },
  adminName: { type: String },
  timestamp: { type: Date, default: Date.now },
  details: { type: Schema.Types.Mixed }
}],
internalNotes: [{
  body: { type: String },
  addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  addedByName: { type: String },
  timestamp: { type: Date, default: Date.now }
}],
paymentStatus: {
  type: String,
  enum: ['current', 'overdue', 'grace'],
  default: 'current'
},
scheduledSuspensionAt: { type: Date },            // grace period: auto-suspend on this date
ownerLastLoginAt: { type: Date },                  // updated by owner auth controller on login, used for health score
```

**`activityTimeline` capping:** implemented via `$push` + `$each` + `$slice: -50` on every insert, ensuring atomic capping without application-level trimming.

**`onboardingChecklist.qrDownloaded` tracking:** the existing `GET /restaurants/:id/delivery-qr` and QR download endpoints in `qr.service.js` will set this flag server-side when called. For client-side table QR downloads that don't hit the server, a lightweight `POST /restaurants/me/onboarding-event` endpoint will accept `{ event: 'qr_downloaded' }` and set the flag.

### 3.2 Restaurant List View

**Table columns:** Name, Owner (name + email), Segment, Plan (tier + template), Status, MRR, Last Order, Health Score, Actions

**Status badges:** `trial` | `active` | `overdue` | `suspended` | `churned` | `test`

**Filters bar:**
- Segment dropdown (all, cafe, qsr, cloud_kitchen, restro, etc.)
- Status dropdown (all, trial, active, overdue, suspended, churned)
- Plan tier dropdown
- Health score range (red/yellow/green)
- Search (name, email, phone, slug)
- "Include test stores" toggle

**Bulk actions (root only):**
- Bulk activate plans
- Bulk extend trials
- Bulk send announcement

### 3.3 Health Score (0-100, computed daily via cron)

| Signal | Weight | Calculation |
|--------|--------|-------------|
| Order activity | 30% | Orders in last 7 days vs their weekly average. 0 orders = 0 points. |
| Feature adoption | 25% | % of plan features actually used (menu items created, KDS opened, QR generated, staff added, etc.) |
| Last login | 20% | Owner's last dashboard login (`ownerLastLoginAt` field on Restaurant). Today = 100%, >14 days = 0%. Updated by owner auth controller on successful login. |
| Payment status | 15% | On-time = 100%, overdue = 0%, trial = 50% |
| Complaint rate | 10% | Inverse of complaints per 100 orders. 0 complaints = 100%. >5% = 0% |

**Thresholds:** Green (70-100), Yellow (40-69), Red (0-39)

Daily cron stores snapshot in `healthScoreHistory` (last 30 days) and current value in `healthScore`. Enables trend tracking.

Test stores excluded from health score computation (score stays `null`).

### 3.4 Restaurant Detail View

Clicking a restaurant opens a comprehensive detail view with 5 tabs:

**Tab 1 — Overview:**
- Restaurant info: name, segment, city, owner contact (name, email, phone), slug, created date
- Current plan details + feature list (with active/inactive indicators)
- Key stats: total orders, total revenue, avg orders/day, active menu items count, staff count
- Onboarding checklist with completion status
- Quick actions: edit plan, extend trial, activate, issue warning, suspend/unsuspend, mark as test store

**Tab 2 — Activity Timeline:**
- Chronological feed of significant events:
  - Plan changes (with before/after), warnings issued, suspensions
  - Milestones: first order, 100th order, 500th order (auto-detected)
  - Complaint escalations
  - Payment recordings
  - Owner logins (last 10, from auth logs)
  - Support tickets opened/resolved
  - Audit log entries for this restaurant
- Sourced from `activityTimeline` array + aggregated from audit log and other collections

**Tab 3 — Read-Only Dashboard View:**
- Dedicated API endpoint: `GET /superadmin/restaurants/:id/dashboard-snapshot`
- NOT an iframe or impersonation — server aggregates data into a read-only payload:
  - Order stats (today, this week, this month, all-time)
  - Menu item count + categories + availability
  - Table count + active sessions (if applicable)
  - Staff members list (name, role)
  - Recent 20 orders (orderNumber, status, total, time)
  - Active complaints count
  - Delivery settings summary (if delivery enabled)
  - KDS status (rail mode, cafe mode)
- Support agents use this from complaint/ticket context — "View restaurant" link

**Tab 4 — Plan & Billing:**
- Current plan: tier, template, billing interval, period end date, trial status
- **Plan editing available in ALL states:** trial, active, overdue, suspended, churned
  - Trial → edit: change template/tier/features, trial period and table limit adjustable
  - Trial → activate: convert to paid, set billing period start, record first payment
  - Suspended → edit: for downgrade-to-retain negotiations, can edit + unsuspend in one action
  - Churned → reactivate: edit plan + set new period + mark active
  - All plan edits logged with before/after in audit log
- Feature override toggles (granular per-feature booleans)
- Custom plan: label + monthly price
- Payment history (from Payment collection, ties into Financial module)
- Plan change history (from audit log, filtered to this restaurant)

**Tab 5 — Communication Log:**
- All messages/announcements sent to this restaurant (from AdminMessage collection)
- Support tickets (from SupportTicket collection)
- Internal notes: timestamped, per-agent, never visible to restaurant owner
- Add note form inline

### 3.5 Create Restaurant (Enhanced)

Current flow is functional. Additions:

- **Segment-aware form:** choosing segment auto-suggests relevant plan template, shows segment-specific fields (e.g., cloud_kitchen hides table count, QSR shows ordering flow mode)
- **Onboarding checklist:** auto-generated at creation, tracked automatically as owner completes steps. Visible in restaurant detail Tab 1.
- **Mark as test store:** checkbox at creation time
- **Pre-fill from lead:** if creating from a converted lead, auto-fill name, email, phone, city, segment from lead data

### 3.6 Warning & Suspension (Enhanced)

Current: 3 warnings → auto-suspend. Keep this, enhanced with:

- **Warning reason:** required text field — logged in audit log + shown in activity timeline
- **Warning email:** optional toggle, sends email to owner via existing email service with the reason
- **Suspension reason:** stored on restaurant, visible to owner on their dashboard as a banner: "Your account has been suspended. Reason: [text]. Contact support."
- **Grace period option:** "Suspend in X days unless resolved" — cron checks and auto-suspends. Creates a pending suspension entry with `scheduledSuspensionAt` date on the restaurant.
- **Auto-suspend threshold:** configurable via PlatformConfig (default 3, was hardcoded)

### 3.7 Test Store Handling

- `isTestStore: Boolean` on Restaurant model, toggled by root admin
- **Dashboard metrics:** all cards, charts, tables exclude test stores by default
- **Toggle:** "Include test stores" checkbox on dashboard (persisted in localStorage per admin)
- **Restaurant list:** test stores show "TEST" badge, greyed-out row styling
- **Aggregate queries:** all dashboard aggregations add `{ isTestStore: { $ne: true } }` to match filters
- MRR, growth charts, order counts, trial expiry alerts, churn risk — none count test stores unless toggled

---

## 4. Command Center Dashboard

The home screen after login. All data fetched in one `GET /superadmin/dashboard` call with server-side aggregation (excludes test stores by default, respects `includeTestStores` query param).

### 4.1 Row 1 — Key Metrics Cards (4 cards)

| Card | Metric | Subtext |
|------|--------|---------|
| Total Restaurants | Count (active + trial + suspended), excludes test stores | "+X this month" delta |
| MRR | Sum of active plan prices (yearly ÷ 12) | "X pending payment" count |
| Orders Today | Platform-wide order count today | "vs yesterday: +X%" change |
| Active Trials | Restaurants on trial | "X expiring in 7 days" |

### 4.2 Row 2 — Charts (2 columns)

**Left: Growth Chart** (toggle: last 30 / 90 days)
- Line chart: restaurants onboarded over time (cumulative)
- Overlay line: churned/suspended (so you see net growth)

**Right: Revenue by Segment** (current month)
- Donut chart: revenue split by segment (cafe, qsr, cloud_kitchen, restro, etc.)
- Click a segment → filters the restaurant list (navigates to Restaurants page with filter applied)

### 4.3 Row 3 — Action-Required Tables (2 columns)

**Left: Needs Attention**
- Trials expiring in 7 days (with days remaining)
- Overdue payments (expected but not received)
- Restaurants with 0 orders in last 7 days (churn risk, only if they had orders before)
- Escalated complaints/tickets unresolved > 24 hours
- SLA breaches

Each row is clickable → navigates to the relevant detail view.

**Right: Recent Activity Feed**
- Last 20 audit log entries across all admins
- Format: "Dashdub activated plan for Pizza Palace" / "Support resolved complaint #Y"
- Clickable → navigates to the relevant item

### 4.4 Role-Filtered Views

| Element | Root | Support | Sales |
|---------|------|---------|-------|
| Total Restaurants | Yes | Yes | Yes |
| MRR | Yes | No | No |
| Orders Today | Yes | Yes | No |
| Active Trials | Yes | No | Yes |
| Growth Chart | Yes | No | Yes |
| Revenue by Segment | Yes | No | No |
| Trials expiring | Yes | No | Yes |
| Overdue payments | Yes | No | No |
| Inactive restaurants | Yes | Yes | No |
| Escalated complaints | Yes | Yes | No |
| SLA breaches | Yes | Yes | No |
| Activity feed | Yes | Yes | Yes |

Support and Sales see a simplified dashboard with only their relevant widgets, not empty cards.

---

## 5. Financial Operations

Fully manual payment tracking. No payment gateway integration.

### 5.1 Payment Model (New)

```js
// server/src/models/Payment.js
{
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  amount: { type: Number, required: true },
  method: {
    type: String,
    enum: ['bank_transfer', 'upi', 'cash', 'cheque', 'other'],
    required: true
  },
  reference: { type: String },                  // UTR, cheque number, txn ID
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },
  receivedDate: { type: Date, required: true },
  notes: { type: String },
  recordedBy: { type: Schema.Types.ObjectId, ref: 'Admin', required: true },
  recordedByName: { type: String, required: true },
  invoiceNumber: { type: String },               // INV-YYYY-XXXX, set when invoice generated
  invoiceUrl: { type: String },                   // S3/DO Spaces URL of PDF
  createdAt: { type: Date, default: Date.now }
}
// Index: { restaurantId: 1, periodStart: 1 }
```

### 5.2 Record a Payment

Accessible from restaurant detail (Tab 4) or standalone Payments page.

| Field | Type | Notes |
|-------|------|-------|
| Restaurant | Select (auto-filled if from detail view) | Required |
| Amount (₹) | Number | Required |
| Payment method | Enum select | Required |
| Reference | String | Optional but encouraged (UTR, cheque no.) |
| Period covered | Start date → End date | Required. Which billing period this covers. |
| Received date | Date | Defaults to today |
| Notes | Text | Optional |

Recording a payment:
- Creates Payment document
- If restaurant status is `overdue` and payment covers the overdue period → auto-updates status to `active`
- Sets `plan.currentPeriodEndsAt` to `periodEnd` if later than current value
- Audit logged
- Added to restaurant activity timeline

### 5.3 Payments List View

- **Table:** Restaurant name, Amount, Method, Reference, Period, Received Date, Recorded By, Invoice
- **Filters:** date range, restaurant search, method, recorded by (admin)
- **Summary row at top:** total collected in filtered period
- **Actions:** generate invoice, delete payment (root only, with confirmation)

### 5.4 Invoice Generation

- Root admin can generate a PDF invoice for any payment record
- Uses existing `invoice.service.js` (PDFKit, GST-compliant)
- Fields pulled from: restaurant (GSTIN, legal name, address), payment record (amount, period, method), plan details (tier, template)
- Invoice number: auto-incrementing `INV-YYYY-XXXX` (stored in a `Counter` collection, same pattern as DailyCounter)
- "Generate & Email" button: generates PDF, uploads to DO Spaces, saves URL on Payment record, emails PDF to owner
- Invoice stored on payment record: `invoiceNumber` + `invoiceUrl`

### 5.5 MRR & Revenue Analytics

**MRR calculation:**
- Sum of `plan.customMonthlyPrice` (or template price from plans.js) for all restaurants where `plan.isActive === true` and `isTestStore !== true`
- Trial restaurants contribute ₹0 to MRR (they haven't converted yet). Shown separately as "potential MRR" if all trials convert.
- Yearly plans: divide annual price by 12 for monthly equivalent
- Displayed on dashboard metric card + dedicated revenue page

**Revenue page (root only):**
- **MRR trend chart** — line chart, last 6 months (from monthly snapshots stored by cron)
- **Revenue by segment** — bar chart breakdown (cafe, qsr, cloud_kitchen, restro)
- **Revenue by plan tier** — bar chart breakdown (starter, growth, pro, custom)
- **Collection rate** — payments received vs expected (based on active plan prices × months). Percentage gauge.
- **Overdue list** — restaurants where `plan.currentPeriodEndsAt < today` and no payment record covering that period

### 5.6 Overdue Detection (Daily Cron)

- For each restaurant where `plan.isActive === true`:
  - If `plan.currentPeriodEndsAt < today` AND no Payment record with `periodEnd >= plan.currentPeriodEndsAt`:
    - Set restaurant status indicator to `overdue` (new field: `paymentStatus: 'current' | 'overdue' | 'grace'`)
    - Add to dashboard "Needs Attention"
- After configurable grace period (default 15 days, from PlatformConfig): auto-flag for root admin review
- Does NOT auto-suspend — that's the root admin's decision

### 5.7 MRR Snapshot (Monthly Cron)

- On the 1st of each month, store current MRR in a `MrrSnapshot` collection: `{ month: 'YYYY-MM', mrr: Number, restaurantCount: Number, bySegment: {}, byTier: {} }`
- Enables the 6-month MRR trend chart without re-aggregating historical data

### 5.8 Role Visibility

- **Root:** full access — record payments, delete payments, generate invoices, view revenue analytics
- **Support:** read-only view of payment status per restaurant (in restaurant detail Tab 4, for complaint context)
- **Sales:** read-only, can see which trials haven't converted (for follow-up context)

---

## 6. Support Operations

### 6.1 Complaint Model Additions

The existing Complaint model needs new fields to support the unified queue, assignment, and SLA tracking:

```js
// New fields on existing Complaint schema
assignedTo: { type: Schema.Types.ObjectId, ref: 'Admin' },
assignedToName: { type: String },
priority: {
  type: String,
  enum: ['normal', 'urgent'],
  default: 'normal'
},
firstResponseAt: { type: Date },                   // set when admin first changes status or adds a note
resolvedAt: { type: Date },
resolutionType: {
  type: String,
  enum: ['refund', 'apology', 'warning_issued', 'bug_fixed', 'feature_noted', 'no_action']
},
resolutionSummary: { type: String, maxlength: 500 },
internalNotes: [{
  body: { type: String },
  addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  addedByName: { type: String },
  timestamp: { type: Date, default: Date.now }
}]
```

### 6.2 SupportTicket Model (New)

```js
// server/src/models/SupportTicket.js
{
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  raisedBy: { type: String, required: true },     // 'owner' or staff userId
  raisedByName: { type: String },
  category: {
    type: String,
    enum: ['billing', 'technical', 'feature_request', 'plan_change', 'bug_report', 'other'],
    required: true
  },
  subject: { type: String, required: true, maxlength: 150 },
  description: { type: String, required: true, maxlength: 2000 },
  screenshots: [{ type: String }],                // upload URLs, max 3
  priority: {
    type: String,
    enum: ['normal', 'urgent'],
    default: 'normal'
  },
  status: {
    type: String,
    enum: ['open', 'in_progress', 'awaiting_reply', 'resolved', 'closed'],
    default: 'open'
  },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'Admin' },
  assignedToName: { type: String },
  messages: [{
    sender: { type: String, enum: ['owner', 'admin'] },
    senderName: { type: String },
    body: { type: String, maxlength: 2000 },
    attachments: [{ type: String }],
    timestamp: { type: Date, default: Date.now }
  }],
  internalNotes: [{
    body: { type: String },
    addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
    addedByName: { type: String },
    timestamp: { type: Date, default: Date.now }
  }],
  firstResponseAt: { type: Date },
  resolvedAt: { type: Date },
  satisfaction: {
    rating: { type: Number, min: 1, max: 5 },
    comment: { type: String, maxlength: 500 }
  },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date }
}
// Index: { restaurantId: 1, status: 1 }, { assignedTo: 1, status: 1 }
```

### 6.2 Restaurant-Side Support (Owner Dashboard)

**New section in owner sidebar: "Help & Support"**

**Raise a Ticket form:**
- Category (required, enum select)
- Subject (required, max 150 chars)
- Description (required, max 2000 chars)
- Screenshots (optional, up to 3, uses existing image upload infrastructure)
- Priority (normal/urgent)

**My Tickets list:**
- Shows own submitted tickets with status badge
- Click to open ticket detail with conversation thread
- Owner can reply (adds message with `sender: 'owner'`), which auto-changes status back to `open` if it was `awaiting_reply`
- Notification badge on sidebar when agent replies (unread messages)
- Optional email notification when agent replies (uses existing email service)

**After resolution:** satisfaction survey prompt — rating (1-5 stars) + optional comment. Stored on ticket.

### 6.3 Unified Support Queue (Superadmin Side)

Complaints (from customer complaint flow) and tickets (from restaurant owners) appear in the **same queue**, distinguished by type badge.

**API response format:** `GET /superadmin/support-queue` returns a unified array where each item has a `type` discriminator field (`'complaint'` or `'ticket'`), a common set of fields (`id`, `restaurantId`, `restaurantName`, `status`, `priority`, `assignedTo`, `createdAt`, `firstResponseAt`, `category`), and type-specific fields nested under `complaint` or `ticket` keys. This avoids forcing the client to merge two separate arrays.
- **Complaint** (orange badge) — existing complaint documents
- **Ticket** (blue badge) — SupportTicket documents

**Two view modes (toggle):**

**Kanban view — 4 columns:**

| Open | Investigating / In Progress | Escalated / Awaiting Reply | Resolved |
|------|---------------------------|---------------------------|----------|
| Cards: restaurant name, type badge, category, elapsed time, priority, SLA indicator | Assigned agent, last update | Escalation reason or "waiting on owner" | Resolution summary |

**Table view:** same data as sortable columns. Some agents prefer density.

**Complaint/Ticket Detail (side drawer):**
- **For complaints:** order details (items, total, table/token, time), customer info, complaint description, photos, category
- **For tickets:** subject, description, screenshots, category, priority
- **Shared context panel:** restaurant health score, warning count, recent complaint/ticket history, plan status
- **Pattern alert banner:** auto-detected. "This is the 4th 'Food Quality' complaint for this restaurant in 14 days"
- **Actions:** change status, assign to agent, escalate, add internal note
- **Conversation thread (tickets only):** messages between owner and admin. Messages with `sender: 'admin'` visible to owner. Internal notes separate and admin-only.
- **Resolution form:** resolution type enum (`refund`, `apology`, `warning_issued`, `bug_fixed`, `feature_noted`, `no_action`), summary text

### 6.4 SLA Tracking

Configurable via PlatformConfig (root only). Defaults:

| Type | Priority | First Response | Resolution |
|------|----------|---------------|------------|
| Complaint | — | 2 hours | 24 hours |
| Ticket: billing | urgent | 1 hour | 4 hours |
| Ticket: technical | urgent | 2 hours | 8 hours |
| Ticket: any | normal | 4 hours | 48 hours |

**Visual indicators on queue cards:**
- Green: within SLA
- Yellow: >75% of SLA time elapsed
- Red: SLA breached

SLA breaches appear in dashboard "Needs Attention" section. `firstResponseAt` set when agent first changes status or adds a message/note.

### 6.5 Proactive Restaurant Monitoring

**Churn risk alerts** — daily cron generates `Alert` entries:

```js
// Stored in-memory or lightweight collection, cleared when dismissed
{
  type: String,       // 'no_orders', 'volume_drop', 'no_login', 'health_decline', 'trial_expiring'
  restaurantId: ObjectId,
  restaurantName: String,
  message: String,
  severity: String,   // 'warning', 'critical'
  dismissedBy: ObjectId,
  createdAt: Date
}
```

| Signal | Threshold | Severity | Message |
|--------|-----------|----------|---------|
| No orders | 7 days (had orders before) | critical | "Restaurant X went silent — 0 orders in 7 days" |
| Order volume drop | >50% week-over-week | warning | "Orders dropped 60% at Restaurant X" |
| Owner not logging in | 14 days | warning | "Owner hasn't logged in for 2 weeks" |
| Health score decline | Dropped from green to red | critical | "Health score dropped to 35 (was 75)" |
| Trial expiring | 3 days remaining, not converted | warning | "Trial expires in 3 days, no conversion signal" |

**Alerts page (sidebar item):**
- List of active alerts, grouped by severity
- Each alert has: restaurant link, dismiss button, quick action links (view restaurant, send message, add note)
- Badge count on sidebar nav item
- Not email/push to admins (yet) — in-panel only

### 6.6 Role Visibility

- **Root:** everything + SLA configuration + alert configuration
- **Support:** full complaints/tickets access, alerts, read-only restaurant view, internal notes, respond to tickets
- **Sales:** no access to support operations

---

## 7. Sales Pipeline

### 7.1 Lead Model (Enhanced)

Extend existing Lead model:

```js
{
  // Existing fields (kept)
  name: String,
  restaurantName: String,
  email: String,
  phone: String,
  city: String,
  tableCount: Number,
  // `status` field is DEPRECATED — replaced by `pipelineStatus` below.
  // Migration: map existing status values to pipelineStatus
  //   'new' → 'new', 'contacted' → 'contacted', 'qualified' → 'demo_done',
  //   'converted' → 'converted', 'lost' → 'lost'.
  // After migration, remove `status` field from schema.
  // `notes` field is DEPRECATED — replaced by `notesList` array below.
  // Migration: if `notes` is non-empty, create one notesList entry with body=notes, addedBy=null.
  createdAt: Date,

  // New fields
  segment: {
    type: String,
    enum: ['cafe', 'qsr', 'cloud_kitchen', 'restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel', 'other']
  },
  estimatedMonthlyRevenue: Number,
  source: {
    type: String,
    enum: ['website', 'manual', 'referral', 'event', 'social', 'other'],
    default: 'website'
  },
  // Migration: existing free-text `source` values mapped to enum.
  // Any value not matching the enum → set to 'other'.
  // Run migration script before deploying new schema validation.
  referredBy: { type: Schema.Types.ObjectId, ref: 'Restaurant' },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'Admin' },
  assignedToName: String,
  pipelineStatus: {
    type: String,
    enum: ['new', 'contacted', 'demo_scheduled', 'demo_done', 'negotiating', 'converted', 'lost'],
    default: 'new'
  },
  notesList: [{
    body: String,
    addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
    addedByName: String,
    timestamp: { type: Date, default: Date.now }
  }],
  followUps: [{
    scheduledAt: Date,
    type: { type: String, enum: ['call', 'email', 'whatsapp', 'demo'] },
    completed: { type: Boolean, default: false },
    completedAt: Date,
    outcome: String,
    addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' }
  }],
  convertedToRestaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant' },
  convertedAt: { type: Date },                     // set when pipelineStatus → 'converted'. Used for avg-days-to-convert metric.
  lostAt: { type: Date },                           // set when pipelineStatus → 'lost'
  lostReason: {
    type: String,
    enum: ['too_expensive', 'not_ready', 'chose_competitor', 'no_response', 'not_a_fit', 'other']
  },
  lostComment: String,
  stageEnteredAt: { type: Date, default: Date.now },  // tracks when current pipeline stage was entered
  updatedAt: Date
}
// Index: { pipelineStatus: 1, assignedTo: 1 }
```

### 7.2 Lead Sources

Leads enter from:
- **Website form** — existing demo/contact form. Sets `source: 'website'`.
- **Manual entry** — sales agent adds from phone call, WhatsApp, event. Sets `source: 'manual'` (or `'event'`, `'social'`).
- **Referral** — existing restaurant owner refers someone. Sets `source: 'referral'`, `referredBy: restaurantId`.

### 7.3 Pipeline View

**Kanban board — 7 columns:**
```
New → Contacted → Demo Scheduled → Demo Done → Negotiating → Converted → Lost
```

**Each card shows:**
- Restaurant name (or contact name if no restaurant name)
- Segment badge
- City
- Days in current stage (calculated from `stageEnteredAt`)
- Next follow-up date (if scheduled, highlighted red if overdue)
- Assigned agent avatar/initials

**Interactions:**
- Drag card to move between stages
- Moving to "Converted": prompts "Create restaurant now?" → navigates to Create Restaurant page pre-filled with lead data (name, email, phone, city, segment). On save, sets `convertedToRestaurantId`.
- Moving to "Lost": requires `lostReason` (enum select) + optional `lostComment`

**Filters:** assigned agent, segment, source, date range

### 7.4 Lead Detail (Side Drawer)

- Contact info: name, restaurant name, email, phone, city, segment, estimated tables/revenue
- Source + referral info
- Pipeline status with stage history
- Notes thread (timestamped, per-agent)
- Follow-ups list (scheduled + completed)
- If converted: link to created restaurant

### 7.5 Follow-Up System

**Schedule a follow-up** on any lead:
- Type: call, email, WhatsApp, demo
- Date + time
- Created by current admin

**Today's Follow-ups widget** (on Sales dashboard and Pipeline page sidebar):
- List of all follow-ups due today across all leads (filtered by assigned agent for sales role)
- Mark as done → record outcome text
- Overdue follow-ups (past date, not completed) highlighted red at top

No automated email/push reminders — in-panel list only.

### 7.6 Conversion Analytics

**Funnel metrics (top of Pipeline page):**

| Metric | Calculation |
|--------|------------|
| Total leads | Count in selected date range |
| Conversion rate | Converted / (Converted + Lost) × 100 |
| Avg days to convert | Average of (convertedAt - createdAt) for converted leads |
| Avg days per stage | Average time spent in each pipeline stage |
| Lead source breakdown | Bar chart: count by source |
| Segment conversion | Which segments convert best (conversion rate per segment) |

**Lost analysis:**
- Pie chart of `lostReason` distribution
- Answers: losing on price? Timing? Competition?

### 7.7 Sales Dashboard (Sales Role Home Screen)

Instead of the full Command Center, sales agents see:
- **Today's follow-ups** (top priority, most actionable)
- **Pipeline summary** (count per stage, as a horizontal bar)
- **My leads** (recently updated, assigned to me)
- **Trials expiring** (from restaurant data — conversion opportunities)
- **My conversion rate** (personal performance metric)

### 7.8 Role Visibility

- **Root:** everything + assign leads to sales agents, view all agents' pipelines, full analytics
- **Sales:** full pipeline access, manage own leads, schedule follow-ups, create leads, conversion metrics
- **Support:** no access to sales pipeline

### 7.9 CSV Export (Enhanced)

Current CSV export kept, with new columns: segment, source, pipelineStatus, assignedTo, lostReason, followUp count, days in pipeline.

---

## 8. Communication & Configuration

### 8.1 AdminMessage Model (New)

```js
// server/src/models/AdminMessage.js
{
  restaurantIds: [{ type: Schema.Types.ObjectId, ref: 'Restaurant' }],
  isBroadcast: { type: Boolean, default: false },
  broadcastFilter: {                              // if broadcast, what filter was used
    segment: String,
    planTier: String,
    status: String
  },
  subject: { type: String, required: true, maxlength: 200 },
  body: { type: String, required: true, maxlength: 5000 },
  type: {
    type: String,
    enum: ['info', 'warning', 'action_required'],
    default: 'info'
  },
  channel: {
    type: String,
    enum: ['dashboard', 'email', 'both'],
    default: 'dashboard'
  },
  sentBy: { type: Schema.Types.ObjectId, ref: 'Admin', required: true },
  sentByName: { type: String },
  scheduledFor: { type: Date },                   // null = send immediately
  sentAt: { type: Date },                         // actual send time
  readBy: [{
    restaurantId: { type: Schema.Types.ObjectId },
    readAt: { type: Date }
  }],
  createdAt: { type: Date, default: Date.now }
}
// Index: { restaurantIds: 1 }, { scheduledFor: 1, sentAt: 1 }
```

### 8.2 Direct Messages (to specific restaurants)

- Send from restaurant detail Tab 5, or bulk-select from restaurant list
- Form: subject, body (rich text / markdown), type (info/warning/action_required), channel (dashboard/email/both)
- Dashboard channel: message appears as a notification in owner's dashboard (new `AdminMessages` page in owner sidebar + unread badge count)
- Email channel: sends via existing email service
- Both: does both

### 8.3 Broadcast Announcements

- Target: all restaurants, or filtered by segment/plan tier/status
- Same form as direct message + target filter selector
- At send time: resolves filter to restaurant IDs and stores them (so the message is immutable after send)
- **Scheduled send:** set a future date/time. Cron picks up unsent broadcasts where `scheduledFor <= now && sentAt == null`
- Appears as dismissible banner at top of owner dashboard (highest priority `action_required` type, lowest `info`)

### 8.4 Owner Dashboard — Messages Page

New page in owner sidebar: "Messages" (with unread count badge)
- List of all messages from platform admin, newest first
- Unread indicator (dot/bold)
- Click to expand: subject, body, type badge, sent date
- Mark as read on open (calls `PATCH /restaurants/me/messages/:id/read`)

### 8.5 Internal Notes (Unified View)

Already stored per-restaurant (Section 3.1). Adding a unified view for root admin:

- **All Notes page** — table of all internal notes across all restaurants
- Filters: restaurant, author (admin), date range
- Useful for root to review what support/sales agents are recording
- Notes are never visible to restaurant owners

### 8.6 Global Configuration (Root Only)

**PlatformConfig Model (New — singleton document):**

```js
// server/src/models/PlatformConfig.js
{
  _id: { type: String, default: 'global' },         // singleton pattern: string _id, not ObjectId
  sla: {
    complaint: { firstResponse: 120, resolution: 1440 },        // minutes
    ticket_billing_urgent: { firstResponse: 60, resolution: 240 },
    ticket_technical_urgent: { firstResponse: 120, resolution: 480 },
    ticket_normal: { firstResponse: 240, resolution: 2880 }
  },
  warningAutoSuspendThreshold: { type: Number, default: 3 },
  trialDefaults: {
    durationDays: { type: Number, default: 14 },
    tableLimit: { type: Number, default: 2 }
  },
  overdueGracePeriodDays: { type: Number, default: 15 },
  auditRetentionMonths: { type: Number, default: 12 },
  healthScoreWeights: {
    orderActivity: { type: Number, default: 30 },
    featureAdoption: { type: Number, default: 25 },
    lastLogin: { type: Number, default: 20 },
    paymentStatus: { type: Number, default: 15 },
    complaintRate: { type: Number, default: 10 }
  },
  maintenanceMode: {
    enabled: { type: Boolean, default: false },
    message: { type: String, default: 'We are currently undergoing maintenance. Please check back shortly.' }
  },
  branding: {
    platformName: { type: String, default: 'RestroBomb' },
    supportEmail: { type: String },
    logoUrl: { type: String }
  },
  featureFlags: [{
    key: { type: String, required: true },
    enabled: { type: Boolean, default: true },
    betaRestaurantIds: [{ type: Schema.Types.ObjectId }],
    description: { type: String }
  }],
  updatedAt: Date
}
```

**Settings page (root only):**
- Organized in sections: SLA, Warnings, Trials, Payments, Health Score, Maintenance, Branding, Feature Flags
- Each section is a collapsible card with form fields
- Save button per section (not whole-page save)
- All changes audit-logged

### 8.7 Feature Flags

Global kill switches and beta toggles, separate from plan features:

- **Kill switch:** set `enabled: false` → feature disabled platform-wide regardless of plan
- **Beta flag:** set `enabled: true`, add specific `betaRestaurantIds` → only those restaurants get the feature (still requires plan feature too)
- Checked alongside plan feature checks. New function `isFeatureEnabled(key, restaurantId)` lives in `server/src/services/featureFlag.service.js`. The existing `requirePlanFeature` middleware in `planFeatures.js` is updated to also call `isFeatureEnabled` — so controllers don't need to make both checks manually. If the feature flag is disabled (kill switch), the middleware returns 503 with `{ error: 'Feature temporarily unavailable' }`.
- Use cases: disable AI features if Claude API is down, beta-test new features with select restaurants

**Feature Flags UI:**
- Table: key, description, enabled (toggle), beta restaurants (multi-select), last changed
- Add new flag: key + description
- Toggle inline

### 8.8 Role Visibility

- **Root:** everything — messaging, broadcasts, config, feature flags, all notes
- **Support:** send direct messages to restaurants (from complaint/ticket context), view & add internal notes
- **Sales:** send direct messages (from lead/onboarding context), view & add internal notes
- Neither support nor sales can access global config or feature flags

---

## 9. Shared UI Framework

### 9.1 Layout

- **Sidebar (left):** collapsible, role-filtered. Each role sees only their permitted nav items.
- **Top bar:** admin display name + role badge, global search input, notification bell (alerts + SLA breaches count), logout
- **Content area:** consistent page structure across all modules

**Sidebar nav items by role:**

| Nav Item | Root | Support | Sales |
|----------|------|---------|-------|
| Dashboard | Yes | Yes | Yes (sales variant) |
| Restaurants | Yes | Yes (read-heavy) | Yes (create + list; detail view limited to Tab 1 Overview + Tab 5 Communication) |
| Payments | Yes | No | No |
| Revenue | Yes | No | No |
| Support Queue | Yes | Yes | No |
| Alerts | Yes | Yes | No |
| Pipeline | Yes | No | Yes |
| Messages | Yes | Yes | Yes |
| Audit Log | Yes | No | No |
| Admins | Yes | No | No |
| Settings | Yes | No | No |

### 9.2 Global Search

Search bar in top nav. Searches across:
- Restaurants: by name, owner email, owner phone, slug
- Orders: by orderNumber
- Complaints/Tickets: by ID or restaurant name
- Leads: by name, restaurant name, email, phone

Returns grouped results: "Restaurants (3)", "Orders (1)", "Leads (2)". Click navigates to detail view.

Implementation: `GET /superadmin/search?q=term` — server-side, queries multiple collections with `$regex` (case-insensitive). Limited to 5 results per category.

### 9.3 Consistent Page Patterns

Every page follows one of these patterns:

**List page:** PageHeader (title + description + action button) → Filters bar → Data table/Kanban → Pagination

**Detail page:** PageHeader (back link + title) → Tab bar → Tab content (cards, tables, forms)

**Dashboard page:** Metrics cards row → Charts row → Action tables row

### 9.4 Notification Bell

Shows count of:
- Unresolved SLA breaches
- Active churn risk alerts (not dismissed)
- Pending scheduled broadcasts

Dropdown shows recent items. Click navigates to relevant page.

---

## 10. API Endpoints Summary

### New Endpoints

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| **Admin Management** | | | |
| GET | `/superadmin/admins` | Root | List all admins |
| POST | `/superadmin/admins` | Root | Create admin |
| PATCH | `/superadmin/admins/:id` | Root | Update admin (deactivate, reset password, change role) |
| PATCH | `/superadmin/admins/me/password` | Any admin | Change own password |
| **Dashboard** | | | |
| GET | `/superadmin/dashboard` | Any admin | Aggregated dashboard data (role-filtered server-side) |
| GET | `/superadmin/search` | Any admin | Global search |
| **Restaurant (enhanced)** | | | |
| GET | `/superadmin/restaurants/:id` | Any admin | Individual restaurant detail (overview, plan, stats) |
| GET | `/superadmin/restaurants/:id/dashboard-snapshot` | Root, Support | Read-only restaurant dashboard data |
| GET | `/superadmin/restaurants/:id/timeline` | Any admin | Activity timeline |
| POST | `/superadmin/restaurants/:id/notes` | Any admin | Add internal note |
| PATCH | `/superadmin/restaurants/:id/test-store` | Root | Toggle test store |
| **Financial** | | | |
| GET | `/superadmin/payments` | Root | List all payments |
| POST | `/superadmin/payments` | Root | Record a payment |
| DELETE | `/superadmin/payments/:id` | Root | Delete a payment |
| POST | `/superadmin/payments/:id/invoice` | Root | Generate & email invoice |
| GET | `/superadmin/revenue` | Root | Revenue analytics data |
| **Support** | | | |
| GET | `/superadmin/support-queue` | Root, Support | Unified complaints + tickets |
| PATCH | `/superadmin/tickets/:id` | Root, Support | Update ticket (status, assign, reply) |
| POST | `/superadmin/tickets/:id/reply` | Root, Support | Reply to ticket (visible to owner) |
| POST | `/superadmin/tickets/:id/notes` | Root, Support | Add internal note |
| GET | `/superadmin/alerts` | Root, Support | List active alerts |
| PATCH | `/superadmin/alerts/:id/dismiss` | Root, Support | Dismiss alert |
| **Sales** | | | |
| GET | `/superadmin/leads` | Root, Sales | List leads (enhanced) |
| POST | `/superadmin/leads` | Root, Sales | Create lead manually |
| PATCH | `/superadmin/leads/:id` | Root, Sales | Update lead (status, assign, notes) |
| POST | `/superadmin/leads/:id/follow-ups` | Root, Sales | Schedule follow-up |
| PATCH | `/superadmin/leads/:id/follow-ups/:fid` | Root, Sales | Complete follow-up |
| GET | `/superadmin/leads/analytics` | Root, Sales | Conversion funnel data |
| **Communication** | | | |
| GET | `/superadmin/messages` | Any admin | List sent messages |
| POST | `/superadmin/messages` | Any admin | Send message (direct or broadcast) |
| GET | `/superadmin/notes` | Root | All internal notes (unified view) |
| **Config** | | | |
| GET | `/superadmin/config` | Root | Get platform config |
| PATCH | `/superadmin/config` | Root | Update platform config section |
| GET | `/superadmin/feature-flags` | Root | List feature flags |
| PATCH | `/superadmin/feature-flags/:key` | Root | Toggle/update feature flag |
| **Audit** | | | |
| GET | `/superadmin/audit-log` | Root | List audit entries (filterable) |
| GET | `/superadmin/audit-log/export` | Root | CSV export |

### Restaurant-Side Endpoints (Owner/Staff)

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/restaurants/me/support-tickets` | Owner+ | List own tickets |
| POST | `/restaurants/me/support-tickets` | Owner+ | Raise a ticket |
| GET | `/restaurants/me/support-tickets/:id` | Owner+ | Ticket detail |
| POST | `/restaurants/me/support-tickets/:id/reply` | Owner+ | Reply to ticket |
| POST | `/restaurants/me/support-tickets/:id/satisfaction` | Owner+ | Submit satisfaction rating |
| GET | `/restaurants/me/messages` | Owner+ | List admin messages |
| PATCH | `/restaurants/me/messages/:id/read` | Owner+ | Mark message as read |

### Modified Endpoints

| Method | Path | Changes |
|--------|------|---------|
| POST | `/auth/superadmin/login` | Support `role` field in JWT, track `lastLoginAt`, failed attempt lockout |
| GET | `/superadmin/restaurants` | Add health score, payment status, test store filtering |
| PATCH | `/superadmin/restaurants/:id` | Plan editing in all states (trial, active, overdue, suspended, churned) |
| POST | `/superadmin/restaurants/:id/warn` | Warning reason (required), email toggle, grace period option |
| GET | `/superadmin/complaints` | Merged into unified support queue |

---

## 11. New Models Summary

| Model | Collection | Purpose |
|-------|-----------|---------|
| `AuditLog` | `auditlogs` | All superadmin actions with before/after diffs |
| `Payment` | `payments` | Manual payment recordings |
| `SupportTicket` | `supporttickets` | Owner-raised support tickets with conversation thread |
| `AdminMessage` | `adminmessages` | Direct messages and broadcasts to restaurants |
| `PlatformConfig` | `platformconfigs` | Singleton global configuration |
| `MrrSnapshot` | `mrrsnapshots` | Monthly MRR snapshots for trend chart |
| `Alert` | `alerts` | Proactive churn risk alerts |

### Modified Models

| Model | Changes |
|-------|---------|
| `Admin` | Add `email`, `displayName`, `role` (root/support/sales), `isActive`, `lastLoginAt`, `failedLoginAttempts`, `lockedUntil`, `mustChangePassword`, `createdBy`. Migrate `superadmin` → `root`. |
| `Restaurant` | Add `isTestStore`, `healthScore`, `healthScoreHistory`, `onboardingChecklist`, `activityTimeline`, `internalNotes`, `paymentStatus`, `scheduledSuspensionAt`, `ownerLastLoginAt` |
| `Lead` | Add `segment`, `source` (enum migration), `referredBy`, `assignedTo`, `pipelineStatus` (replaces `status`), `notesList` (replaces `notes`), `followUps`, `convertedToRestaurantId`, `convertedAt`, `lostReason`, `lostAt`, `lostComment`, `stageEnteredAt`. Deprecate and migrate `status` and `notes` fields. |
| `Complaint` | Add `assignedTo`, `assignedToName`, `priority`, `firstResponseAt`, `resolvedAt`, `resolutionType`, `resolutionSummary`, `internalNotes[]` |

---

## 12. New Cron Jobs

| Job | Frequency | Purpose |
|-----|-----------|---------|
| Health score snapshot | Daily (2 AM) | Compute and store health score for all non-test restaurants |
| Overdue payment detection | Daily (6 AM) | Flag restaurants with expired billing periods and no payment |
| Churn risk alert generation | Daily (7 AM) | Generate alerts for no-orders, volume-drop, no-login, health-decline, trial-expiring |
| Scheduled broadcast sender | Every 5 minutes | Send broadcasts where `scheduledFor <= now && sentAt == null` |
| Grace period suspension | Daily (8 AM) | Auto-suspend restaurants past `scheduledSuspensionAt` |
| MRR snapshot | Monthly (1st, 1 AM) | Store monthly MRR breakdown |
| Audit log cleanup | Daily (3 AM) | Archive and delete audit entries older than configured retention period (default 12 months) |
| Onboarding checklist update | Daily (4 AM) | Check restaurant activity and update checklist flags |

---

## 13. Implementation Order

Recommended sequence — each module builds on the previous:

| Order | Module | Depends On | Why This Order |
|-------|--------|-----------|----------------|
| 1 | Auth & Admin Management | — | Foundation: roles, middleware, login. Everything else needs this. |
| 2 | Audit Log | Module 1 | Cross-cutting: every subsequent module uses audit middleware. Build once, use everywhere. |
| 3 | Restaurant Lifecycle | Modules 1-2 | Core module. Health score, detail view, test store, enhanced warnings. Most endpoints touch restaurants. |
| 4 | Command Center Dashboard | Module 3 | Aggregates data from restaurants. Needs health scores and restaurant data to visualize. |
| 5 | Support Operations | Modules 1-3 | Needs restaurant detail view for context. Adds SupportTicket model + owner-side ticket UI. |
| 6 | Financial Operations | Modules 1-3 | Needs restaurant lifecycle for plan/payment status integration. |
| 7 | Sales Pipeline | Modules 1-3 | Needs restaurant create flow for lead conversion. Independent of support/finance. |
| 8 | Communication & Config | Modules 1-3 | Needs restaurant list for message targeting. Config affects all modules but can be added last (hardcode defaults until then). |

---

## 14. What's Explicitly Out of Scope

- Payment gateway integration (Razorpay/Stripe) — manual recording only
- Automated email/push reminders for admins — in-panel alerts only
- Real-time chat between admin and restaurant owner — async ticket thread only
- Mobile-responsive superadmin panel — desktop-only (internal tool)
- Multi-tenant superadmin (multiple platforms) — single platform only
- Automated lead scoring — manual pipeline management only
- Restaurant owner self-service plan changes — all plan changes go through superadmin
- Rider/fleet management from superadmin — stays in restaurant dashboard
- Custom report builder — fixed analytics views only
- Internationalization — English only
