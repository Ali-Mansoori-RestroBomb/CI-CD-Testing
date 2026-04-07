# Superadmin Pipeline Assignee + Custom Permissions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add pipeline lead assignment UI (dropdown to assign leads to admins, "My Leads" filter) and replace hardcoded admin roles with a custom permissions system (checkbox grid when creating admins).

**Architecture:** Two independent features sharing one codebase. Feature 1 (Pipeline Assignee) is UI-only — the backend already supports `assignedTo` on leads. Feature 2 (Custom Permissions) modifies the Admin model to add a `permissions` array, updates middleware to check permissions instead of role for route access, updates the JWT to include permissions, and adds a checkbox grid UI in admin creation.

**Tech Stack:** Node.js/Express (server), Mongoose (models), React + Tailwind (client), JWT auth

---

## File Map

### Feature 1: Pipeline Assignee UI
- **Modify:** `client/src/pages/superadmin/PipelinePage.jsx` — Add assignee filter toggle + assign dropdown on lead cards
- **Modify:** `client/src/pages/superadmin/LeadDetailDrawer.jsx` — Add assignee dropdown in detail view

### Feature 2: Custom Admin Permissions
- **Modify:** `server/src/models/Admin.js` — Add `permissions: [String]` field
- **Modify:** `server/src/middleware/auth.middleware.js` — Add `requirePermission()` middleware
- **Modify:** `server/src/controllers/adminManagement.controller.js` — Accept `permissions` array in create, add GET `/admins/active` endpoint
- **Modify:** `server/src/controllers/auth.controller.js` — Include `permissions` in JWT payload (superadminLogin)
- **Modify:** `server/src/routes/adminManagement.routes.js` — Add route for active admins list
- **Modify:** `server/src/routes/superadmin.routes.js` — Switch routes from role-based to permission-based middleware
- **Modify:** `client/src/pages/superadmin/AdminManagementPage.jsx` — Add permissions checkbox grid in create form

---

## Permission Definitions

These are the permission keys that map to route groups:

| Permission Key | Description | Current Role Requirement |
|---|---|---|
| `dashboard` | View superadmin dashboard | Any admin |
| `leads` | Manage leads & pipeline | Root or Sales |
| `restaurants` | View/manage restaurants | Any admin |
| `complaints` | View/manage complaints | Any admin |
| `alerts` | View/manage alerts | Root or Support |
| `support_queue` | Access support queue | Root or Support |
| `payments` | Record/delete payments | Root only |
| `revenue` | View revenue reports | Root only |
| `admin_management` | Create/manage admins | Root only |

Root admins automatically get ALL permissions regardless of their `permissions` array.

---

### Task 1: Add `permissions` field to Admin model

**Files:**
- Modify: `server/src/models/Admin.js`

- [ ] **Step 1: Add permissions array to Admin schema**

In `server/src/models/Admin.js`, add `permissions` field after `role`:

```javascript
permissions: {
  type: [String],
  enum: [
    'dashboard', 'leads', 'restaurants', 'complaints',
    'alerts', 'support_queue', 'payments', 'revenue', 'admin_management',
  ],
  default: [],
},
```

- [ ] **Step 2: Verify server starts**

Run: `cd server && node --check src/models/Admin.js`
Expected: No errors

- [ ] **Step 3: Commit**

```bash
git add server/src/models/Admin.js
git commit -m "feat: add permissions array to Admin model"
```

---

### Task 2: Add `requirePermission` middleware and update superadmin routes

**Files:**
- Modify: `server/src/middleware/auth.middleware.js`
- Modify: `server/src/routes/superadmin.routes.js`

- [ ] **Step 1: Add `requirePermission` middleware**

In `server/src/middleware/auth.middleware.js`, add after the existing `requireRole` function:

```javascript
/**
 * Permission-based access for admin routes.
 * Root role bypasses all permission checks.
 * Other admins need the specific permission in their JWT permissions array.
 */
export function requirePermission(...perms) {
  return [authenticate, (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    // Root bypasses all permission checks
    if (req.user.role === 'root') return next();
    // Check if user has at least one of the required permissions
    const userPerms = req.user.permissions || [];
    const hasPermission = perms.some((p) => userPerms.includes(p));
    if (!hasPermission) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  }];
}
```

- [ ] **Step 2: Update `authenticate` to include permissions from token**

In the `authenticate` function, update `req.user` assignment to include `permissions`:

```javascript
req.user = {
  id: decoded.id,
  email: decoded.email,
  role: decoded.role,
  restaurantId: decoded.restaurantId || null,
  permissions: decoded.permissions || [],
};
```

- [ ] **Step 3: Update superadmin routes to use `requirePermission`**

In `server/src/routes/superadmin.routes.js`, add the import:

```javascript
import { requireAnyAdmin, requireRootAdmin, requireRootOrSupport, requireRootOrSales, requirePermission } from '../middleware/auth.middleware.js';
```

Then replace route middleware:

| Route | Old Middleware | New Middleware |
|---|---|---|
| `GET /dashboard` | `requireAnyAdmin` | `requirePermission('dashboard')` |
| `GET/PATCH /complaints` | `requireAnyAdmin` | `requirePermission('complaints')` |
| `GET/POST /leads`, `GET /leads/funnel`, all lead sub-routes | `requireRootOrSales` | `requirePermission('leads')` |
| `GET/PATCH/POST /restaurants`, warn, test-store | `requireAnyAdmin` | `requirePermission('restaurants')` (keep `requireRootAdmin` for test-store) |
| `GET /alerts`, count, dismiss | `requireRootOrSupport` | `requirePermission('alerts')` |
| `GET /payments` | `requireAnyAdmin` | `requirePermission('payments')` |
| `POST /payments`, `DELETE /payments` | `requireRootAdmin` | `requirePermission('payments')` |
| `GET /revenue` | `requireRootAdmin` | `requirePermission('revenue')` |
| `PATCH /admins/me/password` | `requireAnyAdmin` | `requirePermission('dashboard')` |
| admin management routes | `requireRootAdmin` | `requirePermission('admin_management')` |

Full updated routes file:

```javascript
router.get('/dashboard', ...requirePermission('dashboard'), getDashboard);

router.get('/complaints', ...requirePermission('complaints'), superadminController.listComplaints);
router.patch('/complaints/:id', ...requirePermission('complaints'), superadminController.updateComplaint);

router.get('/leads', ...requirePermission('leads'), leadController.listLeads);
router.post('/leads', ...requirePermission('leads'), leadController.createLead);
router.get('/leads/funnel', ...requirePermission('leads'), leadController.getFunnelMetrics);
router.get('/leads/:id', ...requirePermission('leads'), leadController.getLeadDetail);
router.patch('/leads/:id', ...requirePermission('leads'), leadController.updateLead);
router.patch('/leads/:id/stage', ...requirePermission('leads'), leadController.updateStage);
router.post('/leads/:id/notes', ...requirePermission('leads'), leadController.addNote);
router.post('/leads/:id/follow-ups', ...requirePermission('leads'), leadController.addFollowUp);
router.patch('/leads/:id/follow-ups/:followUpId/complete', ...requirePermission('leads'), leadController.completeFollowUp);

router.get('/restaurants', ...requirePermission('restaurants'), superadminController.listRestaurants);
router.patch('/restaurants/:id', ...requirePermission('restaurants'), superadminController.updateRestaurant);
router.post('/restaurants/:id/warn', ...requirePermission('restaurants'), superadminController.issueWarning);
router.post('/restaurants', ...requirePermission('restaurants'), superadminController.createRestaurant);
router.patch('/restaurants/:id/test-store', ...requirePermission('admin_management'), superadminController.toggleTestStore);
router.use('/restaurants/:id', restaurantDetailRouter);
router.use('/support-queue', supportQueueRouter);

router.get('/alerts', ...requirePermission('alerts'), alertController.listAlerts);
router.get('/alerts/count', ...requirePermission('alerts'), alertController.getAlertCount);
router.patch('/alerts/:id/dismiss', ...requirePermission('alerts'), alertController.dismissAlert);

router.get('/payments', ...requirePermission('payments'), superadminPaymentController.listPayments);
router.post('/payments', ...requirePermission('payments'), superadminPaymentController.recordPayment);
router.delete('/payments/:paymentId', ...requirePermission('payments'), superadminPaymentController.deletePayment);
router.get('/revenue', ...requirePermission('revenue'), superadminPaymentController.getRevenue);

router.patch('/admins/me/password', ...requirePermission('dashboard'), changeAdminPassword);
router.use('/admins', adminManagementRouter);
```

- [ ] **Step 4: Update adminManagement routes to use `requirePermission`**

In `server/src/routes/adminManagement.routes.js`:

```javascript
import { requirePermission } from '../middleware/auth.middleware.js';

const router = Router();

router.get('/', ...requirePermission('admin_management'), listAdmins);
router.post('/', ...requirePermission('admin_management'), createAdmin);
router.patch('/:id/deactivate', ...requirePermission('admin_management'), deactivateAdmin);
router.patch('/:id/reset-password', ...requirePermission('admin_management'), resetAdminPassword);
```

- [ ] **Step 5: Verify server starts**

Run: `cd server && node --check src/routes/superadmin.routes.js`
Expected: No errors

- [ ] **Step 6: Commit**

```bash
git add server/src/middleware/auth.middleware.js server/src/routes/superadmin.routes.js server/src/routes/adminManagement.routes.js
git commit -m "feat: add requirePermission middleware and update superadmin routes"
```

---

### Task 3: Include permissions in JWT and update create admin controller

**Files:**
- Modify: `server/src/controllers/auth.controller.js`
- Modify: `server/src/controllers/adminManagement.controller.js`

- [ ] **Step 1: Include permissions in superadmin JWT**

In `server/src/controllers/auth.controller.js`, find the `superadminLogin` function where it signs the token (around line 251):

```javascript
const token = signToken(
  { id: admin._id.toString(), email: admin.email || admin.username, role: admin.role },
  '8h'
);
```

Replace with:

```javascript
const token = signToken(
  {
    id: admin._id.toString(),
    email: admin.email || admin.username,
    role: admin.role,
    permissions: admin.role === 'root'
      ? ['dashboard', 'leads', 'restaurants', 'complaints', 'alerts', 'support_queue', 'payments', 'revenue', 'admin_management']
      : (admin.permissions || []),
  },
  '8h'
);
```

- [ ] **Step 2: Update createAdmin to accept permissions**

In `server/src/controllers/adminManagement.controller.js`, update the `createAdmin` function:

Replace:
```javascript
const { username, email, displayName, role } = req.body;
if (!username || !email || !displayName || !role) {
  return res.status(400).json({ error: 'username, email, displayName, role required' });
}
if (!['support', 'sales'].includes(role)) {
  return res.status(400).json({ error: 'role must be support or sales' });
}
```

With:
```javascript
const { username, email, displayName, role, permissions } = req.body;
if (!username || !email || !displayName || !role) {
  return res.status(400).json({ error: 'username, email, displayName, role required' });
}
if (!['support', 'sales'].includes(role)) {
  return res.status(400).json({ error: 'role must be support or sales' });
}
const VALID_PERMISSIONS = ['dashboard', 'leads', 'restaurants', 'complaints', 'alerts', 'support_queue', 'payments', 'revenue', 'admin_management'];
const validatedPermissions = Array.isArray(permissions)
  ? permissions.filter((p) => VALID_PERMISSIONS.includes(p))
  : [];
```

Then in the `Admin.create()` call, add `permissions: validatedPermissions`:

```javascript
const admin = await Admin.create({
  username,
  email,
  displayName,
  role,
  permissions: validatedPermissions,
  passwordHash,
  mustChangePassword: true,
  isActive: true,
  createdBy: req.user.id,
});
```

Also update the response to include `permissions`:

```javascript
res.status(201).json({
  id: admin._id,
  username: admin.username,
  email: admin.email,
  displayName: admin.displayName,
  role: admin.role,
  permissions: admin.permissions,
  isActive: admin.isActive,
  mustChangePassword: admin.mustChangePassword,
  createdAt: admin.createdAt,
});
```

- [ ] **Step 3: Add active admins endpoint for assignee dropdowns**

In `server/src/controllers/adminManagement.controller.js`, add:

```javascript
/** GET /superadmin/admins/active — any admin with leads permission */
export async function listActiveAdmins(req, res, next) {
  try {
    const admins = await Admin.find({ isActive: true }, '_id displayName role').sort({ displayName: 1 }).lean();
    res.json(admins);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Add route for active admins**

In `server/src/routes/adminManagement.routes.js`, add the import for `listActiveAdmins` and add the route BEFORE the parameterized routes:

```javascript
import {
  listAdmins,
  listActiveAdmins,
  createAdmin,
  deactivateAdmin,
  resetAdminPassword,
} from '../controllers/adminManagement.controller.js';

// Active admins list (for assignee dropdowns) — any admin with leads permission can see
router.get('/active', ...requirePermission('leads'), listActiveAdmins);

router.get('/', ...requirePermission('admin_management'), listAdmins);
router.post('/', ...requirePermission('admin_management'), createAdmin);
```

- [ ] **Step 5: Verify server starts**

Run: `cd server && node --check src/controllers/adminManagement.controller.js && node --check src/controllers/auth.controller.js`
Expected: No errors

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/auth.controller.js server/src/controllers/adminManagement.controller.js server/src/routes/adminManagement.routes.js
git commit -m "feat: permissions in JWT, accept permissions in createAdmin, active admins endpoint"
```

---

### Task 4: Pipeline assignee UI — "My Leads" filter + assign dropdown on kanban

**Files:**
- Modify: `client/src/pages/superadmin/PipelinePage.jsx`

- [ ] **Step 1: Add state for admins list and assignee filter**

In `PipelinePage.jsx`, after the existing state declarations (around line 163), add:

```javascript
const [admins, setAdmins] = useState([]);
const [assigneeFilter, setAssigneeFilter] = useState(''); // '' = all, 'me' = my leads, or admin._id
```

- [ ] **Step 2: Fetch active admins on mount**

Add to the `useEffect` or create a new one:

```javascript
useEffect(() => {
  api.get('/superadmin/admins/active').then(({ data }) => setAdmins(data)).catch(() => {});
}, []);
```

- [ ] **Step 3: Add assignee filter to fetchLeads params**

In the `fetchLeads` callback, add the assignee filter:

```javascript
const fetchLeads = useCallback(() => {
  const params = {};
  if (filters.segment) params.segment = filters.segment;
  if (filters.source) params.source = filters.source;
  if (assigneeFilter === 'me') {
    // Get current admin ID from JWT
    const token = localStorage.getItem('tableos-auth');
    if (token) {
      try {
        const payload = JSON.parse(atob(token.split('.')[1]));
        params.assignedTo = payload.id;
      } catch { /* ignore */ }
    }
  } else if (assigneeFilter) {
    params.assignedTo = assigneeFilter;
  }
  Promise.all([
    api.get('/superadmin/leads', { params }),
    api.get('/superadmin/leads/funnel'),
  ]).then(([{ data: l }, { data: m }]) => {
    setLeads(l);
    setMetrics(m);
  }).catch(() => {}).finally(() => setLoading(false));
}, [filters, assigneeFilter]);
```

- [ ] **Step 4: Add "My Leads" toggle and assignee dropdown to filters**

In the filters section (around line 226), add after the existing filter selects:

```jsx
{/* Assignee filter */}
<button
  onClick={() => setAssigneeFilter((prev) => (prev === 'me' ? '' : 'me'))}
  className={`h-8 rounded-full px-3 text-[13px] font-medium transition ${
    assigneeFilter === 'me'
      ? 'bg-gray-900 text-white'
      : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
  }`}
>
  My Leads
</button>
<select
  value={assigneeFilter === 'me' ? '' : assigneeFilter}
  onChange={(e) => setAssigneeFilter(e.target.value)}
  className={`h-8 cursor-pointer appearance-none rounded-full px-3 pr-7 text-[13px] font-medium transition focus:outline-none ${
    assigneeFilter && assigneeFilter !== 'me'
      ? 'bg-primary-500/10 text-primary-600'
      : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
  }`}
  style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 10px center' }}
>
  <option value="">Assignee</option>
  {admins.map((a) => (
    <option key={a._id} value={a._id}>{a.displayName}</option>
  ))}
</select>
```

- [ ] **Step 5: Add quick-assign dropdown to LeadCard**

Update the `LeadCard` component to accept `admins` and `onAssign` props, and add an assign button:

```jsx
function LeadCard({ lead, onClick, admins, onAssign }) {
  const isOverdue = lead.nextFollowUp && !lead.nextFollowUp.completed && new Date(lead.nextFollowUp.scheduledAt) < new Date();
  return (
    <div className="w-full rounded-2xl bg-white p-4 text-left shadow-sm transition hover:shadow-md">
      <button onClick={() => onClick(lead)} className="w-full text-left">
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
      </button>
      {/* Assignee select */}
      <select
        value={lead.assignedTo || ''}
        onChange={(e) => {
          e.stopPropagation();
          const adminId = e.target.value;
          const admin = admins.find((a) => a._id === adminId);
          onAssign(lead._id, adminId || null, admin?.displayName || null);
        }}
        onClick={(e) => e.stopPropagation()}
        className="mt-2 w-full rounded-lg bg-black/[0.03] px-2 py-1 text-[11px] text-gray-500 focus:outline-none focus:ring-1 focus:ring-gray-900/10"
      >
        <option value="">Unassigned</option>
        {admins.map((a) => (
          <option key={a._id} value={a._id}>{a.displayName}</option>
        ))}
      </select>
    </div>
  );
}
```

- [ ] **Step 6: Add handleAssign function and wire props**

In the `PipelinePage` component, add the assign handler:

```javascript
const handleAssign = async (leadId, assignedTo, assignedToName) => {
  try {
    await api.patch(`/superadmin/leads/${leadId}`, { assignedTo, assignedToName });
    fetchLeads();
  } catch { /* ignore */ }
};
```

Update where `LeadCard` is rendered (around line 261) to pass the new props:

```jsx
<LeadCard lead={lead} onClick={setSelectedLead} admins={admins} onAssign={handleAssign} />
```

- [ ] **Step 7: Verify the client builds**

Run: `cd client && npx vite build 2>&1 | tail -5`
Expected: Build succeeds

- [ ] **Step 8: Commit**

```bash
git add client/src/pages/superadmin/PipelinePage.jsx
git commit -m "feat: pipeline assignee filter and quick-assign on lead cards"
```

---

### Task 5: Add assignee to LeadDetailDrawer

**Files:**
- Modify: `client/src/pages/superadmin/LeadDetailDrawer.jsx`

- [ ] **Step 1: Add admins prop and assignee dropdown to drawer**

Update `LeadDetailDrawer` to accept `admins` prop:

```jsx
export default function LeadDetailDrawer({ leadId, onClose, onUpdated, admins }) {
```

Add an assignee section after the Contact Info block (after line 116):

```jsx
{/* Assignee */}
<div className="rounded-2xl bg-black/[0.02] p-4">
  <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Assigned To</p>
  <select
    value={lead.assignedTo || ''}
    onChange={async (e) => {
      const adminId = e.target.value;
      const admin = (admins || []).find((a) => a._id === adminId);
      try {
        await api.patch(`/superadmin/leads/${leadId}`, {
          assignedTo: adminId || null,
          assignedToName: admin?.displayName || null,
        });
        fetchLead();
      } catch { /* ignore */ }
    }}
    className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
  >
    <option value="">Unassigned</option>
    {(admins || []).map((a) => (
      <option key={a._id} value={a._id}>{a.displayName}</option>
    ))}
  </select>
</div>
```

- [ ] **Step 2: Pass admins to LeadDetailDrawer in PipelinePage**

In `PipelinePage.jsx`, update where `LeadDetailDrawer` is rendered (around line 286):

```jsx
{selectedLead && (
  <LeadDetailDrawer
    leadId={selectedLead._id}
    onClose={() => setSelectedLead(null)}
    onUpdated={() => { setSelectedLead(null); fetchLeads(); }}
    admins={admins}
  />
)}
```

- [ ] **Step 3: Verify the client builds**

Run: `cd client && npx vite build 2>&1 | tail -5`
Expected: Build succeeds

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/superadmin/LeadDetailDrawer.jsx client/src/pages/superadmin/PipelinePage.jsx
git commit -m "feat: assignee dropdown in lead detail drawer"
```

---

### Task 6: Custom permissions checkbox grid in AdminManagementPage

**Files:**
- Modify: `client/src/pages/superadmin/AdminManagementPage.jsx`

- [ ] **Step 1: Add PERMISSIONS constant**

At the top of `AdminManagementPage.jsx`, after the `ROLE_META` constant, add:

```javascript
const PERMISSIONS = [
  { key: 'dashboard', label: 'Dashboard', desc: 'View superadmin dashboard' },
  { key: 'leads', label: 'Leads & Pipeline', desc: 'Manage leads, pipeline, follow-ups' },
  { key: 'restaurants', label: 'Restaurants', desc: 'View and manage restaurants' },
  { key: 'complaints', label: 'Complaints', desc: 'View and manage complaints' },
  { key: 'alerts', label: 'Alerts', desc: 'View and dismiss alerts' },
  { key: 'support_queue', label: 'Support Queue', desc: 'Access support tickets' },
  { key: 'payments', label: 'Payments', desc: 'Record and manage payments' },
  { key: 'revenue', label: 'Revenue', desc: 'View revenue reports' },
  { key: 'admin_management', label: 'Admin Management', desc: 'Create and manage admins' },
];

const ROLE_PRESETS = {
  support: ['dashboard', 'restaurants', 'complaints', 'alerts', 'support_queue'],
  sales: ['dashboard', 'leads', 'restaurants'],
};
```

- [ ] **Step 2: Add permissions to form state**

Update the form state initialization:

```javascript
const [form, setForm] = useState({ username: '', email: '', displayName: '', role: 'support', permissions: [...ROLE_PRESETS.support] });
```

- [ ] **Step 3: Update role selection to pre-fill permissions**

In the role selection buttons (the `['support', 'sales'].map` block), update the `onClick`:

```javascript
onClick={() => setForm((f) => ({ ...f, role: r, permissions: [...ROLE_PRESETS[r]] }))}
```

- [ ] **Step 4: Add permissions checkbox grid after role selector**

After the role selector `<div>` and before the submit buttons `<div>`, add:

```jsx
{/* Permissions grid */}
<div className="sm:col-span-2">
  <label className="mb-2 block text-sm font-medium text-gray-700">Permissions</label>
  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
    {PERMISSIONS.map((perm) => {
      const checked = form.permissions.includes(perm.key);
      return (
        <label
          key={perm.key}
          className={`flex cursor-pointer items-start gap-2.5 rounded-xl border-2 px-3 py-2.5 transition ${
            checked
              ? 'border-gray-900 bg-gray-50'
              : 'border-gray-200 bg-white hover:border-gray-300'
          }`}
        >
          <input
            type="checkbox"
            checked={checked}
            onChange={() => {
              setForm((f) => ({
                ...f,
                permissions: checked
                  ? f.permissions.filter((p) => p !== perm.key)
                  : [...f.permissions, perm.key],
              }));
            }}
            className="mt-0.5 h-4 w-4 rounded border-gray-300 text-gray-900 focus:ring-gray-900"
          />
          <div>
            <span className="block text-sm font-medium text-gray-900">{perm.label}</span>
            <span className="block text-[11px] text-gray-400">{perm.desc}</span>
          </div>
        </label>
      );
    })}
  </div>
</div>
```

- [ ] **Step 5: Include permissions in handleCreate submission**

The `handleCreate` already sends `form` to the API, and the form now includes `permissions`, so this should work automatically. But update the form reset after successful create:

```javascript
setForm({ username: '', email: '', displayName: '', role: 'support', permissions: [...ROLE_PRESETS.support] });
```

- [ ] **Step 6: Show permissions on admin list rows**

In the admin list row, after the `RoleBadge` column, update to show permission count. Replace the role column:

```jsx
{/* Role + Permissions */}
<div className="col-span-2">
  <RoleBadge role={admin.role} />
  {admin.role !== 'root' && admin.permissions?.length > 0 && (
    <p className="mt-1 text-[11px] text-gray-400">{admin.permissions.length} permission{admin.permissions.length !== 1 ? 's' : ''}</p>
  )}
</div>
```

- [ ] **Step 7: Verify the client builds**

Run: `cd client && npx vite build 2>&1 | tail -5`
Expected: Build succeeds

- [ ] **Step 8: Commit**

```bash
git add client/src/pages/superadmin/AdminManagementPage.jsx
git commit -m "feat: custom permissions checkbox grid in admin creation"
```

---

### Task 7: Update existing admin seed/data and support-queue route middleware

**Files:**
- Modify: `server/src/routes/supportQueue.routes.js` (if it uses role-based middleware)

- [ ] **Step 1: Check and update supportQueue routes**

Read `server/src/routes/supportQueue.routes.js` and update any `requireRootOrSupport` to `requirePermission('support_queue')`.

Import `requirePermission` from `'../middleware/auth.middleware.js'`.

Replace all `requireRootOrSupport` with `...requirePermission('support_queue')`.

- [ ] **Step 2: Check restaurantDetail routes for admin middleware**

Read `server/src/routes/restaurantDetail.routes.js` — if it uses admin middleware like `requireAnyAdmin` or `requireRootOrSupport`, update to `requirePermission('restaurants')`.

- [ ] **Step 3: Verify server starts end-to-end**

Run: `cd server && timeout 5 node server.js 2>&1 || true`
Expected: Server starts without errors (will timeout after 5s, that's fine)

- [ ] **Step 4: Commit**

```bash
git add server/src/routes/supportQueue.routes.js server/src/routes/restaurantDetail.routes.js
git commit -m "feat: update remaining routes to permission-based middleware"
```

---

### Task 8: Handle backward compatibility for existing admins

**Files:**
- Modify: `server/src/controllers/auth.controller.js`

- [ ] **Step 1: Auto-assign default permissions on login if empty**

In `superadminLogin` in `auth.controller.js`, after fetching the admin and before signing the token, add a migration step for admins that have no permissions set:

```javascript
// Backfill permissions for existing admins that were created before the permissions feature
if (admin.role !== 'root' && (!admin.permissions || admin.permissions.length === 0)) {
  const defaults = {
    support: ['dashboard', 'restaurants', 'complaints', 'alerts', 'support_queue'],
    sales: ['dashboard', 'leads', 'restaurants'],
  };
  admin.permissions = defaults[admin.role] || ['dashboard'];
  await admin.save();
}
```

This ensures existing admins get default permissions based on their role the first time they log in after the upgrade.

- [ ] **Step 2: Verify server starts**

Run: `cd server && node --check src/controllers/auth.controller.js`
Expected: No errors

- [ ] **Step 3: Commit**

```bash
git add server/src/controllers/auth.controller.js
git commit -m "feat: backfill default permissions for existing admins on login"
```
