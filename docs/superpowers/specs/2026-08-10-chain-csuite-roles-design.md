# Chain C-suite roles — design

**Date:** 2026-08-10
**Branch:** `chain-product` (worktree `SaaS/Chain-Product`)
**Driver:** 9 Teas (3 branches) needs CEO / CFO / CMO / COO / R&D logins now.
**Scope:** Spec #5 of the chain roadmap. Follows `2026-07-12-chain-group-foundation-design.md` (#1), `-chain-finance-cockpit-` (#2), `-chain-reports-detail-` (#3).

---

## Problem

A chain has exactly one login. `RestaurantGroup.owner` is a single embedded identity, so every executive at 9 Teas shares one password and sees everything — P&L, GST, cash, offers, every branch.

Five gaps block per-role chain access:

1. **No group staff.** `RestaurantGroup.owner` is one embedded `{name, email, phone, passwordHash}`.
2. **Staff cannot span branches.** `Staff.restaurantId` is a single required ObjectId.
3. **No granularity in the group console.** Every `/group/*` route gates only on `requireGroupContext` — "are you the group owner". A CMO would see P&L; a CFO could publish offers.
4. **`enterBranch` hardcodes `role: 'owner'`** (`group.controller.js:61`), so anyone who drills into a branch is a full owner there.
5. **`/api/v1/group/*` is outside the permission layer.** `moduleForPath` maps only `/api/v1/restaurants/*`.

## Non-goals

- Self-serve member management by the group owner. Superadmin provisions; a group Team UI is a later slice.
- Group-level menu / recipe surface ("cross-branch bulk actions", already deferred in spec #1). R&D works per-branch.
- Group-level billing or plan changes.
- Linked role presets. Presets are seed tick-lists copied on create (see §5).

## What already exists and is reused

- **#28 module permissions** — `server/src/config/modules.js` + `middleware/modulePermissions.middleware.js`. Permissions RESTRICT, never grant; `role: 'custom'` flips to a strict allow-list where unmapped paths are denied.
- **`enforceViewOnly`** (`app.js:254`) — blocks every mutating verb when the token's `access` claim is `view`. Already global.
- **Superadmin group CRUD** — `groupAdmin.controller.js`, `GroupsPage.jsx`.
- **Client tick grid** — `ModuleAccessPicker.jsx`, `StaffAccessEditor.jsx`, `client/src/config/roleMatrix.js`.

---

## 1. Identity — `GroupMember` collection

A new collection, **not** a `members[]` subdoc on `RestaurantGroup`:

- `RestaurantGroup` is loaded on every group request (`loadGroup`); members would ride along on all of them.
- A separate collection gets real partial-unique indexes on email and phone. A unique index on an array field does not enforce uniqueness *within* a document, so a subdoc would need application-level dedup anyway.
- It mirrors `Staff.js`, whose phone normalisation, OTP reset and `isActive`/`deactivatedAt` semantics are proven.

```js
{
  groupId:      { ObjectId, ref: 'RestaurantGroup', required, index: true },
  name:         String,
  email:        String,     // partial-unique
  phone:        String,     // partial-unique, normalizeStaffPhone (last 10 digits)
  passwordHash: String,     // required
  title:        String,     // 'CFO' — display only, free text
  permissions:  [String],   // GROUP console ticks. ALLOW-LIST: this is the whole grant
  branches: [{
    restaurantId: ObjectId,
    role:         String,   // Staff role assumed inside that branch — 'custom' for execs
    permissions:  [String], // #28 keys applied inside that branch
    access:       String,   // 'full' | 'view'
  }],
  isActive:     { Boolean, default: true },
  deactivatedAt: Date,
  createdBy:    ObjectId,   // Admin
  lastLoginAt:  Date,
  otpCode / otpExpiresAt / otpAttempts / otpLockedUntil,   // self-service reset, as Staff
}
```

Same `pre('validate')` as `Staff`: at least one of email/phone, or the account is unreachable.

**Identity namespace.** Spec #1 requires group-owner emails to be distinct from branch logins so the login resolver stays unambiguous. Extend that to members: reject at create if the email or phone matches any `Restaurant.owner`, `Staff`, or `RestaurantGroup.owner` (case-insensitive email; normalised phone).

## 2. Group console enforcement

New `server/src/config/groupModules.js` — a **sibling** of `config/modules.js`, not a reuse. The path shapes genuinely differ (`/group/<area>/<sub>` vs `/restaurants/<rid>/<area>`) and one function serving both would be harder to read than two that each do one thing.

Five modules, matching `GroupLayout.jsx`'s five nav items one-to-one:

| Module | Segments | Write actions |
|---|---|---|
| `overview` | summary | — |
| `reports` | sales, expenses, discounts, offers, leaderboard, payments, export | — |
| `finance` | pnl, gst, cash, approvals | `approve` → `POST /finance/approvals/:rid/:expenseId` |
| `offers` | — | `publish` → `POST /offers`, `PATCH /offers/toggle` |
| `branches` | — | `enter` → `POST /branches/:rid/enter` |

Key grammar follows the existing one: `finance`, `finance:view`, `finance:pnl`, `finance:approve`.

`branches` is the one module that does **not** get an auto-generated `:view` key. The branch list rides on `GET /group/me`, which is always allowed, so a `branches:view` tick would enforce nothing — and a tick that enforces nothing is worse than no tick, because the admin believes they restricted something they did not. `branches:enter` is its only key.

Route map:

| Path | Key |
|---|---|
| `GET /group/me` | always allowed (shell bootstrap) |
| `POST /group/resume` | always allowed (navigation) |
| `GET /group/summary` | `overview` |
| `GET /group/reports/sales[/:type]` | `reports:sales` |
| `GET /group/reports/{expenses,discounts,offers,leaderboard,payments}` | `reports:<seg>` |
| `GET /group/reports/export/:report` | requires **both** `reports:export` and the key for the report named in `:report` (e.g. exporting `expenses` needs `reports:export` + `reports:expenses`) |
| `GET /group/offers` | `offers:view` |
| `POST /group/offers`, `PATCH /group/offers/toggle` | `offers:publish` |
| `GET /group/finance/{pnl,gst,cash,approvals}` | `finance:<seg>` |
| `POST /group/finance/approvals/:rid/:expenseId` | `finance:approve` |
| `POST /group/branches/:rid/enter` | `branches:enter` |

### Fail closed — the deliberate asymmetry

Under `/restaurants/*` an unmapped path is **allowed**, because a role gate still runs beneath it. Under `/group/*` the only gate is `requireGroupContext`, which every member passes. Failing open there would make any newly added group route world-readable to all five executives.

So for a `group_member`, unmapped means **403**. `group_owner` bypasses the layer entirely and behaves exactly as today.

The cost of failing closed is a mystery 403 when someone adds a route and forgets to map it — which the drift guard (§7) turns into a build failure instead.

`enforceGroupPermissions` mounts once on the group router. No per-route edits.

## 3. Auth

Resolver order in `auth.controller.js` gains one step, checked last so existing matches keep precedence:

```
Restaurant.owner → Staff → RestaurantGroup.owner → GroupMember
```

Token:

```js
signToken({
  id: member._id, role: 'group_member', groupId,
  restaurantId: null, groupPerms: member.permissions,
})
```

`requireGroupContext` accepts `group_member` alongside `group_owner`.

## 4. Branch entry — where the two layers join

`enterBranch` stops hardcoding `role: 'owner'`. For a member:

```js
const scope = member.branches.find(b => String(b.restaurantId) === rid);   // may they?
if (!scope) return 403;
const link = group.branches.find(b => String(b.restaurantId) === rid);     // still a branch?
if (!link) return 403;

// access intersects — never widens
const access = (link.access === 'view' || scope.access === 'view') ? 'view' : 'full';

signToken({
  id: member._id, role: scope.role, restaurantId: rid,
  actingAs: 'group', groupId, groupMemberId: member._id,
  access, modulePerms: scope.permissions,
});
```

The minted token is **shape-identical to a staff token**, so every existing branch gate and the whole #28 layer enforce it with no new branch-side code.

Two independent guards, deliberately not collapsed: the `branches:enter` tick answers "may this person use branch entry at all", `member.branches[]` answers "which ones". Losing one check must not open the other.

### `resumeGroup` privilege escalation — must fix

`resumeGroup` (`group.controller.js:76-99`) currently mints a **`group_owner`** token for anyone whose token carries `actingAs: 'group'`. A member who enters a branch and returns to the chain console would come back as the group owner with full chain access.

Fix: if the token carries `groupMemberId`, re-mint that member's `group_member` token with their own `permissions`. Only a token without `groupMemberId` resumes as `group_owner`.

## 5. Provisioning — superadmin

Five routes on `groupAdmin.controller.js`, under the existing `requirePermission('restaurants')`:

```
GET    /superadmin/groups/:id/members
POST   /superadmin/groups/:id/members
PATCH  /superadmin/groups/:id/members/:mid
DELETE /superadmin/groups/:id/members/:mid          // deactivate, not destroy — as Staff
POST   /superadmin/groups/:id/members/:mid/reset-password
```

`GroupsPage.jsx` gains a Members panel. The editor reuses `ModuleAccessPicker` twice — once over group modules, once per branch row beside a branch-role dropdown. No new tick-grid component.

**Presets are seed tick-lists in `server/src/config/groupRoles.js`, copied on create, not linked.** Picking "CFO" pre-fills ticks the admin then adjusts. Trade-off accepted: editing a preset later does not move existing members. At ~5 members per chain that beats adding a linked model, its CRUD and its UI.

### The five presets

| Role | Group console | Branch entry |
|---|---|---|
| **CEO** | all keys | all branches as `owner` |
| **CFO** | `overview`, `finance` (all + `finance:approve`), `reports:expenses`, `reports:payments`, `reports:sales`, `reports:export`, `branches:enter` | `custom`: `reports`, `cash` |
| **CMO** | `overview`, `offers`, `offers:publish`, `reports:offers`, `reports:discounts`, `reports:sales`, `reports:leaderboard`, `branches:enter` | `custom`: `marketing:home`, `marketing:reviews`, `marketing:campaigns`, `marketing:content`, `marketing:events`, `marketing:leads`, `guests:customers`, `guests:reviews`, `guests:complaints`, `guests:whatsapp`, `menu:offers`, `menu:banners`, `reports:analytics` |
| **COO** | `overview`, `reports:sales`, `reports:leaderboard`, `reports:payments`, `branches:enter` | `custom`: `orders`, `inventory`, `team`, `reports` |
| **R&D** | `overview`, `reports:sales` (the `items` and `category` types are the job), `branches:enter` | `custom`: `menu`, `inventory` |

All five carry `branches:enter`. The original scoping put CFO and CMO at chain level only; the feature audit reversed that, because Marketing Kit, Google reviews, campaigns and customers are per-branch surfaces with no group-console equivalent — a CMO without branch entry would have no Kit access at all. `member.branches[]` remains the per-person control over *which* branches.

**Every drilled-in executive enters as `custom`, never a built-in role.** `custom` triggers strict allow-list mode, where unmapped paths are denied — which closes the fail-open segments in §6 for exactly the people whose scope is least certain. A COO entering as `manager` would inherit them; as `custom` with the same ticks, they do not.

CEO is the one exception (`owner`, unrestricted). If 9 Teas prefers, the **existing group-owner login is the CEO seat** and this preset goes unused.

## 6. Corrections to `config/modules.js`

### 6a. Marketing promoted to its own module

Marketing Kit currently sits entirely under `/:rid/marketing/*`, mapped to the single key `guests:marketing` — one tick granting all six Kit pages plus Google OAuth, broadcasts, the content calendar, events, competitor radar, catering leads, vouchers and Kit settings.

`marketing` is promoted out of `guests` into a top-level module. Three-level keys (`guests:marketing:reviews`) would break the `module:feature` grammar, and a CMO-shaped role warrants a first-class module. Sub-segment resolution special-cases `marketing` in `featureForPath`, the way `/me` already is.

| Key | Covers |
|---|---|
| `marketing:home` | `/stats`, `/today`, `/attribution`, `/competitors`, `/qr-pdf`, `/upgrade-request` |
| `marketing:reviews` | `/reviews`, `/reviews/reply-draft`, `/google-health`, `/google/refresh` |
| `marketing:campaigns` | `/broadcasts`, `/broadcasts/draft` |
| `marketing:content` | `/social`, `/social/generate`, `/social/posts/:index`, `/special` |
| `marketing:events` | `/events`, `/events/:id/poster-pdf`, `/events/:id/announce` |
| `marketing:leads` | `/catering-leads` |
| `marketing:redeem` | `/vouchers/:code`, `/vouchers/:code/redeem` — keeps its own cashier-facing gate |
| `marketing:google` | `/google/connect`, `/status`, `/locations`, `/link-location`, `/disconnect` |
| `marketing:settings` | `/settings` |

**Back-compat is required.** Staff currently ticked `guests:marketing` would silently lose the Kit on deploy. `guests:marketing` and `guests` remain recognised aliases granting the whole `marketing` module — no data migration, nobody locked out on deploy day. A cleanup script rewriting stored keys is optional and later.

CMO gets everything above except `marketing:google` and `marketing:settings`: they run campaigns but cannot unlink the Google Business account.

Plan ceiling is unaffected — `marketingKit` is true on `starter` and every tier above.

### 6b. Three ungoverned segments

All 29 restaurant route segments defined in route files are mapped. Three mounted in `app.js`/`restaurant.routes.js` are not, so module ticks never restrict them:

| Segment | Mounted at | Fix |
|---|---|---|
| `aggregator` | `app.js:323` | new segment under **`orders`** — it is the Swiggy/Zomato order channel, so a COO with `orders` gets it and R&D never does |
| `kiosk-settings` | `restaurant.routes.js:76` | new segment under `settings` |
| `notifications` | `app.js:324` | added to `ALWAYS_ALLOWED` — it is the dashboard bell; gating it just breaks the shell, same reasoning as the `/me` bootstrap |

This is a pre-existing #28 gap, not introduced here, but it lands on this work: without it, COO and R&D scoping is nominal rather than real.

## 7. Drift guard

A test that walks **`app._router.stack`**, not the route files, extracting every restaurant- and group-scoped segment and asserting each resolves to a module key or an explicit allow-list entry.

Walking the stack rather than the files is the whole point: the three segments in §6b were missed precisely because they are mounted in `app.js`. A file-based test would have passed while the hole stayed open.

## 8. Client

`GET /group/me` returns `member: { title, permissions, branches }` when the caller is a member (absent for the owner, whose behaviour is unchanged).

- `GroupLayout.jsx` filters its five nav items against those keys — hide, rather than show-and-403.
- `GroupBranches` lists only branches in `member.branches[]`; the Enter button renders only with `branches:enter`.
- Deep links and stale tabs still hit a server 403, rendered as a plain "no access to this area" panel rather than a crash.

## 9. Errors

`enforceGroupPermissions` mirrors the existing `MODULE_FORBIDDEN` shape:

```json
{ "error": "Your account does not have access to this area. Ask the chain owner to enable it.",
  "code": "GROUP_FORBIDDEN", "module": "finance" }
```

## 10. Testing

- **Truth tables per preset**, asserted against real paths rather than role names: CFO gets no `offers:publish`, CMO no `finance:*`, R&D no `cash`, COO no `finance:pnl`.
- **Drift guard** (§7) over both `/group/*` and `/restaurants/*`.
- **Escalation regression:** member enters a branch → `resumeGroup` → must return `group_member`, never `group_owner`.
- **Access intersection:** `view` at either layer wins; `enforceViewOnly` blocks the write.
- **Alias tests:** legacy `guests:marketing` still opens the whole Kit; `guests` (full) likewise.
- **Marketing split:** each of the nine keys opens its own paths and no others — particularly that `marketing:campaigns` does not reach `/google/disconnect`.
- **Identity:** member login by email and by phone; create rejected on collision with `Staff`, `Restaurant.owner` or `RestaurantGroup.owner`.
- **Client:** nav gating tests mirroring the existing `Group*.test.jsx` files.

## 11. Rollout

Purely additive. No existing staff, owner or group-owner behaviour changes; `GroupMember` starts empty and every current login keeps its exact access.

1. Deploy server + client.
2. Superadmin creates the 9 Teas members from the presets.
3. No migration required. The `guests:marketing` alias means no staff permission rewrite is needed; the optional cleanup script can follow later.

## Resolved: the CEO seat

**Decided 2026-08-11 — the existing group-owner account IS the CEO seat.** Four
executives are created for 9 Teas, not five: CFO, CMO, COO, R&D.

Two consequences worth stating plainly:

- The `ceo` preset stays in `groupRoles.js` but goes **unused** by 9 Teas. It is
  kept for a chain that later wants a CEO distinct from the owner. Being unused
  means it is also unexercised in production — treat it as untested until
  somebody actually provisions one.
- The CEO therefore has no `groupPerms` at all, because the owner bypasses
  `enforceGroupPermissions` entirely. That matches "CEO sees everything" exactly,
  and it is why member management being owner-only costs nothing here: the owner
  and the CEO are the same person.
