# Mobile-First Admin — Phase 0 Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the mobile app shell (top app bar + bottom tab bar + More sheet) and the two shared primitives (`MobileSheet`, `DataView`) plus density tokens, all mobile-only, with desktop unchanged — the foundation every later phase adopts.

**Architecture:** Add mobile-only chrome to the existing `AppLayout` (`client/src/components/ui/AppLayout.jsx`) gated behind `md:hidden`, driven by a `buildBottomTabs(restaurant, role)` helper that resolves each role's primary destinations against the *already-gated* output of `buildSidebarGroups` (the existing single source of nav truth in `OwnerLayout.jsx`) — so segment labels, plan-feature gating, and `hideForCafe/Qsr/...` rules are inherited, never re-declared. `DataView` and `MobileSheet` are standalone reusable components adopted by pages in later phases.

**Tech Stack:** React 18 + Vite + Tailwind + Zustand + react-router-dom v6; Vitest + @testing-library/react (run under Node 22 via `nvm use 22`).

## Global Constraints

- **Desktop is byte-for-byte unchanged.** Every new element is `md:hidden` (mobile chrome) or introduced at a `md:` breakpoint; the desktop `aside` sidebar, its rail/collapse behaviour, and all existing page layouts at `md+` must render identically to before.
- **Client-only.** No server, API, or DB changes in this plan.
- **Real inline SVG icons only — never emoji.** Reuse `ICON_MAP` from `AppLayout.jsx` (exported) for tab/app-bar icons. The client has no icon library.
- **Rules of hooks.** Every new shell component calls ALL hooks before ANY conditional `return`. (The 2026-07-28 supervisor-login crash — commit `f5600f4c` — was exactly a hook-count-flip bug; do not reintroduce the class.)
- **No second nav definition.** The bottom bar derives from `buildSidebarGroups(restaurant, role)`; only a per-role *ordering* list (`MOBILE_PRIMARY`) is added — it references routes, it does not re-declare gating or labels.
- **Interactive text floor 12px; touch targets ≥ 44px** on all new interactive elements.
- **Test runner:** `cd client && nvm use 22 && npx vitest run <file>` (brew Node 25/arm64 breaks rollup — see the finder-pwa toolchain memory).

---

## File Structure

**New files:**
- `client/src/components/mobile/MobileSheet.jsx` — shared bottom-sheet primitive (backdrop + slide-up panel + Esc/backdrop close + safe-area). Reused by MoreSheet, DataView row-actions, and future pages.
- `client/src/components/mobile/MobileBottomNav.jsx` — fixed bottom tab bar (up to 4 tabs + More), `md:hidden`.
- `client/src/components/mobile/MoreSheet.jsx` — thin wrapper rendering arbitrary nav content inside a `MobileSheet`.
- `client/src/components/mobile/MobileAppBar.jsx` — sticky top app bar (brand + derived page title + actions slot), `md:hidden`.
- `client/src/components/ui/DataView.jsx` — table at `md+`, stacked cards below `md`.
- `client/src/styles/mobile.js` — density/touch className tokens (plain JS constants).
- Test files (one per component, colocated under `__tests__/`).

**Modified files:**
- `client/src/layouts/OwnerLayout.jsx` — add `MOBILE_PRIMARY` + `buildBottomTabs`; wrap `AskSpotlight` topBar in `hidden md:block`; pass `bottomTabs` + `mobileActions` to `AppLayout`.
- `client/src/components/ui/AppLayout.jsx` — import `useLocation`; render `MobileAppBar` + `MobileBottomNav` + `MoreSheet`; remove the in-content mobile "Menu" button (533-543), the mobile overlay (507-513) and the mobile drawer `aside` (516-522), routing "More" to `MoreSheet` (reusing existing `mobileSidebarContent`); fix mobile page padding + add bottom padding to clear the fixed bar.

---

## Task 1: `buildBottomTabs` helper + `MOBILE_PRIMARY` map

Derive the per-role bottom-bar tabs from the existing gated sidebar, so no gating logic is duplicated.

**Files:**
- Modify: `client/src/layouts/OwnerLayout.jsx` (add after `buildSidebarGroups`, ~line 140)
- Test: `client/src/layouts/__tests__/buildBottomTabs.test.js`

**Interfaces:**
- Consumes: `buildSidebarGroups(restaurant, role)` (already exported, `OwnerLayout.jsx:106`).
- Produces: `export function buildBottomTabs(restaurant, role): Array<{ to: string, label: string }>` — 0–4 entries, in tab order. Empty for `kitchen`/`captain`/unknown roles. Consumed by Task 6 (AppLayout wiring).

- [ ] **Step 1: Write the failing test**

```js
// client/src/layouts/__tests__/buildBottomTabs.test.js
import { describe, it, expect } from 'vitest';
import { buildBottomTabs } from '../OwnerLayout.jsx';

const restro = { segment: 'restro', plan: { tier: 'growth', isActive: true }, settings: {} };
const cafe   = { segment: 'cafe',   plan: { tier: 'growth', isActive: true }, settings: {} };

describe('buildBottomTabs', () => {
  it('owner (restro) → Dashboard, Orders, Take order, Cash Register', () => {
    const tabs = buildBottomTabs(restro, 'owner').map((t) => t.to);
    expect(tabs).toEqual(['/dashboard', '/orders', '/take-order', '/cash-register']);
  });

  it('owner (cafe) → Fast POS route is /qsr-pos (cafeTo rewrite inherited)', () => {
    const tabs = buildBottomTabs(cafe, 'owner').map((t) => t.to);
    expect(tabs).toContain('/qsr-pos');
    expect(tabs).not.toContain('/take-order');
  });

  it('supervisor (restro) → Take order, Orders, Kitchen, Table map', () => {
    const tabs = buildBottomTabs(restro, 'supervisor').map((t) => t.to);
    expect(tabs).toEqual(['/take-order', '/orders', '/kitchen', '/table-map']);
  });

  it('cashier → Tables, Orders, Cash Register, Expenses', () => {
    const tabs = buildBottomTabs(restro, 'cashier').map((t) => t.to);
    expect(tabs).toEqual(['/tables', '/orders', '/cash-register', '/expenses']);
  });

  it('kitchen and captain get NO bottom tabs (single-screen roles)', () => {
    expect(buildBottomTabs(restro, 'kitchen')).toEqual([]);
    expect(buildBottomTabs(restro, 'captain')).toEqual([]);
  });

  it('drops a tab whose route is gated off instead of crashing (never exceeds 4)', () => {
    const noShift = { segment: 'restro', plan: { tier: 'basic', isActive: true }, settings: {} };
    const tabs = buildBottomTabs(noShift, 'cashier');
    expect(tabs.length).toBeLessThanOrEqual(4);
    expect(tabs.every((t) => typeof t.to === 'string' && typeof t.label === 'string')).toBe(true);
  });

  it('labels come from the gated sidebar (segment-rewritten), with short overrides', () => {
    const owner = buildBottomTabs(restro, 'owner');
    expect(owner.find((t) => t.to === '/dashboard').label).toBe('Home');       // short override
    expect(owner.find((t) => t.to === '/cash-register').label).toBe('Cash');   // short override
    const cafeSup = buildBottomTabs(cafe, 'supervisor');
    expect(cafeSup.find((t) => t.to === '/qsr-pos').label).toBe('Fast POS');   // inherited cafeLabel
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/layouts/__tests__/buildBottomTabs.test.js`
Expected: FAIL — `buildBottomTabs is not a function` (export missing).

- [ ] **Step 3: Add the helper**

Add to `client/src/layouts/OwnerLayout.jsx` immediately after the `buildSidebarGroups` function (after line 140):

```js
/**
 * Per-role mobile bottom-tab ordering. Each entry is a route, or an array of
 * fallback candidates (first one PRESENT in the gated sidebar wins — used for the
 * segment-dependent "Fast POS" tab: /qsr-pos on cafe/qsr, else /take-order).
 * Routes are resolved against buildSidebarGroups() output, so plan/role/segment
 * gating and segment labels are inherited — this list only decides ORDER, never
 * visibility. Roles absent here (kitchen, captain) get no bottom bar by design.
 */
const MOBILE_PRIMARY = {
  owner:      ['/dashboard', '/orders', ['/qsr-pos', '/take-order'], '/cash-register'],
  manager:    ['/dashboard', '/orders', ['/qsr-pos', '/take-order'], '/cash-register'],
  supervisor: [['/qsr-pos', '/take-order'], '/orders', '/kitchen', '/table-map'],
  cashier:    ['/tables', '/orders', '/cash-register', '/expenses'],
  accountant: ['/reports', '/expenses'],
};

/** Short labels for tabs whose sidebar label is too long for a bottom-bar cell. */
const MOBILE_TAB_LABEL = {
  '/dashboard': 'Home',
  '/cash-register': 'Cash',
  '/expenses': 'Expenses',
};

/**
 * Resolve up to 4 role-primary bottom-tab destinations from the gated sidebar.
 * Returns [] for kitchen/captain/unknown roles (no bottom bar). Consumed by AppLayout.
 */
export function buildBottomTabs(restaurant, role) {
  const primary = MOBILE_PRIMARY[role];
  if (!primary) return [];
  const groups = buildSidebarGroups(restaurant, role);
  const byRoute = new Map();
  for (const g of groups) for (const l of g.links) byRoute.set(l.to, l);
  const tabs = [];
  for (const entry of primary) {
    const candidates = Array.isArray(entry) ? entry : [entry];
    const found = candidates.map((r) => byRoute.get(r)).find(Boolean);
    if (found) tabs.push({ to: found.to, label: MOBILE_TAB_LABEL[found.to] || found.label });
    if (tabs.length === 4) break;
  }
  return tabs;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && nvm use 22 && npx vitest run src/layouts/__tests__/buildBottomTabs.test.js`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/layouts/OwnerLayout.jsx client/src/layouts/__tests__/buildBottomTabs.test.js
git commit -m "feat(mobile): buildBottomTabs helper derived from gated sidebar"
```

---

## Task 2: `MobileSheet` bottom-sheet primitive

**Files:**
- Create: `client/src/components/mobile/MobileSheet.jsx`
- Test: `client/src/components/mobile/__tests__/MobileSheet.test.jsx`

**Interfaces:**
- Produces: `export default function MobileSheet({ open, onClose, title, children, ariaLabel })` — renders nothing when `!open`; a fixed backdrop + bottom panel when `open`. Closes on backdrop click and Escape. Consumed by Task 4 (MoreSheet) and future DataView row-actions.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/mobile/__tests__/MobileSheet.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MobileSheet from '../MobileSheet.jsx';

describe('MobileSheet', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<MobileSheet open={false} onClose={() => {}}>hi</MobileSheet>);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders children when open', () => {
    render(<MobileSheet open onClose={() => {}}><p>sheet body</p></MobileSheet>);
    expect(screen.getByText('sheet body')).toBeInTheDocument();
  });

  it('calls onClose on backdrop click', () => {
    const onClose = vi.fn();
    render(<MobileSheet open onClose={onClose} ariaLabel="Nav">x</MobileSheet>);
    fireEvent.click(screen.getByTestId('mobile-sheet-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onClose on Escape', () => {
    const onClose = vi.fn();
    render(<MobileSheet open onClose={onClose}>x</MobileSheet>);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/components/mobile/__tests__/MobileSheet.test.jsx`
Expected: FAIL — cannot resolve `../MobileSheet.jsx`.

- [ ] **Step 3: Write the component**

```jsx
// client/src/components/mobile/MobileSheet.jsx
import { useEffect } from 'react';

/**
 * Mobile bottom-sheet primitive. Backdrop + slide-up panel, safe-area aware.
 * Closes on backdrop tap or Escape. Renders null when closed. md:hidden — this is
 * a mobile-only surface; desktop uses its own popovers/modals.
 */
export default function MobileSheet({ open, onClose, title, children, ariaLabel }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] md:hidden" role="dialog" aria-modal="true" aria-label={ariaLabel || title}>
      <div
        data-testid="mobile-sheet-backdrop"
        className="absolute inset-0 bg-black/50"
        onClick={onClose}
        aria-hidden
      />
      <div
        className="absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-2xl bg-white shadow-dropdown"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="sticky top-0 flex items-center justify-between border-b border-gray-100 bg-white px-4 py-3">
          <span className="text-base font-semibold text-gray-900">{title || ''}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-11 w-11 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div>{children}</div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && nvm use 22 && npx vitest run src/components/mobile/__tests__/MobileSheet.test.jsx`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/mobile/MobileSheet.jsx client/src/components/mobile/__tests__/MobileSheet.test.jsx
git commit -m "feat(mobile): MobileSheet bottom-sheet primitive"
```

---

## Task 3: `MobileBottomNav` fixed tab bar

**Files:**
- Create: `client/src/components/mobile/MobileBottomNav.jsx`
- Test: `client/src/components/mobile/__tests__/MobileBottomNav.test.jsx`

**Interfaces:**
- Consumes: `tabs` from `buildBottomTabs` (Task 1); `ICON_MAP` from `AppLayout.jsx` (exported, `AppLayout.jsx:49`).
- Produces: `export default function MobileBottomNav({ tabs, onMore })` — renders null when `tabs` is empty; otherwise a fixed bottom bar of tab links + a "More" button. Consumed by Task 6.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/mobile/__tests__/MobileBottomNav.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MobileBottomNav from '../MobileBottomNav.jsx';

const tabs = [
  { to: '/dashboard', label: 'Home' },
  { to: '/orders', label: 'Orders' },
  { to: '/take-order', label: 'Take order' },
  { to: '/cash-register', label: 'Cash' },
];

const renderNav = (props) =>
  render(<MemoryRouter initialEntries={['/orders']}><MobileBottomNav {...props} /></MemoryRouter>);

describe('MobileBottomNav', () => {
  it('renders null when there are no tabs (kitchen/captain)', () => {
    const { container } = renderNav({ tabs: [], onMore: () => {} });
    expect(container).toBeEmptyDOMElement();
  });

  it('renders each tab label plus a More button', () => {
    renderNav({ tabs, onMore: () => {} });
    tabs.forEach((t) => expect(screen.getByText(t.label)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /more/i })).toBeInTheDocument();
  });

  it('fires onMore when More is tapped', () => {
    const onMore = vi.fn();
    renderNav({ tabs, onMore });
    fireEvent.click(screen.getByRole('button', { name: /more/i }));
    expect(onMore).toHaveBeenCalledTimes(1);
  });

  it('marks the active route (aria-current)', () => {
    renderNav({ tabs, onMore: () => {} });
    expect(screen.getByRole('link', { name: /orders/i })).toHaveAttribute('aria-current', 'page');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/components/mobile/__tests__/MobileBottomNav.test.jsx`
Expected: FAIL — cannot resolve `../MobileBottomNav.jsx`.

- [ ] **Step 3: Write the component**

```jsx
// client/src/components/mobile/MobileBottomNav.jsx
import { NavLink } from 'react-router-dom';
import { ICON_MAP } from '../ui/AppLayout.jsx';

function IconDots() {
  return (
    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

const cell = 'flex flex-1 flex-col items-center justify-center gap-0.5 min-h-[44px] px-1 py-1.5 text-[11px] font-medium';

/**
 * Fixed bottom tab bar (mobile only). Up to 4 role-primary tabs + More.
 * Renders nothing when tabs is empty (kitchen/captain single-screen roles).
 * Safe-area aware; page content must add matching bottom padding (AppLayout).
 */
export default function MobileBottomNav({ tabs, onMore }) {
  if (!tabs || tabs.length === 0) return null;
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-gray-200 bg-white shadow-[0_-1px_3px_rgba(0,0,0,0.06)] md:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      aria-label="Primary"
    >
      {tabs.map((t) => {
        const Icon = ICON_MAP[t.to];
        return (
          <NavLink
            key={t.to}
            to={t.to}
            className={({ isActive }) => `${cell} ${isActive ? 'text-primary-600' : 'text-gray-500'}`}
          >
            {Icon ? <Icon /> : null}
            <span className="truncate">{t.label}</span>
          </NavLink>
        );
      })}
      <button type="button" onClick={onMore} className={`${cell} text-gray-500`}>
        <IconDots />
        <span>More</span>
      </button>
    </nav>
  );
}
```

Note: `renderNavLink` in `AppLayout.jsx` already relies on `NavLink`'s `isActive`; reusing the same pattern keeps active styling consistent. `ICON_MAP` icons render at `h-5 w-5` by default (see their definitions in `AppLayout.jsx`).

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && nvm use 22 && npx vitest run src/components/mobile/__tests__/MobileBottomNav.test.jsx`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/mobile/MobileBottomNav.jsx client/src/components/mobile/__tests__/MobileBottomNav.test.jsx
git commit -m "feat(mobile): MobileBottomNav fixed tab bar"
```

---

## Task 4: `MoreSheet` wrapper

A thin wrapper so "More" opens the full grouped nav inside a `MobileSheet`, reusing AppLayout's existing `mobileSidebarContent` (accordions + footer + logout) as children — zero nav duplication.

**Files:**
- Create: `client/src/components/mobile/MoreSheet.jsx`
- Test: `client/src/components/mobile/__tests__/MoreSheet.test.jsx`

**Interfaces:**
- Consumes: `MobileSheet` (Task 2).
- Produces: `export default function MoreSheet({ open, onClose, children })`. Consumed by Task 6 (AppLayout passes its `mobileSidebarContent` as children).

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/mobile/__tests__/MoreSheet.test.jsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import MoreSheet from '../MoreSheet.jsx';

describe('MoreSheet', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<MoreSheet open={false} onClose={() => {}}><a href="/x">Link</a></MoreSheet>);
    expect(container).toBeEmptyDOMElement();
  });
  it('renders its nav children when open under a "Menu" title', () => {
    render(<MoreSheet open onClose={() => {}}><a href="/x">Reviews</a></MoreSheet>);
    expect(screen.getByText('Reviews')).toBeInTheDocument();
    expect(screen.getByText('Menu')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/components/mobile/__tests__/MoreSheet.test.jsx`
Expected: FAIL — cannot resolve `../MoreSheet.jsx`.

- [ ] **Step 3: Write the component**

```jsx
// client/src/components/mobile/MoreSheet.jsx
import MobileSheet from './MobileSheet.jsx';

/**
 * "More" tab target: the full grouped navigation in a bottom sheet.
 * Content is passed in (AppLayout's existing mobileSidebarContent) so there is
 * exactly one nav-rendering path.
 */
export default function MoreSheet({ open, onClose, children }) {
  return (
    <MobileSheet open={open} onClose={onClose} title="Menu" ariaLabel="All navigation">
      <div className="pb-2">{children}</div>
    </MobileSheet>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && nvm use 22 && npx vitest run src/components/mobile/__tests__/MoreSheet.test.jsx`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/mobile/MoreSheet.jsx client/src/components/mobile/__tests__/MoreSheet.test.jsx
git commit -m "feat(mobile): MoreSheet wrapper over MobileSheet"
```

---

## Task 5: `MobileAppBar` sticky top bar

**Files:**
- Create: `client/src/components/mobile/MobileAppBar.jsx`
- Test: `client/src/components/mobile/__tests__/MobileAppBar.test.jsx`

**Interfaces:**
- Consumes: `useLocation` (react-router); `sidebarGroups` (the same array AppLayout already holds) for title derivation.
- Produces: `export default function MobileAppBar({ brandName, sidebarGroups, actions })` — sticky bar showing brand + the current page's title (longest-prefix match of `location.pathname` against sidebar links) + an `actions` slot (bell/Ask). Consumed by Task 6.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/mobile/__tests__/MobileAppBar.test.jsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MobileAppBar from '../MobileAppBar.jsx';

const groups = [{ section: 'Live', links: [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/orders', label: 'Orders' },
  { to: '/menu', label: 'Menu' },
] }];

const renderBar = (path, props = {}) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <MobileAppBar brandName="9 Teas" sidebarGroups={groups} {...props} />
    </MemoryRouter>
  );

describe('MobileAppBar', () => {
  it('shows the matched page title for the active route', () => {
    renderBar('/orders');
    expect(screen.getByText('Orders')).toBeInTheDocument();
  });
  it('matches the longest prefix for nested routes', () => {
    renderBar('/menu/intelligence'); // not a sidebar link → falls back to nearest prefix /menu
    expect(screen.getByText('Menu')).toBeInTheDocument();
  });
  it('falls back to brand name when no route matches', () => {
    renderBar('/totally-unknown');
    expect(screen.getByText('9 Teas')).toBeInTheDocument();
  });
  it('renders the actions slot', () => {
    renderBar('/dashboard', { actions: <button>Bell</button> });
    expect(screen.getByRole('button', { name: 'Bell' })).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/components/mobile/__tests__/MobileAppBar.test.jsx`
Expected: FAIL — cannot resolve `../MobileAppBar.jsx`.

- [ ] **Step 3: Write the component**

```jsx
// client/src/components/mobile/MobileAppBar.jsx
import { useLocation } from 'react-router-dom';
import BrandLogo from '../ui/BrandLogo.jsx';

/** Longest-prefix match of the current path against sidebar links → page title. */
function deriveTitle(pathname, sidebarGroups) {
  let best = null;
  for (const g of sidebarGroups || []) {
    for (const l of g.links || []) {
      if (pathname === l.to || pathname.startsWith(l.to + '/')) {
        if (!best || l.to.length > best.to.length) best = l;
      }
    }
  }
  return best?.label || null;
}

/**
 * Mobile top app bar (md:hidden), sticky. Brand mark + derived page title +
 * an actions slot (notification bell / Ask entry). Navigation itself lives in
 * the bottom bar + More sheet — this bar has no menu trigger.
 */
export default function MobileAppBar({ brandName, sidebarGroups, actions }) {
  const { pathname } = useLocation();
  const title = deriveTitle(pathname, sidebarGroups);
  return (
    <div className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-gray-200 bg-white px-4 md:hidden">
      <BrandLogo size={24} className="shrink-0" />
      <span className="flex-1 truncate text-base font-semibold text-gray-900">{title || brandName}</span>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </div>
  );
}
```

Verify `BrandLogo` import path: it is imported in `AppLayout.jsx` as `BrandLogo` — confirm the exact path there and match it (adjust `../ui/BrandLogo.jsx` if AppLayout imports it from elsewhere).

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && nvm use 22 && npx vitest run src/components/mobile/__tests__/MobileAppBar.test.jsx`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/mobile/MobileAppBar.jsx client/src/components/mobile/__tests__/MobileAppBar.test.jsx
git commit -m "feat(mobile): MobileAppBar sticky top bar with derived title"
```

---

## Task 6: Wire the shell into `AppLayout` + `OwnerLayout`

Render the new chrome, remove the old mobile drawer + "Menu" button, fix mobile padding. Desktop path untouched.

**Files:**
- Modify: `client/src/components/ui/AppLayout.jsx`
- Modify: `client/src/layouts/OwnerLayout.jsx`
- Test: `client/src/components/ui/__tests__/AppLayout.mobileShell.test.jsx`

**Interfaces:**
- Consumes: `MobileAppBar`, `MobileBottomNav`, `MoreSheet` (Tasks 3–5); `buildBottomTabs` (Task 1).
- Produces: `AppLayout` new optional props `bottomTabs = []` and `mobileActions = null`. Backward-compatible (superadmin/other callers omit them → no bottom bar, app bar still shows).

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/ui/__tests__/AppLayout.mobileShell.test.jsx
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import AppLayout from '../AppLayout.jsx';

const groups = [{ section: 'Live', links: [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/orders', label: 'Orders' },
] }];
const tabs = [{ to: '/dashboard', label: 'Home' }, { to: '/orders', label: 'Orders' }];

function renderLayout(extra = {}) {
  return render(
    <MemoryRouter initialEntries={['/orders']}>
      <Routes>
        <Route element={<AppLayout sidebarGroups={groups} bottomTabs={tabs} {...extra} />}>
          <Route path="/orders" element={<div>orders page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe('AppLayout mobile shell', () => {
  it('renders the bottom nav tabs', () => {
    renderLayout();
    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /more/i })).toBeInTheDocument();
  });
  it('opens the More sheet listing full nav when More is tapped', () => {
    renderLayout();
    fireEvent.click(screen.getByRole('button', { name: /more/i }));
    expect(screen.getByText('Menu')).toBeInTheDocument(); // MoreSheet title
  });
  it('no longer renders the old in-content "Menu" trigger button', () => {
    renderLayout();
    // The old button had accessible name "Open menu"; it must be gone.
    expect(screen.queryByLabelText('Open menu')).not.toBeInTheDocument();
  });
  it('renders no bottom bar when bottomTabs is empty', () => {
    render(
      <MemoryRouter initialEntries={['/orders']}>
        <Routes>
          <Route element={<AppLayout sidebarGroups={groups} bottomTabs={[]} />}>
            <Route path="/orders" element={<div>orders</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    expect(screen.queryByRole('button', { name: /more/i })).not.toBeInTheDocument();
  });
});
```

Note: `AppLayout` renders `<Outlet />`, so the test mounts it as a layout route.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/components/ui/__tests__/AppLayout.mobileShell.test.jsx`
Expected: FAIL — bottom nav not rendered / old "Open menu" button still present.

- [ ] **Step 3: Edit `AppLayout.jsx`**

3a. Add imports near the top (with the other imports):

```jsx
import { useNavigate, useLocation, Outlet } from 'react-router-dom';
import MobileAppBar from '../mobile/MobileAppBar.jsx';
import MobileBottomNav from '../mobile/MobileBottomNav.jsx';
import MoreSheet from '../mobile/MoreSheet.jsx';
```

(Adjust the existing `react-router-dom` import line to include `useLocation` — `useNavigate`/`Outlet` are already imported; keep them.)

3b. Add the two new props to the signature (line 226):

```jsx
export default function AppLayout({ sidebarGroups, sidebarLinks, brandName = 'RestroBomb', userEmail, planLabel, agentStatusPill, headerRight, ticker, topBar, groupBar, bottomTabs = [], mobileActions = null }) {
```

3c. Rename the mobile-drawer state to a "More" sheet. Replace `const [sidebarOpen, setSidebarOpen] = useState(false);` (line 229) with:

```jsx
const [moreOpen, setMoreOpen] = useState(false);
```

Update `onClose` (line 260) to `const onClose = () => setMoreOpen(false);` — it is passed to `renderNavLink` so tapping a nav link inside the More sheet closes it.

3d. Remove the old mobile overlay (lines 507-513) and the old mobile drawer `aside` (lines 516-522). Replace that whole block with the More sheet driven by the existing `mobileSidebarContent`:

```jsx
      {/* Mobile navigation now lives in the bottom bar + this "More" sheet. */}
      <MoreSheet open={moreOpen} onClose={() => setMoreOpen(false)}>
        {mobileSidebarContent}
      </MoreSheet>
```

3e. In `<main>` (line 525), replace the in-content Menu button block (lines 533-543) with the sticky `MobileAppBar`, and adjust padding. The `MobileAppBar` must render OUTSIDE the `p-6` content padding so it spans full width — put it directly inside `<main>`, before `groupBar`:

```jsx
      <main className={`flex-1 overflow-auto transition-[padding] duration-200 ease-in-out motion-reduce:transition-none ${sidebarCollapsed ? 'md:pl-16' : 'md:pl-64'}`}>
        <MobileAppBar brandName={brandName} sidebarGroups={sidebarGroups} actions={mobileActions} />
        {groupBar}
        {topBar}
        {ticker}
        <div className="px-4 py-4 pb-24 md:p-8 md:pb-8">
          {/* (old "Menu" button removed — navigation is the bottom bar + More sheet) */}
          <Suspense fallback={<div className="flex items-center justify-center py-20"><div className="h-8 w-8 animate-spin rounded-full border-b-2 border-orange-500" /></div>}>
            <Outlet />
          </Suspense>
        </div>
      </main>
```

Changes vs. today: `p-6 md:p-8` → `px-4 py-4 pb-24 md:p-8 md:pb-8` (mobile gutter `px-4`, mobile bottom padding `pb-24` clears the fixed bar; desktop keeps `p-8`). The mobile "Menu" `<button>` is deleted.

3f. After `</main>` and before the closing `</div>` (line 551), render the bottom bar so it is fixed to the viewport:

```jsx
      </main>
      <MobileBottomNav tabs={bottomTabs} onMore={() => setMoreOpen(true)} />
      </div>
```

- [ ] **Step 4: Edit `OwnerLayout.jsx` to pass the new props**

4a. Import the helper is unnecessary (same module). Compute tabs after `sidebarGroups` (line 172):

```jsx
  const bottomTabs = buildBottomTabs(restaurant, role);
```

4b. Build the mobile actions node (bell + optional Ask trigger). After `bellEl` is defined (~line 248), add:

```jsx
  const mobileActions = (
    <>
      {askBarShown && (
        <button
          type="button"
          onClick={() => setAskOpen(true)}
          aria-label="Ask your restaurant"
          className="flex h-11 w-11 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100"
        >
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M8 10h.01M12 10h.01M16 10h.01M21 12a9 9 0 11-3.5-7.1L21 3v9z" />
          </svg>
        </button>
      )}
      {bellEl}
    </>
  );
```

4c. Wrap the desktop Ask bar so mobile doesn't get the big spotlight (the app-bar Ask button replaces it on mobile). Change the `topBar` prop (line 300) to wrap in `hidden md:block`:

```jsx
            topBar={askBarShown ? <div className="hidden md:block"><AskSpotlight onAsk={handleAskFromSpotlight} rightSlot={bellEl} /></div> : null}
```

4d. Pass the new props to `<AppLayout>` (line 292-309), adding:

```jsx
            bottomTabs={bottomTabs}
            mobileActions={mobileActions}
```

- [ ] **Step 5: Run tests (shell + regression)**

```bash
cd client && nvm use 22 && npx vitest run \
  src/components/ui/__tests__/AppLayout.mobileShell.test.jsx \
  src/layouts/__tests__/OwnerLayout.roleLanding.test.jsx \
  src/layouts/__tests__/navNoSpotMap.test.jsx \
  src/layouts/__tests__/ownerLayout.serviceModel.test.jsx \
  src/components/ui/__tests__/sidebarIcons.test.jsx
```
Expected: all PASS (new shell test green; existing layout/nav tests unaffected — desktop path unchanged).

- [ ] **Step 6: Manual smoke (dev servers already run per session)**

Load `http://localhost:5173` in a mobile viewport (DevTools device toolbar). Verify: app bar shows page title; bottom bar shows 4 tabs + More; More opens the full grouped nav; desktop (≥768px) shows the original sidebar with no bottom bar and no app bar.

- [ ] **Step 7: Commit**

```bash
git add client/src/components/ui/AppLayout.jsx client/src/layouts/OwnerLayout.jsx client/src/components/ui/__tests__/AppLayout.mobileShell.test.jsx
git commit -m "feat(mobile): wire app bar + bottom nav + More sheet into AppLayout"
```

---

## Task 7: `DataView` responsive table/cards component

The single primitive Phase 1 pages adopt to kill horizontal-scroll tables. Built + tested here; adopted later.

**Files:**
- Create: `client/src/components/ui/DataView.jsx`
- Test: `client/src/components/ui/__tests__/DataView.test.jsx`

**Interfaces:**
- Consumes: `MobileSheet` (Task 2) for `rowActions`.
- Produces: `export default function DataView({ rows, columns, getRowKey, onRowClick, rowActions, emptyState })`.
  - `columns`: `Array<{ key, header, cell?(row), priority?: 'primary'|'secondary'|'meta', mobileHidden?: bool, align?: 'left'|'right' }>` (default priority `secondary`).
  - `rowActions?(row): Array<{ label, onSelect(row), destructive?: bool }>` → overflow menu (bottom sheet on mobile).
  - `getRowKey?(row, i)` defaults to `row.id ?? row._id ?? i`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/ui/__tests__/DataView.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import DataView from '../DataView.jsx';

const rows = [
  { id: 'a', name: 'Masala Chai', qty: 12, note: 'hot' },
  { id: 'b', name: 'Cold Coffee', qty: 4, note: 'iced' },
];
const columns = [
  { key: 'name', header: 'Item', priority: 'primary', cell: (r) => r.name },
  { key: 'qty', header: 'Qty', priority: 'secondary', cell: (r) => r.qty, align: 'right' },
  { key: 'note', header: 'Note', priority: 'meta', mobileHidden: true, cell: (r) => r.note },
];

describe('DataView', () => {
  it('renders a table (desktop markup) with headers and every row', () => {
    render(<DataView rows={rows} columns={columns} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('Item')).toBeInTheDocument();
    expect(screen.getByText('Masala Chai')).toBeInTheDocument();
    expect(screen.getByText('Cold Coffee')).toBeInTheDocument();
  });

  it('also renders a mobile card list (one card per row, primary as title)', () => {
    render(<DataView rows={rows} columns={columns} />);
    const cards = screen.getByTestId('dataview-cards');
    expect(within(cards).getByText('Masala Chai')).toBeInTheDocument();
    // meta+mobileHidden column value is not shown in the card body
    expect(within(cards).queryByText('hot')).not.toBeInTheDocument();
  });

  it('fires onRowClick from a card tap', () => {
    const onRowClick = vi.fn();
    render(<DataView rows={rows} columns={columns} onRowClick={onRowClick} />);
    const cards = screen.getByTestId('dataview-cards');
    fireEvent.click(within(cards).getByText('Masala Chai').closest('[data-testid="dataview-card"]'));
    expect(onRowClick).toHaveBeenCalledWith(rows[0]);
  });

  it('opens a row-actions sheet on mobile', () => {
    const onSelect = vi.fn();
    render(<DataView rows={rows} columns={columns} rowActions={() => [{ label: 'Delete', onSelect, destructive: true }]} />);
    const cards = screen.getByTestId('dataview-cards');
    fireEvent.click(within(cards).getAllByRole('button', { name: /actions/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onSelect).toHaveBeenCalledWith(rows[0]);
  });

  it('shows emptyState when there are no rows', () => {
    render(<DataView rows={[]} columns={columns} emptyState={<div>Nothing here</div>} />);
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/components/ui/__tests__/DataView.test.jsx`
Expected: FAIL — cannot resolve `../DataView.jsx`.

- [ ] **Step 3: Write the component**

```jsx
// client/src/components/ui/DataView.jsx
import { useState } from 'react';
import MobileSheet from '../mobile/MobileSheet.jsx';

const keyOf = (row, i, getRowKey) => (getRowKey ? getRowKey(row, i) : row.id ?? row._id ?? i);
const renderCell = (col, row) => (col.cell ? col.cell(row) : row[col.key]);

function IconOverflow() {
  return (
    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6h.01M12 12h.01M12 18h.01" />
    </svg>
  );
}

/**
 * Responsive data surface: a normal <table> at md+ (unchanged desktop look) and a
 * stacked card list below md. Columns carry a `priority` (primary=title line,
 * secondary=label/value rows, meta=small/muted) and optional `mobileHidden`.
 * `rowActions(row)` collapses into a bottom-sheet menu on mobile.
 */
export default function DataView({ rows, columns, getRowKey, onRowClick, rowActions, emptyState }) {
  const [actionRow, setActionRow] = useState(null);

  if (!rows || rows.length === 0) return emptyState || null;

  const primary = columns.filter((c) => c.priority === 'primary');
  const cardCols = columns.filter((c) => c.priority !== 'primary' && !c.mobileHidden);
  const actionsFor = (row) => (rowActions ? rowActions(row) : null);

  return (
    <div>
      {/* Desktop: table (md and up) */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-gray-500">
              {columns.map((c) => (
                <th key={c.key} className={`px-3 py-2 font-medium ${c.align === 'right' ? 'text-right' : ''}`}>{c.header}</th>
              ))}
              {rowActions && <th className="px-3 py-2" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr
                key={keyOf(row, i, getRowKey)}
                className={`border-b border-gray-100 ${onRowClick ? 'cursor-pointer hover:bg-gray-50' : ''}`}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} className={`px-3 py-2 ${c.align === 'right' ? 'text-right' : ''}`}>{renderCell(c, row)}</td>
                ))}
                {rowActions && (
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      aria-label="Actions"
                      onClick={(e) => { e.stopPropagation(); setActionRow(row); }}
                      className="inline-flex h-8 w-8 items-center justify-center rounded text-gray-500 hover:bg-gray-100"
                    >
                      <IconOverflow />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile: cards (below md) */}
      <div data-testid="dataview-cards" className="space-y-2 md:hidden">
        {rows.map((row, i) => (
          <div
            key={keyOf(row, i, getRowKey)}
            data-testid="dataview-card"
            className={`rounded-xl border border-gray-200 bg-white p-3 ${onRowClick ? 'min-h-[44px] active:bg-gray-50' : ''}`}
            onClick={onRowClick ? () => onRowClick(row) : undefined}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-gray-900">
                  {primary.map((c) => renderCell(c, row))}
                </div>
                <div className="mt-1 space-y-0.5">
                  {cardCols.map((c) => (
                    <div key={c.key} className={`flex justify-between gap-3 ${c.priority === 'meta' ? 'text-xs text-gray-400' : 'text-sm text-gray-600'}`}>
                      <span className="text-gray-400">{c.header}</span>
                      <span className="text-right">{renderCell(c, row)}</span>
                    </div>
                  ))}
                </div>
              </div>
              {rowActions && (
                <button
                  type="button"
                  aria-label="Actions"
                  onClick={(e) => { e.stopPropagation(); setActionRow(row); }}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100"
                >
                  <IconOverflow />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Shared row-actions sheet */}
      <MobileSheet open={!!actionRow} onClose={() => setActionRow(null)} title="Actions">
        <div className="p-2">
          {actionRow && (actionsFor(actionRow) || []).map((a, ai) => (
            <button
              key={ai}
              type="button"
              onClick={() => { a.onSelect(actionRow); setActionRow(null); }}
              className={`flex min-h-[44px] w-full items-center px-4 text-left text-sm ${a.destructive ? 'text-red-600' : 'text-gray-800'}`}
            >
              {a.label}
            </button>
          ))}
        </div>
      </MobileSheet>
    </div>
  );
}
```

Note: both the desktop table and mobile cards render simultaneously in the DOM (gated by `hidden md:block` / `md:hidden`), which is why the test — running in jsdom with no viewport — sees both. This is intentional and matches how the rest of the app toggles desktop/mobile.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && nvm use 22 && npx vitest run src/components/ui/__tests__/DataView.test.jsx`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/ui/DataView.jsx client/src/components/ui/__tests__/DataView.test.jsx
git commit -m "feat(mobile): DataView responsive table/cards primitive"
```

---

## Task 8: Density/touch tokens + guard test

Shared className constants so adopters apply the density floor consistently, plus a guard asserting the new shell files hold the ≥12px / ≥44px floor.

**Files:**
- Create: `client/src/styles/mobile.js`
- Test: `client/src/styles/__tests__/mobileDensity.test.js`

**Interfaces:**
- Produces: `export const TOUCH_TARGET = 'min-h-[44px]';`, `export const TAP_ICON = 'flex h-11 w-11 items-center justify-center';`, `export const TEXT_FLOOR = 'text-xs';` (12px). Consumed by Phase 1 adopters.

- [ ] **Step 1: Write the failing test**

```js
// client/src/styles/__tests__/mobileDensity.test.js
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import * as tokens from '../mobile.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(resolve(here, rel), 'utf8');

describe('mobile density tokens', () => {
  it('exposes the touch + text-floor tokens', () => {
    expect(tokens.TOUCH_TARGET).toContain('44px');
    expect(tokens.TAP_ICON).toContain('h-11');
    expect(tokens.TEXT_FLOOR).toBe('text-xs');
  });
});

describe('new mobile shell keeps the text floor (no sub-12px interactive text)', () => {
  const shellFiles = [
    '../../components/mobile/MobileBottomNav.jsx',
    '../../components/mobile/MobileAppBar.jsx',
    '../../components/mobile/MobileSheet.jsx',
  ];
  it('uses no text-[9px]/[10px] classes', () => {
    for (const f of shellFiles) {
      const src = read(f);
      expect(src, `${f} must not use sub-11px text`).not.toMatch(/text-\[(9|10)px\]/);
    }
  });
});
```

Note: `text-[11px]` is permitted on the bottom-nav tab caption (a label under an icon, not primary data) — the guard forbids only `9px`/`10px`. Keep it that way.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/styles/__tests__/mobileDensity.test.js`
Expected: FAIL — cannot resolve `../mobile.js`.

- [ ] **Step 3: Write the tokens**

```js
// client/src/styles/mobile.js
/**
 * Shared mobile density/touch tokens. Adopters use these instead of ad-hoc values
 * so the ≥44px touch target and ≥12px text floor are applied consistently.
 */
export const TOUCH_TARGET = 'min-h-[44px]';
export const TAP_ICON = 'flex h-11 w-11 items-center justify-center';
export const TEXT_FLOOR = 'text-xs'; // 12px — the floor for interactive / primary-data text
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && nvm use 22 && npx vitest run src/styles/__tests__/mobileDensity.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/styles/mobile.js client/src/styles/__tests__/mobileDensity.test.js
git commit -m "feat(mobile): density/touch tokens + shell text-floor guard"
```

---

## Final verification

- [ ] **Run the full client suite** to confirm no regression:

```bash
cd client && nvm use 22 && npx vitest run
```
Expected: all green, including the new shell/DataView/token tests and the existing layout/nav/page tests.

- [ ] **Manual mobile smoke** across roles on the running dev server (owner, supervisor, cashier): correct primary tabs, More sheet reaches every destination, kitchen/captain get no bottom bar, desktop layout unchanged at ≥768px.

- [ ] **Completion:** Announce and use superpowers:finishing-a-development-branch (verify suite → present merge/PR/keep options → execute → clean up). Base branch: `main`.

---

## Follow-up plans (not in this plan)

- **Plan 2 — Phase 1 blockers:** adopt `DataView` in Orders (card default), Master Register, Inventory (tab strip → segmented control + tables), Staff (remove `overflow-hidden` + touch), Expense Ledger; Analytics KPI mobile grid (`grid-cols-2` base).
- **Plan 3 — Phase 2 operational polish:** SpotGrid (`grid-cols-2` + ≥44px delete), QSR table picker targets, OrderScreen/Orders micro-typography sweep, hover→tap conversions, bottom-bar vs. Fast-POS-cart z-index/hide resolution.
- **Plan 4 — Phase 3 consistency sweep:** remaining pages, centered modals → sheets on mobile, final touch-target audit, ReportsLayout mobile nav.
```
