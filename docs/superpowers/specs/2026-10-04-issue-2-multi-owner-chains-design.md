# Chain multi-owner — design

**Date:** 2026-10-04
**Branch:** `feat/chain-multi-owner` (off `main` at `079d5302`)
**Issue:** #2 — *Chain: multi-owner support (superadmin creates owners)*
**Follows:** [2026-08-10-chain-csuite-roles-design.md](./2026-08-10-chain-csuite-roles-design.md) (gap #1, line 16, never closed), [2026-08-10-chain-team-self-serve-design.md](./2026-08-10-chain-team-self-serve-design.md), [2026-08-11-chain-audit-history-design.md](./2026-08-11-chain-audit-history-design.md), [2026-08-11-chain-finance-targets-design.md](./2026-08-11-chain-finance-targets-design.md) (lines 168–177: "until multiple owners exist, the owner is the single person who can unblock any target change").

## 1. Why

A chain has exactly one owner login. `RestaurantGroup.owner` is one embedded `{ name, email, phone, passwordHash }`, so two founders share a password, and every owner-only decision — adding an executive, approving a target change, reading history — waits on whoever holds it. The C-suite work gave executives their own accounts (`GroupMember`) but left the owner seat single.

Decided 2026-08-11 (issue #2), not changed here:

- **Three tiers, each provisioned from above: superadmin → owner → executive.**
- Only superadmin creates, deactivates or reactivates an owner. An owner cannot create another owner, so the tier never self-propagates.
- Owners cannot deactivate other owners. Two peers who can each remove the other is a lockout, and only we can mint the replacement.
- Otherwise owners are peers: each sees everything, manages executives and approves target changes.

## 2. Scope

**In**

- Owners become per-person accounts. Every chain has one or more.
- Superadmin owner management: create, edit, deactivate, reactivate and reset password, from Groups → detail.
- An explicit owner tier in tokens, replacing the "has a `groupId` and is not a member" inversion.
- The audit actor for an owner is the person, not the chain.
- Login resolves owners by email or phone through the same lookup executives use.
- The Team screen lists the chain's owners, read-only.
- A one-time, idempotent migration of every existing `RestaurantGroup.owner`.

**Fixed on the way, because this work touches them**

- Superadmin owner password reset now revokes that owner's sessions. Today `resetGroupPassword` revokes nothing.
- `createGroup`'s identity check now covers `GroupMember`. Today `emailTaken` skips it.

**Out**

- Promoting an executive to owner, or demoting an owner, in place (§9 Q1).
- An OTP or "forgot password" path for chain identities. None exists today for owners or executives, and this does not add one.
- Revoking every chain session when superadmin deactivates a whole group. That is an existing gap, unchanged here.
- Delegating executive management to an executive (unchanged: owner-only).

## 3. Approaches considered

**A. Owners are `GroupMember` rows with `isOwner: true`. Recommended.**
The collection already provides everything an owner needs:
- per-person login by email or phone
- global unique email and phone indexes
- `Session`-backed revocation
- `lastLoginAt`
- self-service password change
- branch-entry and resume plumbing
- Team history keyed on member id

One collection also means one uniqueness space, so an owner and an executive can never share an email. The price is that "member" stops meaning "executive". Two things fix that: the tier becomes explicit (§4.2), and every executive-management path filters owners out (§4.3).

**B. `RestaurantGroup.owners[]` embedded array.** Rejected. A unique index on an array does not dedupe within one document. `loadGroup` would carry password hashes on every request. And login, sessions and audit would each need a third code path. The header comment in `GroupMember.js` (lines 10–16) rejected this shape for executives for the same reasons.

**C. A separate `GroupOwner` collection.** This makes the escalation structurally impossible, because no member endpoint can ever touch an owner. But it duplicates every piece of member plumbing listed under A. It also splits uniqueness across two collections, which then need cross-checks. A's filter-plus-immutable guards (§4.3) close the same hole at a fraction of the code.

## 4. Design

### 4.1 Data

**`GroupMember`** gains one field:

```js
isOwner: { type: Boolean, default: false, immutable: true },
```

- `immutable: true` is the model-level backstop. Mongoose strips `isOwner` from every update and refuses it on `save()` after creation, so no controller bug can flip a row's tier. The tier is fixed when the row is created.
- An owner row stores `permissions: []` and `branches: []`. Owners bypass `enforceGroupPermissions` and enter branches through the group's own links, so neither field means anything for them. The owner create path writes them empty.
- `title` defaults to `'Owner'` for owner rows (for example "Co-founder" if superadmin sets it). As for executives, it carries no access.
- New index `{ groupId: 1, isOwner: 1, isActive: 1 }` for owner listing and the last-owner count.

**`RestaurantGroup.owner`** becomes deprecated:
- Its subfields stop being `required`.
- Nothing reads it after deploy except the migration.
- It is kept, not unset, so a rollback to the previous release still logs in (§7).
- Mark it `TODO(multi-owner-cleanup)` for removal one release later, together with `ownerLastLoginAt`.

**The `owner.email` unique index** must become partial, `partialFilterExpression: { 'owner.email': { $type: 'string' } }`. Otherwise the second group created without an embedded owner collides on a missing value. This is the same move as `migrate-owner-email-index.js` made for `Restaurant`.

**`ChainAuditLog`** changes:
- `target.type` gains `'owner'`.
- `action` gains `owner.created`, `owner.updated`, `owner.deactivated`, `owner.reactivated` and `owner.password_reset`.
- `actor.kind` is unchanged (see §4.5).

### 4.2 Tokens: an explicit tier

Today the owner's identity is the group itself. `id === groupId` in tokens, `Session.userId = group._id`, and audit and approval records carry the group id. After this change every chain token names a person and states its tier.

| Token | `id` | `role` | New claims |
|---|---|---|---|
| Owner, console | owner member `_id` | `group_owner` (unchanged) | `chainTier: 'owner'` |
| Owner, in a branch | owner member `_id` | `owner` (unchanged) | `chainTier: 'owner'`, `groupMemberId` = owner member `_id`, `actingAs: 'group'` |
| Executive, console | member `_id` | `group_member` | `chainTier: 'member'` |
| Executive, in a branch | member `_id` | branch role | `chainTier: 'member'`, `groupMemberId` (unchanged) |

- `authenticate` copies `chainTier` onto `req.user`. Its allow-list is how `groupPerms` once went missing, so the test pins this field explicitly.
- `role` values stay as they are, so the client's `isGroup`, `ProtectedOwner` and `GroupMarketing` checks need no change.
- Sessions for every chain token are keyed on the person's member `_id`. `revokeMemberSessions(id)` therefore covers owners unchanged.

**Classifiers** in `groupPermissions.middleware.js`, defined once and used everywhere:

```js
export const isChainOwner  = (u) => Boolean(u?.groupId) && u?.chainTier === 'owner';
export const isChainMember = (u) => Boolean(u?.groupId) && !isChainOwner(u);
```

- `requireChainOwner` becomes `isChainOwner(req.user)`, a direct positive check.
- Anything with a `groupId` that does not say `chainTier: 'owner'` is an executive. It fails closed onto `enforceGroupPermissions` and its tick list.
- A token minted before deploy carries no `chainTier`, so it can never pass the owner gate. The migration revokes every pre-deploy owner session (§7), so no owner has to live with a demoted token. They sign in again once.
- `enforceGroupPermissions` skips `isChainOwner` users, as it skips the owner today.
- `isChainMember` callers already read "not the owner" (`groupTarget.controller.js:83`, `resolveActor`, the middleware itself). They are switched to `isChainOwner` where the question is "is this an owner", so no call site depends on the double negative.
- Role checks that ask the same question move to the classifier: `getGroupMe` and `enterBranch` both test `role === 'group_member'`, and `resumeGroup` tests `groupMemberId`.

### 4.3 Closing the escalation

Two routes to a self-made or hijacked owner, both closed.

**1. Minting a peer.** A chain owner could `POST /group/members { isOwner: true }`. The guard has three layers:
- `buildMemberPayload` and `pickProvided` never read or emit `isOwner`. The whitelist is unchanged, the same way `groupId` is unwritable today.
- The member create path sets `isOwner: false` explicitly rather than relying on the default.
- `immutable: true` (§4.1) makes any future `$set: { isOwner }` a no-op.

**2. Acting on a peer.** Owner A must not deactivate, edit, reset the password of, or reactivate owner B through `/group/members/:mid`. A password reset there would be a takeover. Every executive handler in `groupAdmin.controller.js` (list, update, deactivate, reactivate, reset-password) adds `isOwner: { $ne: true }` to its query filter. An owner's id then answers 404 on the member surface for every caller, superadmin included. Owners have their own superadmin-only surface (§4.4).

A third route is already closed and stays closed: an executive reaching owner powers. `OWNER_ONLY` paths still cannot be ticked, `requireChainOwner` now asks positively, and executives cannot change their own tier because `isOwner` is immutable.

The `ceo` preset's `branchRole: 'owner'` is a **branch** role (what an executive is inside one outlet). It is not the chain tier. It is unchanged, and the spec states the difference so nobody conflates them.

### 4.4 Server surface

**Superadmin**: new routes in `superadmin.routes.js`, all `...requirePermission('restaurants')`, the same gate as the existing group routes. Handlers live in a new `groupOwners.controller.js`, which reuses `assertIdentityFree`, `revokeMemberSessions` and `record`.

| Method | Path | Behaviour |
|---|---|---|
| `GET` | `/superadmin/groups/:id/owners` | Active and inactive owners, without hashes or OTP fields. |
| `POST` | `/superadmin/groups/:id/owners` | `{ name, email?, phone?, title?, password }`. Needs email or phone, a password of at least 8 characters and `assertIdentityFree`. Writes `isOwner: true`, empty access lists and `createdBy` = admin. Records `owner.created`. |
| `PATCH` | `/superadmin/groups/:id/owners/:oid` | `name`, `email`, `phone`, `title` only (an explicit pick). Checks `assertIdentityFree` excluding self. Records `owner.updated`. |
| `DELETE` | `/superadmin/groups/:id/owners/:oid` | Deactivates and revokes sessions. Refuses with **409 `LAST_OWNER`** if this is the group's last active owner and the group is active. Records `owner.deactivated`. |
| `POST` | `/superadmin/groups/:id/owners/:oid/reactivate` | Reactivates, without restoring sessions (the same as executives). Records `owner.reactivated`. |
| `POST` | `/superadmin/groups/:id/owners/:oid/reset-password` | Sets the hash and revokes sessions. Records `owner.password_reset`. |

- Every owner query filters `{ _id: oid, groupId: id, isOwner: true }`, so an executive id answers 404 here, mirroring §4.3.
- `createGroup` keeps its request shape (`ownerName`, `ownerEmail`, `ownerPhone`, `password`). It now creates the group without an embedded owner and creates its first owner row. Its identity check is `assertIdentityFree`, which also covers `GroupMember`.
- `resetGroupPassword` (`POST /superadmin/groups/:id/reset-password`) is removed. Its client caller moves to the per-owner reset.
- `getGroup` returns `owners: [...]` in place of `owner`.
- `listGroups` returns `ownerEmail` (the first active owner's email, or phone) plus `ownerCount`.

**Chain console**
- **Executive routes:** no route changes. Every `/group/members*` route keeps `ownerGate`, now the positive check. The filters from §4.3 apply through the shared handlers.
- **`GET /group/members/meta`** (already on `ownerGate`) adds `owners: [{ _id, name, title, email, phone, lastLoginAt, isActive }]` for the Team screen. No new route.
- **`GET /group/me`** returns `tier: 'owner' | 'member'` and `me: { name, title }` for both tiers. It keeps `member` (executive profile, or `null` for an owner) so the existing nav contract holds.
- **`POST /group/me/password`** loses its owner branch. Both tiers change the hash on their own `GroupMember` row.
- **`enterBranch` / `resumeGroup`** mint the tokens in §4.2:
  - an owner enters any branch the group links, with the link's `access`, as today;
  - the owner row is re-read with `isActive: true` on entry and on resume, as executives already are, so a deactivated owner cannot resume.

**Login** (`auth.controller.js` `login`)
- The `RestaurantGroup.owner.email` branch (lines 280–298) is deleted.
- The existing `GroupMember` lookup (email or phone, `isActive: true`) already finds owners. It mints the owner console token when `isOwner`, otherwise the executive token. It stays ungated on `roleHint`, as it is today. Owners therefore resolve after staff instead of before them, which is safe because `assertIdentityFree` keeps chain and staff identities disjoint.
- **New:** a chain identity whose group is `isActive: false` is refused with 403 `'Account deactivated.'` for both tiers. Today only the owner branch checks it.
- Owners gain phone login as a side effect. That is intended, since executives already have it.

### 4.5 Audit actor

`resolveActor`:
- An owner resolves to `{ kind: 'owner', id: <owner member _id>, name: member.name, title: member.title || 'Owner' }`.
- **`kind` stays `'owner'`.** The enum describes the tier the actor acted as, which is what the History screen and finance approvals display. It is not the collection the account lives in.
- The `actor.kind` enum is stored on every existing row, so keeping its values means no migration and no reader change.
- Existing rows keep `id = groupId`. They read as "the chain's original owner", and their stored `name` is already correct.

Finance and target writes that store `req.user.id` (`approval.by`, `ChainTarget.updatedBy`, `proposedBy`) now hold the owner's member id instead of the group id. Old rows are untouched, and the displayed names come from the `…ByName` fields.

`groupOperations.groupActor` already looks up `GroupMember.findById(req.user.id)`. It now finds the owner and shows their name instead of falling back to "Head office".

### 4.6 Client

- **Team screen** (`GroupTeamPage.jsx`): a new **Owners** section above the executives.
  - Read-only rows: name, title, email or phone, last login, and an inactive badge.
  - Fixed copy: *"Owners are added and removed by RestroBomb. Contact support to change who owns this chain."*
  - The executive list (`GroupMembersPanel`) is unchanged and never shows owners, because the server filters them out.
  - The existing intro copy "Only you can add or remove them" becomes "Owners can add or remove them".
- **Nav** (`GroupLayout.visibleNavFor`): keys on `tier` from `/group/me` instead of `member === null`. Behaviour is the same.
- **Superadmin GroupDetail** (`GroupsPage.jsx`): the single Owner block and the "Reset owner password" control are replaced by an **Owners** panel with:
  - a list;
  - Add owner (a modal with the `NewChainModal` owner fields plus an optional title);
  - Edit, Deactivate/Reactivate and Reset password per row.
  - `LAST_OWNER` shows as: *"A chain needs at least one active owner. Add another owner first, or deactivate the chain."*
  - `NewChainModal` is unchanged.
  - The list's "Owner email" column shows the first owner plus "+N".

## 5. Errors

| Case | Response |
|---|---|
| Deactivating the last active owner of an active group | 409 `{ error, code: 'LAST_OWNER' }` |
| Owner id sent to `/…/members/:mid`, or executive id sent to `/…/owners/:oid` | 404 `'Member not found'` / `'Owner not found'`. 404, not 403, so the response does not disclose which tier an id is. |
| `isOwner` in a member create or update body | Silently ignored (the whitelist), the same as `groupId` today |
| Email or phone already used by any restaurant owner, staff member, executive or owner | 409, from `assertIdentityFree` |
| Login to a deactivated group (either tier) | 403 `'Account deactivated.'` |
| Pre-deploy owner token on an owner-only route | 403 `CHAIN_OWNER_ONLY`. In practice its session has already been revoked, so it gets 401 `Session revoked`. |

## 6. Testing

**Guard tests**: the regression suite for this issue.

- **`buildMemberPayload` / `pickProvided`:**
  - neither emits `isOwner` for `{ isOwner: true }`;
  - `createMember` via the chain-owner path stores `isOwner: false`;
  - `updateMember` with `{ isOwner: true }` leaves it `false`.
- **`immutable`:** a direct `GroupMember.updateOne({ $set: { isOwner: true } })` leaves the stored value unchanged.
- **Peer isolation:** owner A's token gets 404 on `PATCH`, `DELETE`, `reactivate` and `reset-password` for owner B's id, and B's row, hash and sessions are untouched. The same holds for the superadmin member routes.
- **Executive cannot reach the owner surface:**
  - an executive (console and branch, including the CEO preset with branch role `owner`) is refused by `requireChainOwner`;
  - a token with no `chainTier` is refused;
  - a forged `chainTier: 'owner'` on a token signed with a different secret fails `verifyToken`. This last one is an existing guarantee, re-asserted.
- **`authenticate`** copies `chainTier` (allow-list pin).

**Behaviour**

- **Superadmin owner CRUD:**
  - `LAST_OWNER` refusal, and its release when a second owner exists or the group is inactive;
  - reset-password revokes sessions;
  - reactivate does not restore sessions;
  - each action writes its audit row with `kind: 'superadmin'`.
- **Login:**
  - an owner signs in by email and by phone and gets `chainTier: 'owner'`;
  - an executive gets `chainTier: 'member'`;
  - a deactivated owner gets 403;
  - a deactivated group refuses both tiers.
- **Peers:** two owners of one chain each create an executive, approve a target and read history. Each audit row names the actor, with `kind: 'owner'` and their own id.
- **Branch entry and resume:** an owner enters a branch with the link's access, resumes to an owner console token, and a deactivated owner cannot resume.
- **`resolveActor`:** owner (console and branch) gives `kind: 'owner'` with the member's name; existing executive cases are unchanged.
- **Migration:**
  - idempotent (a second run creates nothing);
  - copies the hash, so the old password works;
  - normalises the phone;
  - skips and reports a group whose owner email or phone collides, instead of aborting the run;
  - revokes sessions keyed on `group._id`;
  - rebuilds the index as partial.
- **Existing suites updated, not weakened:** `groupOwnerOnly`, `groupTeamTenancy`, `groupOwnPasswordRoundtrip`, `groupLogin`, `groupResume`, `chainAuditActor` and `groupAdmin.controller` currently build owner tokens as `{ id: group._id, role: 'group_owner' }`. They switch to an owner member row and `chainTier: 'owner'`.
- **Client:**
  - the Team screen renders the owners read-only with no action controls;
  - `visibleNavFor` keys on `tier`;
  - superadmin GroupDetail shows the owners panel and surfaces `LAST_OWNER`.

## 7. Deployment

1. Deploy server and client together. The client reads `tier` from `/group/me`, and the superadmin panel uses the new owner routes.
2. Run **`cd server && node src/scripts/migrate-group-owners.js`** once, immediately after deploy. It is idempotent and safe to re-run. For each group that has `owner.email` and no owner row:
   - create an owner `GroupMember` with the name, lowercased email, normalised phone, **the existing `passwordHash` copied as-is**, `createdBy = group.createdBy` and `lastLoginAt = ownerLastLoginAt`;
   - revoke every session whose `userId` is `group._id`. Those are the old owner console and branch sessions, whose tokens carry no `chainTier`.

   It then rebuilds the `owner.email` index as partial and prints per-group results, listing collisions it skipped.
3. Until step 2 has run, owners cannot sign in: the old lookup is gone and their rows do not exist yet. `npm run preflight` gains a check that warns when any active group has no active owner row.
4. **Rollback:** the previous release still reads the untouched `RestaurantGroup.owner`, so it keeps working. A password changed through the new code after deploy does not flow back to it, and the owner would need the old password or a superadmin reset.
5. Scripts that look up chains by `'owner.email'` move to the owner rows: `provision-9teas-chain.js`, `seed-chain-demo.js`, `verify-chain.js`, `inspect-source.js`, `create-group-executive.js` and `seed-ops-test-coo.js`.

**Implementation notes (2026-10-04 plan):**
- The legacy `owner.email` unique index is **dropped**, not made partial — nothing writes `owner.email` after deploy, and the migration drops it.
- The "no active owner" check is `node src/scripts/migrate-group-owners.js --check` (exit 1 when any active chain lacks one), not `npm run preflight`, which has no database connection.
- `enterBranch` now routes on `isChainOwner`, which also fixes an executive switching branches from inside a branch being sent down the owner path.
- Rolling back to the previous release is only safe for chains and owners that existed before deploy: a chain created after deploy has no embedded owner (nobody can sign in under the old release, and the old schema's required owner fields make group saves fail), and a co-owner added after deploy would sign in as a tickless executive whose password the legacy owner could reset.

## 8. CLAUDE.md

Add a short section covering:
- chain owners are `GroupMember` rows with immutable `isOwner`;
- `chainTier` is the only owner test (`isChainOwner`), never role or the absence of `groupMemberId`;
- owners are managed only under `/superadmin/groups/:id/owners`;
- member handlers filter owners out;
- the migration step.

## 9. Open questions

1. **Promotion and demotion in place.**
   - With `isOwner` immutable and email and phone globally unique, superadmin cannot turn an executive into an owner without first moving the executive's email and phone off the old row.
   - The proposal is to leave it out of this slice: it is rare, and superadmin can do it by hand.
   - If it is wanted, it would be one superadmin-only `POST /superadmin/groups/:id/members/:mid/promote` that deactivates the executive and creates an owner with the same identity in a transaction, never an in-place flip of `isOwner`.
2. **`LAST_OWNER` vs. deactivating the chain.** The proposal allows deactivating the last owner only when the group itself is inactive. The alternative is to refuse always and make superadmin add a replacement first. Confirm.
3. **Should executives see who the owners are?** The proposal is no: the Owners list appears only on the owner-only Team screen. Executives see their own profile only, as today.
4. **`createdBy` on chain-created executives.** It currently stores the group `_id` under `ref: 'Admin'`, and after this change it stores the owner's member id. The proposal is to leave the ref mismatch as it is, since nothing populates it, and note it as cleanup with the deprecated `owner` subdocument.
