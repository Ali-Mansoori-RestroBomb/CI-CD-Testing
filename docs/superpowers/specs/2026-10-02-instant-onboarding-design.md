# Instant ("Zero-Day") Onboarding

**Date:** 2026-10-02
**Branch:** `super-admin-rework`
**Status:** Approved 2026-10-02 — decisions in §13
**Related code:** `controllers/superadmin.controller.js:createRestaurant`,
`client/src/pages/superadmin/CreateRestaurantPage.jsx`, `controllers/table.controller.js`
(`create`, `bulkCreate`, `generateTableToken`, `getQrUrlForToken`), `controllers/auth.controller.js:login`,
`models/Restaurant.js` (`owner`, `plan`, `onboarding`), `client/src/pages/owner/OnboardingWizard.jsx`,
photo menu extraction (`docs/superpowers/specs/2026-09-29-photo-menu-extraction-design.md`, #56).

---

## 1. Goal

A RestroBomb admin sitting with a restaurant owner creates a working store in under two
minutes and hands the owner their login on the spot. The owner leaves the meeting able to
sign in, see their tables and QR codes, and add a menu. Today that takes 1–2 days.

**Success:**
- Admin input is restaurant name, number of tables, and the owner's phone number. Everything else has a default.
- One submit produces: an active trial store, N tables with QR tokens, an owner login, and a credentials card.
- The owner signs in with those credentials on their own phone before the admin leaves.

## 2. Why it takes 1–2 days today

The current create path (`POST /superadmin/restaurants`) is fast; the work around it is slow:

| Step | Today | Time cost |
|---|---|---|
| Create restaurant | `CreateRestaurantPage.jsx` — 457-line form: owner name/email/phone, segment, service model, plan template, tier, billing, trial days, feature checkboxes, custom pricing, table override, full address + GSTIN | Minutes, but the admin needs answers to all of it |
| Email required | `Restaurant.owner.email` is `required` + `unique`; many small owners don't have one to hand, or give one they never check | Blocks or stalls creation |
| Credentials | Emailed via SMTP; password shown on screen **only if email fails** | Owner waits for an email; admin can't confirm the login works |
| Tables | Not created. Owner creates them in the dashboard later | Owner-side, often never |
| Trial table cap | A trial store gets `plan.trialTableLimit = 2` — a 12-table restaurant can't even create its tables | Support call |
| Menu | Collected from the owner (photos, PDFs), typed in by staff, uploaded | The 1–2 days |

The menu is the real bottleneck. The design's position: **the store goes live without one**,
and the menu is filled in afterwards through the paths that already exist — the owner's
`MenuFirst` / quick-add / CSV onboarding, or the admin's photo extraction (#56) running in
the background. A store with tables, QRs and a working login on day zero is worth more than a
perfect store on day two.

## 3. Decisions (confirmed 2026-10-02)

- **B1. Owner phone is a required input.** "Name + tables" alone cannot produce a login: the
  owner signs in by email or phone (`auth.controller.js:login`), and phone is also what the
  support chat discloses on claim. Three fields, not two.
- **B2. Email becomes optional** for zero-day stores (schema change, §5.1). If given, it works
  exactly as today.
- **B3. "Active store" means an active trial**, not a paid plan: `plan.isActive: false`,
  `plan.trialEndsAt = now + 14 days`, tier `starter`, table limit raised to the number of
  tables entered. Billing is converted later from the existing restaurant detail page.
- **B4. Customer QR ordering stays off until a menu exists.** The QR resolves, but the PWA
  shows "Menu coming soon" instead of an empty menu (§7). Otherwise a diner who scans on day
  zero sees a blank page.
- **B5. The owner is asked to set their own password on first login** (§6.3). The admin has
  seen the generated one.

## 4. Flow

```
 Admin (Super Admin panel)                    Server                                   Owner (own phone)
 ─────────────────────────                    ──────                                   ─────────────────
 /superadmin/restaurants/quick-create
   name, tables, owner phone
   [optional: owner name, email, segment]
        │  POST /superadmin/restaurants/quick
        ├────────────────────────────────────▶ validate, phone-ambiguity check
                                               create Restaurant (trial, onboarding.phase='menu')
                                               create N Tables (qrToken each)
                                               generate password, set mustChangePassword
                                               AuditLog 'restaurant.quick_created'
        ◀──────────────────────────────────── 201 { restaurant, tables, credentials }
 Credentials card
   login URL + QR, phone, password
   [Copy] [WhatsApp] [Print]
   "Ask them to sign in now"  ──────────────────────────────────────────────────────▶  scans login QR
                                                                                        signs in
                                                                                        sets new password
                                                                                        lands on menu step
        ◀── card flips to "Owner signed in ✓" (polling GET …/quick/:id/status)
```

## 5. Data model changes

### 5.1 `Restaurant.owner.email` → optional

```js
owner: {
  name:  { type: String, required: true },
  email: { type: String },                    // was required + unique
  phone: { type: String, required: true },
  passwordHash: { type: String, required: true },
  mustChangePassword: { type: Boolean, default: false },   // new
  ...
}
```

Index: replace the field-level `unique: true` with

```js
RestaurantSchema.index(
  { 'owner.email': 1 },
  { unique: true, partialFilterExpression: { 'owner.email': { $type: 'string' } } }
);
```

A plain `sparse` index is not enough: code paths that write `email: ''` or `null` would
still collide. `partialFilterExpression` on `$type: 'string'` plus the controller normalising
empty → `undefined` closes both. This is the same move `migrate-order-external-index.js`
made for `externalOrderId`.

**Migration:** `server/src/scripts/migrate-owner-email-index.js` — drops the old
`owner.email_1` index and builds the partial one. Idempotent; run once on deploy before
any quick-create.

**Every reader of `owner.email` must tolerate absence.** Known readers to audit in the
plan: login (`ownerEmailRegexExact`), forgot-password/OTP, `sendRestaurantOwnerCredentials`,
invoice email, digest email, superadmin restaurant list/search, `existing` check in
`createRestaurant`, CMS/marketing exports. Email-dependent features (weekly digest email,
invoice email) skip silently when no email is set; the owner settings page prompts to add one.

### 5.2 `Restaurant.onboarding` additions

```js
onboarding: {
  phase: ...,                         // quick-create sets 'menu' (skips 'identity' — admin did it)
  source: { type: String, enum: ['self', 'admin_full', 'admin_quick'] },
  createdByAdmin: { type: ObjectId, ref: 'Admin' },
  firstOwnerLoginAt: Date,            // set once by login; drives the "Owner signed in ✓" card
  ...
}
```

`source` lets the dashboard measure the feature (time from create → first login →
first menu item → first order) without a new collection.

No new collections.

## 6. API

### 6.1 `POST /api/v1/superadmin/restaurants/quick`

Gate: `requirePermission('onboarding', 'restaurants')` (either key admits), `injectAuditHelper`. `onboarding` is a new key in `config/adminPermissions.js` granted to Sales: it admits quick-create, the `/quick/:id/status` poll and the QR-PDF / photo-extraction hand-off for stores the admin created — **not** editing plans, warnings, Dyno tokens or any other `restaurants` route. Rate-limited per admin
(20/hour) — the endpoint mints logins.

Request:
```json
{
  "restaurantName": "Sharma Dhaba",
  "tableCount": 12,
  "ownerPhone": "9876543210",
  "ownerName": "Rakesh Sharma",      // optional, default: restaurantName
  "ownerEmail": "r@example.com",     // optional
  "segment": "restro",               // optional, default: null → today's derived defaults
  "city": "Indore"                   // optional
}
```

Validation:
- `restaurantName` 2–80 chars.
- `tableCount` integer 1–100. (0 is valid for `cloud_kitchen` segment — no dine-in tables.)
- `ownerPhone` normalised with the same `normalizePhoneForLookup` the login uses. **If the
  normalised phone already belongs to another restaurant, 409 `OWNER_PHONE_TAKEN`** unless
  `ownerEmail` is given. Reason: `login` refuses an ambiguous phone with
  `OWNER_PHONE_AMBIGUOUS`, so a second store on the same phone would hand the owner a
  login that cannot log in. The UI turns this into "This number already has a store —
  add an email to use as the login for this one."
- `ownerEmail`, if given, must not exist (today's 409).

Server work — one function, `quickCreateRestaurant` in a new
`services/quickOnboarding.service.js`, so the controller stays thin and the full
`createRestaurant` keeps its own path:

1. Slug via existing `slugify` + `ensureUniqueSlug`.
2. Plan: `{ tier: 'starter', billingInterval: 'monthly', isActive: false, trialEndsAt: now+14d, trialTableLimit: tableCount, tableLimitOverride: tableCount }`. Segment templates applied as in `createRestaurant` when `segment` is given.
3. Password: `generateSecurePassword()` — but a **readable** variant (§6.4), because it will be read aloud and typed on a phone.
4. `Restaurant.create(...)` with `owner.mustChangePassword: true`, `onboarding: { phase: 'menu', source: 'admin_quick', createdByAdmin }`.
5. Tables `1..N` via `Table.insertMany`, each with its own `generateTableToken()` and `getQrUrlForToken()` — the token set **at insert**, for the reason already documented in `table.controller.js:create` (null `qrToken` + global unique index → E11000 under concurrency).
6. `AuditLog`: `action: 'restaurant.quick_created'`, `targetType: 'restaurant'`, with table count. Never the password.
7. If `ownerEmail` given and SMTP configured: send credentials email as today, fire-and-forget. The response does **not** wait for it.
   **Deviation (as built):** no credentials email is sent. The one-time card (copy, print, QR) and the WhatsApp share are the handoff; emailing a plaintext password would put it in a second place this design otherwise forbids (§9). A phone-only owner who loses the password is recovered by `POST /superadmin/restaurants/:restaurantId/reset-owner-password` (creator or `restaurants`), which issues a new one-time password in the same response shape, re-arms `mustChangePassword` and revokes the owner's sessions.

**Atomicity.** If table creation fails after the restaurant is created, the service deletes
the restaurant and its tables and returns 500 — a half-made store with no tables is worse
than a retry. (A Mongo transaction would be cleaner; the codebase doesn't use them and a
replica-set requirement isn't worth adding for this.) Retrying with the same body is safe:
the second attempt hits the phone/email check if the first succeeded, so the UI shows
"already created" with a link rather than making two stores.

Response `201`:
```json
{
  "restaurant": { "_id": "...", "name": "Sharma Dhaba", "slug": "sharma-dhaba", "plan": { ... } },
  "tables": { "count": 12, "qrPdfUrl": "/api/v1/superadmin/marketing-kits/<rid>/qr-pdfs" },
  "credentials": {
    "loginUrl": "https://app.restrobomb.com/login?u=9876543210",
    "loginId": "9876543210",
    "password": "tiger-mango-42",
    "shownOnce": true
  }
}
```

**The password appears in exactly this one response.** It is never stored in plaintext,
never logged, never returned by any later endpoint. If the admin loses it, the existing
reset-password flow issues a new one.

### 6.2 `GET /api/v1/superadmin/restaurants/quick/:id/status`

Returns `{ ownerSignedIn: boolean, firstOwnerLoginAt, passwordChanged: boolean, menuItemCount, tableCount }`.
Polled every 5 s by the credentials card for up to 10 minutes. Polling, not a socket: it is
one screen for a few minutes, and the support-chat spec's `/admin` namespace may not exist
yet when this ships.

### 6.3 First login: forced password change

`login` already returns the owner session. Add: when `owner.mustChangePassword` is true,
the response includes `mustChangePassword: true`, and the client routes to a
`SetPasswordPage` before anything else (same idea as `Admin.mustChangePassword`, which
`auth.controller.js` already implements for superadmins). `POST /auth/owner/set-password`
clears the flag. Without a current password it is accepted only while the flag is true; once
cleared, `currentPassword` is required (400 missing, 401 wrong), so a signed-in counter tablet
cannot replace the owner's password. `login` also sets `onboarding.firstOwnerLoginAt` if unset.

The owner can skip once ("Later") — refusing entry to a restaurant owner at the counter
because they don't want to pick a password right now is a worse outcome than a temporary
password living a little longer. The flag stays set and the prompt returns at the next login.

### 6.4 Readable passwords

`generateSecurePassword(14)` produces strings that are miserable to read aloud. Add
`generateReadablePassword()` in `services/readablePassword.js`: **pronounceable CVCV chunks** —
consonants `bdfghjkmnprstvwz` (16) × vowels `aeiou` (5), giving 6,400 combinations per chunk;
three chunks + two digits = log2(6400³ × 100) ≈ 44.6 bits, hyphen-joined (`tamo-rike-basu-42`).
44.6 bits exceeds the ≥ 38-bit bar and is acceptable here because login is rate-limited
(`loginLimiter`) and the owner is prompted to change it on first sign-in. No data file required.
Generated with `crypto.randomInt`, never `Math.random`.

## 7. Menu-pending state

A zero-day store has no menu. Two surfaces need to handle that:

- **Customer PWA.** `GET /public/...` menu resolution returns `menuPending: true` whenever
  the restaurant has zero menu items; there is no stored flag. The
  PWA shows the restaurant name and "Menu coming soon — please order with staff."
- **Owner dashboard.** `onboarding.phase: 'menu'` sends the owner straight to the existing
  `MenuFirst` step of `OnboardingWizard.jsx`, which already offers template, quick-add and
  CSV import.

**Admin-side menu, async.** The credentials card has a secondary action "Add menu from
photos" that opens the existing photo-extraction flow (#56) for the new restaurant. The admin
can photograph the paper menu during the meeting; extraction and review happen later, from
the office. This is where the 1–2 days goes — but it no longer blocks the store.

## 8. UI — `QuickCreatePage` (`/superadmin/restaurants/quick`)

One screen, phone-friendly (the admin is likely on a phone or tablet in the restaurant):

```
┌─ New store in 2 minutes ──────────────────┐
│ Restaurant name   [ Sharma Dhaba        ] │
│ Tables            [ − ]  12  [ + ]        │
│ Owner phone       [ +91 98765 43210     ] │
│ ▸ More (optional): owner name, email,     │
│   segment, city                           │
│                                           │
│            [ Create store ]               │
└───────────────────────────────────────────┘
```

After submit — the **credentials card**:

```
┌─ Sharma Dhaba is live ✓ ──────────────────┐
│  [ QR: login link ]   Login: 98765 43210  │
│                       Password:           │
│                       tiger-mango-river-42│
│  [Copy] [Send on WhatsApp] [Print card]   │
│                                           │
│  ⏳ Waiting for owner to sign in…          │
│     → ✓ Owner signed in · password set    │
│                                           │
│  Next: [Add menu from photos] [QR PDFs]   │
│        [Open full settings]               │
│  ⚠ Password won't be shown again.         │
└───────────────────────────────────────────┘
```

- **WhatsApp:** `https://wa.me/<phone>?text=<encoded login URL + id + password>` — opens the
  admin's WhatsApp with the message prefilled; nothing is sent by our server.
- **Print card:** a print stylesheet producing an A6 card (login QR, ID, password, support
  number). The admin hands it over.
- **Leaving the page** with the card open asks for confirmation, because the password is
  unrecoverable after.
- The existing `CreateRestaurantPage` stays as "Full setup" for chains, custom pricing and
  GST-registered businesses; the Restaurants page gets two buttons: **Quick create** (primary) and **Full setup**.

## 9. Security

- The endpoint mints working logins: permission-gated, rate-limited, audited.
- Password only in the one response; the card warns it won't be shown again; never in logs
  or audit rows. The `/quick/:id/status` endpoint returns booleans only.
- WhatsApp share sends the password through the admin's own WhatsApp to the owner's number —
  the owner is told to change it at first login (§6.3), and is prompted until they do.
- The login QR encodes only the login URL with the phone prefilled (`?u=`), **not** the
  password.

## 10. Error handling

| Case | Behaviour |
|---|---|
| Phone already owns a store, no email | 409 `OWNER_PHONE_TAKEN`; form reveals email field |
| Email already registered | 409, as today |
| Table insert fails | Roll back restaurant + tables, 500, form keeps input |
| SMTP down | Ignored; credentials card is the handoff anyway |
| Admin double-submits | Second request 409s on phone/email; UI links to the store just created |
| Owner never signs in | Status card times out after 10 min with "Not signed in yet — the card still works"; restaurant list shows a "never logged in" badge after 24 h (from `firstOwnerLoginAt`) |
| Trial expires with no conversion | Existing plan-expiry behaviour; unchanged |

## 11. Testing

- **Service:** creates restaurant + exactly N tables with unique tokens; plan has `trialTableLimit = tableLimitOverride = N`; `onboarding.phase = 'menu'`, `source = 'admin_quick'`; rollback on table failure leaves zero documents.
- **Phone rules:** taken phone without email → 409; with email → 201; resulting login works by email; and a single-store phone login works.
- **Email optional:** two quick-created stores without email both save (partial index); empty string normalised away.
- **Password:** never present in AuditLog, never in `/status`, never in a second response; readable generator entropy ≥ 38 bits.
- **First login:** `mustChangePassword` surfaces; set-password clears it; skip keeps it; `firstOwnerLoginAt` set once.
- **Menu pending:** PWA payload says `menuPending` with zero items; `menuPending` is derived from the item count (no stored flag), so it turns false as soon as the first menu item exists.
- **Migration:** index script idempotent; old unique index gone, partial one present.
- **E2E:** admin quick-creates on a mobile viewport → reads credentials → second browser context logs in as owner → sets password → lands on menu step → admin card shows signed in.

## 12. Out of scope

- Owner self-serve signup (no admin in the loop).
- OTP-based first login (phone OTP instead of password) — attractive follow-up; `owner.otpCode` fields already exist.
- Automatic menu import from Swiggy/Zomato listings.
- Paid-plan conversion during quick create.

## 13. Resolved questions (2026-10-02)

| # | Question | Decision |
|---|---|---|
| 1 | Owner phone as third required field? | **Yes** — inputs are restaurant name, owner phone, table count (B1). |
| 2 | 14-day `starter` trial, table cap = tables entered? | **Yes** (B3). |
| 3 | QR ordering off until a menu exists? | **Yes** — "Menu coming soon" until the first item exists (B4). |
| 4 | Password change forced or skippable? | **Skippable**, re-prompted every login until changed (B5). |
| 5 | Sales permission | **New `onboarding` permission** (§6.1). |
| 6 | Password shown once, never stored in plaintext? | **Yes** (§6.1, §9). |
