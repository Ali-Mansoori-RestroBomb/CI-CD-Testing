# Restrobomb Connect — Commercial Wrapper Implementation Plan (Spec C of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the free Connect pilot into a commercial product — start a 30-day trial on first import, enforce a soft-wall + grace period at expiry, collect payment, suspend/reactivate, expose the data-delete + grievance-resolution flows, and surface all of it in the dashboard.

**Architecture:** Spec A already shipped the `Restaurant.connect.trial` subdoc (`startedAt/expiresAt/graceUntil/status` ∈ `trial|grace|suspended|active|terminated`) and `connect.dpa`/`minorAttestation`. This plan (1) starts the clock on first import, (2) adds a daily cron that advances the state machine, (3) adds a `requireConnectActive` gate on the value-delivering endpoints, (4) wires payment via the existing `payment.service.js`, (5) implements the real `DELETE /me/data` (currently 501), (6) builds the grievance-resolution superadmin UI, and (7) adds the dashboard trial/grace/suspended banners. Per locked decisions: **D2** 30-day trial → soft-wall + grace; **D3** one trial per phone; **D4** no card at signup, payment prompted at Day 30.

**Tech Stack:** Node/Express + Mongoose + the existing `cron.service.js`, `payment.service.js` (Cashfree/Razorpay — both already deps), `planFeatures.js` middleware pattern. Client: React + the existing dashboard banner/modal patterns. Tests: vitest + mongodb-memory-server (server), vitest + RTL (client).

**Spec refs:** Spec A design doc `docs/superpowers/specs/2026-05-28-restrobomb-connect-ingest-foundation-design.md` (§1.1 Spec C scope, decisions D2–D4); this plan is the Spec C breakdown.

**Worktree:** continue on `connect` (or a fresh `connect-commercial` branch off it).

> **External dependency (Phase 5 only):** payment requires a chosen provider account (Cashfree **or** Razorpay — both SDKs are installed; `payment.service.js` already exists — read it to see which is wired) + test credentials. Every other phase is self-contained. If the provider isn't ready, Phases 0–4, 6–8 ship a fully-functioning trial+grace+suspend+delete+grievance system; only the "add a card → reactivate" leg waits on the provider.

---

## Decisions locked (from Spec A brainstorming)
| # | Decision |
|---|---|
| D2 | 30-day trial from first import; at expiry → **soft-wall + grace** (default 7 days), then suspend |
| D3 | **One trial per phone number** (unique partial index on `connect.primaryPhoneNumber` already exists from Spec A) |
| D4 | **No card at signup.** Owner uses Connect free for 30 days; a soft-wall banner asks for payment at Day 30; full access continues through grace; suspend after grace |
| New | Grace period length = **7 days**, configurable via `CONNECT_GRACE_DAYS` env (default 7). Confirm with Sahil before build. |
| New | Suspended = read-only: existing data + last insights stay visible; no new imports, no refresh, brain-extension returns 402. Terminated (post-delete) = gone. |

---

## Phase 0 — Start the trial clock

### Task 1: initialize `connect.trial` on first import
**Files:** `server/src/services/connect/runner.service.js` (or wherever first successful import is finalized) · test.

- [ ] **Step 1 — failing test** `server/src/services/connect/__tests__/runner.trialClock.test.js`: run an import to completion for a restaurant whose `connect.trial.startedAt` is unset → assert it now has `startedAt` set, `expiresAt = startedAt + 30 days`, `graceUntil = expiresAt + CONNECT_GRACE_DAYS`, `status: 'trial'`. Run it a SECOND import → assert `startedAt` did NOT move (clock starts once). Mock parser+sling like existing runner tests.
- [ ] **Step 2** run → FAIL.
- [ ] **Step 3 — implement:** in the runner's completion path (where `connect.lastImportAt` is already set), add: if `!restaurant.connect?.trial?.startedAt`, set `connect.trial.startedAt = now`, `expiresAt = now + 30d`, `graceUntil = expiresAt + graceDays`, `status = 'trial'`, and `connect.enabled = true`. Use a constant `const TRIAL_DAYS = 30; const GRACE_DAYS = Number(process.env.CONNECT_GRACE_DAYS) || 7;`. Use an atomic `Restaurant.updateOne({ _id, 'connect.trial.startedAt': { $exists: false } }, { $set: {...} })` so concurrent imports can't double-set.
- [ ] **Step 4** run → PASS.
- [ ] **Step 5** commit: `feat(connect): start 30-day trial clock on first import`

### Task 2: enforce one-trial-per-phone at trial start
**Files:** the same finalize path + `Restaurant` (index already exists) · test.

- [ ] **Step 1 — failing test:** start a trial for phone `+91X` (set `connect.primaryPhoneNumber`); attempt to start a trial on a SECOND restaurant with the same phone → the unique partial index throws → assert the import surfaces a clear `TRIAL_PHONE_ALREADY_USED` outcome (import marked `failed` with that reason, or the trial-start is rejected while the import still completes — decide: **reject trial-start, let import complete as a non-trial "preview" is overkill; simplest: mark import failed with `TRIAL_PHONE_ALREADY_USED`** so the owner is told to use their original account).
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement:** when starting the clock, also set `connect.primaryPhoneNumber` from the restaurant's owner phone (or a phone collected at connect-start). Catch the duplicate-key error (code 11000 on the `connect_primaryPhone_partial` index) → set import status `failed`, reason `TRIAL_PHONE_ALREADY_USED`, emit a clear SSE/telemetry signal. The dashboard maps this code to "This phone already used a Connect trial — sign in to your original account."
- [ ] **Step 4** PASS.
- [ ] **Step 5** commit: `feat(connect): enforce one-trial-per-phone at trial start`

---

## Phase 1 — Trial state machine (cron)

### Task 3: pure state-transition function
**Files:** `server/src/services/connect/trialState.js` (new) · test.

- [ ] **Step 1 — failing test** `trialState.test.js` for a pure `nextTrialStatus(trial, now)`:
  - `trial` with `expiresAt` in the future → stays `'trial'`.
  - `now` past `expiresAt` but before `graceUntil` → `'grace'`.
  - `now` past `graceUntil` → `'suspended'`.
  - `status: 'active'` (paid) → always stays `'active'` regardless of dates.
  - `status: 'terminated'` → stays `'terminated'`.
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement** the pure function (no DB):
  ```js
  export function nextTrialStatus(trial, now = new Date()) {
    if (!trial?.startedAt) return trial?.status || 'trial';
    if (trial.status === 'active' || trial.status === 'terminated') return trial.status;
    if (now < new Date(trial.expiresAt)) return 'trial';
    if (now < new Date(trial.graceUntil)) return 'grace';
    return 'suspended';
  }
  ```
- [ ] **Step 4** PASS.
- [ ] **Step 5** commit: `feat(connect): pure trial state-transition function`

### Task 4: daily cron advances all restaurants
**Files:** `server/src/services/cron.service.js` (extend — read how existing crons register) + a `connectTrialCron` module · test.

- [ ] **Step 1 — failing test:** seed restaurants in each state (trial not expired, trial just expired, grace expired, active) → run the cron tick → assert each `connect.trial.status` is updated per `nextTrialStatus`, and that an audit row `connect.trial_transition` is written for each change (old→new). Active/terminated untouched.
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement** a `runConnectTrialTick()` that queries restaurants with `connect.trial.startedAt` set and `status ∈ {trial,grace}`, computes `nextTrialStatus`, and `updateOne` + `auditWrite('connect.trial_transition', { from, to })` only when it changes. Register it on a daily schedule in `cron.service.js` (match the existing cron registration pattern; e.g. run at 00:30 IST). Keep the tick idempotent + cheap (indexed query on `connect.trial.status`).
- [ ] **Step 4** PASS.
- [ ] **Step 5** commit: `feat(connect): daily cron advances trial→grace→suspended`

---

## Phase 2 — Gate the value endpoints

### Task 5: `requireConnectActive` middleware
**Files:** `server/src/middleware/connectActive.middleware.js` (new) · test. Mirror `server/src/middleware/planFeatures.js`.

- [ ] **Step 1 — failing test:** mount a dummy route behind `requireConnectActive`. Restaurant with `connect.trial.status` ∈ {trial, grace, active} → passes (200). `suspended` or `terminated` → **402** `{ code: 'CONNECT_INACTIVE', status }`. No connect trial at all → 402 (or 403 — decide; 402 "payment required / inactive" is right).
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement:** read `req.user.restaurantId` (or `req.restaurant` for agent paths), load `connect.trial.status`, allow `['trial','grace','active']`, else 402 with the current status so the client can show the right banner. Also export an agent variant or make it read both `req.user` and `req.restaurant`.
- [ ] **Step 4** PASS.
- [ ] **Step 5** commit: `feat(connect): requireConnectActive gate (402 on suspended/terminated)`

### Task 6: apply the gate to value endpoints
**Files:** `server/src/routes/brainExtension.routes.js`, `server/src/routes/connect.routes.js` (the refresh/agent-import paths) · test.

- [ ] **Step 1 — failing test:** a suspended restaurant calling `/brain/extension/pulse` → 402; an agent upload (`/connect/agent/imports`) for a suspended restaurant → 402. A trial/grace/active one → not 402. (First-pulse + the initial import during trial stay allowed; suspend only blocks NEW imports/refresh + brain insights — read-only is the product intent.)
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement:** add `requireConnectActive` to the 4 `/brain/extension/*` routes and the agent-import route (after auth, before handler). Do NOT gate `getImport`/`first-pulse`/`data/export`/`grievance` (read + data-rights must work even when suspended — DPDPA + "let them leave with their data").
- [ ] **Step 4** PASS + run existing brainExtension/agentImport tests (they'll need their seeded restaurant to be in an active/trial state now — adjust fixtures).
- [ ] **Step 5** commit: `feat(connect): gate brain-extension + agent-import on active trial`

---

## Phase 3 — Status + soft-wall surfacing (API)

### Task 7: `GET /connect/status`
**Files:** `server/src/controllers/connect.controller.js` + route + test.

- [ ] **Step 1 — failing test:** returns `{ status, startedAt, expiresAt, graceUntil, daysRemaining, needsPayment }` for the caller's restaurant. `daysRemaining` computed from now→expiresAt (trial) or now→graceUntil (grace). `needsPayment` true when status ∈ {grace, suspended}.
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement** the handler (auth `requireOwnerOrManager`, NOT gated by requireConnectActive — the banner must render when suspended). Wire route in `connect.routes.js`.
- [ ] **Step 4** PASS.
- [ ] **Step 5** commit: `feat(connect): GET /connect/status (trial countdown + needsPayment)`

---

## Phase 4 — Payment (EXTERNAL DEP: provider account)

> Read `server/src/services/payment.service.js` + `payment.controller.js` first to see whether Cashfree or Razorpay is the live integration and reuse its subscription/order + webhook pattern + `encryptSecret` for stored creds. The provider account + test keys are an external prerequisite — if absent, implement the internal state changes (activate on a mocked "payment success") and leave the provider call behind the existing service so it's swappable.

### Task 8: create a Connect subscription/checkout
**Files:** `server/src/controllers/connectBilling.controller.js` (new) + route + test (mock the provider).

- [ ] **Step 1 — failing test:** `POST /connect/billing/checkout` (owner) → returns a provider checkout/session reference (mock `payment.service`). Records intent on the restaurant.
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement** using `payment.service.js`; price/plan from config (`CONNECT_PRICE_INR` — confirm with Sahil). Store the provider order id on `connect`.
- [ ] **Step 4** PASS.
- [ ] **Step 5** commit: `feat(connect): create Connect subscription checkout`

### Task 9: payment webhook → activate
**Files:** `connectBilling.controller.js` + webhook route (raw-body, mounted BEFORE `express.json()` per the repo's webhook-ordering gotcha) + test.

- [ ] **Step 1 — failing test:** a signed provider webhook for a successful payment → sets `connect.trial.status = 'active'`, records `currentPeriodEndsAt`, writes `connect.payment_activated` audit. Invalid signature → 400, no state change.
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement** mirroring the existing payment webhook verification (HMAC via the provider's secret). On success → flip to `active`; a suspended restaurant returns to full access immediately.
- [ ] **Step 4** PASS.
- [ ] **Step 5** commit: `feat(connect): payment webhook activates Connect subscription`

---

## Phase 5 — Data delete (DPDPA + ToS §14.4)

### Task 10: implement `DELETE /me/data` (currently 501)
**Files:** `server/src/controllers/dataExport.controller.js` (or a new `dataDelete.controller.js`) + `restaurant.routes.js` (replace the 501 stub) + test.

- [ ] **Step 1 — failing test:** `DELETE /me/data?confirm=DELETE_MY_DATA` (owner) → marks the restaurant `connect.trial.status='terminated'`, sets a `connect.deleteRequestedAt`, and (per ToS §14.4) keeps a 30-day export window before hard delete. Without the exact `confirm` token → 400. Returns 200 `{ scheduledPurgeAt }`.
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement** soft-delete: set status terminated + `deleteRequestedAt` + `purgeAfter = now + 30d`. Do NOT hard-delete inline. Audit `connect.delete_requested`. (Export endpoint must still work during the 30-day window; after `purgeAfter` it returns 410 — add that check to `exportData`.)
- [ ] **Step 4** PASS.
- [ ] **Step 5** commit: `feat(connect): DELETE /me/data — terminate + 30-day purge window (ToS §14.4)`

### Task 11: hard-purge cron
**Files:** `cron.service.js` + a `connectPurgeCron` + test.

- [ ] **Step 1 — failing test:** a restaurant with `connect.purgeAfter` in the past → cron hard-deletes its imported rows (`Order/MenuItem/StockLog/Customer` where `dataOrigin.kind != 'native'` for that restaurant, `ConnectImport` rows) and clears `connect`. **Anonymised `training_aggregates` are NOT deleted** (ToS §11.2 — not personal data). Audit `connect.purged`. A restaurant still inside the window → untouched.
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement** the daily purge tick. Be careful: only delete imported (`dataOrigin.kind != 'native'`) data — never the restaurant's native rows.
- [ ] **Step 4** PASS.
- [ ] **Step 5** commit: `feat(connect): hard-purge cron after 30-day window (retains anonymised aggregates)`

---

## Phase 6 — Grievance resolution (superadmin)

### Task 12: grievance queue API
**Files:** `server/src/controllers/connectGrievance.controller.js` (new) + superadmin route + test. (`GrievanceTicket` model already exists from Spec A.)

- [ ] **Step 1 — failing test:** `GET /superadmin/connect/grievances?status=open` → lists tickets; `POST /superadmin/connect/grievances/:id/ack` → sets `status='acknowledged'`, `ackBy`, `ackAt`; `POST /.../:id/resolve { note }` → `status='resolved'`, `resolvedBy/At`, `resolutionNote`. Auth `requireSuperadmin`.
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement** the three handlers + route, matching superadmin mount pattern.
- [ ] **Step 4** PASS.
- [ ] **Step 5** commit: `feat(connect): superadmin grievance queue (list/ack/resolve)`

### Task 13: grievance queue UI
**Files:** `client/src/pages/superadmin/ConnectGrievancesPage.jsx` (new) + route + API wrapper + test.

- [ ] **Step 1 — failing test (RTL):** renders open tickets; ack + resolve buttons call the API; resolved tickets drop off the open list. Mock the API.
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement** a simple superadmin table page (mirror an existing superadmin list page). Show the 90-day SLA clock (openedAt + days elapsed) so the officer can prioritize.
- [ ] **Step 4** PASS.
- [ ] **Step 5** commit: `feat(connect-fe): superadmin grievance queue page`

---

## Phase 7 — Dashboard commercial UI

### Task 14: trial/grace/suspended banner
**Files:** `client/src/api/connect.js` (add `getStatus`), a `ConnectStatusBanner.jsx`, mount it on the Connect pages + dashboard · test.

- [ ] **Step 1 — failing test (RTL):**
  - `status='trial'`, daysRemaining=12 → shows "12 days left in your Connect trial" (no payment CTA, or a soft "add payment" link).
  - `status='grace'` → amber soft-wall: "Your trial ended — add payment to keep your insights" + a **Pay** button (calls checkout).
  - `status='suspended'` → red: "Connect is paused. Add payment to reactivate." + Pay button; the import/refresh UI is disabled.
  - `status='active'` → no banner.
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement** the banner reading `GET /connect/status`; Pay button → `POST /connect/billing/checkout` → redirect to provider. Disable the upload/sync actions when suspended.
- [ ] **Step 4** PASS.
- [ ] **Step 5** commit: `feat(connect-fe): trial countdown + soft-wall/suspended banner`

### Task 15: handle 402 from value endpoints in the client
**Files:** `client/src/api/connect.js` + the extension popup (`HomeScreen`) · test.

- [ ] **Step 1 — failing test:** a `/brain/extension/*` 402 in the dashboard surfaces the soft-wall (not a generic error); the extension popup, on a 402 from agent-upload, shows "Connect is paused — reactivate in your dashboard."
- [ ] **Step 2** FAIL.
- [ ] **Step 3 — implement** the 402 handling in both surfaces.
- [ ] **Step 4** PASS.
- [ ] **Step 5** commit: `feat(connect-fe): surface 402 CONNECT_INACTIVE as reactivation prompt`

---

## Phase 8 — Verification

### Task 16: extend the e2e harness with the commercial lifecycle
**Files:** `server/tests/e2e-realuser/run.mjs` (local mode).

- [ ] Add checks: first import starts the trial (status `trial`, ~30 days remaining); force `expiresAt`/`graceUntil` into the past + run the trial tick → status `grace` then `suspended`; a suspended restaurant's `/brain/extension/pulse` → 402; simulate a payment-webhook success → status `active` → 402 clears; `DELETE /me/data` → `terminated` + export still works, then purge cron removes imported rows but leaves aggregates.
- [ ] Run local harness → all green. Commit: `test(connect): e2e covers trial→grace→suspend→pay→delete lifecycle`

### Task 17: full-suite + lint + funnel
- [ ] `cd server && npx vitest run src/services/connect src/models/__tests__ src/middleware/__tests__ src/controllers/__tests__ ...` green.
- [ ] `node server/scripts/lint-no-pos-names.js` clean (the new banners/pages must use generic copy — no POS brand names).
- [ ] Confirm `GET /superadmin/connect/funnel` now also has a conversion metric available (trial→active) — optional: extend it with `paid` count.
- [ ] Commit any cleanup.

---

## Self-Review checklist (run after writing code)
- Trial starts exactly once (atomic guard) and one-per-phone is enforced.
- The state machine is a pure function + a thin cron; `active`/`terminated` are terminal-ish and never auto-downgraded.
- Suspend is **read-only**, not data-loss: export + grievance + status always work; only new imports/refresh/brain-insights are gated.
- Delete is soft (30-day window) then hard-purge, and **never** touches native rows or anonymised aggregates.
- Payment provider calls live behind `payment.service.js` so the provider is swappable and the rest of the system works with the provider mocked.
- All new owner-facing strings use generic "your existing POS" (D10) — the lint covers `client/src` + extension popup.

## Open decisions for Sahil before build
1. **Grace length** (default 7 days) and **price point** (`CONNECT_PRICE_INR`, monthly vs the full-POS upsell framing).
2. **Payment provider** for Connect — Cashfree or Razorpay (both installed). Confirm which `payment.service.js` path to reuse.
3. **Suspend semantics** — confirm "read-only, keep last insights visible" vs a harder wall.
4. Whether one-trial-per-phone rejection should hard-fail the import or offer an account-recovery path.

— End of Spec C plan —
