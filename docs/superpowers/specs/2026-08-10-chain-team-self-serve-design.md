# Chain Team self-serve — design

**Date:** 2026-08-10
**Branch:** `chain-product`
**Follows:** [2026-08-10-chain-csuite-roles-design.md](./2026-08-10-chain-csuite-roles-design.md), which listed this at line 24 as explicitly out of scope: *"Self-serve member management by the group owner. Superadmin provisions; a group Team UI is a later slice."* This is that slice.

## 1. Why

A chain owner should not have to file a ticket with us to add their own CFO.

The C-suite roles feature shipped with provisioning behind platform superadmin. That was the right call for the first slice — it got the auth model built and reviewed without also designing an owner-facing screen — but it leaves us as a queue for someone else's org chart. 9 Teas has three branches and five seats to fill; every hire, departure and role change would come through us.

## 2. Scope

**In:** a Team screen inside the chain console (`/group/team`) and the routes behind it. Create, edit, deactivate, reactivate and reset-password for chain executives, performed by the chain owner.

**Also in, because they are gaps this screen exposes:**
- **Reactivate.** `deactivateMember` has no inverse anywhere today. An owner who deactivates the wrong person currently cannot undo it.
- **Member self-service password change.** There is no path for an executive to change their own password. Since the owner sets the initial one and tells them, the member must be able to replace it.

**Out:** invite links, WhatsApp credential delivery, and delegating team management to an executive. Each is a real feature; none is needed for a chain to run.

**Unchanged:** the superadmin Groups → Members screen stays exactly as it is. It is needed for onboarding a new chain (which has no owner login yet) and for support when an owner locks themselves out.

## 3. The authorisation shape

This is the part worth arguing about, because it adds a **third tier** to a branch that already has two.

| Tier | Governs | Held by | Grantable? |
|---|---|---|---|
| `groupPerms` | `/group/*` — the chain console | executives | yes, via ticks |
| `modulePerms` | `/restaurants/*` — inside a branch | executives | yes, via ticks |
| **owner-only** | member management | the chain owner alone | **no** |

### Member management is deliberately not a permission

If it were a tick, a CFO holding it could create a second account on the CEO preset and sign in as that account. That is self-promotion, and it is the same class of bug this branch has already produced twice (`resumeGroup` minting `group_owner`; branch tokens escaping the chain gate). Making the power non-delegable removes the class rather than guarding against instances of it.

The cost is real and accepted: a CEO whose preset says "sees everything" still cannot add a person. If that proves wrong in practice, the fix is the privilege-ceiling design (nobody grants what they do not hold), which is a larger build and should be its own decision.

### Two independent gates

A single gate here is one bug away from self-promotion, so there are two, and they fail for different reasons:

1. **By path** — an `OWNER_ONLY` list in `server/src/config/groupModules.js`, checked in `canAccessGroupPath` **before** the tick logic. No list of ticks can open these paths, including a full `finance` or `overview` grant.
2. **By identity** — a `requireChainOwner` middleware that refuses anyone with `role === 'group_member'` or any `groupMemberId` claim. The second clause matters: an executive *inside a branch* carries a token whose `role` is their branch role, not `group_member`, which is exactly how the earlier escalation slipped through.

The pure chain owner never reaches gate 1 at all — `enforceGroupPermissions` returns early for anyone who is not a chain member — so listing a path in `OWNER_ONLY` means "executives refused, owner unaffected".

### The drift guard already covers this

`groupModules.test.js` fails the build if any mounted `/group/*` route resolves to no module. Owner-only paths therefore need a mapped answer, so `groupModuleForPath` returns a sentinel module key (`chain-owner`) for them. The sentinel is deliberately absent from `ALL_GROUP_PERMISSION_KEYS`, so it can never be ticked and never appears in the picker — mapped for the guard, ungrantable in fact.

## 4. Server surface

All routes are `/api/v1/group/members*`, behind `[authenticate, requireGroupContext, enforceGroupPermissions, requireChainOwner]`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/group/members` | list this chain's executives |
| POST | `/group/members` | create one |
| PATCH | `/group/members/:mid` | edit name, title, ticks, branch grants |
| DELETE | `/group/members/:mid` | deactivate (never destroys) |
| POST | `/group/members/:mid/reactivate` | undo a deactivation |
| POST | `/group/members/:mid/reset-password` | owner sets a new password |
| GET | `/group/members/meta` | presets + this chain's branches, for the editor |

`/group/members/meta` sits under the same path prefix on purpose, so it is covered by the `OWNER_ONLY` regex and by the drift guard. A sibling path like `/group/members-meta` would match neither.

**Reuse, not reimplementation.** `buildMemberPayload`, `pickProvided`, `assertIdentityFree` and `revokeMemberSessions` already exist in `groupAdmin.controller.js` and take the group id as an argument. The new controller is a thin adapter that supplies `req.user.groupId` instead of `req.params.id`. Writing a second copy of that logic would guarantee the two drift, and the permission-sanitising rules are the last thing that should have two implementations.

**Reactivate** clears `isActive` and `deactivatedAt`. It does not restore sessions — those were revoked and should stay revoked; the member signs in again.

### Member self-service password change

`POST /api/v1/group/me/password`, body `{ currentPassword, newPassword }`, behind `[authenticate, requireGroupContext]` — available to any chain member, and to the owner for their own account.

- Current password is required. An attacker holding a live session must not be able to lock the real member out.
- Minimum 8 characters, matching every other password path in the product.
- On success, revokes the caller's **other** sessions and keeps the current one, matching `staff.controller.js`. The current session is identified by `req.tokenHash`, which `authenticate` already sets.
- A member may only ever change their own password. There is no id in the path; the identity comes from the token.

**This route needs two map entries, or the build breaks.** `groupModuleForPath` resolves by the segment after `/group/`, which for this path is `me` — a segment that maps to no module, so the drift guard would report it as an orphan and fail. It must be added to:

1. `ALWAYS_ALLOWED` in `groupModules.js`, so an executive with no ticks can still change their own password — changing your own credentials is not a chain power and must not depend on holding one; and
2. the drift guard's exemption filter, which currently matches `/^\/group\/(me|resume)$/` exactly and so would not cover a sub-path.

Both are one-line changes, and both are deliberate rather than incidental: this is the second route in the feature whose correct answer is "every signed-in chain identity", and the guard exists precisely to force that answer to be written down.

## 5. Client surface

`GroupTeamPage` at `/group/team`, rendering `GroupMembersPanel` and `GroupMemberEditor` from the superadmin build unchanged. The owner gets the same full tick builder superadmin has — presets to start from, every module and per-branch grant editable. Those components take their data through props and an API module, so pointing them at `/group/members` instead of `/superadmin/groups/:id/members` is the whole change.

**Nav visibility.** The Team item appears only when `/group/me` returns `member === null`, i.e. the caller is the chain owner. `visibleNavFor` already filters the chain nav by permission; owner-only is a separate predicate rather than a permission key, because that is exactly what section 3 establishes. An executive never sees a door that 403s.

**Change password** is a small form on the member's own account, reachable from the console header.

## 6. Errors

| Situation | Status | Code |
|---|---|---|
| executive attempts any `/group/members*` route | 403 | `CHAIN_OWNER_ONLY` |
| email or phone already used by another account | 409 | reuses the existing message from `assertIdentityFree` |
| password under 8 characters | 400 | — |
| wrong current password on self-change | 401 | — |
| member id not in this chain | 404 | — |

The 403 names the reason plainly — *"Only the chain owner can manage chain members."* An executive who cannot see the nav item should never hit this, so if it fires, something has drifted and the message should say what.

## 7. Testing

The escalation cases are the point of the feature, so they are asserted directly rather than implied:

- a CFO cannot reach `/group/members` with **any** tick combination, including full `finance`, full `overview`, and every key in `ALL_GROUP_PERMISSION_KEYS` at once;
- a CFO **inside a branch** — the token shape that defeated the chain gate before — still cannot;
- the chain owner can, and the pure-owner path is unaffected by `enforceGroupPermissions`;
- a member changing their own password cannot change anyone else's, and cannot do it without the current one;
- the drift guard still lists zero orphans with the new routes mounted, and still proves the walker found them (the guard's own self-check).

Reactivate gets a round-trip test: deactivate, confirm sign-in fails, reactivate, confirm it works.

## 8. Deployment

No migration. No new collection — `GroupMember` already exists and is populated by superadmin. The new routes are additive, and the Team nav item is invisible to every account that is not a chain owner.

The one behavioural change for an existing user: a chain owner who previously had no Team screen now has one.

## 9. Open questions

**Does 9 Teas want a separate CEO login, or is the group-owner account the CEO seat?** Carried unresolved from the previous spec, and it matters more now: under owner-only, a separate CEO cannot manage the team. If the owner *is* the CEO, the `ceo` preset goes unused and four executives are created. Not blocking — it changes who gets created, not what gets built.
