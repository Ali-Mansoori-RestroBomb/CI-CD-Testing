# Inventory v2 — Suggested par on All stock (S13) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A v2 outlet on a plan with `brainSuggestedPar` sees the Brain's nightly par suggestion on All stock and can accept it per ingredient or in bulk for ingredients with no par.

**Architecture:** The Brain's `par_suggester.py` already writes `suggestedPar` / `suggestedParAt` / `suggestedParBasis` onto `ingredients_v2` (Slice 8a, S13). This plan adds the read (fields on `GET /inventory/v2/stock`), two write endpoints on the v2 router that copy `suggestedPar → par` with an atomic pipeline update, and the UI on `AllStockV2` (bulk banner + row hint) and `StockRowSheet` (per-ingredient accept). No legacy code is touched; the legacy `accept-suggested-par` endpoints already refuse v2 outlets (Slice 8a S9).

**Tech Stack:** Node/Express + Mongoose (server, `node:test` + `mongodb-memory-server`), React + Vite + Tailwind (client, vitest + Testing Library).

**Spec:** `docs/superpowers/specs/2026-09-26-inventory-slice-8b-retire-outline.md` → "Follow-ups: `suggestedPar` UI on v2 (S13)". Decision S13 in `docs/superpowers/handoffs/inventory-redesign-ledgers/slice-8a-cutover-readiness--progress.md`. Parent: `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md` §5 (All stock is the home), §2 (no new vocabulary).

**Context — why this is the only 8b item being built:** the 8b preconditions (every outlet on `flags.inventoryV2`, a clean week, tested backups) do not hold — Slices 6–8a are not merged to `main`. The user chose (2026-09-27) to build only this additive, flag-gated follow-up now and defer every deletion.

## Global Constraints

- Work only in worktree `~/Desktop/restrobomb.worktrees/inventory-redesign`, branch `feat/inventory-redesign`. Do not push.
- Every commit message ends with a blank line + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Plan-feature key is exactly `brainSuggestedPar` (server `requirePlanFeature('brainSuggestedPar')`, client `hasPlanFeature(restaurant, 'brainSuggestedPar')` from `client/src/config/plans.js`).
- `par` of `0` means "no par set" (see `stockStatus` in `server/src/controllers/v2/stock.controller.js`). Bulk accept targets only `par <= 0 | null` by default.
- Accept never reads a value from the request body — it copies whatever `suggestedPar` is in the DB at write time.
- Copy uses the existing vocabulary: "Suggested par", "par". No emoji anywhere (existing tests assert this).
- Do not touch legacy files (`inventory.controller.js`, `unifiedInventory*`, `InventoryPage.jsx`, `InventoryTable.jsx`, `Restock.jsx`).
- No socket emit: the only `inventory:par_accepted` listener is legacy `InventoryTable.jsx`; `AllStockV2` refetches after its own write.
- Client full vitest hangs on `ConnectFirstPulsePage.test.jsx` (pre-existing) — run only the files named in each task.

## Review Focus

1. The nightly suggester rewrites `suggestedPar` between page load and click → accept stores the DB's current value, not the one on screen (pinned in Task 1 test "(c)").
2. An inactive (soft-deleted) ingredient still carries a suggestion → single accept 404s; bulk skips it (Task 1 tests "(d)", "(h)").
3. An ingredient id from another restaurant → 404 and that row is untouched (Task 1 test "(e)").
4. Bulk "use suggested pars" must never overwrite a par the owner set themselves (Task 1 test "(g)").
5. Outlet on a plan without `brainSuggestedPar` → no suggestion UI at all, and the server routes carry the plan guard (Task 1 route test, Task 2 tests "P1", "S3").
6. Suggestion equal to the current par → no hint, no button (Task 2 tests "P2", "S2").

---

### Task 1: Server — expose the suggestion and accept it on the v2 router

**Files:**
- Modify: `server/src/controllers/v2/stock.controller.js` (`listStock` select + row mapping)
- Modify: `server/src/controllers/v2/ingredient.controller.js` (two new handlers, appended)
- Modify: `server/src/routes/v2/stock.routes.js` (import + two routes)
- Test: `server/src/controllers/v2/stock.controller.test.js` (append a `describe`)
- Test: `server/src/controllers/v2/ingredient.controller.test.js` (append a `describe`)
- Create: `server/src/routes/v2/stockRoutesParGuard.test.js`

**Interfaces:**
- Produces: `GET /api/v1/restaurants/:rid/inventory/v2/stock` rows gain `suggestedPar: number | null`, `suggestedParAt: Date | null`, `suggestedParBasis: string | null`.
- Produces: `POST /api/v1/restaurants/:rid/inventory/v2/ingredients/:ingredientId/accept-suggested-par` → `200 { ok: true, par: number }` | `404 { error: 'Ingredient not found' }` | `400 { error: 'No suggestion available for this ingredient' }`.
- Produces: `POST /api/v1/restaurants/:rid/inventory/v2/ingredients/accept-suggested-pars` body `{ onlyUnset?: boolean }` (default `true`) → `200 { accepted: number }`.
- Produces: exported handlers `acceptSuggestedPar(req, res, next)` and `acceptAllSuggestedPars(req, res, next)` in `ingredient.controller.js`.

- [ ] **Step 1: Write the failing list test**

Append to `server/src/controllers/v2/stock.controller.test.js` (it already has `make`, `mockReq`, `mockRes`, `ctrl`):

```js
describe('listStock — suggested par (S13)', () => {
  it('carries the Brain suggestion on each row, null when there is none', async () => {
    const at = new Date('2026-09-26T20:30:00Z');
    await make({ name: 'Paneer', stock: 4, par: 0, suggestedPar: 6, suggestedParAt: at, suggestedParBasis: '1.5 kg/day × 3 days × 1.2' });
    await make({ name: 'Salt', stock: 9, par: 1 });

    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });

    const byName = Object.fromEntries(res.body.rows.map((r) => [r.name, r]));
    assert.equal(byName.Paneer.suggestedPar, 6);
    assert.equal(new Date(byName.Paneer.suggestedParAt).toISOString(), at.toISOString());
    assert.equal(byName.Paneer.suggestedParBasis, '1.5 kg/day × 3 days × 1.2');
    assert.equal(byName.Salt.suggestedPar, null);
    assert.equal(byName.Salt.suggestedParAt, null);
    assert.equal(byName.Salt.suggestedParBasis, null);
  });
});
```

- [ ] **Step 2: Write the failing accept tests**

Append to `server/src/controllers/v2/ingredient.controller.test.js` (it already has `RID`, `mockReq`, `mockRes`, `ctrl`, `Ingredient`):

```js
describe('acceptSuggestedPar / acceptAllSuggestedPars (S13)', () => {
  const mk = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });
  const fail = (e) => { throw e; };

  it('(a) copies suggestedPar into par', async () => {
    const ing = await mk({ name: 'Paneer', par: 2, suggestedPar: 6 });
    const res = mockRes();
    await ctrl.acceptSuggestedPar(mockReq({ params: { ingredientId: String(ing._id) } }), res, fail);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { ok: true, par: 6 });
    assert.equal((await Ingredient.findById(ing._id).lean()).par, 6);
  });

  it('(b) 400s when there is no suggestion, and leaves par alone', async () => {
    const ing = await mk({ name: 'Salt', par: 1 });
    const res = mockRes();
    await ctrl.acceptSuggestedPar(mockReq({ params: { ingredientId: String(ing._id) } }), res, fail);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error, 'No suggestion available for this ingredient');
    assert.equal((await Ingredient.findById(ing._id).lean()).par, 1);
  });

  it('(c) uses the DB value at write time, never a value from the body', async () => {
    const ing = await mk({ name: 'Rice', par: 0, suggestedPar: 4 });
    // The nightly job re-ran after the screen loaded.
    await Ingredient.updateOne({ _id: ing._id }, { $set: { suggestedPar: 9 } });
    const res = mockRes();
    await ctrl.acceptSuggestedPar(
      mockReq({ params: { ingredientId: String(ing._id) }, body: { par: 4, suggestedPar: 4 } }), res, fail);
    assert.equal(res.body.par, 9);
    assert.equal((await Ingredient.findById(ing._id).lean()).par, 9);
  });

  it('(d) 404s for an inactive ingredient', async () => {
    const ing = await mk({ name: 'Old', par: 0, suggestedPar: 3, isActive: false });
    const res = mockRes();
    await ctrl.acceptSuggestedPar(mockReq({ params: { ingredientId: String(ing._id) } }), res, fail);
    assert.equal(res.statusCode, 404);
    assert.equal((await Ingredient.findById(ing._id).lean()).par, 0);
  });

  it("(e) 404s for another restaurant's ingredient and leaves it untouched", async () => {
    const other = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', par: 0, suggestedPar: 5,
    });
    const res = mockRes();
    await ctrl.acceptSuggestedPar(mockReq({ params: { ingredientId: String(other._id) } }), res, fail);
    assert.equal(res.statusCode, 404);
    assert.equal((await Ingredient.findById(other._id).lean()).par, 0);
  });

  it('(f) bulk sets par on every active unset ingredient that has a suggestion', async () => {
    const a = await mk({ name: 'A', par: 0, suggestedPar: 3 });
    const b = await mk({ name: 'B', par: 0, suggestedPar: 7 });
    const c = await mk({ name: 'C', par: 0 }); // no suggestion
    const res = mockRes();
    await ctrl.acceptAllSuggestedPars(mockReq(), res, fail);
    assert.deepEqual(res.body, { accepted: 2 });
    assert.equal((await Ingredient.findById(a._id).lean()).par, 3);
    assert.equal((await Ingredient.findById(b._id).lean()).par, 7);
    assert.equal((await Ingredient.findById(c._id).lean()).par, 0);
  });

  it('(g) bulk never overwrites a par the owner set, unless onlyUnset is false', async () => {
    const owned = await mk({ name: 'Owned', par: 2, suggestedPar: 8 });
    let res = mockRes();
    await ctrl.acceptAllSuggestedPars(mockReq(), res, fail);
    assert.deepEqual(res.body, { accepted: 0 });
    assert.equal((await Ingredient.findById(owned._id).lean()).par, 2);

    res = mockRes();
    await ctrl.acceptAllSuggestedPars(mockReq({ body: { onlyUnset: false } }), res, fail);
    assert.deepEqual(res.body, { accepted: 1 });
    assert.equal((await Ingredient.findById(owned._id).lean()).par, 8);
  });

  it("(h) bulk skips inactive ingredients and other restaurants' rows", async () => {
    const gone = await mk({ name: 'Gone', par: 0, suggestedPar: 3, isActive: false });
    const theirs = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', par: 0, suggestedPar: 5,
    });
    const res = mockRes();
    await ctrl.acceptAllSuggestedPars(mockReq(), res, fail);
    assert.deepEqual(res.body, { accepted: 0 });
    assert.equal((await Ingredient.findById(gone._id).lean()).par, 0);
    assert.equal((await Ingredient.findById(theirs._id).lean()).par, 0);
  });
});
```

Note: `mockReq` in this file hard-codes `query: {}` and takes `params`/`body` from `over` — that is all these tests need.

- [ ] **Step 3: Write the failing route-guard test**

Create `server/src/routes/v2/stockRoutesParGuard.test.js` (source-text test, same pattern as `server/src/routes/inventoryLockCoverage.test.js`):

```js
// The two accept-suggested-par routes write `par` from a Brain feature that is
// plan-gated (Growth+). The base v2 guards do not include that gate, so a
// route added with `...guards` alone would hand the feature to every plan.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SRC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'stock.routes.js'), 'utf8');

describe('v2 suggested-par routes are plan-gated', () => {
  test('parGuards stacks brainSuggestedPar on the base guards', () => {
    assert.match(SRC, /const parGuards = \[\.\.\.guards, requirePlanFeature\('brainSuggestedPar'\)\]/);
  });

  test('both accept routes use parGuards', () => {
    assert.match(SRC,
      /router\.post\('\/ingredients\/accept-suggested-pars', \.\.\.parGuards, ingredients\.acceptAllSuggestedPars\)/);
    assert.match(SRC,
      /router\.post\('\/ingredients\/:ingredientId\/accept-suggested-par', \.\.\.parGuards, ingredients\.acceptSuggestedPar\)/);
  });
});
```

- [ ] **Step 4: Run the tests to verify they fail**

Run: `cd server && node --test src/controllers/v2/stock.controller.test.js src/controllers/v2/ingredient.controller.test.js src/routes/v2/stockRoutesParGuard.test.js`
Expected: FAIL — list rows lack `suggestedPar` (undefined ≠ 6), `ctrl.acceptSuggestedPar is not a function`, route regexes don't match.

- [ ] **Step 5: Expose the fields in `listStock`**

In `server/src/controllers/v2/stock.controller.js`, change the `.select(...)` to:

```js
      .select('name unit kind isPackaging stock par cost location countCadence yieldPercent '
        + 'purchaseUnit packSize packLabel supplierId suggestedPar suggestedParAt suggestedParBasis')
```

and add to the row object, directly after `supplierId: ...,`:

```js
        // The Brain's nightly par suggestion (par_suggester.py, Growth+). The
        // client decides whether to show it; the server just reports it.
        suggestedPar: d.suggestedPar != null ? round3(d.suggestedPar) : null,
        suggestedParAt: d.suggestedParAt || null,
        suggestedParBasis: d.suggestedParBasis || null,
```

- [ ] **Step 6: Add the two handlers**

Append to `server/src/controllers/v2/ingredient.controller.js`:

```js
/**
 * POST /ingredients/:ingredientId/accept-suggested-par (S13).
 *
 * Copies the Brain's `suggestedPar` into `par` with an aggregation-pipeline
 * update, so the value written is whatever is in the document at that instant.
 * Nothing comes from the body: the nightly suggester may have rewritten the
 * suggestion since the screen loaded, and accepting a stale number the owner
 * can no longer see would be worse than accepting the current one.
 */
export async function acceptSuggestedPar(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const filter = { _id: req.params.ingredientId, restaurantId, isActive: true };

    const doc = await Ingredient.findOneAndUpdate(
      { ...filter, suggestedPar: { $ne: null } },
      [{ $set: { par: '$suggestedPar' } }],
      { new: true, projection: { par: 1 } },
    ).lean();

    if (!doc) {
      const exists = await Ingredient.exists(filter);
      if (!exists) return res.status(404).json({ error: 'Ingredient not found' });
      return bad(res, 'No suggestion available for this ingredient');
    }

    res.json({ ok: true, par: doc.par });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /ingredients/accept-suggested-pars — body { onlyUnset?: boolean }.
 *
 * Defaults to ingredients with no par (par 0 means "no par set", see
 * stockStatus): a bulk button must never overwrite a par the owner chose.
 */
export async function acceptAllSuggestedPars(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const onlyUnset = req.body?.onlyUnset !== false;

    const filter = { restaurantId, isActive: true, suggestedPar: { $ne: null } };
    if (onlyUnset) filter.$or = [{ par: { $lte: 0 } }, { par: null }];

    const result = await Ingredient.updateMany(filter, [{ $set: { par: '$suggestedPar' } }]);
    res.json({ accepted: result.modifiedCount });
  } catch (err) {
    next(err);
  }
}
```

(`bad` and `assertRestaurantMatch` are already in scope in this file.)

- [ ] **Step 7: Wire the routes**

In `server/src/routes/v2/stock.routes.js` (`requirePlanFeature` is already imported), directly after the `router.delete('/ingredients/:ingredientId', ...)` line add:

```js

// Suggested par (S13) — the Brain's par_suggester is Growth+ (brainSuggestedPar),
// the same gate the legacy accept endpoints use.
const parGuards = [...guards, requirePlanFeature('brainSuggestedPar')];

router.post('/ingredients/accept-suggested-pars', ...parGuards, ingredients.acceptAllSuggestedPars);
router.post('/ingredients/:ingredientId/accept-suggested-par', ...parGuards, ingredients.acceptSuggestedPar);
```

POST is already covered by the parent router's inventory-password unlock — do not add it here (see the header comment in this file).

- [ ] **Step 8: Run the tests to verify they pass**

Run: `cd server && node --test src/controllers/v2/stock.controller.test.js src/controllers/v2/ingredient.controller.test.js src/routes/v2/stockRoutesParGuard.test.js src/routes/inventoryLockCoverage.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 9: Run the v2 controller suite for regressions**

Run: `cd server && node --test src/controllers/v2/*.test.js src/routes/*.test.js`
Expected: PASS (same pass count as before plus the new tests).

- [ ] **Step 10: Commit**

```bash
git add server/src/controllers/v2/stock.controller.js server/src/controllers/v2/ingredient.controller.js \
  server/src/routes/v2/stock.routes.js server/src/controllers/v2/stock.controller.test.js \
  server/src/controllers/v2/ingredient.controller.test.js server/src/routes/v2/stockRoutesParGuard.test.js
git commit -m "$(cat <<'EOF'
feat(inventory-v2): serve and accept the Brain's suggested par (S13)

par_suggester has written suggestedPar onto ingredients_v2 since Slice 8a,
but nothing read it. The stock list now carries it, and two Growth+-gated
endpoints copy it into par — per ingredient, or in bulk for ingredients
with no par. The copy is a pipeline update so it takes the DB's value at
write time, never a stale number from the client.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Client — show and accept the suggestion on All stock

**Files:**
- Modify: `client/src/api/stockV2.js` (two helpers)
- Create: `client/src/pages/owner/inventory/v2/parSuggestion.js`
- Modify: `client/src/pages/owner/inventory/v2/AllStockV2.jsx` (row hint, bulk banner, pass `parEnabled` to the sheet)
- Modify: `client/src/pages/owner/inventory/v2/StockRowSheet.jsx` (suggestion block)
- Test: `client/src/pages/owner/inventory/v2/__tests__/allStockV2.test.jsx` (append a `describe`)
- Create: `client/src/pages/owner/inventory/v2/__tests__/stockRowSheetPar.test.jsx`

**Interfaces:**
- Consumes (Task 1): row fields `suggestedPar`, `suggestedParAt`, `suggestedParBasis`; `POST {base}/ingredients/:id/accept-suggested-par` → `{ ok, par }`; `POST {base}/ingredients/accept-suggested-pars` → `{ accepted }`.
- Produces: `acceptSuggestedPar(rid, id)`, `acceptAllSuggestedPars(rid, body = { onlyUnset: true })` in `stockV2.js`; `hasParSuggestion(row): boolean`, `needsParFromSuggestion(row): boolean` in `parSuggestion.js`; `StockRowSheet` accepts a new optional prop `parEnabled: boolean` (default `false`).

- [ ] **Step 1: Write the failing All stock tests**

Append to `client/src/pages/owner/inventory/v2/__tests__/allStockV2.test.jsx`. The file already mocks `axiosInstance` via `mockGet`/`mockPost`, mocks `useRestaurant` via the mutable `mockRestaurant`, and renders with `MemoryRouter`. Render through the file's existing `renderScreen()` helper (wraps `AllStockV2` in `MemoryRouter`). The file's top-level `beforeEach` already resets `mockRestaurant` to the flag-only default before every test, so no `afterEach` is needed.

```jsx
describe('AllStockV2 — suggested par (S13)', () => {
  const PAR_ROWS = [
    { _id: 'p1', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4, par: 0, cost: 300, status: 'ok', value: 1200,
      location: 'walk-in', countCadence: 'daily', yieldPercent: 100, isPackaging: false,
      suggestedPar: 6, suggestedParAt: '2026-09-26T20:30:00Z', suggestedParBasis: '1.5 kg/day × 3 days × 1.2' },
    { _id: 'p2', name: 'Rice', unit: 'kg', kind: 'bought', stock: 9, par: 5, cost: 60, status: 'ok', value: 540,
      location: 'dry-store', countCadence: 'weekly', yieldPercent: 100, isPackaging: false,
      suggestedPar: 5, suggestedParAt: '2026-09-26T20:30:00Z', suggestedParBasis: 'x' },
    { _id: 'p3', name: 'Salt', unit: 'kg', kind: 'bought', stock: 2, par: 0, cost: 20, status: 'ok', value: 40,
      location: 'dry-store', countCadence: 'weekly', yieldPercent: 100, isPackaging: false,
      suggestedPar: null, suggestedParAt: null, suggestedParBasis: null },
  ];
  const PAR_PAYLOAD = { rows: PAR_ROWS, summary: { total: 3, outCount: 0, lowCount: 0, valueOnShelf: 1780 } };
  const WITH_PAR = { _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true },
    plan: { tier: 'starter', isActive: true, featureOverrides: { brainSuggestedPar: true } } };

  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
    mockGet.mockResolvedValue({ data: PAR_PAYLOAD });
    mockPost.mockResolvedValue({ data: { accepted: 1 } });
  });

  it('P1: shows nothing when the plan lacks brainSuggestedPar', async () => {
    mockRestaurant = { _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true },
      plan: { tier: 'starter', isActive: true } };
    renderScreen();
    await screen.findByText('Paneer');
    expect(screen.queryByText(/suggested par/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use suggested pars' })).toBeNull();
  });

  it('P2: hints the suggestion on a row only when it differs from par', async () => {
    mockRestaurant = WITH_PAR;
    renderScreen();
    await screen.findByText('Paneer');
    expect(screen.getByTestId('suggested-par-p1').textContent).toBe('suggested par 6');
    expect(screen.queryByTestId('suggested-par-p2')).toBeNull(); // equals par
    expect(screen.queryByTestId('suggested-par-p3')).toBeNull(); // no suggestion
  });

  it('P3: bulk banner counts only unset ingredients with a suggestion, and accepting reloads', async () => {
    mockRestaurant = WITH_PAR;
    renderScreen();
    await screen.findByText('Paneer');
    expect(screen.getByTestId('par-banner').textContent).toContain('1 ingredient has no par');

    fireEvent.click(screen.getByRole('button', { name: 'Use suggested pars' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith(
      '/restaurants/rest-1/inventory/v2/ingredients/accept-suggested-pars', { onlyUnset: true }));
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Par set on 1 ingredient.')).toBeTruthy();
  });

  it('P4: a failed bulk accept shows the server error and keeps the banner', async () => {
    mockRestaurant = WITH_PAR;
    mockPost.mockRejectedValueOnce({ response: { data: { error: 'Plan upgrade required' } } });
    renderScreen();
    await screen.findByText('Paneer');
    fireEvent.click(screen.getByRole('button', { name: 'Use suggested pars' }));
    expect(await screen.findByText('Plan upgrade required')).toBeTruthy();
    expect(screen.getByTestId('par-banner')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Write the failing sheet tests**

Create `client/src/pages/owner/inventory/v2/__tests__/stockRowSheetPar.test.jsx`:

```jsx
/**
 * StockRowSheet — suggested par block (S13).
 *
 *   S1. With the feature on and a suggestion that differs from par, the sheet
 *       shows it and "Use suggested par" posts, then calls onSaved without
 *       closing, and confirms with the server's par.
 *   S2. A suggestion equal to par shows nothing.
 *   S3. parEnabled false shows nothing.
 *   S4. A failed accept shows the server's error.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockPost = vi.fn();
vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: {} })),
    post: (...args) => mockPost(...args),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

import StockRowSheet from '../StockRowSheet.jsx';

const ROW = {
  _id: 'p1', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4, par: 0, cost: 300,
  status: 'ok', value: 1200, location: 'walk-in', countCadence: 'daily', yieldPercent: 100,
  isPackaging: false, suggestedPar: 6, suggestedParAt: '2026-09-26T20:30:00Z',
  suggestedParBasis: '1.5 kg/day × 3 days × 1.2',
};

function renderSheet(props = {}) {
  const handlers = { onClose: vi.fn(), onChanged: vi.fn(), onSaved: vi.fn() };
  render(<StockRowSheet row={ROW} restaurantId="rest-1" parEnabled {...handlers} {...props} />);
  return handlers;
}

describe('StockRowSheet — suggested par', () => {
  beforeEach(() => { mockPost.mockReset(); });

  it('S1: accepts the suggestion without closing the sheet', async () => {
    mockPost.mockResolvedValue({ data: { ok: true, par: 6 } });
    const h = renderSheet();
    expect(screen.getByTestId('suggested-par-block').textContent).toContain('Suggested par: 6 kg');
    expect(screen.getByText('1.5 kg/day × 3 days × 1.2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Use suggested par' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith(
      '/restaurants/rest-1/inventory/v2/ingredients/p1/accept-suggested-par'));
    expect(await screen.findByText('Par set to 6 kg.')).toBeTruthy();
    expect(h.onSaved).toHaveBeenCalledTimes(1);
    expect(h.onClose).not.toHaveBeenCalled();
    expect(h.onChanged).not.toHaveBeenCalled();
  });

  it('S2: hides the block when the suggestion equals par', () => {
    renderSheet({ row: { ...ROW, par: 6 } });
    expect(screen.queryByTestId('suggested-par-block')).toBeNull();
  });

  it('S3: hides the block when the plan lacks the feature', () => {
    renderSheet({ parEnabled: false });
    expect(screen.queryByTestId('suggested-par-block')).toBeNull();
  });

  it('S4: shows the server error when accepting fails', async () => {
    mockPost.mockRejectedValue({ response: { data: { error: 'No suggestion available for this ingredient' } } });
    renderSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Use suggested par' }));
    expect(await screen.findByText('No suggestion available for this ingredient')).toBeTruthy();
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/allStockV2.test.jsx src/pages/owner/inventory/v2/__tests__/stockRowSheetPar.test.jsx`
Expected: FAIL — no `suggested-par-*` test ids, no "Use suggested par(s)" buttons.

- [ ] **Step 4: Add the API helpers**

Append to `client/src/api/stockV2.js`:

```js

export const acceptSuggestedPar = (rid, id) =>
  axios.post(`${base(rid)}/ingredients/${id}/accept-suggested-par`);
export const acceptAllSuggestedPars = (rid, body = { onlyUnset: true }) =>
  axios.post(`${base(rid)}/ingredients/accept-suggested-pars`, body);
```

- [ ] **Step 5: Add the shared predicates**

Create `client/src/pages/owner/inventory/v2/parSuggestion.js`:

```js
/**
 * The Brain's nightly par suggestion (S13). Two questions, asked by the list,
 * the banner and the sheet, so they live in one place.
 */

/** A suggestion exists and would change the par. */
export function hasParSuggestion(row) {
  return row?.suggestedPar != null && row.suggestedPar !== row.par;
}

/** No par is set (0 means unset — see stockStatus on the server) but the Brain has one. */
export function needsParFromSuggestion(row) {
  return row?.suggestedPar != null && !(Number(row.par) > 0);
}
```

- [ ] **Step 6: Add the sheet block**

In `client/src/pages/owner/inventory/v2/StockRowSheet.jsx`:

Keep the existing imports and add two:

```jsx
import { acceptSuggestedPar } from '../../../../api/stockV2.js';
import { hasParSuggestion } from './parSuggestion.js';
```

Change the signature to:

```jsx
export default function StockRowSheet({ row, restaurantId, parEnabled = false, onClose, onChanged, onSaved }) {
  const [action, setAction] = useState(null);
  const [parBusy, setParBusy] = useState(false);
  const [parError, setParError] = useState('');
  const [parSaved, setParSaved] = useState(null);
```

Add this handler after `const shared = ...`:

```jsx
  // Stays open on success, like Count it: onSaved refreshes the list and this
  // row's own figures, and the operator dismisses the sheet themselves.
  const useSuggestedPar = async () => {
    setParBusy(true);
    setParError('');
    try {
      const { data } = await acceptSuggestedPar(restaurantId, row._id);
      setParSaved(data.par);
      onSaved?.();
    } catch (err) {
      setParError(err?.response?.data?.error || 'Could not set par');
    } finally {
      setParBusy(false);
    }
  };
```

Inside `<SheetShell ...>`, before `<div className="space-y-2">`, insert:

```jsx
      {parEnabled && hasParSuggestion(row) && (
        <div data-testid="suggested-par-block"
             className="mb-3 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2">
          <div className="text-sm text-indigo-900">
            Suggested par: <strong>{fmt(row.suggestedPar)} {row.unit}</strong>
          </div>
          {row.suggestedParBasis && (
            <div className="mt-0.5 text-xs text-indigo-700">{row.suggestedParBasis}</div>
          )}
          <button
            type="button"
            onClick={useSuggestedPar}
            disabled={parBusy}
            className="mt-2 min-h-[44px] rounded-lg bg-indigo-600 px-3 text-sm font-medium text-white disabled:opacity-60"
          >
            Use suggested par
          </button>
        </div>
      )}
      {parSaved != null && (
        <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Par set to {fmt(parSaved)} {row.unit}.
        </p>
      )}
      {parError && (
        <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{parError}</p>
      )}
```

Note: after `onSaved` refreshes the row, `row.par === row.suggestedPar`, so the block hides and only the confirmation remains — intended.

- [ ] **Step 7: Add the row hint, bulk banner and prop in `AllStockV2`**

In `client/src/pages/owner/inventory/v2/AllStockV2.jsx`:

Imports — change the `stockV2.js` import and add two:

```jsx
import { listStock, acceptAllSuggestedPars } from '../../../../api/stockV2.js';
import { hasPlanFeature } from '../../../../config/plans.js';
import { hasParSuggestion, needsParFromSuggestion } from './parSuggestion.js';
```

After `const dailyRegisterV2 = ...` add:

```jsx
  const parEnabled = !!restaurant && hasPlanFeature(restaurant, 'brainSuggestedPar');
```

After the existing `useState` lines add:

```jsx
  const [parBusy, setParBusy] = useState(false);
  const [parError, setParError] = useState('');
  const [parNotice, setParNotice] = useState('');
```

After the `shown` memo add:

```jsx
  const unsetWithSuggestion = useMemo(
    () => (parEnabled ? rows.filter(needsParFromSuggestion).length : 0),
    [rows, parEnabled],
  );

  const useAllSuggestedPars = async () => {
    setParBusy(true);
    setParError('');
    setParNotice('');
    try {
      const { data } = await acceptAllSuggestedPars(rid);
      const n = Number(data?.accepted) || 0;
      setParNotice(`Par set on ${n} ingredient${n === 1 ? '' : 's'}.`);
      await load();
    } catch (err) {
      setParError(err?.response?.data?.error || 'Could not set pars');
    } finally {
      setParBusy(false);
    }
  };
```

Directly before the search `<label ...>` insert:

```jsx
      {unsetWithSuggestion > 0 && (
        <div data-testid="par-banner"
             className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2">
          <span className="text-sm text-indigo-900">
            {unsetWithSuggestion === 1
              ? '1 ingredient has no par. Brain has a suggested par for it.'
              : `${unsetWithSuggestion} ingredients have no par. Brain has a suggested par for each.`}
          </span>
          <button
            type="button"
            onClick={useAllSuggestedPars}
            disabled={parBusy}
            className="min-h-[44px] rounded-lg bg-indigo-600 px-3 text-sm font-medium text-white disabled:opacity-60"
          >
            Use suggested pars
          </button>
        </div>
      )}
      {parNotice && (
        <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{parNotice}</p>
      )}
      {parError && (
        <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{parError}</p>
      )}
```

In the row's subtitle span, after `{row.par > 0 && <> · par {fmt(row.par)}</>}` add (the separator sits outside the test-id span so test P2 can assert the span's exact text):

```jsx
                  {parEnabled && hasParSuggestion(row) && (
                    <>
                      {' · '}
                      <span data-testid={`suggested-par-${row._id}`} className="text-indigo-700">
                        suggested par {fmt(row.suggestedPar)}
                      </span>
                    </>
                  )}
```

Finally pass the prop to the sheet:

```jsx
        <StockRowSheet
          row={openRow}
          restaurantId={rid}
          parEnabled={parEnabled}
          onClose={() => setOpenRow(null)}
          onChanged={() => { setOpenRow(null); load(); }}
          onSaved={refreshOpenRow}
        />
```

(`fmt` from `format.js` renders integers bare — `fmt(6) === '6'` — so the expected strings in P2 and S1 hold.)

- [ ] **Step 8: Run the tests to verify they pass**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/allStockV2.test.jsx src/pages/owner/inventory/v2/__tests__/stockRowSheetPar.test.jsx`
Expected: PASS — including every pre-existing All stock test (emoji check, ordering, nav links).

- [ ] **Step 9: Run the rest of the v2 client suite**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2 src/api/__tests__`
Expected: PASS.

- [ ] **Step 10: Commit**

```bash
git add client/src/api/stockV2.js client/src/pages/owner/inventory/v2/parSuggestion.js \
  client/src/pages/owner/inventory/v2/AllStockV2.jsx client/src/pages/owner/inventory/v2/StockRowSheet.jsx \
  client/src/pages/owner/inventory/v2/__tests__/allStockV2.test.jsx \
  client/src/pages/owner/inventory/v2/__tests__/stockRowSheetPar.test.jsx
git commit -m "$(cat <<'EOF'
feat(inventory-v2): show and accept suggested par on All stock (S13)

Growth+ outlets see the Brain's suggestion next to an ingredient's par,
can accept it from the ingredient's sheet, and get one banner to set par
on every ingredient that has none. The sheet stays open after accepting,
like Count it, so the confirmation is visible.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```
