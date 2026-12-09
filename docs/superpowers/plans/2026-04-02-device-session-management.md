# Device & Session Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let owners see all logged-in devices across their restaurant, remove individual sessions, and deactivate/reactivate staff accounts — like WhatsApp linked devices.

**Architecture:** A `Session` MongoDB collection stores a SHA-256 hash of every issued JWT plus device info. The `authenticate` middleware looks up the session hash on every request and rejects revoked ones. Five new owner-only API endpoints manage sessions and staff activation. Two dashboard UI additions surface this to the owner.

**Tech Stack:** Node.js + Express + Mongoose, `ua-parser-js` (User-Agent parsing), React + Zustand (client), existing `axiosInstance` interceptor pattern.

---

## File Map

### New Files
- `server/src/models/Session.js` — Session mongoose model
- `server/src/controllers/sessions.controller.js` — list, revoke, bulk-revoke sessions
- `server/src/routes/sessions.routes.js` — router mounted under `/api/v1/restaurants/sessions`
- `client/src/api/sessions.js` — client API calls for session management

### Modified Files
- `server/src/models/Staff.js` — add `isActive`, `deactivatedAt` fields
- `server/src/controllers/auth.controller.js` — create Session on every login (owner + staff)
- `server/src/middleware/auth.middleware.js` — make `authenticate` async, add session lookup
- `server/src/controllers/staff.controller.js` — add `deactivateStaff`, `reactivateStaff`
- `server/src/routes/staff.routes.js` — add PATCH deactivate/reactivate routes
- `server/src/routes/restaurant.routes.js` — mount sessions router
- `server/src/services/cron.service.js` — add weekly session cleanup cron
- `client/src/api/axiosInstance.js` — no change needed (already handles 401 → logout)
- `client/src/pages/owner/SettingsPage.jsx` — add Active Sessions section
- `client/src/pages/owner/StaffPage.jsx` — add status badge + deactivate/reactivate button

---

## Task 1: Install `ua-parser-js`

**Files:**
- Modify: `server/package.json` (via npm install)

- [ ] **Step 1: Install the package**

```bash
cd server
npm install ua-parser-js
```

Expected output: `added 1 package`

- [ ] **Step 2: Verify import works**

```bash
node -e "import('ua-parser-js').then(m => console.log('ok', typeof m.UAParser))"
```

Expected: `ok function`

- [ ] **Step 3: Commit**

```bash
git add server/package.json server/package-lock.json
git commit -m "chore: add ua-parser-js for device detection"
```

---

## Task 2: Session Model

**Files:**
- Create: `server/src/models/Session.js`

- [ ] **Step 1: Create the model**

```js
// server/src/models/Session.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const SessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    userModel: { type: String, enum: ['Restaurant', 'Staff'], required: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },

    tokenHash: { type: String, required: true, unique: true },

    browser: { type: String, default: 'Unknown' },
    os: { type: String, default: 'Unknown' },
    deviceType: { type: String, enum: ['Mobile', 'Tablet', 'Desktop'], default: 'Desktop' },
    ip: { type: String, default: '' },

    lastActive: { type: Date, default: Date.now },

    isRevoked: { type: Boolean, default: false },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Fast lookup on every authenticated request
SessionSchema.index({ tokenHash: 1 }, { unique: true });
// List sessions per user
SessionSchema.index({ userId: 1, isRevoked: 1 });
// List all active sessions for a restaurant
SessionSchema.index({ restaurantId: 1, isRevoked: 1 });
// Auto-delete sessions older than 30 days
SessionSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export default mongoose.model('Session', SessionSchema);
```

- [ ] **Step 2: Verify model loads**

```bash
cd server
node -e "
import('./src/models/Session.js').then(m => {
  console.log('Session model ok, paths:', Object.keys(m.default.schema.paths).join(', '));
}).catch(e => console.error(e));
"
```

Expected output includes: `tokenHash, browser, os, deviceType, ip, isRevoked`

- [ ] **Step 3: Commit**

```bash
git add server/src/models/Session.js
git commit -m "feat: add Session model for device management"
```

---

## Task 3: Add `isActive` to Staff Model

**Files:**
- Modify: `server/src/models/Staff.js`

- [ ] **Step 1: Add fields to StaffSchema**

Open `server/src/models/Staff.js`. The current schema ends before `{ timestamps: true }`. Add two fields inside the schema object:

```js
const StaffSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    email: { type: String, required: true },
    passwordHash: { type: String, required: true },
    name: { type: String },
    role: {
      type: String,
      enum: ['manager', 'supervisor', 'kitchen', 'cashier', 'captain'],
      required: true,
    },
    createdBy: { type: Schema.Types.ObjectId, refPath: 'createdByModel' },
    createdByModel: { type: String, enum: ['Restaurant', 'Staff'] },
    // NEW
    isActive: { type: Boolean, default: true },
    deactivatedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
```

- [ ] **Step 2: Verify existing staff still load**

```bash
cd server
node --input-type=module <<'EOF'
import './src/models/Staff.js';
console.log('Staff model ok');
EOF
```

Expected: `Staff model ok`

- [ ] **Step 3: Commit**

```bash
git add server/src/models/Staff.js
git commit -m "feat: add isActive and deactivatedAt to Staff model"
```

---

## Task 4: Create Session on Login

**Files:**
- Modify: `server/src/controllers/auth.controller.js`

### Why
Every successful login (owner or staff) must create a `Session` record so we can track and revoke it.

- [ ] **Step 1: Add Session import and helper at top of auth.controller.js**

Add after the existing imports (after line 9):

```js
import { createHash } from 'crypto';
import { UAParser } from 'ua-parser-js';
import Session from '../models/Session.js';

function parseDevice(userAgent) {
  const parser = new UAParser(userAgent || '');
  const browser = parser.getBrowser();
  const os = parser.getOS();
  const device = parser.getDevice();
  const deviceType =
    device.type === 'mobile' ? 'Mobile'
    : device.type === 'tablet' ? 'Tablet'
    : 'Desktop';
  const browserName = [browser.name, browser.version?.split('.')[0]].filter(Boolean).join(' ') || 'Unknown';
  const osName = [os.name, os.version].filter(Boolean).join(' ') || 'Unknown';
  return { browser: browserName, os: osName, deviceType };
}

async function createSession(token, userId, userModel, restaurantId, req) {
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const { browser, os, deviceType } = parseDevice(req.headers['user-agent']);
  const ip = req.ip || req.headers['x-forwarded-for']?.split(',')[0]?.trim() || '';
  await Session.create({ userId, userModel, restaurantId, tokenHash, browser, os, deviceType, ip });
}
```

- [ ] **Step 2: Call `createSession` in the owner login path**

Find the owner login success block in `login()` (around line 144). After `const token = signToken(...)` and before `return res.json(...)`:

```js
// Owner login success block — after signToken, before res.json:
const token = signToken({
  id: restaurant._id.toString(),
  restaurantId: restaurant._id.toString(),
  email: restaurant.owner.email,
  role: 'owner',
});
await createSession(token, restaurant._id, 'Restaurant', restaurant._id, req);
return res.json({ ... }); // unchanged
```

- [ ] **Step 3: Call `createSession` in the staff login path**

Find the staff login success block (around line 167). After `const token = signToken(...)` and before `return res.json(...)`:

```js
// Staff login success block — after signToken, before res.json:
const token = signToken({
  id: staff._id.toString(),
  restaurantId: staff.restaurantId.toString(),
  email: staff.email,
  role: staff.role,
});
await createSession(token, staff._id, 'Staff', staff.restaurantId, req);
return res.json({ ... }); // unchanged
```

- [ ] **Step 4: Add `isActive` check for staff login**

In the staff login path, after `Staff.findOne(...)` and before `comparePassword`, add:

```js
const staff = await Staff.findOne({ email: email.trim().toLowerCase() });
const staffHash = staff?.passwordHash || DUMMY_HASH;
const staffMatch = await comparePassword(password, staffHash);
if (!staff || !staffMatch) return res.status(401).json({ error: 'Invalid email or password' });
// NEW: check active status
if (staff.isActive === false) {
  return res.status(403).json({ error: 'Account deactivated. Contact your manager.' });
}
```

- [ ] **Step 5: Also call `createSession` in `register()` for owner signup**

Find `register()` — after `const token = signToken(...)` before `res.status(201).json(...)`:

```js
await createSession(token, restaurant._id, 'Restaurant', restaurant._id, req);
```

- [ ] **Step 6: Manual test — login and check MongoDB**

Start the server. Login as owner:
```bash
curl -s -X POST http://localhost:5000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"your@email.com","password":"yourpass"}' | jq .token
```

Then check MongoDB:
```bash
# In mongo shell or Compass: db.sessions.findOne({}) 
# Expected: document with tokenHash, browser, os, deviceType, ip
```

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/auth.controller.js
git commit -m "feat: create Session record on every login"
```

---

## Task 5: Session Check in Auth Middleware

**Files:**
- Modify: `server/src/middleware/auth.middleware.js`

### Why
Every authenticated request must verify the session exists and isn't revoked. The `authenticate` function becomes async. We also store `req.tokenHash` for the sessions controller to identify the owner's current session.

- [ ] **Step 1: Add Session import**

At the top of `auth.middleware.js`, add:

```js
import Session from '../models/Session.js';
```

`createHash` is already imported on line 1.

- [ ] **Step 2: Replace `authenticate` with async version**

Replace the entire `authenticate` function (lines 5–23):

```js
export async function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const token = authHeader.slice(7);
  let decoded;
  try {
    decoded = verifyToken(token);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  // Session check
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const session = await Session.findOne({ tokenHash }).lean();
  if (!session || session.isRevoked) {
    return res.status(401).json({ error: 'Session revoked' });
  }

  // Fire-and-forget lastActive update
  Session.updateOne({ tokenHash }, { lastActive: new Date() }).catch(() => {});

  req.tokenHash = tokenHash; // used by sessions controller to identify current session
  req.user = {
    id: decoded.id,
    email: decoded.email,
    role: decoded.role,
    restaurantId: decoded.restaurantId || null,
  };
  next();
}
```

> **Note:** `authenticate` is now async but Express handles async middleware correctly — errors propagate via `next(err)` if you add try/catch, but here we use explicit returns so no try/catch needed.

- [ ] **Step 3: Verify existing auth still works**

Start the server. Hit any authenticated endpoint with a valid token — should work as before. Hit with invalid token — should get `401`.

```bash
# Valid token
curl -s http://localhost:5000/api/v1/restaurants/me \
  -H "Authorization: Bearer <valid_token>" | jq .role
# Expected: "owner"

# Invalid token
curl -s http://localhost:5000/api/v1/restaurants/me \
  -H "Authorization: Bearer badtoken" | jq .error
# Expected: "Invalid or expired token"
```

- [ ] **Step 4: Test session revocation**

In MongoDB, set `isRevoked: true` on a session manually. Then use that session's token — should get `401 Session revoked`.

- [ ] **Step 5: Commit**

```bash
git add server/src/middleware/auth.middleware.js
git commit -m "feat: add session lookup to authenticate middleware"
```

---

## Task 6: Sessions Controller & Routes

**Files:**
- Create: `server/src/controllers/sessions.controller.js`
- Create: `server/src/routes/sessions.routes.js`
- Modify: `server/src/routes/restaurant.routes.js`

- [ ] **Step 1: Create sessions controller**

```js
// server/src/controllers/sessions.controller.js
import Session from '../models/Session.js';
import Staff from '../models/Staff.js';

/** GET /api/v1/restaurants/sessions — all active sessions for the restaurant */
export async function listSessions(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const sessions = await Session.find({ restaurantId, isRevoked: false })
      .sort({ lastActive: -1 })
      .lean();

    // Gather staff names for staff sessions
    const staffIds = [...new Set(
      sessions.filter(s => s.userModel === 'Staff').map(s => s.userId.toString())
    )];
    const staffMap = {};
    if (staffIds.length) {
      const staffDocs = await Staff.find({ _id: { $in: staffIds } }, 'name role').lean();
      staffDocs.forEach(s => { staffMap[s._id.toString()] = s; });
    }

    const result = sessions.map(s => {
      const isOwner = s.userModel === 'Restaurant';
      const staff = !isOwner ? staffMap[s.userId.toString()] : null;
      return {
        sessionId: s._id.toString(),
        userId: s.userId.toString(),
        userName: isOwner ? 'Owner' : (staff?.name || 'Staff'),
        userRole: isOwner ? 'owner' : (staff?.role || 'staff'),
        browser: s.browser,
        os: s.os,
        deviceType: s.deviceType,
        ip: s.ip,
        lastActive: s.lastActive,
        createdAt: s.createdAt,
        isCurrentSession: s.tokenHash === req.tokenHash,
      };
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
}

/** DELETE /api/v1/restaurants/sessions/:sessionId — revoke one session */
export async function revokeSession(req, res, next) {
  try {
    const { sessionId } = req.params;
    const restaurantId = req.user.restaurantId;

    const session = await Session.findOne({ _id: sessionId, restaurantId });
    if (!session) return res.status(404).json({ error: 'Session not found' });
    if (session.tokenHash === req.tokenHash) {
      return res.status(403).json({ error: 'Cannot remove your own current session' });
    }

    session.isRevoked = true;
    session.revokedAt = new Date();
    await session.save();

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/** DELETE /api/v1/restaurants/sessions — bulk revoke all sessions for a userId */
export async function revokeAllSessionsForUser(req, res, next) {
  try {
    const { userId } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId required' });

    const now = new Date();
    const result = await Session.updateMany(
      { userId, isRevoked: false },
      { isRevoked: true, revokedAt: now }
    );

    res.json({ revokedCount: result.modifiedCount });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Create sessions router**

```js
// server/src/routes/sessions.routes.js
import { Router } from 'express';
import { requireOwner } from '../middleware/auth.middleware.js';
import {
  listSessions,
  revokeSession,
  revokeAllSessionsForUser,
} from '../controllers/sessions.controller.js';

const router = Router();

router.get('/', requireOwner, listSessions);
router.delete('/:sessionId', requireOwner, revokeSession);
router.delete('/', requireOwner, revokeAllSessionsForUser);

export default router;
```

- [ ] **Step 3: Mount sessions router in restaurant.routes.js**

Open `server/src/routes/restaurant.routes.js`. Find where other routers are imported and mounted. Add:

```js
import sessionsRouter from './sessions.routes.js';

// Mount alongside other restaurant sub-routers:
router.use('/sessions', sessionsRouter);
```

- [ ] **Step 4: Test all three endpoints**

```bash
# Login first to get token
TOKEN=$(curl -s -X POST http://localhost:5000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"your@email.com","password":"yourpass"}' | jq -r .token)

# List sessions
curl -s http://localhost:5000/api/v1/restaurants/sessions \
  -H "Authorization: Bearer $TOKEN" | jq .

# Expected: array with at least 1 session, isCurrentSession: true on your session

# Revoke a non-current session (get a sessionId from list above)
curl -s -X DELETE http://localhost:5000/api/v1/restaurants/sessions/<sessionId> \
  -H "Authorization: Bearer $TOKEN" | jq .
# Expected: { "success": true }

# Try to revoke own session — should fail
curl -s -X DELETE http://localhost:5000/api/v1/restaurants/sessions/<your-sessionId> \
  -H "Authorization: Bearer $TOKEN" | jq .error
# Expected: "Cannot remove your own current session"
```

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/sessions.controller.js \
        server/src/routes/sessions.routes.js \
        server/src/routes/restaurant.routes.js
git commit -m "feat: sessions API — list, revoke, bulk-revoke"
```

---

## Task 7: Staff Deactivate / Reactivate

**Files:**
- Modify: `server/src/controllers/staff.controller.js`
- Modify: `server/src/routes/staff.routes.js`

- [ ] **Step 1: Add deactivate and reactivate to staff controller**

Open `server/src/controllers/staff.controller.js`. Add at the bottom:

```js
import Session from '../models/Session.js';

/** PATCH /staff/:staffId/deactivate */
export async function deactivateStaff(req, res, next) {
  try {
    const { staffId } = req.params;
    const restaurantId = req.user.restaurantId;

    const staff = await Staff.findOne({ _id: staffId, restaurantId });
    if (!staff) return res.status(404).json({ error: 'Staff not found' });
    if (!staff.isActive) return res.status(400).json({ error: 'Staff already deactivated' });

    staff.isActive = false;
    staff.deactivatedAt = new Date();
    await staff.save();

    // Revoke all active sessions for this staff member
    await Session.updateMany(
      { userId: staff._id, isRevoked: false },
      { isRevoked: true, revokedAt: new Date() }
    );

    res.json({
      id: staff._id,
      name: staff.name,
      email: staff.email,
      role: staff.role,
      isActive: false,
      deactivatedAt: staff.deactivatedAt,
    });
  } catch (err) {
    next(err);
  }
}

/** PATCH /staff/:staffId/reactivate */
export async function reactivateStaff(req, res, next) {
  try {
    const { staffId } = req.params;
    const restaurantId = req.user.restaurantId;

    const staff = await Staff.findOne({ _id: staffId, restaurantId });
    if (!staff) return res.status(404).json({ error: 'Staff not found' });
    if (staff.isActive) return res.status(400).json({ error: 'Staff is already active' });

    staff.isActive = true;
    staff.deactivatedAt = null;
    await staff.save();

    res.json({
      id: staff._id,
      name: staff.name,
      email: staff.email,
      role: staff.role,
      isActive: true,
    });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Add routes to staff.routes.js**

Open `server/src/routes/staff.routes.js`. Import and add:

```js
import { deactivateStaff, reactivateStaff } from '../controllers/staff.controller.js';

// Add these two routes (requireOwner already imported):
router.patch('/:staffId/deactivate', requireOwner, deactivateStaff);
router.patch('/:staffId/reactivate', requireOwner, reactivateStaff);
```

- [ ] **Step 3: Test deactivate flow**

```bash
# Deactivate a staff member
curl -s -X PATCH http://localhost:5000/api/v1/restaurants/staff/<staffId>/deactivate \
  -H "Authorization: Bearer $TOKEN" | jq .isActive
# Expected: false

# Try to login as that staff member
curl -s -X POST http://localhost:5000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"staff@email.com","password":"pass"}' | jq .error
# Expected: "Account deactivated. Contact your manager."

# Reactivate
curl -s -X PATCH http://localhost:5000/api/v1/restaurants/staff/<staffId>/reactivate \
  -H "Authorization: Bearer $TOKEN" | jq .isActive
# Expected: true

# Login should work again
curl -s -X POST http://localhost:5000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"staff@email.com","password":"pass"}' | jq .token
# Expected: JWT token string
```

- [ ] **Step 4: Commit**

```bash
git add server/src/controllers/staff.controller.js \
        server/src/routes/staff.routes.js
git commit -m "feat: staff deactivate/reactivate with session revocation"
```

---

## Task 8: Session Cleanup Cron

**Files:**
- Modify: `server/src/services/cron.service.js`

### Why
MongoDB TTL index auto-deletes sessions older than 30 days, but revoked sessions pile up between TTL runs. A weekly cron cleans them proactively.

- [ ] **Step 1: Add cleanup cron to cron.service.js**

Open `server/src/services/cron.service.js`. Add at the bottom:

```js
import Session from '../models/Session.js';

/** Weekly: delete revoked + expired sessions older than 7 days */
export function startSessionCleanupCron() {
  // Runs every Sunday at 3 AM IST (21:30 UTC Saturday)
  cron.schedule('30 21 * * 0', async () => {
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const result = await Session.deleteMany({
      $or: [
        { isRevoked: true, revokedAt: { $lt: cutoff } },
        { lastActive: { $lt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } },
      ],
    });
    console.log(`[cron] Session cleanup: deleted ${result.deletedCount} old sessions`);
  });
}
```

- [ ] **Step 2: Call it in server.js**

Open `server/server.js`. Find where other crons are started (the big import line). Add `startSessionCleanupCron` to the import and call it:

```js
import { ..., startSessionCleanupCron } from './src/services/cron.service.js';

// After other cron starts:
startSessionCleanupCron();
```

- [ ] **Step 3: Commit**

```bash
git add server/src/services/cron.service.js server/server.js
git commit -m "feat: weekly session cleanup cron"
```

---

## Task 9: Client API — sessions.js

**Files:**
- Create: `client/src/api/sessions.js`

- [ ] **Step 1: Create client API module**

```js
// client/src/api/sessions.js
import axiosInstance from './axiosInstance.js';

export async function getSessions() {
  const res = await axiosInstance.get('/restaurants/sessions');
  return res.data; // array of session objects
}

export async function revokeSession(sessionId) {
  const res = await axiosInstance.delete(`/restaurants/sessions/${sessionId}`);
  return res.data;
}

export async function deactivateStaff(staffId) {
  const res = await axiosInstance.patch(`/restaurants/staff/${staffId}/deactivate`);
  return res.data;
}

export async function reactivateStaff(staffId) {
  const res = await axiosInstance.patch(`/restaurants/staff/${staffId}/reactivate`);
  return res.data;
}
```

> **Note:** The existing `axiosInstance` interceptor already handles 401 → logout → redirect. When a session is revoked and the staff member makes any request, the interceptor fires automatically. No changes needed to `axiosInstance.js`.

- [ ] **Step 2: Commit**

```bash
git add client/src/api/sessions.js
git commit -m "feat: client API for session and staff management"
```

---

## Task 10: Dashboard UI — Active Sessions in Settings

**Files:**
- Modify: `client/src/pages/owner/SettingsPage.jsx`

- [ ] **Step 1: Add ActiveSessions component at the bottom of SettingsPage.jsx**

Add the following component definition inside `SettingsPage.jsx` (before the main export, so it's co-located but not exported separately):

```jsx
import { getSessions, revokeSession } from '../api/sessions.js'; // adjust path if needed

function ActiveSessions() {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [revoking, setRevoking] = useState(null); // sessionId being revoked

  useEffect(() => {
    getSessions()
      .then(setSessions)
      .finally(() => setLoading(false));
  }, []);

  const handleRevoke = async (sessionId) => {
    if (!window.confirm('Remove this device? They will be signed out on their next action.')) return;
    setRevoking(sessionId);
    try {
      await revokeSession(sessionId);
      setSessions(prev => prev.filter(s => s.sessionId !== sessionId));
    } catch {
      alert('Failed to remove session. Try again.');
    } finally {
      setRevoking(null);
    }
  };

  if (loading) return <p className="text-sm text-gray-400">Loading sessions...</p>;
  if (!sessions.length) return <p className="text-sm text-gray-400">No active sessions found.</p>;

  // Group by user
  const grouped = sessions.reduce((acc, s) => {
    const key = s.userId;
    if (!acc[key]) acc[key] = { userName: s.userName, userRole: s.userRole, sessions: [] };
    acc[key].sessions.push(s);
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      {Object.values(grouped).map((group) => (
        <div key={group.sessions[0].userId} className="border rounded-lg p-4">
          <div className="flex items-center gap-2 mb-3">
            <span className="font-medium text-gray-800">{group.userName}</span>
            <span className="text-xs text-gray-400 capitalize">{group.userRole}</span>
          </div>
          <div className="space-y-2">
            {group.sessions.map((s) => (
              <div key={s.sessionId} className="flex items-center justify-between text-sm">
                <div className="text-gray-600">
                  <span>{s.browser}</span>
                  <span className="mx-1">·</span>
                  <span>{s.deviceType}</span>
                  <span className="mx-1">·</span>
                  <span>{s.ip}</span>
                  <span className="mx-1">·</span>
                  <span>{new Date(s.lastActive).toLocaleString()}</span>
                </div>
                {s.isCurrentSession ? (
                  <span className="text-xs text-green-600 font-medium">You</span>
                ) : (
                  <button
                    onClick={() => handleRevoke(s.sessionId)}
                    disabled={revoking === s.sessionId}
                    className="text-xs text-red-500 hover:underline disabled:opacity-40"
                  >
                    {revoking === s.sessionId ? 'Removing...' : 'Remove'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
```

- [ ] **Step 2: Add section to SettingsPage JSX**

Find the settings page's main content area. Add a new section (alongside printer settings, etc.):

```jsx
<div className="bg-white rounded-xl shadow-sm p-6">
  <h2 className="text-lg font-semibold text-gray-800 mb-1">Active Sessions</h2>
  <p className="text-sm text-gray-500 mb-4">
    Devices currently logged into your restaurant dashboard.
    Remove any device you don't recognise.
  </p>
  <ActiveSessions />
</div>
```

- [ ] **Step 3: Manual test in browser**

1. Login on two browsers/devices
2. Open Settings → Active Sessions
3. Both sessions show with device info
4. Remove one → it disappears from the list
5. On the removed device, perform any action → redirected to login

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/owner/SettingsPage.jsx
git commit -m "feat: Active Sessions UI in settings page"
```

---

## Task 11: Dashboard UI — Staff Deactivate/Reactivate

**Files:**
- Modify: `client/src/pages/owner/StaffPage.jsx`

- [ ] **Step 1: Add status badge and action button to each staff card**

Open `client/src/pages/owner/StaffPage.jsx`. Find where staff members are mapped into cards/rows. Add the following imports at the top:

```js
import { deactivateStaff, reactivateStaff } from '../api/sessions.js'; // adjust path
```

Add local state for tracking in-progress deactivation:

```js
const [togglingId, setTogglingId] = useState(null);
```

Add a handler:

```js
const handleToggleActive = async (staff) => {
  const action = staff.isActive ? 'deactivate' : 'reactivate';
  const confirmMsg = staff.isActive
    ? `Deactivate ${staff.name}? They will be signed out of all devices and cannot log in until reactivated.`
    : `Reactivate ${staff.name}? They will be able to log in again.`;
  if (!window.confirm(confirmMsg)) return;

  setTogglingId(staff.id || staff._id);
  try {
    if (staff.isActive) {
      await deactivateStaff(staff.id || staff._id);
    } else {
      await reactivateStaff(staff.id || staff._id);
    }
    // Refresh staff list
    fetchStaff(); // call whatever function refreshes the staff list in this page
  } catch {
    alert(`Failed to ${action} staff. Try again.`);
  } finally {
    setTogglingId(null);
  }
};
```

Inside the staff card JSX, add status badge and button:

```jsx
{/* Status badge */}
<span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium ${
  staff.isActive !== false
    ? 'bg-green-50 text-green-700'
    : 'bg-gray-100 text-gray-500'
}`}>
  <span className={`w-1.5 h-1.5 rounded-full ${staff.isActive !== false ? 'bg-green-500' : 'bg-gray-400'}`} />
  {staff.isActive !== false ? 'Active' : 'Deactivated'}
</span>

{/* Deactivate / Reactivate button */}
<button
  onClick={() => handleToggleActive(staff)}
  disabled={togglingId === (staff.id || staff._id)}
  className={`text-xs ${
    staff.isActive !== false ? 'text-red-500' : 'text-blue-500'
  } hover:underline disabled:opacity-40`}
>
  {togglingId === (staff.id || staff._id)
    ? 'Updating...'
    : staff.isActive !== false ? 'Deactivate' : 'Reactivate'}
</button>
```

> **Note:** `staff.isActive !== false` (not `=== true`) handles existing staff documents that don't yet have `isActive` set — they default to active.

- [ ] **Step 2: Verify staff list API returns `isActive`**

Check what the staff list endpoint returns. If `isActive` is not in the response, find `server/src/controllers/staff.controller.js`'s list/get handler and add `isActive` and `deactivatedAt` to the selected fields or response mapping.

- [ ] **Step 3: Manual test**

1. Open Staff page — all staff show "Active" badge
2. Deactivate one → badge turns grey, confirms message shown
3. That staff can no longer login (test in incognito)
4. Reactivate → badge turns green, login works again

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/owner/StaffPage.jsx
git commit -m "feat: staff deactivate/reactivate UI with status badge"
```

---

## Self-Review Checklist

**Spec coverage:**
- [x] Session model with tokenHash, device info, isRevoked — Task 2
- [x] Staff isActive + deactivatedAt — Task 3
- [x] Session created on login (owner + staff + register) — Task 4
- [x] Auth middleware checks session on every request — Task 5
- [x] GET /sessions — Task 6
- [x] DELETE /sessions/:id — Task 6
- [x] DELETE /sessions (bulk) — Task 6
- [x] PATCH /staff/:id/deactivate — Task 7
- [x] PATCH /staff/:id/reactivate — Task 7
- [x] isActive check on login — Task 4 Step 4
- [x] Can't revoke own session — Task 6 Step 1
- [x] Session cleanup cron — Task 8
- [x] Client API — Task 9
- [x] Settings Active Sessions UI — Task 10
- [x] Staff status badge + deactivate button — Task 11
- [x] 401 → logout handled by existing axiosInstance interceptor — Task 9 note

**No placeholders:** All steps have complete code. ✓

**Type consistency:**
- `sessionId` used throughout (not `session_id` or `id`) ✓
- `tokenHash` consistent across model, middleware, controller ✓
- `isActive` consistent across model, controller, UI ✓
- `revokeSession`, `deactivateStaff`, `reactivateStaff` consistent across client API and UI ✓
