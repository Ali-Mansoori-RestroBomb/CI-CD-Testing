# Superadmin Panel — Phase 1: Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the single `superadmin` role with a proper 3-role RBAC system (root/support/sales), add audit logging, and build the Admin Management page — the foundation every other superadmin phase depends on.

**Architecture:** Extend the existing `Admin` model with role, display fields, and lockout. Add a new `requireRole` middleware alongside the existing `authorize` (which stays for restaurant roles). Add an `AuditLog` model + `req.audit()` helper injected by middleware. Migrate existing `superadmin` role → `root`. Build Admin Management UI (root-only).

**Tech Stack:** Node.js + Express + Mongoose (server), React + Zustand + Tailwind (client dashboard). No new npm packages needed.

---

## File Map

### New Files
- `server/src/models/AuditLog.js` — audit log model
- `server/src/middleware/adminAudit.middleware.js` — injects `req.audit()` helper
- `server/src/controllers/adminManagement.controller.js` — CRUD for admin accounts
- `server/src/routes/adminManagement.routes.js` — routes for /superadmin/admins
- `server/scripts/migrate-superadmin-role.js` — one-time migration: 'superadmin' → 'root'
- `client/src/pages/superadmin/AdminManagementPage.jsx` — admin list + create + deactivate UI

### Modified Files
- `server/src/models/Admin.js` — add email, displayName, role enum, lockout fields, mustChangePassword
- `server/src/middleware/auth.middleware.js` — add `requireRole`, `requireAnyAdmin`, `requireRootAdmin`, `requireRootOrSupport`, `requireRootOrSales`
- `server/src/controllers/auth.controller.js` — enhance `superadminLogin` with lockout, lastLoginAt, mustChangePassword check
- `server/src/routes/superadmin.routes.js` — replace `requireSuperadmin` with `requireAnyAdmin`; mount adminManagement router
- `client/src/pages/superadmin/SuperadminLogin.jsx` — handle `mustChangePassword` response
- `client/src/pages/superadmin/SuperadminDashboard.jsx` — show role-aware nav

---

## Task 1: Enhanced Admin Model

**Files:**
- Modify: `server/src/models/Admin.js`

- [ ] **Step 1: Replace Admin model**

```js
// server/src/models/Admin.js
import mongoose from 'mongoose';
const { Schema } = mongoose;

const AdminSchema = new Schema(
  {
    username: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true },
    displayName: { type: String, required: true },
    passwordHash: { type: String, required: true },
    role: {
      type: String,
      enum: ['root', 'support', 'sales'],
      required: true,
    },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date, default: null },
    failedLoginAttempts: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    mustChangePassword: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
  },
  { timestamps: true }
);

AdminSchema.index({ email: 1 }, { unique: true });

export default mongoose.model('Admin', AdminSchema);
```

- [ ] **Step 2: Verify model loads**

```bash
cd server
node --input-type=module <<'EOF'
import './src/models/Admin.js';
console.log('Admin model ok');
EOF
```

Expected: `Admin model ok`

- [ ] **Step 3: Commit**

```bash
git add server/src/models/Admin.js
git commit -m "feat: extend Admin model with RBAC fields and lockout"
```

---

## Task 2: Migrate Existing Admin Role

**Files:**
- Create: `server/scripts/migrate-superadmin-role.js`

- [ ] **Step 1: Create migration script**

```js
// server/scripts/migrate-superadmin-role.js
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

import mongoose from 'mongoose';

await mongoose.connect(process.env.MONGODB_URI);

const Admin = mongoose.model('Admin', new mongoose.Schema({}, { strict: false }));

// Migrate role: 'superadmin' → 'root'
const result = await Admin.updateMany(
  { role: 'superadmin' },
  { $set: { role: 'root' } }
);
console.log(`Migrated ${result.modifiedCount} admin(s) from superadmin → root`);

// Fill required fields for existing admins that lack them
const admins = await Admin.find({ email: { $exists: false } });
for (const admin of admins) {
  await Admin.updateOne(
    { _id: admin._id },
    {
      $set: {
        email: `${admin.username}@restrobomb.com`,
        displayName: admin.username,
        isActive: true,
        mustChangePassword: false,  // existing admins don't need to reset
      }
    }
  );
  console.log(`Patched existing admin: ${admin.username}`);
}

await mongoose.disconnect();
console.log('Migration complete');
```

- [ ] **Step 2: Run migration**

```bash
cd server
node scripts/migrate-superadmin-role.js
```

Expected output:
```
Migrated 1 admin(s) from superadmin → root
Migration complete
```

- [ ] **Step 3: Update seed script**

Open `server/src/seed.js` (or wherever the superadmin seed is). Find where the Admin is created. Update the upsert to use new fields:

```js
await Admin.findOneAndUpdate(
  { username: process.env.SUPERADMIN_USERNAME },
  {
    $set: {
      username: process.env.SUPERADMIN_USERNAME,
      email: process.env.SUPERADMIN_EMAIL || `${process.env.SUPERADMIN_USERNAME}@restrobomb.com`,
      displayName: 'Root Admin',
      role: 'root',
      mustChangePassword: false,
      isActive: true,
    },
    $setOnInsert: {
      passwordHash: await hashPassword(process.env.SUPERADMIN_PASSWORD),
    }
  },
  { upsert: true, new: true }
);
```

- [ ] **Step 4: Commit**

```bash
git add server/scripts/migrate-superadmin-role.js
git commit -m "feat: migrate superadmin role to root, add seed script update"
```

---

## Task 3: RBAC Middleware

**Files:**
- Modify: `server/src/middleware/auth.middleware.js`

- [ ] **Step 1: Add `requireRole` and admin-specific middleware exports**

Open `server/src/middleware/auth.middleware.js`. The existing `authenticate` and `authorize` functions stay unchanged. Add at the bottom of the file:

```js
/**
 * Role check for admin routes (root / support / sales).
 * Use in combination with authenticate: [authenticate, requireRole('root')]
 */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}

// Pre-composed admin middleware
export const requireAnyAdmin = [authenticate, requireRole('root', 'support', 'sales')];
export const requireRootAdmin = [authenticate, requireRole('root')];
export const requireRootOrSupport = [authenticate, requireRole('root', 'support')];
export const requireRootOrSales = [authenticate, requireRole('root', 'sales')];
```

- [ ] **Step 2: Update superadmin.routes.js to use new middleware**

Open `server/src/routes/superadmin.routes.js`. Replace all `requireSuperadmin` with `requireAnyAdmin`:

```js
import {
  requireAnyAdmin,
  requireRootAdmin,
  requireRootOrSupport,
  requireRootOrSales,
} from '../middleware/auth.middleware.js';

// Replace: requireSuperadmin → requireAnyAdmin on all existing routes
router.get('/complaints', requireRootOrSupport, superadminController.listComplaints);
router.patch('/complaints/:id', requireRootOrSupport, superadminController.updateComplaint);
router.get('/leads', requireRootOrSales, superadminController.listLeads);
router.patch('/leads/:id', requireRootOrSales, superadminController.updateLead);
router.get('/restaurants', requireAnyAdmin, superadminController.listRestaurants);
router.patch('/restaurants/:id', requireRootAdmin, superadminController.updateRestaurant);
router.post('/restaurants/:id/warn', requireRootAdmin, superadminController.issueWarning);
router.post('/restaurants', requireRootOrSales, superadminController.createRestaurant);
```

- [ ] **Step 3: Test role enforcement**

```bash
# Login as root (existing admin after migration)
TOKEN=$(curl -s -X POST http://localhost:5000/api/v1/auth/superadmin \
  -H "Content-Type: application/json" \
  -d '{"username":"youradmin","password":"yourpass"}' | jq -r .token)

# Root can access restaurants
curl -s http://localhost:5000/api/v1/superadmin/restaurants \
  -H "Authorization: Bearer $TOKEN" | jq 'length'
# Expected: number >= 0

# Manually modify JWT role to 'support' and try leads (sales-only route)
# Expected: 403 Insufficient permissions
```

- [ ] **Step 4: Commit**

```bash
git add server/src/middleware/auth.middleware.js \
        server/src/routes/superadmin.routes.js
git commit -m "feat: add requireRole RBAC middleware for admin routes"
```

---

## Task 4: Enhanced Login (Lockout + mustChangePassword)

**Files:**
- Modify: `server/src/controllers/auth.controller.js`

- [ ] **Step 1: Replace `superadminLogin` with enhanced version**

Find `superadminLogin` in `server/src/controllers/auth.controller.js` (around line 187). Replace:

```js
export async function superadminLogin(req, res, next) {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password required' });
    }

    const admin = await Admin.findOne({
      $or: [{ username }, { email: username }],
    });

    // Lockout check
    if (admin?.lockedUntil && new Date() < new Date(admin.lockedUntil)) {
      const minutesLeft = Math.ceil((new Date(admin.lockedUntil) - new Date()) / 60000);
      return res.status(429).json({
        error: `Account locked. Try again in ${minutesLeft} minute(s).`,
      });
    }

    if (!admin) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const match = await comparePassword(password, admin.passwordHash);
    if (!match) {
      const attempts = (admin.failedLoginAttempts || 0) + 1;
      const update =
        attempts >= 5
          ? { failedLoginAttempts: 0, lockedUntil: new Date(Date.now() + 15 * 60 * 1000) }
          : { failedLoginAttempts: attempts };
      await Admin.updateOne({ _id: admin._id }, { $set: update });
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (!admin.isActive) {
      return res.status(403).json({ error: 'Account deactivated. Contact root admin.' });
    }

    // Reset lockout on success
    await Admin.updateOne(
      { _id: admin._id },
      { $set: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() } }
    );

    const token = signToken(
      { id: admin._id.toString(), email: admin.email || admin.username, role: admin.role },
      '8h'
    );

    return res.json({
      token,
      user: {
        id: admin._id,
        username: admin.username,
        email: admin.email,
        displayName: admin.displayName,
        role: admin.role,
      },
      mustChangePassword: admin.mustChangePassword === true,
    });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Add change-own-password endpoint**

In the same file, add:

```js
export async function changeAdminPassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'currentPassword and newPassword required' });
    }
    if (String(newPassword).length < 12) {
      return res.status(400).json({ error: 'Password must be at least 12 characters' });
    }

    const admin = await Admin.findById(req.user.id);
    if (!admin) return res.status(404).json({ error: 'Admin not found' });

    const match = await comparePassword(currentPassword, admin.passwordHash);
    if (!match) return res.status(401).json({ error: 'Current password incorrect' });

    admin.passwordHash = await hashPassword(newPassword);
    admin.mustChangePassword = false;
    await admin.save();

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 3: Add route for password change**

In `server/src/routes/superadmin.routes.js`:

```js
import { changeAdminPassword } from '../controllers/auth.controller.js';

router.patch('/admins/me/password', requireAnyAdmin, changeAdminPassword);
```

- [ ] **Step 4: Test lockout**

```bash
# 5 wrong password attempts
for i in 1 2 3 4 5; do
  curl -s -X POST http://localhost:5000/api/v1/auth/superadmin \
    -H "Content-Type: application/json" \
    -d '{"username":"youradmin","password":"wrongpass"}' | jq .error
done

# 6th attempt — should be locked
curl -s -X POST http://localhost:5000/api/v1/auth/superadmin \
  -H "Content-Type: application/json" \
  -d '{"username":"youradmin","password":"wrongpass"}' | jq .error
# Expected: "Account locked. Try again in 15 minute(s)."
```

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/auth.controller.js \
        server/src/routes/superadmin.routes.js
git commit -m "feat: admin login lockout, mustChangePassword, 8h JWT expiry"
```

---

## Task 5: Audit Log Model + Middleware

**Files:**
- Create: `server/src/models/AuditLog.js`
- Create: `server/src/middleware/adminAudit.middleware.js`

- [ ] **Step 1: Create AuditLog model**

```js
// server/src/models/AuditLog.js
import mongoose from 'mongoose';
const { Schema } = mongoose;

const AuditLogSchema = new Schema({
  adminId: { type: Schema.Types.ObjectId, ref: 'Admin', required: true },
  adminName: { type: String, required: true },
  role: { type: String, required: true },
  action: { type: String, required: true },
  category: {
    type: String,
    enum: ['auth', 'restaurant', 'financial', 'support', 'sales', 'communication', 'config', 'admin'],
    required: true,
  },
  targetType: {
    type: String,
    enum: ['restaurant', 'complaint', 'ticket', 'lead', 'payment', 'admin', 'config', 'message', 'broadcast'],
    default: null,
  },
  targetId: { type: Schema.Types.ObjectId, default: null },
  targetLabel: { type: String, default: null },
  details: {
    before: { type: Schema.Types.Mixed, default: null },
    after: { type: Schema.Types.Mixed, default: null },
  },
  ip: { type: String, default: '' },
  userAgent: { type: String, default: '' },
  timestamp: { type: Date, default: Date.now },
});

AuditLogSchema.index({ timestamp: -1 });
AuditLogSchema.index({ adminId: 1, timestamp: -1 });
AuditLogSchema.index({ targetId: 1 });
AuditLogSchema.index({ timestamp: 1 }, { expireAfterSeconds: 365 * 24 * 60 * 60 }); // 12 month TTL

export default mongoose.model('AuditLog', AuditLogSchema);
```

- [ ] **Step 2: Create audit middleware**

```js
// server/src/middleware/adminAudit.middleware.js
import AuditLog from '../models/AuditLog.js';

/**
 * Injects req.audit() helper into all superadmin routes.
 * Usage in controllers:
 *   await req.audit('restaurant.suspend', 'restaurant', 'restaurant', id, 'Pizza Palace', { before, after });
 */
export function injectAuditHelper(req, res, next) {
  req.audit = async (action, category, targetType = null, targetId = null, targetLabel = null, details = {}) => {
    if (!req.user) return;
    try {
      await AuditLog.create({
        adminId: req.user.id,
        adminName: req.user.displayName || req.user.email || req.user.id,
        role: req.user.role,
        action,
        category,
        targetType,
        targetId: targetId || null,
        targetLabel: targetLabel || null,
        details: {
          before: details.before ?? null,
          after: details.after ?? null,
        },
        ip: req.ip || '',
        userAgent: req.headers['user-agent'] || '',
      });
    } catch (err) {
      // Audit failures must never crash the main request
      console.error('[audit] Failed to write audit log:', err.message);
    }
  };
  next();
}
```

- [ ] **Step 3: Apply audit middleware to all superadmin routes**

Open `server/src/routes/superadmin.routes.js`. Add at the top, before any routes:

```js
import { injectAuditHelper } from '../middleware/adminAudit.middleware.js';

// Apply to all superadmin routes
router.use(injectAuditHelper);
```

- [ ] **Step 4: Add audit call to existing login**

In `superadminLogin` in `auth.controller.js`, after the successful login block, fire-and-forget an audit log:

```js
// After updating lastLoginAt, before res.json:
AuditLog.create({
  adminId: admin._id,
  adminName: admin.displayName || admin.username,
  role: admin.role,
  action: 'admin.login',
  category: 'auth',
  ip: req.ip || '',
  userAgent: req.headers['user-agent'] || '',
  timestamp: new Date(),
}).catch(() => {});
```

Also add import at top: `import AuditLog from '../models/AuditLog.js';`

- [ ] **Step 5: Test audit logging**

Login as admin. Check MongoDB:
```bash
node --input-type=module <<'EOF'
import dotenv from 'dotenv'; dotenv.config();
import mongoose from 'mongoose';
await mongoose.connect(process.env.MONGODB_URI);
const AuditLog = (await import('./src/models/AuditLog.js')).default;
const logs = await AuditLog.find().sort({ timestamp: -1 }).limit(3).lean();
console.log(JSON.stringify(logs, null, 2));
await mongoose.disconnect();
EOF
```

Expected: entry with `action: 'admin.login'`, `category: 'auth'`.

- [ ] **Step 6: Commit**

```bash
git add server/src/models/AuditLog.js \
        server/src/middleware/adminAudit.middleware.js \
        server/src/routes/superadmin.routes.js \
        server/src/controllers/auth.controller.js
git commit -m "feat: AuditLog model + req.audit() middleware"
```

---

## Task 6: Admin Management API

**Files:**
- Create: `server/src/controllers/adminManagement.controller.js`
- Create: `server/src/routes/adminManagement.routes.js`

- [ ] **Step 1: Create admin management controller**

```js
// server/src/controllers/adminManagement.controller.js
import Admin from '../models/Admin.js';
import { hashPassword, generateSecurePassword } from '../services/auth.service.js';
import { sendEmail } from '../services/email.service.js';

/** GET /superadmin/admins — root only */
export async function listAdmins(req, res, next) {
  try {
    const admins = await Admin.find({}, '-passwordHash').sort({ createdAt: -1 }).lean();
    res.json(admins);
  } catch (err) {
    next(err);
  }
}

/** POST /superadmin/admins — root only */
export async function createAdmin(req, res, next) {
  try {
    const { username, email, displayName, role } = req.body;
    if (!username || !email || !displayName || !role) {
      return res.status(400).json({ error: 'username, email, displayName, role required' });
    }
    if (!['support', 'sales'].includes(role)) {
      return res.status(400).json({ error: 'role must be support or sales' });
    }

    const tempPassword = generateSecurePassword(14);
    const passwordHash = await hashPassword(tempPassword);

    const admin = await Admin.create({
      username,
      email,
      displayName,
      role,
      passwordHash,
      mustChangePassword: true,
      isActive: true,
      createdBy: req.user.id,
    });

    // Email temp password
    try {
      await sendEmail({
        to: email,
        subject: 'Your RestroBomb Admin Account',
        text: `Hi ${displayName},\n\nYour admin account has been created.\n\nUsername: ${username}\nTemporary password: ${tempPassword}\n\nPlease change your password on first login.\n\nRestroBomb`,
      });
    } catch {
      console.warn('[adminMgmt] Could not email temp password to', email);
    }

    await req.audit('admin.create', 'admin', 'admin', admin._id, displayName, {
      after: { username, email, role },
    });

    res.status(201).json({
      id: admin._id,
      username: admin.username,
      email: admin.email,
      displayName: admin.displayName,
      role: admin.role,
      isActive: admin.isActive,
      mustChangePassword: admin.mustChangePassword,
      createdAt: admin.createdAt,
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Username or email already taken' });
    }
    next(err);
  }
}

/** PATCH /superadmin/admins/:id/deactivate — root only */
export async function deactivateAdmin(req, res, next) {
  try {
    const { id } = req.params;
    if (id === req.user.id) {
      return res.status(403).json({ error: 'Cannot deactivate your own account' });
    }
    const admin = await Admin.findById(id);
    if (!admin) return res.status(404).json({ error: 'Admin not found' });

    admin.isActive = false;
    await admin.save();

    await req.audit('admin.deactivate', 'admin', 'admin', admin._id, admin.displayName);

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/** PATCH /superadmin/admins/:id/reset-password — root only */
export async function resetAdminPassword(req, res, next) {
  try {
    const { id } = req.params;
    const admin = await Admin.findById(id);
    if (!admin) return res.status(404).json({ error: 'Admin not found' });

    const tempPassword = generateSecurePassword(14);
    admin.passwordHash = await hashPassword(tempPassword);
    admin.mustChangePassword = true;
    await admin.save();

    try {
      await sendEmail({
        to: admin.email,
        subject: 'RestroBomb Admin — Password Reset',
        text: `Hi ${admin.displayName},\n\nYour password has been reset.\n\nNew temporary password: ${tempPassword}\n\nPlease change it on next login.\n\nRestroBomb`,
      });
    } catch {
      console.warn('[adminMgmt] Could not email reset password to', admin.email);
    }

    await req.audit('admin.password_reset', 'admin', 'admin', admin._id, admin.displayName);

    res.json({ success: true, tempPassword });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Create admin management router**

```js
// server/src/routes/adminManagement.routes.js
import { Router } from 'express';
import { requireRootAdmin } from '../middleware/auth.middleware.js';
import {
  listAdmins,
  createAdmin,
  deactivateAdmin,
  resetAdminPassword,
} from '../controllers/adminManagement.controller.js';

const router = Router();

router.get('/', requireRootAdmin, listAdmins);
router.post('/', requireRootAdmin, createAdmin);
router.patch('/:id/deactivate', requireRootAdmin, deactivateAdmin);
router.patch('/:id/reset-password', requireRootAdmin, resetAdminPassword);

export default router;
```

- [ ] **Step 3: Mount in superadmin.routes.js**

```js
import adminManagementRouter from './adminManagement.routes.js';

router.use('/admins', adminManagementRouter);
```

- [ ] **Step 4: Test admin CRUD**

```bash
# Create a support admin
curl -s -X POST http://localhost:5000/api/v1/superadmin/admins \
  -H "Authorization: Bearer $ROOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"username":"support1","email":"support@restrobomb.com","displayName":"Support Agent","role":"support"}' \
  | jq '{id: .id, role: .role, mustChangePassword: .mustChangePassword}'
# Expected: { id: "...", role: "support", mustChangePassword: true }

# List admins
curl -s http://localhost:5000/api/v1/superadmin/admins \
  -H "Authorization: Bearer $ROOT_TOKEN" | jq 'length'
# Expected: 2 (root + support1)

# Deactivate support1 (get id from list above)
curl -s -X PATCH http://localhost:5000/api/v1/superadmin/admins/<id>/deactivate \
  -H "Authorization: Bearer $ROOT_TOKEN" | jq .success
# Expected: true

# Try to login as deactivated support1
curl -s -X POST http://localhost:5000/api/v1/auth/superadmin \
  -H "Content-Type: application/json" \
  -d '{"username":"support1","password":"<temppass>"}' | jq .error
# Expected: "Account deactivated. Contact root admin."
```

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/adminManagement.controller.js \
        server/src/routes/adminManagement.routes.js \
        server/src/routes/superadmin.routes.js
git commit -m "feat: admin management API — create, deactivate, reset password"
```

---

## Task 7: Client — mustChangePassword Flow

**Files:**
- Modify: `client/src/pages/superadmin/SuperadminLogin.jsx`

- [ ] **Step 1: Handle mustChangePassword in login response**

Open `SuperadminLogin.jsx`. Find where the login API response is handled (where token is saved to store). After saving the token, check:

```js
const response = await api.post('/auth/superadmin', { username, password });
const { token, user, mustChangePassword } = response.data;

// Save token as usual
useAuthStore.getState().login(token, user);

if (mustChangePassword) {
  navigate('/superadmin/change-password');
} else {
  navigate('/superadmin/dashboard');
}
```

- [ ] **Step 2: Create ChangePasswordPage**

Create `client/src/pages/superadmin/ChangePasswordPage.jsx`:

```jsx
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/axiosInstance.js';

export default function ChangePasswordPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (form.newPassword.length < 12) {
      return setError('Password must be at least 12 characters');
    }
    if (form.newPassword !== form.confirm) {
      return setError('Passwords do not match');
    }
    setLoading(true);
    try {
      await api.patch('/superadmin/admins/me/password', {
        currentPassword: form.currentPassword,
        newPassword: form.newPassword,
      });
      navigate('/superadmin/dashboard');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to change password');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="bg-white rounded-xl shadow p-8 w-full max-w-md">
        <h1 className="text-xl font-bold text-gray-800 mb-2">Change Password</h1>
        <p className="text-sm text-gray-500 mb-6">
          You must set a new password before continuing.
        </p>
        <form onSubmit={handleSubmit} className="space-y-4">
          <input
            type="password"
            placeholder="Current (temporary) password"
            value={form.currentPassword}
            onChange={(e) => setForm(f => ({ ...f, currentPassword: e.target.value }))}
            className="w-full border rounded-lg px-3 py-2 text-sm"
            required
          />
          <input
            type="password"
            placeholder="New password (min 12 characters)"
            value={form.newPassword}
            onChange={(e) => setForm(f => ({ ...f, newPassword: e.target.value }))}
            className="w-full border rounded-lg px-3 py-2 text-sm"
            required
          />
          <input
            type="password"
            placeholder="Confirm new password"
            value={form.confirm}
            onChange={(e) => setForm(f => ({ ...f, confirm: e.target.value }))}
            className="w-full border rounded-lg px-3 py-2 text-sm"
            required
          />
          {error && <p className="text-sm text-red-500">{error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="w-full bg-gray-900 text-white rounded-lg py-2 text-sm font-medium disabled:opacity-40"
          >
            {loading ? 'Saving...' : 'Set New Password'}
          </button>
        </form>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Add route in App.jsx**

Find superadmin routes in `client/src/App.jsx`. Add:

```jsx
import ChangePasswordPage from './pages/superadmin/ChangePasswordPage.jsx';

// Inside superadmin routes:
<Route path="/superadmin/change-password" element={<ChangePasswordPage />} />
```

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/superadmin/SuperadminLogin.jsx \
        client/src/pages/superadmin/ChangePasswordPage.jsx \
        client/src/App.jsx
git commit -m "feat: mustChangePassword flow for new admin accounts"
```

---

## Task 8: Admin Management Page (Root-Only UI)

**Files:**
- Create: `client/src/pages/superadmin/AdminManagementPage.jsx`

- [ ] **Step 1: Create the page**

```jsx
// client/src/pages/superadmin/AdminManagementPage.jsx
import { useState, useEffect } from 'react';
import api from '../../api/axiosInstance.js';

const ROLE_LABELS = { root: 'Root', support: 'Support', sales: 'Sales' };
const ROLE_COLORS = {
  root: 'bg-red-50 text-red-700',
  support: 'bg-blue-50 text-blue-700',
  sales: 'bg-green-50 text-green-700',
};

export default function AdminManagementPage() {
  const [admins, setAdmins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ username: '', email: '', displayName: '', role: 'support' });
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const fetchAdmins = () => {
    api.get('/superadmin/admins')
      .then(r => setAdmins(r.data))
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchAdmins(); }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    setCreating(true);
    setError('');
    try {
      await api.post('/superadmin/admins', form);
      setShowCreate(false);
      setForm({ username: '', email: '', displayName: '', role: 'support' });
      fetchAdmins();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create admin');
    } finally {
      setCreating(false);
    }
  };

  const handleDeactivate = async (admin) => {
    if (!window.confirm(`Deactivate ${admin.displayName}? They will lose dashboard access.`)) return;
    await api.patch(`/superadmin/admins/${admin._id}/deactivate`);
    fetchAdmins();
  };

  const handleResetPassword = async (admin) => {
    if (!window.confirm(`Reset password for ${admin.displayName}? A new temp password will be emailed.`)) return;
    const res = await api.patch(`/superadmin/admins/${admin._id}/reset-password`);
    alert(`New temp password: ${res.data.tempPassword}\n(Also emailed to ${admin.email})`);
  };

  if (loading) return <div className="p-8 text-gray-400">Loading...</div>;

  return (
    <div className="p-8 max-w-4xl">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">Admin Management</h1>
          <p className="text-sm text-gray-500 mt-1">Manage support and sales admin accounts</p>
        </div>
        <button
          onClick={() => setShowCreate(true)}
          className="bg-gray-900 text-white px-4 py-2 rounded-lg text-sm font-medium"
        >
          + Add Admin
        </button>
      </div>

      {showCreate && (
        <div className="bg-white border rounded-xl p-6 mb-6 shadow-sm">
          <h2 className="font-semibold text-gray-800 mb-4">Create Admin Account</h2>
          <form onSubmit={handleCreate} className="grid grid-cols-2 gap-4">
            <input
              placeholder="Display name"
              value={form.displayName}
              onChange={e => setForm(f => ({ ...f, displayName: e.target.value }))}
              className="border rounded-lg px-3 py-2 text-sm"
              required
            />
            <input
              placeholder="Username"
              value={form.username}
              onChange={e => setForm(f => ({ ...f, username: e.target.value }))}
              className="border rounded-lg px-3 py-2 text-sm"
              required
            />
            <input
              type="email"
              placeholder="Email"
              value={form.email}
              onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
              className="border rounded-lg px-3 py-2 text-sm"
              required
            />
            <select
              value={form.role}
              onChange={e => setForm(f => ({ ...f, role: e.target.value }))}
              className="border rounded-lg px-3 py-2 text-sm"
            >
              <option value="support">Support</option>
              <option value="sales">Sales</option>
            </select>
            {error && <p className="col-span-2 text-sm text-red-500">{error}</p>}
            <div className="col-span-2 flex gap-3">
              <button
                type="submit"
                disabled={creating}
                className="bg-gray-900 text-white px-4 py-2 rounded-lg text-sm disabled:opacity-40"
              >
                {creating ? 'Creating...' : 'Create & Send Password'}
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="text-sm text-gray-500 hover:underline"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="bg-white border rounded-xl overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b">
            <tr>
              {['Name', 'Username', 'Email', 'Role', 'Last Login', 'Status', 'Actions'].map(h => (
                <th key={h} className="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {admins.map(admin => (
              <tr key={admin._id} className={!admin.isActive ? 'opacity-50' : ''}>
                <td className="px-4 py-3 font-medium text-gray-800">{admin.displayName}</td>
                <td className="px-4 py-3 text-gray-500">{admin.username}</td>
                <td className="px-4 py-3 text-gray-500">{admin.email}</td>
                <td className="px-4 py-3">
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${ROLE_COLORS[admin.role]}`}>
                    {ROLE_LABELS[admin.role]}
                  </span>
                </td>
                <td className="px-4 py-3 text-gray-400 text-xs">
                  {admin.lastLoginAt ? new Date(admin.lastLoginAt).toLocaleDateString() : 'Never'}
                </td>
                <td className="px-4 py-3">
                  <span className={`text-xs ${admin.isActive ? 'text-green-600' : 'text-gray-400'}`}>
                    {admin.isActive ? 'Active' : 'Inactive'}
                  </span>
                </td>
                <td className="px-4 py-3">
                  {admin.role !== 'root' && admin.isActive && (
                    <div className="flex gap-3">
                      <button
                        onClick={() => handleResetPassword(admin)}
                        className="text-xs text-blue-500 hover:underline"
                      >
                        Reset pwd
                      </button>
                      <button
                        onClick={() => handleDeactivate(admin)}
                        className="text-xs text-red-500 hover:underline"
                      >
                        Deactivate
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Add to superadmin router in App.jsx**

```jsx
import AdminManagementPage from './pages/superadmin/AdminManagementPage.jsx';

// Inside SuperadminLayout routes:
<Route path="/superadmin/admins" element={<AdminManagementPage />} />
```

- [ ] **Step 3: Add to superadmin sidebar nav**

Find the superadmin sidebar/nav component. Add:

```jsx
{ label: 'Admins', path: '/superadmin/admins', icon: '👤', roles: ['root'] }
```

Only show this nav item when `user.role === 'root'`.

- [ ] **Step 4: Manual test end-to-end**

1. Login as root → navigate to `/superadmin/admins`
2. Create a support admin → check email received with temp password
3. Login as support admin → redirected to change-password page
4. Set new password → lands on dashboard
5. Verify support admin can access complaints but NOT the Admins nav item
6. Root deactivates support admin → support admin gets 403 on next request

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/superadmin/AdminManagementPage.jsx \
        client/src/App.jsx
git commit -m "feat: admin management page (root-only)"
```

---

## Phase 1 Complete — Verification Checklist

- [ ] Existing root admin can still log in
- [ ] `requireSuperadmin` is fully replaced by `requireAnyAdmin` / role-specific middleware
- [ ] Login lockout fires after 5 bad attempts, clears after 15 min
- [ ] New admin accounts force password change on first login
- [ ] Audit log entry created on every login
- [ ] Root can create support/sales admins
- [ ] Root can deactivate and reset passwords for support/sales admins
- [ ] Support admin can access complaints, cannot access leads or admin management
- [ ] Sales admin can access leads, cannot access complaints or admin management
- [ ] `req.audit()` helper available in all superadmin route controllers

**Phase 2 covers:** Restaurant model additions, health score cron, enhanced list view, and the 5-tab restaurant detail view.
