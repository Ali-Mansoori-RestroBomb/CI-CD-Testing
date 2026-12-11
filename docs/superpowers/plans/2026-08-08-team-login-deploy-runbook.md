# Deploy runbook — team login, identity model and brand refresh

**Date:** 2026-08-08
**Branch:** `test` (15 commits ahead of `main`)
**Touches:** authentication for every live store. Read this before deploying.

## What is being deployed

| Area | Change |
|---|---|
| Auth P0 | Removing a member revokes their sessions; a chain email reaches every branch; typed email is kept on register |
| Identity | `Staff.phone` added; email **or** phone is enough; login accepts either |
| Transfer | Owner can move a staff member between branches in the same group |
| Roles | Nav derived from the sidebar; several role/route changes (see below) |
| Brand | New logo geometry, redesigned login, rb loader |

Menu service types is **not** in this deploy — spec only.

## Order: migrate first, then deploy

This order is established by evidence, not preference.

Today's production code resolves a staff login with `Staff.findOne({ email })` — one arbitrary row, and a hard `403 Account deactivated` if that row is switched off. So deactivating the wrong duplicate before the deploy could lock a real user out.

A read-only inspection on 2026-08-08 settled which row that is:

| | Bestie Toastie | Kill your cravings |
|---|---|---|
| `_id` | `6a6c902beb43a7ccbd1e74f5` | `6a74db5fb4ec95135a8bc89c` |
| Role | manager | supervisor |
| Created | 2026-07-31 | 2026-08-06 |
| Sessions | 2 (latest 2026-07-31) | **0 — never used** |
| `findOne` returns | **yes** | no |

The migration deactivates the Kill your cravings row. `findOne` does not return it, and nobody has ever held a session on it. Under current production code, deactivating it is invisible. **No lockout window.**

The reverse order is the unsafe one: deploying first leaves a window where both accounts are live, and the new code returns `409 STAFF_EMAIL_AMBIGUOUS` if both share a password — which cannot be ruled out from the hashes, since bcrypt salts differ.

## Step 0 — snapshot (required)

The migration deletes 15 rows. They are test fixtures, but deletion is the one irreversible step here, so capture them first.

```bash
cd server
mongoexport --uri "$MONGODB_URI" --collection staffs \
  --query '{"email":{"$in":["auth-cashier@test.com","auth-kitchen@test.com","auth-manager@test.com","e2e-manager@test.com"]}}' \
  --out ~/rb-backup-staffs-fixtures-$(date +%F).json

mongoexport --uri "$MONGODB_URI" --collection staffs \
  --query '{"email":"rahul@restrobomb.com"}' \
  --out ~/rb-backup-staffs-rahul-$(date +%F).json
```

Also note the current index list, so a rollback can restore it exactly:

```bash
mongosh "$MONGODB_URI" --eval 'db.staffs.getIndexes()' > ~/rb-backup-staffs-indexes-$(date +%F).txt
```

## Step 1 — dry run, and read it

```bash
cd server && node src/scripts/migrate-staff-identity.js
```

Expected, as of 2026-08-08:

```
backfill isActive:true on 17 row(s)
delete 4 rows  auth-cashier@test.com     (test fixture)
delete 4 rows  auth-kitchen@test.com     (test fixture)
delete 4 rows  auth-manager@test.com     (test fixture)
delete 3 rows  e2e-manager@test.com      (test fixture)
keep rahul@restrobomb.com at Bestie Toastie; deactivate 1 other
drop index   restaurantId_1_email_1
create index email_unique_active
create index phone_unique_active
```

**If the output differs — especially if a new duplicate email appears that is not a `@test.com` fixture — stop.** A duplicate involving a real person needs the same session check that was run for rahul before anyone is deactivated.

## Step 2 — apply

```bash
cd server && node src/scripts/migrate-staff-identity.js --apply
```

Verify:

```bash
mongosh "$MONGODB_URI" --eval '
  db.staffs.getIndexes().filter(i => /email|phone/.test(i.name));
  db.staffs.countDocuments({ email: "rahul@restrobomb.com", isActive: true });   // expect 1
  db.staffs.countDocuments({ email: /@test\.com$/ });                            // expect 0
'
```

Both partial unique indexes must be listed. If either is missing, a duplicate survived — do not deploy; re-run the dry run and resolve it.

## Step 3 — deploy

Standard deploy of `test` → `main` → the live box (`/var/www/restrobomb`, PM2 for Node).

`autoIndex` is on (`mongoose.connect(uri)` takes no options), so the app will attempt to build the same two indexes on boot. After step 2 they already exist and the build is a no-op. This is precisely why the migration goes first: run in the other order, the index build fails against the duplicates and uniqueness is silently never enforced.

## Step 4 — verify on the live box

1. Sign in as an owner — email, then phone.
2. Sign in as **Rahul at Bestie Toastie**. This is the account the migration touched; confirm directly rather than assuming.
3. Team page: create a member with a phone and no email, then a second one, also phone-only, at the same restaurant. Both must save — that is the dropped compound index confirmed. Delete both afterwards.
4. Confirm a removed member is signed out immediately.

## Rollback

Per step, most severe last.

**Code only** (nothing wrong with the data): redeploy the previous build. The migrated data is forward-compatible with old code — old code reads `email`, which is untouched, and ignores `phone` and the new indexes.

**Reactivate the deactivated duplicate:**

```bash
mongosh "$MONGODB_URI" --eval '
  db.staffs.updateOne({ _id: ObjectId("6a74db5fb4ec95135a8bc89c") }, { $set: { isActive: true } })'
```

Note this reintroduces the duplicate, so the partial unique index must be dropped first or the update is rejected.

**Restore the indexes as they were:**

```bash
mongosh "$MONGODB_URI" --eval '
  db.staffs.dropIndex("email_unique_active");
  db.staffs.dropIndex("phone_unique_active");
  db.staffs.createIndex({ restaurantId: 1, email: 1 }, { unique: true });'
```

**Restore the deleted fixtures** (only if something genuinely depended on them, which nothing should):

```bash
mongoimport --uri "$MONGODB_URI" --collection staffs --file ~/rb-backup-staffs-fixtures-<date>.json
```

## Tell the stores before deploying

One access **removal**, which is the only change that can generate a support call:

| Role | Change |
|---|---|
| **Manager** | **Loses the Payments tab** — now owner-only |
| Cashier | Gains Fast POS, Take order, Inventory; lands on POS instead of `/tables` |
| Supervisor | Gains Cash Register, Expenses |

Everything else is additive. If a live manager currently uses Payments, either warn them or reconsider the gate before deploying — it is one entry in `OwnerLayout.jsx`.

## Known-safe, verified

- `POST /auth/register` now returns 403. Its only two callers, `OwnerRegister.jsx` and `onboarding/QuickIdentity.jsx`, are unreachable — neither is routed in `App.jsx`.
- `takeawayOnly` is untouched by this deploy.
- No customer-facing surface (PWA, kiosk, self-order QR, aggregators) is modified.
