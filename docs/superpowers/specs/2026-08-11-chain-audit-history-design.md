# Chain access & action history — design

**Date:** 2026-08-11
**Branch:** `chain-product`
**Follows:** [2026-08-10-chain-csuite-roles-design.md](./2026-08-10-chain-csuite-roles-design.md) and [2026-08-10-chain-team-self-serve-design.md](./2026-08-10-chain-team-self-serve-design.md). Those two built the executives and gave the chain owner the power to create them. This one records the use of that power.

## 1. Why

A chain owner can now hand expense-approval to a CFO, branch access to anyone, and revoke both. **Nothing records who granted what, or when.** In a dispute about an approved expense there is no answer to "who gave them that power" — and, because of the bug in §5, no reliable answer to "who approved it" either.

Two questions, one timeline:

- *Who was given this power?* — grants, revokes, member created / deactivated / reactivated, password resets.
- *What did they do with it?* — the two chain actions that move money or reach customers: expense approvals and offer publishes.

## 2. Scope

**In:** a `ChainAuditLog` collection, writers on every member-management and money-adjacent chain route, an owner-only read surface, and the `byName` fix in §5.

**Out:** exporting the log, alerting on specific actions, and executives reading their own history. Each is reasonable later; none is needed to answer the two questions above.

**Deliberately not in:** anything that makes this log authoritative. The books live on the `Expense` document. This is a timeline for humans, not a ledger.

## 3. Storage

A new collection, **not** an extension of the platform `AuditLog`.

`AuditLog` is read by our superadmins; this one is read by customers. Keeping them in separate collections means a query that forgets a filter cannot show a chain owner our internal admin activity. Scoping becomes structural rather than a `WHERE` clause somebody has to remember — and this codebase has already shipped two fail-open permission bugs that were exactly "a check somebody forgot".

`AuditLog` is also the wrong shape: `adminId` is a required ref to `Admin`, and a chain owner is a `RestaurantGroup`. Its `category` and `targetType` enums have no chain or member values.

```js
// server/src/models/ChainAuditLog.js
{
  groupId:  { type: ObjectId, ref: 'RestaurantGroup', required: true, index: true },

  // WHO. `kind` matters as much as the id: 'superadmin' is us acting on the
  // customer's chain, and an owner must be able to tell that apart from their
  // own action, or a support fix looks like it came from nowhere.
  actor: {
    kind:  { type: String, enum: ['owner', 'superadmin', 'member'], required: true },
    id:    { type: ObjectId, default: null },
    name:  { type: String, default: '' },   // denormalised: the log must still
    title: { type: String, default: '' },   // read correctly after they are gone
  },

  action: {
    type: String,
    required: true,
    enum: [
      'member.created', 'member.updated', 'member.deactivated',
      'member.reactivated', 'member.password_reset',
      'finance.approved', 'finance.rejected',
      'offer.published',
    ],
  },

  target: {
    type:  { type: String, enum: ['member', 'expense', 'offer'], required: true },
    id:    { type: ObjectId, default: null },
    label: { type: String, default: '' },   // "Asha Nair (CFO)", "Monsoon 20%"
  },

  // Access changes only. A DIFF, not two full tick lists — see §4.
  changes: {
    added:   { type: [String], default: undefined },
    removed: { type: [String], default: undefined },
    branches: { type: Schema.Types.Mixed, default: undefined },
  },

  // Money actions only.
  amount:       { type: Number, default: null },
  restaurantId: { type: ObjectId, ref: 'Restaurant', default: null },
  note:         { type: String, default: '' },

  at: { type: Date, default: Date.now },
  ip: { type: String, default: '' },
}
```

Indexes: `{ groupId: 1, at: -1 }` for the chain timeline, `{ 'target.id': 1, at: -1 }` for one member's history, and a TTL of 365 days on `at` — matching the platform `AuditLog`, and safe because nothing here is the authoritative record.

**Denormalise the actor's name and title.** A log that renders "deactivated by (deleted account)" is useless at exactly the moment it matters.

## 4. What gets written

| Route | Action | Actor kind |
|---|---|---|
| `POST /group/members` · `POST /superadmin/groups/:id/members` | `member.created` | owner · superadmin |
| `PATCH …/members/:mid` | `member.updated` | owner · superadmin |
| `DELETE …/members/:mid` | `member.deactivated` | owner · superadmin |
| `POST …/members/:mid/reactivate` | `member.reactivated` | owner · superadmin |
| `POST …/members/:mid/reset-password` | `member.password_reset` | owner · superadmin |
| `POST /group/finance/approvals/:rid/:expenseId` | `finance.approved` / `finance.rejected` | owner · member |
| `POST /group/offers` · `PATCH /group/offers/toggle` | `offer.published` | owner · member |

Both surfaces write. An owner must see that platform support changed something on their chain.

**Access changes store a diff.** "Removed `finance:approve`" is readable; two twelve-item arrays are not, and nobody will diff them by eye at the moment they need the answer. `changes.branches` records added and removed branch grants by name, plus any `access` flip between `full` and `view`.

**Writing must never break the action.** The write is awaited but wrapped: a failure is reported to Sentry and swallowed, and the request succeeds. Refusing to deactivate a departing CFO because a log insert failed would be a worse outcome than a missing row — and the actions themselves already leave their own state behind.

## 5. The `byName` bug this exposes

`groupFinance.controller.js:171` hardcodes the approver's name:

```js
expense.approval.by = req.user.id;
expense.approval.byName = 'Group owner';   // wrong the moment executives exist
```

The id is correct; the name is a lie. Every expense a CFO approves is recorded as approved by "Group owner". This shipped with the C-suite feature and is live on the branch.

Fixed here because an audit trail whose underlying record already misattributes the actor is worth very little. `byName` becomes the actor's real name and title, resolved the same way §3's `actor` block is.

**Existing rows are left alone.** They say "Group owner" because that is what we recorded; rewriting them to guess a name would be inventing history in an audit context, which is worse than an honest gap.

## 6. Reading it

Owner-only, and therefore added to the `OWNER_ONLY` list in `groupModules.js` alongside `/group/members`:

| Method | Path | Returns |
|---|---|---|
| GET | `/group/history` | the chain timeline, paginated, newest first |
| GET | `/group/history?memberId=…` | one executive's history, for the Team screen |

Same tier and same reasoning as member management: this is the record of who holds power, so it belongs to the person who grants it. It is **not** a permission — no tick reveals it — which means it needs the same two gates and the same sentinel treatment, and the drift guard will fail the build until it is mapped.

Client: a **History** panel on the Team screen for one member, and a chain-wide view at `/group/history`. Both owner-only, so both hidden behind the same `ownerOnly` nav flag.

## 7. Testing

The properties worth pinning, because each has already been got wrong once on this branch:

- **Tenant isolation.** Chain A's owner cannot read chain B's history by any parameter. Round trip against a real database, in the shape of `groupTeamTenancy.test.js`.
- **Owner-only.** No tick list — including every key in `ALL_GROUP_PERMISSION_KEYS` at once — opens `/group/history`, and an executive *inside a branch* cannot reach it either.
- **The diff is honest.** Granting and revoking produce `added` / `removed` that match what actually changed, and an edit that changes only a name records no access change at all.
- **A failed write does not fail the action.** Force the insert to throw; the deactivation still succeeds.
- **`byName` records the real approver.** A CFO approving an expense is recorded as that CFO, not as "Group owner".

## 8. Deployment

No migration. The collection starts empty, so the history simply begins at deploy. No existing behaviour changes except `byName`, which starts telling the truth for new approvals.

## 9. Open question

**Should a deactivated executive's rows survive the 365-day TTL?** The TTL is on `at`, so an old grant expires even if the member is still active. For a chain that is probably right — but if 9 Teas ever needs a longer window for an audit, the TTL is the thing to revisit, and it should be a deliberate decision rather than a discovery.
