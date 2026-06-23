# Customer PWA Unification (Retire QsrStage) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Retire the separate `QsrStage` counter PWA so every customer scans into the same standard `MenuTab`/`OrdersPage`/`CartPage` experience; counter-token behavior (no session, token display) is preserved via the existing per-token `isCounter` mechanism.

**Architecture:** The `/counter/:token` route (alias for printed QRs) renders the standard PWA instead of `QsrStage`. The shared `CustomerSessionLayout` already sets `isCounter` (from `resolveTable`) and skips sessions + sends the counter `/orders` payload for counter tokens — so `MenuTab`/`CartPage` already work in counter context. We port `OrderStatusPanel`'s token/"collect at counter" display into `OrdersPage`, then delete all 11 `qsr/*` components and the now-dead QSR-only branches in the layout. The QSR-only guided cravings flow / "your usual" / water-nudge are intentionally dropped.

**Tech Stack:** React + Vite (customer-pwa); tests = Vitest + Testing Library (added in Task 1).

## Global Constraints

- **cafe + qsr behavior change only via UI consolidation; `restro` is untouched** (it already uses the standard PWA).
- **Backward-compatible URLs:** `/r/:rid/counter/:token` must keep working — it renders the standard PWA (alias), not 404.
- **Counter-token behavior preserved:** a counter token still places a no-session counter order (`orderType:'counter'`, `tableToken`, `isTakeaway`) and shows a token/order-number; a dine-in token keeps its running `TableSession`. This is driven by the existing `isCounter` context flag (from `resolveTable`) — do NOT add a new behavior switch.
- **Drop QSR-only extras** (guided cravings, `UsualCard`, water-nudge) — not ported. The standard `MenuTab` is the experience everywhere.
- **NO emoji** — keep the customer-pwa's existing icon conventions; add none.
- Client/PWA tests run under node 22 x64 (`npx vitest run`).
- **`fastOrderMode` is NOT wired into the PWA in this slice** (the per-token `isCounter` already yields the approved behavior; adding `fastOrderMode` to the PWA payload would be unread/dead config). Documented deviation from spec §3 — see Self-Review.

---

## File Structure

- `customer-pwa/package.json` + `customer-pwa/vitest.config.js` + `customer-pwa/src/test/setup.js` — new test harness (Task 1).
- `customer-pwa/src/SessionRoutes.jsx` — `SessionRoutesCounter` renders MenuTab/OrdersPage/CartPage (Task 2).
- `customer-pwa/src/pages/customer/OrdersPage.jsx` — token/"collect" backfill for counter orders (Task 3).
- `customer-pwa/src/components/qsr/*` (11 files) — deleted (Task 4).
- `customer-pwa/src/layouts/CustomerSessionLayout.jsx` — remove dead QSR-only branches (Task 4).

---

### Task 1: Add a Vitest test harness to customer-pwa

**Files:**
- Modify: `customer-pwa/package.json` (devDeps + `test` script)
- Create: `customer-pwa/vitest.config.js`, `customer-pwa/src/test/setup.js`, `customer-pwa/src/test/smoke.test.jsx`

**Interfaces:**
- Produces: `npx vitest run` works in `customer-pwa/`; `@testing-library/react` + `jsdom` available; mirror the `client/` setup.

- [ ] **Step 1: Read the existing `client/` vitest setup** (`client/vitest.config.js`, `client/package.json` devDeps + test script, any `client/src/test/setup.js`) to copy versions + config exactly (jsdom env, globals, setup file, the `@testing-library/jest-dom` import).

- [ ] **Step 2: Write the smoke test (the failing/first test)**

```jsx
// customer-pwa/src/test/smoke.test.jsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

function Hello() { return <div>pwa-test-harness-ok</div>; }

describe('vitest harness', () => {
  it('renders a component', () => {
    render(<Hello />);
    expect(screen.getByText('pwa-test-harness-ok')).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Add devDeps + config** — add `vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom` to `customer-pwa/package.json` devDeps (same versions as `client/`); add `"test": "vitest run"` script; create `vitest.config.js` (jsdom env, `globals:true`, `setupFiles: ['./src/test/setup.js']`) and `src/test/setup.js` (`import '@testing-library/jest-dom'`). Run `npm install` in `customer-pwa/`.

- [ ] **Step 4: Run the smoke test**

Run: `cd customer-pwa && npx vitest run src/test/smoke.test.jsx`
Expected: 1 passed.

- [ ] **Step 5: Commit** — `chore(pwa): add vitest test harness`

---

### Task 2: SessionRoutesCounter renders the standard PWA

**Files:**
- Modify: `customer-pwa/src/SessionRoutes.jsx` (lines ~53–68, `SessionRoutesCounter`)
- Test: `customer-pwa/src/__tests__/sessionRoutesCounter.test.jsx`

**Interfaces:**
- Consumes: vitest harness (Task 1). Produces: the `/counter/:token` route tree renders `MenuTab`/`OrdersPage`/`CartPage` (not `QsrStage`), wrapped in `CustomerSessionLayout` with `counterOnly`.

- [ ] **Step 1: Write the failing test** — render `SessionRoutesCounter` at a `/r/RID/counter/TOK/menu` route (use `MemoryRouter` + the `Routes` the function returns). Mock `CustomerSessionLayout` to a passthrough that renders its `<Outlet/>` (so we test routing, not the heavy layout), and mock axios. Assert the route renders the `MenuTab` page (e.g. a `data-testid`/text MenuTab renders) and that `QsrStage` is NOT rendered. Read how `MenuTab` identifies itself in the DOM (add a stable `data-testid="menu-tab"` to MenuTab's root if none exists — minimal, allowed).

```jsx
// key assertion
expect(screen.queryByTestId('qsr-stage')).toBeNull();
expect(screen.getByTestId('menu-tab')).toBeInTheDocument();
```

- [ ] **Step 2: Run it — expected FAIL** (`cd customer-pwa && npx vitest run src/__tests__/sessionRoutesCounter.test.jsx`).

- [ ] **Step 3: Implement** — in `SessionRoutes.jsx`, change `SessionRoutesCounter` so its `menu`/`orders`/`cart` routes render `<MenuTab/>`/`<OrdersPage/>`/`<CartPage/>` (import them — they're already imported for `SessionRoutesDineIn`) inside `<CustomerSessionLayout counterOnly />` (keep the `counterOnly` flag + the index redirect to `/counter/:token/menu`). Remove the `QsrStage` import line. Add `data-testid="menu-tab"` to MenuTab's root if needed for the test.

- [ ] **Step 4: Run it — expected PASS.**

- [ ] **Step 5: Commit** — `feat(pwa): counter route renders standard MenuTab (retire QsrStage routing)`

---

### Task 3: OrdersPage shows the counter token + "collect" display

**Files:**
- Modify: `customer-pwa/src/pages/customer/OrdersPage.jsx` (after the current-order block, ~line 117)
- Test: `customer-pwa/src/pages/customer/__tests__/ordersPageCounter.test.jsx`

**Interfaces:**
- Produces: when the current order is `orderType:'counter'`, OrdersPage shows a prominent token (`tokenNumber ?? orderNumber`) + a "Ready! Please collect at the counter." banner when status is `ready`. (Ports the essential bits of the to-be-deleted `OrderStatusPanel`.)

- [ ] **Step 1: Write the failing test** — render `OrdersPage` with a mocked session context / order-storage where the current order is `{ orderType:'counter', tokenNumber: 7, status:'ready', orderNumber:'ORD-0007' }`. (Read how OrdersPage gets `currentOrderFromStorage`/`currentOrderStatus` — from `useCustomerSession()` context or `orderStorage`; mock that source the way an existing-or-new test does.) Assert the token `#7` renders and the "collect at the counter" copy shows. For a dine-in order (`orderType:'dine_in'`), assert the counter token block does NOT render.

- [ ] **Step 2: Run it — expected FAIL.**

- [ ] **Step 3: Implement** — after the existing current-order block (~line 117), add the counter token block (gated `currentOrderFromStorage?.orderType === 'counter'`): token `#{tokenNumber ?? orderNumber}` + a `ready`-gated "Ready! Please collect at the counter." banner. Use the existing Tailwind/class conventions in the file (no emoji).

- [ ] **Step 4: Run it — expected PASS.**

- [ ] **Step 5: Commit** — `feat(pwa): OrdersPage shows counter token + collect banner`

---

### Task 4: Delete qsr/* + remove dead QSR-only layout branches

**Files:**
- Delete: all 11 files in `customer-pwa/src/components/qsr/`
- Modify: `customer-pwa/src/layouts/CustomerSessionLayout.jsx` (remove dead QSR-only state/effects)
- Modify: `customer-pwa/src/SessionRoutes.jsx` (confirm no `qsr/` import remains)
- Test: `customer-pwa/src/__tests__/noQsrImports.test.js`

**Interfaces:**
- Consumes: Tasks 2-3 (nothing renders QsrStage / OrderStatusPanel anymore). Produces: zero references to `components/qsr/` in the codebase; the counter PWA still works; build passes.

- [ ] **Step 1: Confirm the import graph** — grep `from './components/qsr` and `components/qsr/` across `customer-pwa/src`. After Tasks 2-3, only `CustomerSessionLayout.jsx`'s dead branches and possibly stray imports should remain. List every remaining importer.

- [ ] **Step 2: Write the failing guard test**

```js
// customer-pwa/src/__tests__/noQsrImports.test.js
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function walk(dir, files = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { if (e !== 'node_modules') walk(p, files); }
    else if (/\.(jsx?|tsx?)$/.test(e)) files.push(p);
  }
  return files;
}

describe('QsrStage retired', () => {
  it('no source file imports components/qsr/*', () => {
    const root = join(process.cwd(), 'src');
    const offenders = walk(root).filter((f) =>
      !f.includes('/components/qsr/') && /components\/qsr\//.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
```

- [ ] **Step 3: Run it — expected FAIL** (the dead branches / imports still reference qsr).

- [ ] **Step 4: Implement** — in `CustomerSessionLayout.jsx` remove the QSR-only state + effects that only fed QsrStage: `counterQsrPhase`/`setCounterQsrPhase`, `qsrUpsellPrompt`/`setQsrUpsellPrompt`, the `isCounterRoute` QSR-upsell tracking block, the counter-phase reset effect, and the guided ordering-flow/combo-templates effect tied to `counterQsrPhase`. KEEP: `isCounterRoute`/`counterOnly`, the session-skip for counter, and the counter `/orders` payload assembly (`orderType:'counter'`, `tableToken`, `isTakeaway`) — those drive the preserved behavior. Then `git rm` all 11 `customer-pwa/src/components/qsr/*` files. Remove any leftover `qsr/` import lines.

- [ ] **Step 5: Run the guard test + the Task 2/3 tests + build**

Run: `cd customer-pwa && npx vitest run src/__tests__/noQsrImports.test.js src/__tests__/sessionRoutesCounter.test.jsx src/pages/customer/__tests__/ordersPageCounter.test.jsx && npm run build`
Expected: all pass; build clean.

- [ ] **Step 6: Commit** — `refactor(pwa): delete qsr/* + dead QSR layout branches`

---

### Task 5: Verification

- [ ] Run the full customer-pwa vitest suite: `cd customer-pwa && npx vitest run` — all green.
- [ ] `cd customer-pwa && npm run build` — clean.
- [ ] Grep confirms zero `QsrStage`/`components/qsr/` references remain in `customer-pwa/src`.
- [ ] Manual smoke (against a dev server, optional): open `/r/<rid>/counter/<token>/menu` → standard MenuTab renders; add an item → cart → place order → OrdersPage shows the token + (when ready) the collect banner; open a dine-in `/t/` token → unchanged session flow.
- [ ] Commit any fixes: `test(pwa): customer PWA unification verification`.

---

## Self-Review notes (author)

- **Spec coverage:** retire QsrStage + route counter→standard PWA (Task 2), backfill token/collect into OrdersPage (Task 3), delete qsr/* + dead branches + drop guided flow/usual/water-nudge (Task 4), test harness (Task 1), verification (Task 5). Counter-token behavior (no session, token) preserved via existing `isCounter` (Global Constraints).
- **Deliberate deviation from spec §3 (`fastOrderMode`-driven behavior):** the investigation found the existing per-token `isCounter` (from `resolveTable`/`tableType`) already implements the approved "scanned spot = dine-in session, counter = no-session" behavior. Adding `fastOrderMode` to the public payload + PWA would be unread/dead config (the same smell the Slice-1 final review flagged with `kitchen.mode`). So this slice keeps the existing mechanism and does NOT add `fastOrderMode` to the PWA. **Flag to the human at handoff.** If they want the owner-level `fastOrderMode` to override per-token behavior in the PWA, that's a follow-up.
- **No server change** is required for this slice (the public payload already returns `segment`; `isCounter` comes from `resolveTable`).
- **Risk:** `MenuTab`/`CartPage`/`OrdersPage` in the counter context rely on `CustomerSessionLayout`'s `counterOnly` branches that previously coexisted with QsrStage. Task 4's deletion must remove ONLY the QsrStage-feeding branches, not the counter session-skip/placement — each removal is grep-verified against "does anything but QsrStage use this?".
