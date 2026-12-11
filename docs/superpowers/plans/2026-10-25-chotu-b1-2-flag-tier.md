# Chotu B1.2 — `flags.chotuNotes`, `chotuFull` plan feature, `requireChotu` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chotu notes ship dark behind a per-outlet flag, with a light/full tier helper and the first `/chotu/*` route proving the gate.

**Architecture:** `Restaurant.flags.chotuNotes` (default false) is the on/off switch for every Track B surface. Plan feature `chotuFull` decides light vs full; it is NOT a gate — light Chotu runs on every plan (Phase 2 task 2.4). `services/chotu/tier.js` turns both into `'off' | 'light' | 'full'`. `routes/chotu.routes.js` owns `requireChotu` (404 when the flag is off, same reasoning as `requireHrFlag`) and one route, `GET /:restaurantId/chotu/tier`, which the client (B6/B7) will read to decide what to draw.

**Tech Stack:** Node 20, Express 4, Mongoose, `node:test`, `supertest`, `mongodb-memory-server`.

**Spec:** `docs/superpowers/specs/2026-10-09-chotu-track-b-brain-tasks.md` (row B1.2; B10 for the tier contract it extends later).

**Branch:** `feat/chotu-b1-2-flag-tier` stacked on `feat/chotu-b1-1-models`. Worktree `~/Desktop/restrobomb.worktrees/chotu-b1-2`. PR targets `voice-engine`; merge B1.1 first.

## Global Constraints

- C5/C8: one flag, default `false`, named `chotuNotes`.
- 404 not 403 when the flag is off, and `requireOutletMatch` runs **before** `requireChotu` (cross-tenant caller gets 403 before the flag is ever read — no oracle). Copy the ordering from `hr.routes.js` `gate`.
- `chotuFull` is `true` on exactly the plans and templates where `brainAsk` is `true`, `false` everywhere else (Growth+ = full; Starter = light).
- Role gate: `requireOwnerOrManager` (Track B is the owner and manager layer).
- `/chotu/*` is per-person data, so it is listed in `UNGOVERNED_BY_DESIGN` in `config/routeCoverage.test.js` like `/notifications`; topic scope is enforced when a note is written (B3.3), not by a module tick.
- B10 will add the 30-day trial to `chotuTier`; keep the function signature `chotuTier(restaurant, now = new Date())` so B10 adds a branch, not a parameter.

## Review Focus

- Flag on, plan **expired** (`isActive:false` or `currentPeriodEndsAt` past) → tier `light`, not `full` and not `off` — pinned in Task 1.
- Owner opt-out via `settings.smartFeatures.chotuFull = false` → `light` (`getPlanFeatures` already honours opt-outs) — pinned in Task 1.
- Owner of outlet A hitting outlet B's `/chotu/tier` where B has the flag on → 403, never 200/404 — pinned in Task 2.
- Cashier/kitchen token → 403 even with the flag on — pinned in Task 2.
- `set-store-flag.js chotuNotes` must accept the new flag with no code change (it reads schema paths) — pinned in Task 1 by asserting `Restaurant.schema.path('flags.chotuNotes')` exists with default false.

---

### Task 1: Flag, plan feature, tier helper

**Files:**
- Modify: `server/src/models/Restaurant.js` (inside `flags: { … }`, after `offlineHub`)
- Modify: `server/src/config/plans.js` (`ALL_FALSE` + every block/override set that has `brainAsk: true`)
- Create: `server/src/services/chotu/tier.js`
- Test: `server/src/services/chotu/__tests__/tier.test.js`

**Interfaces:**
- Produces: `chotuTier(restaurant, now = new Date()) → 'off' | 'light' | 'full'` and `CHOTU_TIERS = ['off','light','full']` from `services/chotu/tier.js`.
  - `off` when `!restaurant?.flags?.chotuNotes`
  - `full` when flag on AND `isSubscriptionActive(restaurant)` AND `hasPlanFeature(restaurant, 'chotuFull')`
  - `light` otherwise

- [ ] **Step 1: Write the failing tests** in `tier.test.js` (`node:test`, pure — plain objects, no DB):
  - `the flag exists on Restaurant and defaults false` — `Restaurant.schema.path('flags.chotuNotes').defaultValue === false` (import the model; no connection needed).
  - `chotuFull matches brainAsk on every plan tier` — for each key of `PLAN_FEATURES`: `PLAN_FEATURES[k].chotuFull === (PLAN_FEATURES[k].brainAsk === true)` (treat missing as false).
  - `chotuFull matches brainAsk on every segment template` — for each `SEGMENT_PLAN_TEMPLATES[k]`: `getPlanFeatures({ plan: { tier: t.tier, featureOverrides: t.featureOverrides } })` has `chotuFull === brainAsk`.
  - `off when the flag is off` — growth active, `flags: {}` → `'off'`.
  - `light on starter` — `{ flags:{chotuNotes:true}, plan:{tier:'starter',isActive:true} }` → `'light'`.
  - `full on growth` — same with `tier:'growth'` → `'full'`.
  - `light when the plan has lapsed` — growth, `isActive:true`, `currentPeriodEndsAt` yesterday → `'light'`; growth `isActive:false` → `'light'`.
  - `light when the owner opted out` — growth active, `settings:{smartFeatures:{chotuFull:false}}` → `'light'`.

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/services/chotu/__tests__/tier.test.js`
Expected: FAIL — `tier.js` not found / `chotuFull` undefined.

- [ ] **Step 3: Implement.**
  - `Restaurant.js`: `chotuNotes: { type: Boolean, default: false }` with a one-paragraph comment in the house style: Chotu notes (Track B) — notebook, strips, WhatsApp notes; ships dark, Sip & Kush first via `set-store-flag.js`; light/full comes from the `chotuFull` plan feature, not from this flag.
  - `plans.js`: `chotuFull: false` in `ALL_FALSE`; `chotuFull: true` next to every `brainAsk: true` line (`grep -n "brainAsk: true" src/config/plans.js` lists them).
  - `tier.js`: imports `hasPlanFeature`, `isSubscriptionActive` from `../../config/plans.js`. Header comment: tiers, and that B10 adds the first-30-day trial here.

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/services/chotu/__tests__/tier.test.js src/config/plans.*.test.js src/config/__tests__/posVoiceFeature.test.js`
Expected: all PASS (existing plan tests unaffected).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/config/plans.js server/src/services/chotu/tier.js server/src/services/chotu/__tests__/tier.test.js docs/superpowers/plans/2026-10-25-chotu-b1-2-flag-tier.md
git commit -m "feat(chotu): chotuNotes flag, chotuFull plan feature and tier helper (B1.2)"
```

---

### Task 2: `requireChotu` + `GET /chotu/tier`

**Files:**
- Create: `server/src/routes/chotu.routes.js`
- Modify: `server/src/app.js` (import + `app.use('/api/v1/restaurants', chotuRoutes)` next to `hrRoutes`)
- Modify: `server/src/config/routeCoverage.test.js` (`UNGOVERNED_BY_DESIGN`)
- Create: `server/src/controllers/chotu.controller.js`
- Test: `server/src/routes/chotuGate.test.js`

**Interfaces:**
- Consumes: `chotuTier` (Task 1); `requireOwnerOrManager` (`middleware/auth.middleware.js`); `requireOutletMatch` (`routes/ops.routes.js`).
- Produces (B1.3 extends these files):
  - `export async function requireChotu(req, res, next)` — loads `Restaurant.findById(req.params.restaurantId).select('flags plan settings').lean()`; 404 `{ error: 'Not found' }` if missing or flag off; else sets `req.chotuRestaurant = r` and `req.chotuTier = chotuTier(r)`, calls `next()`.
  - `export const chotuGate = [...requireOwnerOrManager, requireOutletMatch, requireChotu]` — every `/chotu/*` route uses `...chotuGate`.
  - `chotu.controller.js`: `export function getTier(req, res)` → `200 { tier: req.chotuTier }`.
  - Route: `router.get('/:restaurantId/chotu/tier', ...chotuGate, ctrl.getTier)`.

- [ ] **Step 1: Write the failing tests** in `chotuGate.test.js` — copy the boot + `issueToken(role, rest)` helper from `controllers/printJobs.controller.test.js` (set `PAYMENT_ENCRYPTION_KEY`, `JWT_SECRET`, memory server, `Staff` + `Session` rows). For the owner token use `id: String(restaurant._id)` and `Session.userModel: 'Restaurant'`. Two restaurants: `on` (`flags.chotuNotes:true`, growth active) and `offR` (flag absent).
  - `404 when the flag is off` — owner of `offR` → `GET /api/v1/restaurants/${offR._id}/chotu/tier` → 404.
  - `200 with the tier when on` — owner of `on` → 200 `{ tier: 'full' }`; manager of `on` → 200.
  - `starter outlet gets light` — flip `on.plan.tier = 'starter'` → `{ tier: 'light' }`.
  - `cross-tenant is 403 before the flag is read` — owner of `offR` calling `on`'s URL → 403.
  - `cashier and kitchen are refused` — each → 403.
  - `no token is 401`.
  - `route carries the gate in order` — using `routeHandlerNames` from `config/routeCoverage.js` (as in `hrFlagGate.test.js`), the handler names for `GET /api/v1/restaurants/:restaurantId/chotu/tier` include `requireOutletMatch` before `requireChotu`.

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/routes/chotuGate.test.js`
Expected: FAIL — 404 for every call (route not mounted) / module not found.

- [ ] **Step 3: Implement** the route file, controller, and the `app.js` mount. Add to `UNGOVERNED_BY_DESIGN`:

```js
/^\/[^/]+\/chotu(\/|$)/,         // Chotu notes — the caller's own notes; topic scope is applied when a note is written (B3.3)
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/routes/chotuGate.test.js src/config/routeCoverage.test.js src/config/modules.test.js src/config/roleMatrix.test.js`
Expected: all PASS. If `roleMatrix.test.js` fails because the generated matrix is stale, run `npm run gen:role-matrix`, inspect the diff (only `/chotu/tier` rows), re-run, and include the regenerated file in the commit.

- [ ] **Step 5: Full node suite**

Run: `cd server && npm run test:node 2>&1 | tail -15`
Expected: no new failures vs the B1.1 branch baseline.

- [ ] **Step 6: Commit**

```bash
git add server/src/routes/chotu.routes.js server/src/controllers/chotu.controller.js server/src/app.js server/src/config/routeCoverage.test.js server/src/routes/chotuGate.test.js
git commit -m "feat(chotu): requireChotu gate and GET /chotu/tier (B1.2)"
```
