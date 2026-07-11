# Chain / Multi-Branch Group — Foundation + Consolidated Dashboard

**Date:** 2026-07-12
**Status:** Design approved, ready for implementation plan
**Scope:** Spec #1 of a 4-part roadmap. Covers the **chain foundation** (group identity, login, branch switching, per-branch access) **and the consolidated dashboard**. Later specs cover: #3 consolidated reports/analytics, #4 dashboard arrangement/customization.

## Problem

A `Restaurant` is a single branch. Its login lives in an embedded `owner` subdoc (`owner.email` globally unique), and owner login issues a JWT scoped to exactly one `restaurantId`. An operator who runs several branches today needs several separate accounts with different emails and can only ever see one branch at a time. There is no way to view all branches "under one roof."

This introduces a **chain layer**: a group owner logs in once, sees all their branches consolidated, drills into any branch with full or view-only powers, while each branch's own owner keeps their existing experience unchanged.

## Goals

- A group owner logs in once and sees a **consolidated dashboard** (rolled-up today's numbers + a branch leaderboard).
- The group owner can **enter any member branch** and use the full existing owner dashboard, with access configurable **per branch** (`full` vs `view-only`).
- Superadmin can **create a group and attach/detach branches** with an access level, and reset the group owner's password.
- **Zero change** for existing branch owners/staff — their login and dashboard are untouched.

## Non-goals (this spec)

- Consolidated cross-branch **reports/analytics** (sales trends, combined P&L, inventory comparison) — spec #3.
- Full **dashboard customization** (drag-drop widgets, saved layouts) — spec #4. This spec ships only lightweight sort/reorder/show-hide of branch cards persisted client-side.
- Self-serve group creation by owners, billing/plan changes for groups, and cross-branch writes (e.g. push a menu change to all branches). Future.

---

## A. Data model

### New collection: `RestaurantGroup`

`server/src/models/RestaurantGroup.js`

```js
RestaurantGroup {
  name:  String (required),
  slug:  String (unique, sparse),
  logo:  String,
  owner: {
    name:  String (required),
    email: String (required, unique, lowercased/trimmed),
    phone: String (required),
    passwordHash: String (required),
    otpCode, otpExpiresAt, otpAttempts (default 0), otpLockedUntil,   // mirror Restaurant.owner for password-reset reuse
  },
  branches: [
    {
      restaurantId: ObjectId ref 'Restaurant' (required),
      access: String enum ['full','view'] (default 'full'),
      addedAt: Date (default now),
    }
  ],
  createdBy: ObjectId ref 'Admin',
  isActive: Boolean (default true),
  ownerLastLoginAt: Date,
  timestamps: true,
}
```

Indexes: `owner.email` unique; `branches.restaurantId` (multikey) — a branch belongs to at most one group (enforced at add time, see below); `slug` unique sparse.

`branches[]` is the **source of truth** for membership + access.

### `Restaurant` change

Add denormalized **`groupId: ObjectId ref 'RestaurantGroup'` (indexed, default null)**, kept in sync whenever a branch is added to / removed from a group. Used for fast reverse lookup and a future "part of {chain}" badge on the branch side. `branches[]` remains authoritative; `groupId` is a cache.

### Email-collision rule

At group create / owner-email change, reject if the email already exists as any `Restaurant.owner.email` or `Staff.email` (case-insensitive). Group-owner emails live in a namespace distinct from branch logins so the unified login resolver stays unambiguous.

---

## B. Auth & branch switching

### Login (unchanged endpoint `/api/v1/auth/login`)

Extend the existing resolver order in `auth.controller.js`. After the current Restaurant-owner and Staff checks fail to match, check `RestaurantGroup.owner` by email. On password match, issue a **group token**:

```
signToken({ id: <groupId>, role: 'group_owner', groupId: <groupId>, restaurantId: null })
```

Set the auth cookie and create a `Session` as today (userModel = `'RestaurantGroup'`). Update `ownerLastLoginAt`. Return a payload the client can distinguish (`{ kind: 'group', group: {...}, branches: [...] }`).

Because group-owner emails are guaranteed distinct from branch emails, resolution is unambiguous. If a future collision slips through, branch/staff matches take precedence (checked first) and the group check is skipped.

### Middleware

- `requireGroupOwner = [authenticate, authorize('group_owner')]` in `auth.middleware.js`.
- Group routes mounted at **`/api/v1/group`** (`group.routes.js`).

### Enter a branch — `POST /api/v1/group/branches/:rid/enter`

`requireGroupOwner`. Load the group, verify `:rid ∈ group.branches` (403 if not — never trust the client), read that membership's `access`. Verify the branch is active. Issue a **branch-scoped token**:

```
signToken({
  id: <groupId>,          // audit: who is acting
  role: 'owner',          // so all existing owner routes/pages just work
  restaurantId: <rid>,
  actingAs: 'group',      // marks this as a group session, not the branch's real owner
  groupId: <groupId>,
  access: 'full' | 'view',
})
```

The decode middleware (`authenticate`) copies `actingAs`, `groupId`, `access` onto `req.user` alongside the existing fields. This token behaves like an owner token for that branch, so **every existing owner route and dashboard page works unchanged**.

`GET /api/v1/group/me` returns the group + branch list (each with `access`, name, city, live/inactive) for the switcher and Group Home.

### View-only enforcement (the hard gate)

New middleware `enforceViewOnly` mounted **once** in `app.js`, immediately after the token-decode middleware and before route handlers:

```
if (req.user?.access === 'view' && ['POST','PUT','PATCH','DELETE'].includes(req.method))
    → 403 { error: 'This branch is view-only for your group account.' }
```

Reads (`GET`/`HEAD`) pass. This centrally blocks all writes for view-only branches without editing individual routes. It is a no-op for every non-group session (`access` is undefined). A tiny allowlist constant is provided for any read-like POST we later discover (empty at launch).

The client additionally hides/disables write controls when `access === 'view'` (best-effort UX), but the server middleware is the authoritative gate.

### Security notes

- `enter` re-validates membership on every call; a group token cannot mint a branch token for a non-member branch.
- `actingAs: 'group'` is preserved in `AuditLog`/order-audit trails so branch-side actions taken by a group owner are attributable.
- Group-owner password reset reuses the existing OTP fields/flow, keyed on `RestaurantGroup.owner`.

---

## C. Consolidated dashboard

### Reusable summary function

Extract the core aggregation of `getTodaySummary` (`todayReport.controller.js`) into `computeTodaySummary(restaurantId, window, timezone)` returning the structured totals/pipeline/byChannel/byPayment/topItems object. The existing per-branch controller becomes a thin wrapper. This avoids divergence between the branch view and the group rollup.

### `GET /api/v1/group/summary?date=YYYY-MM-DD`

`requireGroupOwner`. For each branch in the group:
- resolve the day window in **that branch's own timezone** (branches may differ),
- call `computeTodaySummary`,
- also compute yesterday's total for a trend arrow.

Merge into:

```
{
  date,
  totals:   { sales, orders, avgOrderValue, branchCount },
  pipeline: { received, preparing, ready },          // summed
  branches: [ { restaurantId, name, city, access, sales, orders, trendPct, live } ],
  topItems: [ { name, qty, sales } ]                  // rolled up across branches, top 5
}
```

Branch count is bounded (well under ~20 in practice) so N sequential/parallel aggregations are acceptable. Failures for one branch degrade gracefully (that branch shows `live: false` / zeros, others still render).

---

## D. UI (client dashboard)

### Auth store

`authStore` learns the group shape. On a group login it stores `{ kind: 'group', group, branches, token }` and routes to **Group Home** instead of the branch dashboard. Entering a branch swaps the active token (branch-scoped) and mounts the normal `OwnerLayout`; "Back to group" restores the group token (kept in memory/localStorage for the session).

### Group Home (`pages/group/GroupHome.jsx`)

- Header KPIs: today's sales, orders, branch count, avg per branch.
- **Branch leaderboard**: a card per branch (name, city, sales, orders, trend arrow, live dot). Each card has **Open** (enter → full owner session) or, for `view` branches, an **Open (View only)** action + a "View" badge.
- Lightweight **arrange**: sort by (sales / orders / name), and show/hide branches — persisted per group user in `localStorage` (`rb_group_layout_{groupId}`). This is the seed of spec #4; nothing server-side.
- Real inline SVG icons only (no emoji), matching existing dashboard styling.

### In-branch chrome

While in a group-entered branch, a persistent slim bar: "Viewing **{branch}** · Group account — **Back to group**". For `view` branches, a "View only" pill; write buttons are hidden/disabled where feasible.

### Branch switcher

Top-bar dropdown listing branches; selecting one calls `enter` and swaps context. Present on both Group Home and inside a branch.

---

## E. Superadmin management

New section **`/superadmin/groups`**.

Backend `group.admin.controller.js`, routes under `/api/v1/superadmin/groups` (guarded by existing `requirePermission('restaurants')`):

- `GET /groups` — list groups (name, owner email, branch count, active).
- `POST /groups` — create group (name + owner name/email/phone/password); validates email-collision rule.
- `GET /groups/:id` — group detail with branches.
- `PATCH /groups/:id` — rename / toggle active / update owner contact.
- `POST /groups/:id/branches` — attach a branch `{ restaurantId, access }`; sets `Restaurant.groupId`; rejects if the branch already belongs to another group.
- `PATCH /groups/:id/branches/:rid` — change access level.
- `DELETE /groups/:id/branches/:rid` — detach; clears `Restaurant.groupId`.
- `POST /groups/:id/reset-password` — set a new group-owner password.

Client: `pages/superadmin/GroupsPage.jsx` — list + create modal + detail (attach/detach branches with an access dropdown, reset password). Real SVG icons.

---

## F. Testing

**Server**
- Model: `RestaurantGroup` schema — required fields, `owner.email` unique, `branches.access` enum default `full`.
- Auth: group login issues a `group_owner` token; `enter` issues a branch token carrying `restaurantId` + `access` + `actingAs`; entering a non-member branch → 403.
- `enforceViewOnly`: a `view` branch token is 403 on POST/PUT/PATCH/DELETE and 200 on GET; a normal owner token (no `access`) is unaffected.
- `GET /group/summary`: two-branch fixture merges totals/pipeline/topItems correctly; a failing branch degrades gracefully.
- Superadmin group CRUD: create (with email-collision rejection), attach/detach (groupId sync + already-in-a-group rejection), access change, password reset.

Run server tests with `MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test` (per repo env note).

**Client**
- `authStore` group login flow + token swap on enter / back-to-group.
- `GroupHome` renders KPIs + branch cards from a mocked summary; sort/show-hide persistence.
- Branch switcher calls `enter` and mounts branch context.
- Superadmin `GroupsPage` create + attach/detach happy paths.

Client vitest under nvm node 22 (x64) per repo toolchain note.

---

## Rollout / migration

- Purely additive — no migration needed for existing data. `Restaurant.groupId` defaults null; existing owners/staff unaffected.
- No new server dependency. No plan-gating in this spec (groups are superadmin-provisioned); a `groups` plan feature can gate later.
- Deploy: standard `git pull` + client rebuild. No brain change.

## Open items deferred to later specs

- Consolidated reports/analytics (#3).
- Full dashboard arrangement/customization with server-persisted layouts (#4).
- Cross-branch bulk actions (push menu/settings to all branches).
- Self-serve group creation + group-level billing.
