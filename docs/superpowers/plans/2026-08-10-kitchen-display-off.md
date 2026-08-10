# Kitchen Display Off Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an outlet that works from printed tickets turn the kitchen display off, so the board stops appearing in the nav, in `/pos`, and at `/kitchen`.

**Architecture:** One client helper reads a setting that **already exists and is already saved** — `settings.kitchen.mode` (`'kds' | 'kot_only'`). Four surfaces call that helper. No schema change, no migration, no new API.

**Tech Stack:** React 18, Vite, Vitest + @testing-library/react 16, Tailwind.

Spec: `docs/superpowers/specs/2026-08-10-kitchen-display-off-design.md`

## Global Constraints

- **Default to enabled.** Only the exact string `'kot_only'` turns the display off. A missing `settings`, a not-yet-loaded restaurant, or an unknown value must all render the board — the failure mode of getting this backwards is a blank kitchen screen mid-service.
- **KOT printing is untouched.** `settings.kot.enabled` is a separate setting; these outlets depend on printed tickets.
- **Order flow is untouched.** Orders are still created, still carry `tokenNumber`, still move `received → preparing → ready`.
- **No server change.** `settings.kitchen.mode` is already on the model (`server/src/models/Restaurant.js:182`) and already validated and merged by the settings PATCH (`server/src/controllers/restaurant.controller.js:257-271`). Do not touch the server.
- Icons are inline SVG, never emoji.
- Client tests: `cd client && npx vitest run <path>`.
- **Do not run the bare client suite.** `src/pages/owner/connect/__tests__/ConnectFirstPulsePage.test.jsx` hangs forever. Run specific paths. Baseline failures on this branch: ~48 under `src/pages/owner/spotmap/`, ~26 elsewhere.

## File Structure

| File | Responsibility |
|---|---|
| `client/src/utils/kitchenDisplay.js` | `kitchenDisplayEnabled(restaurant)` — the only place the rule lives |
| `client/src/layouts/OwnerLayout.jsx` | drop the nav link when off (one filter; mobile tabs inherit it) |
| `client/src/pages/owner/spotmap/FullScreenPos.jsx` | drop the Pickup board tab, beating the Flash-mode force-on |
| `client/src/App.jsx` + `client/src/pages/kitchen/KitchenDisplayOff.jsx` | `/kitchen` renders an explanatory panel instead of the board |
| `client/src/pages/owner/settings/sections/KitchenAbsorbedSection.jsx` | the control that writes the setting |

---

### Task 1: The helper

**Files:**
- Create: `client/src/utils/kitchenDisplay.js`
- Test: `client/src/utils/__tests__/kitchenDisplay.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `kitchenDisplayEnabled(restaurant): boolean`.

- [ ] **Step 1: Write the failing test**

```js
// client/src/utils/__tests__/kitchenDisplay.test.js
import { describe, it, expect } from 'vitest';
import { kitchenDisplayEnabled } from '../kitchenDisplay.js';

describe('kitchenDisplayEnabled', () => {
  it('is on for an outlet that uses a screen', () => {
    expect(kitchenDisplayEnabled({ settings: { kitchen: { mode: 'kds' } } })).toBe(true);
  });

  it('is off only for the explicit printed-tickets mode', () => {
    expect(kitchenDisplayEnabled({ settings: { kitchen: { mode: 'kot_only' } } })).toBe(false);
  });

  it('defaults to ON when the setting has never been touched', () => {
    // Every existing outlet is in this state. Defaulting to off here would blank
    // every kitchen screen in the estate on deploy.
    expect(kitchenDisplayEnabled({ settings: { kitchen: {} } })).toBe(true);
    expect(kitchenDisplayEnabled({ settings: {} })).toBe(true);
    expect(kitchenDisplayEnabled({})).toBe(true);
  });

  it('defaults to ON while the restaurant is still loading', () => {
    expect(kitchenDisplayEnabled(null)).toBe(true);
    expect(kitchenDisplayEnabled(undefined)).toBe(true);
  });

  it('defaults to ON for a value it does not recognise', () => {
    expect(kitchenDisplayEnabled({ settings: { kitchen: { mode: 'something_new' } } })).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/utils/__tests__/kitchenDisplay.test.js`
Expected: FAIL — "Failed to resolve import ../kitchenDisplay.js"

- [ ] **Step 3: Write minimal implementation**

```js
// client/src/utils/kitchenDisplay.js
/**
 * Does this outlet use a kitchen screen?
 *
 * Some outlets work from printed tickets only — for them the pickup board is dead
 * weight: a tab counter staff wander into and a sidebar item reading "Pickup Board"
 * for a cafe that has no pickup board.
 *
 * Reads `settings.kitchen.mode`, which has been on the model and saved by the
 * settings PATCH all along without anything reading it.
 *
 * Only the explicit 'kot_only' turns the display off. A missing setting, an
 * unloaded restaurant, or a value we do not recognise all mean ON — every outlet
 * that exists today is in that state, and defaulting the other way would blank
 * every kitchen screen in the estate the moment this deploys.
 */
export function kitchenDisplayEnabled(restaurant) {
  return restaurant?.settings?.kitchen?.mode !== 'kot_only';
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/utils/__tests__/kitchenDisplay.test.js`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add client/src/utils/kitchenDisplay.js client/src/utils/__tests__/kitchenDisplay.test.js
git commit -m "feat(kitchen): read the kitchen-display setting that was never wired"
```

---

### Task 2: Drop the nav link

**Files:**
- Modify: `client/src/layouts/OwnerLayout.jsx` (the filter chain in `buildSidebarGroups`, around line 162-172)
- Test: `client/src/layouts/__tests__/kitchenNavHidden.test.js`

**Interfaces:**
- Consumes: `kitchenDisplayEnabled` from Task 1.
- Produces: nothing.

`buildSidebarGroups(restaurant, role, permissions)` is already exported, so the test calls it directly — no rendering needed.

**One filter covers two surfaces.** The mobile tab bar is built from the already-filtered sidebar (`MOBILE_PRIMARY` is resolved against `buildSidebarGroups`'s output at line ~258), so the supervisor's `/kitchen` mobile tab disappears for free. Do not write a second filter for it.

- [ ] **Step 1: Write the failing test**

```js
// client/src/layouts/__tests__/kitchenNavHidden.test.js
import { describe, it, expect } from 'vitest';
import { buildSidebarGroups } from '../OwnerLayout.jsx';

const base = { segment: 'cafe', plan: { tier: 'growth', isActive: true } };
const allPermissions = null; // no per-member ticks

function kitchenLink(restaurant, role = 'owner') {
  return buildSidebarGroups(restaurant, role, allPermissions)
    .flatMap((g) => g.links)
    .find((l) => l.to === '/kitchen');
}

describe('kitchen nav link', () => {
  it('is present for an outlet that uses a screen', () => {
    expect(kitchenLink({ ...base, settings: { kitchen: { mode: 'kds' } } })).toBeTruthy();
  });

  it('is present when the setting has never been touched', () => {
    expect(kitchenLink({ ...base })).toBeTruthy();
  });

  it('is gone for a printed-tickets outlet', () => {
    expect(kitchenLink({ ...base, settings: { kitchen: { mode: 'kot_only' } } })).toBeUndefined();
  });

  it('is gone for the supervisor too, whose mobile tabs are built from this list', () => {
    expect(kitchenLink({ ...base, settings: { kitchen: { mode: 'kot_only' } } }, 'supervisor'))
      .toBeUndefined();
  });

  it('leaves every other link alone', () => {
    const on = buildSidebarGroups({ ...base }, 'owner', allPermissions).flatMap((g) => g.links).map((l) => l.to);
    const off = buildSidebarGroups({ ...base, settings: { kitchen: { mode: 'kot_only' } } }, 'owner', allPermissions)
      .flatMap((g) => g.links).map((l) => l.to);
    expect(off).toEqual(on.filter((to) => to !== '/kitchen'));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/layouts/__tests__/kitchenNavHidden.test.js`
Expected: FAIL — the link is still present for `kot_only`.

- [ ] **Step 3: Add the import**

At the top of `client/src/layouts/OwnerLayout.jsx`, beside the other util imports:

```jsx
import { kitchenDisplayEnabled } from '../utils/kitchenDisplay.js';
```

- [ ] **Step 4: Add one filter to the chain**

In `buildSidebarGroups`, in the `.filter(...)` chain that already handles `hideForCafe` / `hideForQsr` (around line 168-172), add:

```jsx
      // An outlet on printed tickets has no board to link to.
      .filter((l) => l.to !== '/kitchen' || kitchenDisplayEnabled(restaurant))
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd client && npx vitest run src/layouts/__tests__/kitchenNavHidden.test.js`
Expected: PASS (5 tests)

- [ ] **Step 6: Check the neighbours still pass**

Run: `cd client && npx vitest run src/layouts`
Expected: no new failures versus before the task.

- [ ] **Step 7: Commit**

```bash
git add client/src/layouts
git commit -m "feat(kitchen): hide the board's nav link when the outlet runs on tickets"
```

---

### Task 3: The board's own two surfaces

**Files:**
- Modify: `client/src/pages/owner/spotmap/FullScreenPos.jsx:103`
- Create: `client/src/pages/kitchen/KitchenDisplayOff.jsx`
- Modify: `client/src/App.jsx:226`
- Test: `client/src/pages/kitchen/__tests__/kitchenDisplayOff.test.jsx`

**Interfaces:**
- Consumes: `kitchenDisplayEnabled` from Task 1.
- Produces: default export `KitchenDisplayOff` (no props).

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/kitchen/__tests__/kitchenDisplayOff.test.jsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import KitchenDisplayOff from '../KitchenDisplayOff.jsx';

describe('KitchenDisplayOff', () => {
  it('says why the screen is empty rather than redirecting somewhere else', () => {
    // /kitchen is bookmarked on counter tablets and bound to the `k` shortcut. A
    // silent bounce reads as a bug; this panel reads as a setting.
    render(<MemoryRouter><KitchenDisplayOff /></MemoryRouter>);
    expect(screen.getByText(/kitchen display is off/i)).toBeInTheDocument();
  });

  it('points at the setting that turns it back on', () => {
    render(<MemoryRouter><KitchenDisplayOff /></MemoryRouter>);
    const link = screen.getByRole('link', { name: /settings/i });
    expect(link).toHaveAttribute('href', '/settings/kitchen');
  });

  it('uses an inline svg, never an emoji', () => {
    const { container } = render(<MemoryRouter><KitchenDisplayOff /></MemoryRouter>);
    expect(container.querySelector('svg')).not.toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/kitchenDisplayOff.test.jsx`
Expected: FAIL — "Failed to resolve import ../KitchenDisplayOff.jsx"

- [ ] **Step 3: Write the panel**

```jsx
// client/src/pages/kitchen/KitchenDisplayOff.jsx
// Shown at /kitchen for an outlet running on printed tickets.
//
// Deliberately a panel and not a redirect: /kitchen is bookmarked on counter
// tablets and bound to the `k` shortcut, and a screen that silently bounces
// elsewhere reads as a bug. This one reads as a setting.
import { Link } from 'react-router-dom';

export default function KitchenDisplayOff() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-20 text-center">
      <svg
        xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
        aria-hidden="true" className="text-gray-400"
      >
        <rect x="2" y="3" width="20" height="14" rx="2" />
        <path d="M8 21h8" /><path d="M12 17v4" />
        <path d="m3 4 18 14" />
      </svg>
      <h2 className="text-lg font-semibold text-gray-900">Kitchen display is off</h2>
      <p className="text-sm text-gray-500">
        This outlet is set to printed tickets only. Orders still print as usual — there is just no screen to work from.
      </p>
      <Link to="/settings/kitchen" className="text-sm font-medium text-primary-600 hover:underline">
        Change this in Settings
      </Link>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/kitchenDisplayOff.test.jsx`
Expected: PASS (3 tests)

- [ ] **Step 5: Route `/kitchen` through the check**

`client/src/App.jsx` already lazy-loads `KitchenDisplay` at line 34. Add beside it:

```jsx
const KitchenDisplayOff = lazy(() => import('./pages/kitchen/KitchenDisplayOff.jsx'));
```

Replace the route at line 226 with a wrapper. `/kitchen` sits under `OwnerLayout`, which renders `<RestaurantProvider>` at line 478, so `useRestaurant()` resolves here — the same way `KitchenDisplay` itself already reads it.

```jsx
          <Route path="kitchen" element={<KitchenRoute />} />
```

Define the wrapper above the component that owns these routes, beside the other lazy imports:

```jsx
function KitchenRoute() {
  const restaurant = useRestaurant();
  return kitchenDisplayEnabled(restaurant) ? <KitchenDisplay /> : <KitchenDisplayOff />;
}
```

Add both imports:

```jsx
import { useRestaurant } from './context/RestaurantContext.jsx';
import { kitchenDisplayEnabled } from './utils/kitchenDisplay.js';
```

- [ ] **Step 6: Drop the Pickup board tab**

`client/src/pages/owner/spotmap/FullScreenPos.jsx:103` currently reads:

```jsx
  const pickupBoardEnabled = Boolean(restaurant?.flags?.pickupBoard) || flashMode;
```

Change it to:

```jsx
  // The setting sits above both: an outlet on printed tickets has no board, even
  // in Flash mode, where it is otherwise forced on.
  const pickupBoardEnabled =
    kitchenDisplayEnabled(restaurant) && (Boolean(restaurant?.flags?.pickupBoard) || flashMode);
```

Add `import { kitchenDisplayEnabled } from '../../../utils/kitchenDisplay.js';` with the other imports.

The `activeView` line immediately below already falls a stale saved `'board'` preference back to `'pos'`, so a counter left on the board lands on the POS. No extra handling.

- [ ] **Step 7: Add the Flash-mode tab test**

Append to the existing `describe` in `client/src/pages/owner/spotmap/__tests__/FullScreenPosTabs.test.jsx`. That file feeds the restaurant through a mocked `/restaurants/me` by assigning `restaurantRef.current`, and renders with the `renderPos()` helper it already defines — use both rather than introducing a second pattern:

```jsx
  it('hides the pickup board tab for a printed-tickets outlet, even in Flash mode', async () => {
    // Flash mode force-enables the tab; the setting has to beat it.
    restaurantRef.current = {
      _id: 'r1', name: 'Nine Teas', plan: { isActive: true },
      flags: { pickupBoard: true },
      settings: { fastOrderMode: 'takeaway', kitchen: { mode: 'kot_only' } },
    };
    renderPos();
    await waitFor(() => expect(screen.getByTestId('spot-map')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Fast POS' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pickup board' })).toBeNull();
  });
```

Note the `beforeEach` in that file resets `restaurantRef.current`, so setting it inside the test is both necessary and safe.

- [ ] **Step 8: Run the tests**

Run: `cd client && npx vitest run src/pages/kitchen src/pages/owner/spotmap/__tests__/FullScreenPosTabs.test.jsx`
Expected: PASS, with the spotmap baseline failures unchanged.

- [ ] **Step 9: Commit**

```bash
git add client/src/App.jsx client/src/pages/kitchen client/src/pages/owner/spotmap
git commit -m "feat(kitchen): /kitchen explains itself and the POS tab goes when the display is off"
```

---

### Task 4: The setting

**Files:**
- Modify: `client/src/pages/owner/settings/sections/KitchenAbsorbedSection.jsx`
- Test: `client/src/pages/owner/settings/__tests__/kitchenModeToggle.test.jsx`

**Interfaces:**
- Consumes: nothing at runtime — it writes `settings.kitchen.mode`, which Task 1's helper reads.
- Produces: nothing.

The server already accepts `mode` and **merges** `settings.kitchen` onto what is stored (`restaurant.controller.js:271`), so sending it alongside the section's existing keys is safe, and omitting it elsewhere cannot wipe it.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/settings/__tests__/kitchenModeToggle.test.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const patch = vi.fn(() => Promise.resolve({ data: {} }));
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { patch: (...a) => patch(...a), get: () => Promise.resolve({ data: {} }) },
}));

import KitchenAbsorbedSection from '../sections/KitchenAbsorbedSection.jsx';

const restaurant = { settings: { kitchen: { mode: 'kds', railModeEnabled: false, autoFireBufferMinutes: 3, stations: [] } } };

beforeEach(() => patch.mockClear());

describe('kitchen display mode', () => {
  it('saves printed-tickets-only when the owner picks it', async () => {
    render(<KitchenAbsorbedSection restaurant={restaurant} refetch={vi.fn()} notify={vi.fn()} />);
    await userEvent.click(screen.getByLabelText(/printed tickets only/i));
    await userEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(patch.mock.calls[0][1].settings.kitchen.mode).toBe('kot_only');
  });

  it('saves the screen mode when the owner picks it back', async () => {
    render(<KitchenAbsorbedSection
      restaurant={{ settings: { kitchen: { mode: 'kot_only' } } }} refetch={vi.fn()} notify={vi.fn()} />);
    await userEvent.click(screen.getByLabelText(/kitchen display/i));
    await userEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(patch.mock.calls[0][1].settings.kitchen.mode).toBe('kds');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/settings/__tests__/kitchenModeToggle.test.jsx`
Expected: FAIL — no control matching `/printed tickets only/i`.

- [ ] **Step 3: Add the state**

In `KitchenAbsorbedSection`, beside the existing `useState` calls (around line 54-60):

```jsx
  const [kitchenMode, setKitchenMode] = useState('kds');
```

and in the `useEffect` that hydrates from `restaurant` (around line 65-74), inside the `if (k) {` block:

```jsx
      setKitchenMode(k.mode === 'kot_only' ? 'kot_only' : 'kds');
```

- [ ] **Step 4: Send it on save**

In `handleSave`'s `axios.patch` body, add `mode` to the `kitchen` object:

```jsx
          kitchen: {
            mode: kitchenMode,
            railModeEnabled: railEnabled,
            autoFireBufferMinutes: Number(autoFireBuffer) || 3,
            stations: stations.length > 0 ? stations : undefined,
          },
```

- [ ] **Step 5: Render the control**

Add near the top of the section's JSX, above the rail/station controls, worded in the owner's terms rather than the schema's:

```jsx
      <fieldset className="mb-6">
        <legend className="mb-2 text-sm font-semibold text-gray-800">How the kitchen works</legend>
        <label className="flex items-start gap-3 py-1.5 text-sm text-gray-700">
          <input
            type="radio" name="kitchenMode" value="kds"
            checked={kitchenMode === 'kds'}
            onChange={() => setKitchenMode('kds')}
            aria-label="Kitchen display"
            className="mt-0.5"
          />
          <span>
            <span className="font-medium">Kitchen display</span>
            <span className="block text-xs text-gray-500">The kitchen works from a screen.</span>
          </span>
        </label>
        <label className="flex items-start gap-3 py-1.5 text-sm text-gray-700">
          <input
            type="radio" name="kitchenMode" value="kot_only"
            checked={kitchenMode === 'kot_only'}
            onChange={() => setKitchenMode('kot_only')}
            aria-label="Printed tickets only"
            className="mt-0.5"
          />
          <span>
            <span className="font-medium">Printed tickets only</span>
            <span className="block text-xs text-gray-500">
              No kitchen screen. Tickets print exactly as they do now.
            </span>
          </span>
        </label>
      </fieldset>
```

- [ ] **Step 6: Run the tests**

Run: `cd client && npx vitest run src/pages/owner/settings`
Expected: PASS, no new failures.

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/owner/settings
git commit -m "feat(kitchen): let an owner switch the outlet to printed tickets only"
```

---

## Manual verification

On a store in the test DB, in Settings → Kitchen:

1. Pick **Printed tickets only**, save, reload. The Kitchen/Pickup Board item is gone from the sidebar and from the mobile tab bar.
2. Visit `/kitchen` directly. The panel explains why, and its link reaches Settings → Kitchen.
3. On a Flash POS store (`fastOrderMode: 'takeaway'`), the Pickup board tab is gone from `/pos` — this is the case the old code forced on.
4. Punch an order. It still prints its KOT.
5. Switch back to **Kitchen display**, save, reload. Everything returns exactly as before.
