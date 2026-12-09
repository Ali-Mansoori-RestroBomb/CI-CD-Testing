# Device & Session Management Design

**Date:** 2026-04-01
**Status:** Approved for implementation

---

## Overview

Owner can see all logged-in devices across their restaurant (staff + themselves), remove individual sessions, and deactivate/reactivate staff accounts. Modelled after WhatsApp/Instagram linked devices. Kicked sessions take effect on the user's next API request (not instant push).

---

## Section 1: Data Model

### New `Session` Collection

```js
{
  _id: ObjectId,
  userId: ObjectId,          // Staff._id or Restaurant._id (owner)
  userModel: 'Staff' | 'Restaurant',
  restaurantId: ObjectId,

  tokenHash: String,         // SHA-256 of the JWT — unique, used for fast lookup

  // Device info (captured at login from User-Agent + IP)
  browser: String,           // e.g. "Chrome 124"
  os: String,                // e.g. "Android 14", "Windows 11", "iOS 17"
  deviceType: String,        // "Mobile" | "Desktop" | "Tablet"
  ip: String,                // e.g. "103.x.x.x"

  lastActive: Date,          // updated fire-and-forget on every authenticated request
  createdAt: Date,

  isRevoked: Boolean,        // default false; true = session kicked
  revokedAt: Date,
}
```

**Indexes:**
- `tokenHash` (unique) — O(1) lookup on every authenticated request
- `{ userId, isRevoked }` — list sessions per user
- `{ restaurantId, isRevoked }` — list all active sessions for a restaurant
- `createdAt` (TTL: 30 days) — auto-cleanup of expired sessions

### Modified `Staff` Model

Add two fields to `server/src/models/Staff.js`:

```js
isActive: { type: Boolean, default: true },
deactivatedAt: { type: Date, default: null },
```

---

## Section 2: Auth Flow

### On Login (staff + owner login controllers)

1. Verify credentials as today
2. **New:** Check `staff.isActive === true` — if false → `403 { error: 'Account deactivated' }`
3. Sign JWT as today (`signToken`)
4. **New:** Parse `User-Agent` header with `ua-parser-js` → extract `browser`, `os`, `deviceType`
5. **New:** Create `Session` document: `tokenHash = sha256(token)`, device info, IP from `req.ip`
6. Return `{ token }` as today — client unchanged

### On Every Authenticated Request (auth middleware)

Current flow: extract JWT → verify signature → attach `req.user`

New flow inserts two checks after signature verification:

```
verify JWT signature
  → compute sha256(token)
  → Session.findOne({ tokenHash })
      → not found or isRevoked=true → 401 { error: 'Session revoked' }
  → if userModel='Staff': check staff.isActive
      → false → 401 { error: 'Account deactivated' }
  → fire-and-forget: Session.updateOne({ tokenHash }, { lastActive: now })
  → attach req.user as today
```

The `lastActive` update is fire-and-forget (no `await`) — zero latency impact.

### On Logout

Set `isRevoked = true`, `revokedAt = now` on the session. Client clears localStorage as today.

### Client-Side Handling

Axios interceptor (already handles JWT expiry) extended to handle two new 401 codes:
- `'Session revoked'` → clear localStorage → redirect to `/login`
- `'Account deactivated'` → clear localStorage → redirect to `/login` with message

---

## Section 3: API Endpoints

All endpoints require `requireOwner` middleware. Mounted under `/api/v1/restaurants/`.

### `GET /sessions`

Returns all active (non-revoked) sessions for the restaurant, grouped by user.

**Response:**
```json
[
  {
    "sessionId": "abc123",
    "userId": "staff123",
    "userName": "Rahul",
    "userRole": "cashier",
    "browser": "Chrome 124",
    "os": "Android 14",
    "deviceType": "Mobile",
    "ip": "103.x.x.x",
    "lastActive": "2026-04-01T10:30:00Z",
    "isCurrentSession": false
  }
]
```

`isCurrentSession: true` when the session matches the owner's own current `tokenHash`.

---

### `DELETE /sessions/:sessionId`

Revoke a specific session. Sets `isRevoked = true`, `revokedAt = now`.

- Returns `403` if `sessionId` matches the owner's own current session (can't self-kick)
- Returns `404` if session not found or belongs to a different restaurant

---

### `DELETE /sessions` (bulk revoke)

Body: `{ userId: string }`

Revokes all active sessions for the given userId. Used internally when deactivating staff. Also callable directly by owner to "sign out all devices" for a specific staff member.

---

### `PATCH /staff/:staffId/deactivate`

1. Set `staff.isActive = false`, `staff.deactivatedAt = now`
2. Revoke all sessions for `staffId` (same logic as `DELETE /sessions` bulk)
3. Returns updated staff object

---

### `PATCH /staff/:staffId/reactivate`

1. Set `staff.isActive = true`, `staff.deactivatedAt = null`
2. Does NOT restore old sessions — staff must log in fresh
3. Returns updated staff object

---

## Section 4: Dashboard UI

### Settings → Active Sessions (new section in `SettingsPage.jsx`)

Displays all active sessions grouped by user, sorted by `lastActive` descending:

```
Active Sessions

  Sahil (Owner)                                        [You]
  Chrome 124 · Desktop · 103.x.x.x · Active now

  Rahul (Cashier)
  Chrome 120 · Mobile  · 182.x.x.x · 2 hours ago     [Remove]
  Safari 17  · Tablet  · 182.x.x.x · 3 days ago      [Remove]

  Priya (Kitchen)
  Chrome 124 · Desktop · 45.x.x.x  · 5 mins ago      [Remove]
```

- "Remove" triggers a confirmation dialog before calling `DELETE /sessions/:id`
- Owner's own session shows `[You]` — no Remove button
- Refreshes list after each removal

### Staff Management Page — Staff Card Updates

Each staff card gets:
- **Status badge:** `Active` (green dot) or `Deactivated` (grey dot)
- **Action button:** "Deactivate" (active staff) or "Reactivate" (deactivated staff)
- Confirmation dialog before deactivating: *"Rahul will be signed out of all devices and cannot log in again until reactivated."*
- On deactivate: badge turns grey, staff's sessions disappear from Active Sessions list

---

## New Files

```
server/src/models/Session.js                        # Session mongoose model
server/src/controllers/restaurants/sessions.controller.js  # all 5 session endpoints
server/src/routes/restaurants/sessions.routes.js    # router for session endpoints
```

## Modified Files

```
server/src/models/Staff.js                          # add isActive, deactivatedAt
server/src/middleware/auth.middleware.js             # session lookup + lastActive update
server/src/controllers/auth.controller.js           # create session on login
server/src/controllers/riderAuth.controller.js      # skip session check (riders separate)
server/src/services/cron.service.js                 # add weekly session cleanup cron
client/src/pages/owner/SettingsPage.jsx             # add Active Sessions section
client/src/pages/owner/StaffPage.jsx                # add status badge + deactivate button
client/src/api/sessions.js                          # new API calls (getSessions, revokeSession, etc.)
client/src/api/axiosInstance.js                     # handle 'Session revoked' 401
```
