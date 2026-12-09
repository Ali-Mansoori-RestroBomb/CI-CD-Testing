# Super Flash POS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a single-screen, full-menu punch mode ("Super Flash POS") for Flash POS counters — a third Settings → Fast POS radio that swaps `OrderScreen`'s category-tab browsing for a one-scroll grid with an always-visible cart, while reusing every other Flash POS component (`ItemPickerSheet`, `SettleSheet`) unchanged.

**Architecture:** Client-only. A new `settings.fastPos.punchScreen` field picks which punch screen `SpotMapPage` mounts inside its existing `fastOrderMode === 'takeaway'` branch. The new component (`SuperFlashHome.jsx`) reuses `OrderScreen.jsx`'s tap-routing logic (`needsPicker`/`hasOptions`/`add`/`dec`), the real `ItemPickerSheet` for anything needing a choice, and the real `SettleSheet` for Pay — punching still goes through the same `POST /orders/manual` call. No new backend endpoints.

**Tech Stack:** React + Tailwind (client), Express + Mongoose (server, one schema field only), Vitest + Testing Library (client tests), `node:test` (server tests).

**Spec:** `docs/superpowers/specs/2026-09-09-super-flash-pos-design.md`

## Global Constraints

- No feature flag — the radio itself is the opt-in; default `punchScreen` is `'standard'`, so no store's behavior changes until an owner picks it.
- `settings.fastPos` is written as a **complete sub-object** on every PATCH (`server/src/controllers/restaurant.controller.js:333`: `updates.settings = { ...(current?.settings || {}), ...incoming }` is a shallow merge — a partial `fastPos` payload would wipe sibling fields like `captureCustomer`). Every client write must spread the current `fastPos` object first, exactly as `FastPosTogglesSection.jsx`'s existing `persist()` already does.
- `fastOrderMode` and `fastPos.punchScreen` are separate fields — never merge them into one PATCH body's nested object (they're siblings under `settings`, not one inside the other).
- Reuse, do not fork: `ItemPickerSheet` and `SettleSheet` are used with their existing prop contracts, unmodified.
- Test on Sip & Kush or `restrobomb_test` only — never another live store.

---

### Task 1: `punchScreen` schema field

**Files:**
- Modify: `server/src/models/Restaurant.js:324-351` (the `fastPos` sub-schema)
- Test: `server/src/models/restaurantPunchScreen.test.js`

**Interfaces:**
- Produces: `restaurant.settings.fastPos.punchScreen` — `'standard' | 'super'`, default `'standard'`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/restaurantPunchScreen.test.js
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

describe('Restaurant fastPos.punchScreen', () => {
  let Restaurant;
  before(async () => { ({ default: Restaurant } = await import('./Restaurant.js')); });

  it('defaults to standard', () => {
    const r = new Restaurant({});
    assert.equal(r.settings.fastPos.punchScreen, 'standard');
  });

  it('accepts super', () => {
    const r = new Restaurant({ settings: { fastPos: { punchScreen: 'super' } } });
    assert.equal(r.settings.fastPos.punchScreen, 'super');
  });

  it('rejects an unknown value', () => {
    assert.throws(() => {
      const r = new Restaurant({ settings: { fastPos: { punchScreen: 'ultra' } } });
      r.validateSync();
      if (r.errors) throw new Error('invalid');
    });
  });

  it('leaves sibling fastPos fields at their own defaults', () => {
    const r = new Restaurant({ settings: { fastPos: { punchScreen: 'super' } } });
    assert.equal(r.settings.fastPos.captureCustomer, true);
    assert.equal(r.settings.fastPos.showOffersOnSettle, true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/restaurantPunchScreen.test.js`
Expected: FAIL — `r.settings.fastPos.punchScreen` is `undefined`, not `'standard'`.

- [ ] **Step 3: Add the field**

In `server/src/models/Restaurant.js`, inside the `fastPos: { ... }` block (right after `captureCustomer`, before `showImages` — order doesn't matter, but keep it near the top since it's the "which screen" toggle):

```js
      fastPos: {
        captureCustomer: { type: Boolean, default: true },
        /**
         * Which punch screen Flash POS renders for this store (#super-flash-pos).
         * 'standard' = today's OrderScreen (category tabs, "View cart" sheet on
         * mobile). 'super' = the single-scroll grid with an always-visible cart.
         * Independent of `fastOrderMode` below — this is a UI-paradigm choice,
         * not an order-type choice, and only means anything when fastOrderMode
         * is 'takeaway' (Flash POS already selected).
         */
        punchScreen: { type: String, enum: ['standard', 'super'], default: 'standard' },
        showImages: { type: Boolean, default: false },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/models/restaurantPunchScreen.test.js`
Expected: PASS, all 4 assertions.

- [ ] **Step 5: Regenerate the role matrix and confirm nothing else broke**

Run: `cd server && node --test src/models/Restaurant.test.js 2>&1 | tail -20` (if this file doesn't exist, skip — just confirm no other model test references an exhaustive `fastPos` key list that would now be stale).

- [ ] **Step 6: Commit**

```bash
git add server/src/models/Restaurant.js server/src/models/restaurantPunchScreen.test.js
git commit -m "feat(models): add settings.fastPos.punchScreen (standard|super)"
```

---

### Task 2: Settings UI — third radio in Fast POS section

**Files:**
- Modify: `client/src/pages/owner/settings/sections/FastPosTogglesSection.jsx`
- Test: `client/src/pages/owner/settings/sections/__tests__/FastPosTogglesSection.test.jsx`

**Interfaces:**
- Consumes: `restaurant.settings.fastPos.punchScreen` (Task 1), `restaurant.settings.fastOrderMode`.
- Produces: PATCH body `{ settings: { fastPos: { ...allExistingFastPosFields, punchScreen } } }` via the `save` prop.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/settings/sections/__tests__/FastPosTogglesSection.test.jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import FastPosTogglesSection from '../FastPosTogglesSection.jsx';

const baseRestaurant = (over = {}) => ({
  settings: {
    fastOrderMode: 'takeaway',
    fastPos: { captureCustomer: true, showImages: false, showOffersOnSettle: true,
      tableTimeLimitMinutes: 30, prepBufferMinutes: 5, punchScreen: 'standard' },
    ...over,
  },
});

describe('FastPosTogglesSection — Super Flash POS radio', () => {
  let save;
  beforeEach(() => { save = vi.fn(() => Promise.resolve()); });

  it('shows the Super Flash POS radio when POS mode is Flash POS (takeaway)', () => {
    render(<FastPosTogglesSection restaurant={baseRestaurant()} save={save} refetch={vi.fn()} />);
    expect(screen.getByLabelText(/super flash pos/i)).toBeInTheDocument();
  });

  it('hides the Super Flash POS radio when POS mode is tables (dine_in)', () => {
    const r = baseRestaurant({ fastOrderMode: 'dine_in' });
    render(<FastPosTogglesSection restaurant={r} save={save} refetch={vi.fn()} />);
    expect(screen.queryByLabelText(/super flash pos/i)).not.toBeInTheDocument();
  });

  it('hides the Super Flash POS radio when POS mode is both', () => {
    const r = baseRestaurant({ fastOrderMode: 'both' });
    render(<FastPosTogglesSection restaurant={r} save={save} refetch={vi.fn()} />);
    expect(screen.queryByLabelText(/super flash pos/i)).not.toBeInTheDocument();
  });

  it('selecting it sends the FULL fastPos object with punchScreen changed, not a partial write', async () => {
    render(<FastPosTogglesSection restaurant={baseRestaurant()} save={save} refetch={vi.fn()} />);
    fireEvent.click(screen.getByLabelText(/super flash pos/i));
    await waitFor(() => expect(save).toHaveBeenCalledWith({
      settings: {
        fastPos: {
          captureCustomer: true, showImages: false, showOffersOnSettle: true,
          tableTimeLimitMinutes: 30, prepBufferMinutes: 5, punchScreen: 'super',
        },
      },
    }));
  });

  it('switching back to Flash POS (standard) round-trips punchScreen back to standard', async () => {
    const r = baseRestaurant({ fastPos: { captureCustomer: true, showImages: false,
      showOffersOnSettle: true, tableTimeLimitMinutes: 30, prepBufferMinutes: 5, punchScreen: 'super' } });
    render(<FastPosTogglesSection restaurant={r} save={save} refetch={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Standard'));
    await waitFor(() => expect(save).toHaveBeenCalledWith({
      settings: {
        fastPos: {
          captureCustomer: true, showImages: false, showOffersOnSettle: true,
          tableTimeLimitMinutes: 30, prepBufferMinutes: 5, punchScreen: 'standard',
        },
      },
    }));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/settings/sections/__tests__/FastPosTogglesSection.test.jsx`
Expected: FAIL — no element matches `/super flash pos/i` (the radio doesn't exist yet), and `persist()` doesn't send `punchScreen` at all.

- [ ] **Step 3: Add `punchScreen` state and wire it into `persist`**

In `FastPosTogglesSection.jsx`, add state and sync effect (near the other `useState`/`useEffect` pairs):

```js
  const [punchScreen, setPunchScreen] = useState(fp.punchScreen ?? 'standard');
```

In the existing sync `useEffect` (the one reading `fp = restaurant?.settings?.fastPos || {}`), add:

```js
    setPunchScreen(f.punchScreen ?? 'standard');
```

In the existing `persist` function, include it in the `next` object:

```js
  const persist = async (over) => {
    const next = {
      captureCustomer, showImages, showOffersOnSettle: showOffers,
      tableTimeLimitMinutes: tableLimit, prepBufferMinutes: prepBuffer,
      punchScreen,
      ...over,
    };
```

Add a setter for the new radio, next to `savePosMode` (this one writes `fastPos.punchScreen`, NOT `fastOrderMode` — they're siblings, see Global Constraints):

```js
  const savePunchScreen = (value) => {
    setPunchScreen(value);
    persist({ punchScreen: value });
  };
```

- [ ] **Step 4: Reset `punchScreen` back to `'standard'` when POS mode leaves takeaway**

If an owner switches POS mode away from Flash POS while Super Flash POS is selected, the setting should not linger invisibly. In `savePosMode`, after the existing `fastOrderMode` patch, if the new mode isn't `'takeaway'` and `punchScreen` is currently `'super'`, reset it:

```js
  const savePosMode = async (value) => {
    setPosMode(value);
    setSaving(true);
    try {
      if (save) await save({ settings: { fastOrderMode: value } });
      if (value !== 'takeaway' && punchScreen === 'super') {
        setPunchScreen('standard');
        await persist({ punchScreen: 'standard' });
      }
    }
    finally { refetch?.(); setSaving(false); }
  };
```

- [ ] **Step 5: Render the radio, gated on `posMode === 'takeaway'`**

Add this fieldset right after the closing `</fieldset>` of the existing "POS mode" block:

```jsx
      {posMode === 'takeaway' && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-slate-800">Flash POS style</legend>
          {[
            { value: 'standard', label: 'Standard', hint: 'Category tabs, review the cart before paying.' },
            { value: 'super', label: 'Super Flash POS', hint: 'Full menu on one scroll, cart always visible. Built for a fast counter line.' },
          ].map((m) => (
            <label
              key={m.value}
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 transition hover:bg-slate-100 focus-within:ring-2 focus-within:ring-orange-500/30"
            >
              <input
                type="radio"
                name="punchScreen"
                value={m.value}
                className="mt-0.5 h-4 w-4 border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                checked={punchScreen === m.value}
                disabled={saving}
                onChange={() => savePunchScreen(m.value)}
                aria-label={m.label}
              />
              <span>
                <span className="block text-sm font-medium text-slate-800">{m.label}</span>
                <span className="mt-0.5 block text-xs text-slate-500">{m.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
```

The punch-screen fieldset's own labels ("Standard" / "Super Flash POS") are deliberately distinct strings from the outer POS-mode fieldset's labels ("Fast POS (tables)" / "Flash POS (tokens)" / "Both") — no duplicate-`aria-label` collision in the DOM, so `getByLabelText` resolves unambiguously in every test above.

- [ ] **Step 6: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/settings/sections/__tests__/FastPosTogglesSection.test.jsx`
Expected: PASS, all 5 tests.

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/owner/settings/sections/FastPosTogglesSection.jsx client/src/pages/owner/settings/sections/__tests__/FastPosTogglesSection.test.jsx
git commit -m "feat(settings): add Super Flash POS punch-screen radio"
```

---

### Task 3: `SuperFlashHome` — full-menu grid with reused tap-routing

**Files:**
- Create: `client/src/pages/owner/spotmap/SuperFlashHome.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/SuperFlashHome.test.jsx`

**Interfaces:**
- Consumes: `needsPicker`/`hasOptions` equivalent logic (reimplemented locally — these are closures inside `OrderScreen.jsx`, not exported; see Step 3 for the extracted, importable version), `ItemPickerSheet` (`client/src/pages/owner/spotmap/ItemPickerSheet.jsx`).
- Produces: `SuperFlashHome({ restaurantId, menu, categoryColors, restaurant, cart, onCartChange, onOpenPicker })` — a presentational grid; cart STATE lives in the parent (Task 4 owns it) so Task 4 can also feed the same cart into `SettleSheet`.

This task builds the item-picking grid ONLY (search, sticky category headers, cards, tap routing). Cart display and Pay are Task 4.

- [ ] **Step 1: Extract the tap-routing helpers so they're testable in isolation**

`needsPicker`/`hasOptions` in `OrderScreen.jsx:770-786` are pure functions closed over nothing but their `item` argument (they call `fullItem(item)`, `isZoneMenuItem(item)`, which are also pure). Rather than duplicate this logic, lift it into a shared module both `OrderScreen.jsx` and `SuperFlashHome.jsx` import.

Create `client/src/utils/menuItemPicker.js`:

```js
// client/src/utils/menuItemPicker.js
//
// Shared with OrderScreen.jsx: does a menu item need the ItemPickerSheet, or
// can it be added to the cart directly? Lifted out so Super Flash POS (and any
// future punch screen) makes the same decision OrderScreen already does,
// instead of re-deriving it and drifting.

/** True when the item's variants are AC/non-AC zone-based (auto-picked from spot.isAc, no picker). */
export function isZoneMenuItem(item) {
  const pv = Array.isArray(item?.priceVariants) ? item.priceVariants : [];
  return (
    item?.variantType === 'zone' ||
    (pv.length > 0 && pv.some((v) => v?.key === 'ac' || v?.key === 'non_ac'))
  );
}

/**
 * True when the item requires the picker: non-zone priceVariants.length > 1
 * (portion/serving/custom), any modifierGroups, or any upsell items.
 * `isChannelItem` is passed in rather than imported to avoid a circular
 * dependency with channelPrice.js (already imported by both call sites).
 */
export function needsPicker(item, isChannelItem) {
  const pv = Array.isArray(item?.priceVariants) ? item.priceVariants : [];
  const mg = Array.isArray(item?.modifierGroups) ? item.modifierGroups : [];
  const up = Array.isArray(item?.upsellItemIds) ? item.upsellItemIds : [];
  return mg.length > 0 || up.length > 0 || (pv.length > 1 && !isZoneMenuItem(item) && !isChannelItem(item));
}

/** True only for a real size or add-on group (needsPicker minus the upsell-only case).
 *  Drives the on-card control: options → qty badge; no options → inline stepper. */
export function hasOptions(item) {
  const pv = Array.isArray(item?.priceVariants) ? item.priceVariants : [];
  const mg = Array.isArray(item?.modifierGroups) ? item.modifierGroups : [];
  return mg.length > 0 || (pv.length > 1 && !isZoneMenuItem(item));
}
```

- [ ] **Step 2: Write the failing test for the extracted helpers**

```js
// client/src/utils/__tests__/menuItemPicker.test.js
import { describe, it, expect } from 'vitest';
import { needsPicker, hasOptions, isZoneMenuItem } from '../menuItemPicker.js';

const notChannelItem = () => false;

describe('menuItemPicker', () => {
  it('a plain item needs no picker and has no options', () => {
    const item = { priceVariants: [], modifierGroups: [] };
    expect(needsPicker(item, notChannelItem)).toBe(false);
    expect(hasOptions(item)).toBe(false);
  });

  it('an item with modifier groups needs the picker and has options', () => {
    const item = { modifierGroups: [{ name: 'Add-ons' }] };
    expect(needsPicker(item, notChannelItem)).toBe(true);
    expect(hasOptions(item)).toBe(true);
  });

  it('an item with 2+ non-zone price variants needs the picker and has options', () => {
    const item = { priceVariants: [{ key: 'half' }, { key: 'full' }] };
    expect(needsPicker(item, notChannelItem)).toBe(true);
    expect(hasOptions(item)).toBe(true);
  });

  it('a zone (AC/non-AC) item is auto-picked — no picker, no options badge', () => {
    const item = { priceVariants: [{ key: 'ac' }, { key: 'non_ac' }] };
    expect(isZoneMenuItem(item)).toBe(true);
    expect(needsPicker(item, notChannelItem)).toBe(false);
    expect(hasOptions(item)).toBe(false);
  });

  it('an item with only upsells needs the picker but has no options badge', () => {
    const item = { upsellItemIds: ['m1'] };
    expect(needsPicker(item, notChannelItem)).toBe(true);
    expect(hasOptions(item)).toBe(false);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd client && npx vitest run src/utils/__tests__/menuItemPicker.test.js`
Expected: FAIL — `../menuItemPicker.js` doesn't exist yet.

- [ ] **Step 4: Create the file from Step 1, run again**

Run: `cd client && npx vitest run src/utils/__tests__/menuItemPicker.test.js`
Expected: PASS, all 5.

- [ ] **Step 5: Point `OrderScreen.jsx` at the shared helpers (no behavior change)**

In `OrderScreen.jsx`, replace the local `isZoneMenuItem`/`needsPicker`/`hasOptions` definitions (`:755-786`) with imports, keeping every OTHER call site (`fullItem(item)` wrapping) intact by wrapping at the call sites instead of inside the shared functions — `OrderScreen.jsx` items sometimes arrive un-hydrated (favorites/recents) and need `fullItem()` resolution first, which `SuperFlashHome` won't need since it always has the full menu item:

```js
import { isZoneMenuItem as isZoneMenuItemBase, needsPicker as needsPickerBase, hasOptions as hasOptionsBase } from '../../../utils/menuItemPicker.js';
// ...
const isZoneMenuItem = (item) => isZoneMenuItemBase(fullItem(item));
const needsPicker = (item) => needsPickerBase(fullItem(item), isChannelItem);
const hasOptions = (item) => hasOptionsBase(fullItem(item));
```

Delete the old inline definitions at `:755-786`, keeping the doc comments — move them onto the shared module (already done in Step 1).

- [ ] **Step 6: Run OrderScreen's existing tests to confirm no regression**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/OrderScreen.test.jsx`
Expected: PASS — same pass count as before this change (this step only re-routes the implementation, behavior is identical).

- [ ] **Step 7: Commit the extraction**

```bash
git add client/src/utils/menuItemPicker.js client/src/utils/__tests__/menuItemPicker.test.js client/src/pages/owner/spotmap/OrderScreen.jsx
git commit -m "refactor(spotmap): extract needsPicker/hasOptions so Super Flash POS can reuse them"
```

- [ ] **Step 8: Write the failing test for `SuperFlashHome`'s grid**

```jsx
// client/src/pages/owner/spotmap/__tests__/SuperFlashHome.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import SuperFlashHome from '../SuperFlashHome.jsx';

const menu = [
  { _id: 'm1', name: 'Cold Coffee', price: 120, category: 'Beverages', isVeg: true, isAvailable: true },
  { _id: 'm2', name: 'Cappuccino', price: 150, category: 'Beverages', isVeg: true, isAvailable: true,
    priceVariants: [{ key: 'reg', label: 'Regular', price: 150 }, { key: 'lg', label: 'Large', price: 180 }] },
  { _id: 'm3', name: 'Fries', price: 99, category: 'Snacks', isVeg: true, isAvailable: true },
];

const props = (over = {}) => ({
  restaurantId: 'r1',
  restaurant: { _id: 'r1', settings: {} },
  menu,
  categoryColors: {},
  cart: [],
  onCartChange: vi.fn(),
  ...over,
});

describe('SuperFlashHome', () => {
  it('renders every item across every category on one scroll, no category tabs', () => {
    render(<SuperFlashHome {...props()} />);
    expect(screen.getByText('Cold Coffee')).toBeInTheDocument();
    expect(screen.getByText('Cappuccino')).toBeInTheDocument();
    expect(screen.getByText('Fries')).toBeInTheDocument();
    expect(screen.getByText('Beverages')).toBeInTheDocument();
    expect(screen.getByText('Snacks')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it('tapping a plain item adds it directly, no picker', () => {
    const onCartChange = vi.fn();
    render(<SuperFlashHome {...props({ onCartChange })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    expect(onCartChange).toHaveBeenCalledWith([
      expect.objectContaining({ menuItemId: 'm1', name: 'Cold Coffee', price: 120, quantity: 1 }),
    ]);
  });

  it('tapping the same plain item again increments its quantity in place', () => {
    const onCartChange = vi.fn();
    const cart = [{ menuItemId: 'm1', name: 'Cold Coffee', price: 120, quantity: 1 }];
    render(<SuperFlashHome {...props({ cart, onCartChange })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    expect(onCartChange).toHaveBeenCalledWith([
      expect.objectContaining({ menuItemId: 'm1', quantity: 2 }),
    ]);
  });

  it('shows the qty badge on a plain item already in the cart', () => {
    const cart = [{ menuItemId: 'm1', name: 'Cold Coffee', price: 120, quantity: 2 }];
    render(<SuperFlashHome {...props({ cart })} />);
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('tapping an item with variants opens the picker instead of adding directly', () => {
    const onCartChange = vi.fn();
    render(<SuperFlashHome {...props({ onCartChange })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cappuccino/ }));
    expect(onCartChange).not.toHaveBeenCalled();
    expect(screen.getByText('Regular')).toBeInTheDocument(); // ItemPickerSheet rendered
  });

  it('search filters the grid across all categories', () => {
    render(<SuperFlashHome {...props()} />);
    fireEvent.change(screen.getByPlaceholderText(/search menu items/i), { target: { value: 'fries' } });
    expect(screen.getByText('Fries')).toBeInTheDocument();
    expect(screen.queryByText('Cold Coffee')).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 9: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SuperFlashHome.test.jsx`
Expected: FAIL — `SuperFlashHome.jsx` doesn't exist.

- [ ] **Step 10: Write the component**

```jsx
// client/src/pages/owner/spotmap/SuperFlashHome.jsx
//
// Super Flash POS's item-picking grid: the whole menu on one scroll (sticky
// per-category headers, no tab-switching), reusing OrderScreen's exact
// tap-routing decision (needsPicker/hasOptions, menuItemPicker.js) and the
// real ItemPickerSheet for anything that needs a choice. Cart state lives in
// the parent (SuperFlashScreen, Task 4) so it can also feed SettleSheet.
import { useMemo, useState } from 'react';
import ItemPickerSheet from './ItemPickerSheet.jsx';
import { needsPicker as needsPickerBase, hasOptions as hasOptionsBase } from '../../../utils/menuItemPicker.js';
import { channelPrice, isChannelItem } from '../../../utils/channelPrice.js';

const rupee = (n) => `₹${Number(n || 0)}`;

export default function SuperFlashHome({ restaurantId, restaurant, menu, categoryColors, cart, onCartChange }) {
  const [query, setQuery] = useState('');
  const [pickerItem, setPickerItem] = useState(null);

  const needsPicker = (item) => needsPickerBase(item, isChannelItem);
  const hasOptions = (item) => hasOptionsBase(item);

  const qtyFor = (menuItemId) =>
    (cart || []).filter((c) => String(c.menuItemId) === String(menuItemId))
      .reduce((s, c) => s + c.quantity, 0);

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const visible = (menu || []).filter((m) =>
      m.isAvailable !== false && (!q || m.name.toLowerCase().includes(q)));
    const byCategory = new Map();
    for (const m of visible) {
      const cat = m.category || 'Other';
      if (!byCategory.has(cat)) byCategory.set(cat, []);
      byCategory.get(cat).push(m);
    }
    return [...byCategory.entries()];
  }, [menu, query]);

  const addDirect = (item) => {
    const price = channelPrice(item, 'takeaway') ?? item.price;
    const next = [...(cart || [])];
    const i = next.findIndex((c) => String(c.menuItemId) === String(item._id) && !c.selectedModifiers?.length);
    if (i >= 0) next[i] = { ...next[i], quantity: next[i].quantity + 1 };
    else next.push({ menuItemId: item._id, name: item.name, price, quantity: 1 });
    onCartChange(next);
  };

  const decDirect = (menuItemId) => {
    const next = (cart || [])
      .map((c) => (String(c.menuItemId) === String(menuItemId) ? { ...c, quantity: c.quantity - 1 } : c))
      .filter((c) => c.quantity > 0);
    onCartChange(next);
  };

  const handleTap = (item) => {
    if (item.isAvailable === false) return;
    if (needsPicker(item)) setPickerItem(item);
    else addDirect(item);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 border-b bg-white px-4 py-3">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search menu items…"
          className="w-full rounded-lg border border-gray-200 bg-gray-50 py-2.5 px-3 text-sm focus:border-primary-400 focus:bg-white focus:outline-none"
        />
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        {grouped.map(([category, items]) => (
          <div key={category}>
            <h3 className="sticky top-0 z-10 -mx-4 mb-2 bg-white/95 backdrop-blur px-4 py-1.5 text-xs font-bold uppercase tracking-wide text-gray-400">
              {category}
            </h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {items.map((m) => {
                const qty = qtyFor(m._id);
                const optioned = hasOptions(m);
                return (
                  <button
                    key={m._id}
                    onClick={() => handleTap(m)}
                    aria-label={`${m.name} — ${rupee(channelPrice(m, 'takeaway') ?? m.price)}`}
                    className="relative flex flex-col items-center justify-center rounded-2xl border border-gray-200 bg-white p-4 text-center shadow-sm transition hover:shadow-md active:scale-[0.96] min-h-[104px]"
                    style={{ borderTopColor: categoryColors?.[category] || '#e5e7eb', borderTopWidth: 4 }}
                  >
                    {m.isVeg && qty === 0 && (
                      <span className="absolute left-3 top-3 h-2.5 w-2.5 rounded-full bg-green-500" />
                    )}
                    {qty > 0 && (
                      <span className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full bg-primary-600 text-sm font-extrabold text-white shadow">
                        {qty}
                      </span>
                    )}
                    <span className="text-sm font-semibold text-gray-800 leading-tight">{m.name}</span>
                    <span className="mt-1.5 text-lg font-extrabold text-gray-900" style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {rupee(channelPrice(m, 'takeaway') ?? m.price)}
                    </span>
                    {qty > 0 && !optioned && (
                      <span
                        className="mt-1.5 inline-flex items-center overflow-hidden rounded-lg border-2 border-primary-600"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span
                          role="button"
                          tabIndex={0}
                          aria-label={`Remove one ${m.name}`}
                          onClick={(e) => { e.stopPropagation(); decDirect(m._id); }}
                          className="flex h-8 w-8 select-none items-center justify-center text-lg font-black text-primary-600"
                        >
                          −
                        </span>
                        <span className="w-6 select-none text-center text-sm font-black">{qty}</span>
                        <span
                          role="button"
                          tabIndex={0}
                          aria-label={`Add one more ${m.name}`}
                          onClick={(e) => { e.stopPropagation(); addDirect(m); }}
                          className="flex h-8 w-8 select-none items-center justify-center text-lg font-black text-primary-600"
                        >
                          +
                        </span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {pickerItem && (
        <ItemPickerSheet
          item={pickerItem}
          effectivePrice={channelPrice(pickerItem, 'takeaway') ?? pickerItem.price}
          zoneVariant={null}
          channel="takeaway"
          spotZone={null}
          globalZoneCfg={null}
          upsellItems={(pickerItem.upsellItemIds || [])
            .map((id) => (menu || []).find((m) => String(m._id) === String(id)))
            .filter((u) => u && u.isAvailable !== false)
            .map((u) => ({ _id: u._id, name: u.name, price: channelPrice(u, 'takeaway') ?? u.price }))}
          onAdd={(line, upsellPicks) => {
            const next = [...(cart || []), line];
            for (const u of upsellPicks || []) {
              const i = next.findIndex((l) => String(l.menuItemId) === String(u._id) && l.source === 'upsell');
              if (i >= 0) next[i] = { ...next[i], quantity: next[i].quantity + 1 };
              else next.push({ lineId: `up_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, menuItemId: u._id, name: u.name, price: u.price, quantity: 1, source: 'upsell' });
            }
            onCartChange(next);
            setPickerItem(null);
          }}
          onClose={() => setPickerItem(null)}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 11: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SuperFlashHome.test.jsx`
Expected: PASS, all 6. If `ItemPickerSheet` needs additional required props not stubbed above (check its own prop-types/defaults if it errors), add them with the same values `OrderScreen.jsx:2869-2882` passes.

- [ ] **Step 12: Commit**

```bash
git add client/src/pages/owner/spotmap/SuperFlashHome.jsx client/src/pages/owner/spotmap/__tests__/SuperFlashHome.test.jsx
git commit -m "feat(spotmap): add SuperFlashHome — full-menu one-scroll grid"
```

---

### Task 4: Persistent cart + Pay → SettleSheet handoff

**Files:**
- Create: `client/src/pages/owner/spotmap/SuperFlashScreen.jsx` (owns cart state + persistent cart UI; renders `SuperFlashHome` for the grid)
- Test: `client/src/pages/owner/spotmap/__tests__/SuperFlashScreen.test.jsx`

**Interfaces:**
- Consumes: `SuperFlashHome` (Task 3), `SettleSheet` (`client/src/pages/owner/spotmap/SettleSheet.jsx` — a sibling file, same directory as the new `SuperFlashScreen.jsx`).
- Produces: `SuperFlashScreen({ restaurantId, target, menu, categoryColors, presetCharges, offers, restaurant, fastKeys, initialCart, onPunched, onBack, onHold })` — same prop names `SpotMapPage.jsx:635-656` already passes to `OrderScreen`.

- [ ] **Step 1: Check `SettleSheet`'s import path and required props**

Run: `grep -n "^import SettleSheet" client/src/pages/owner/spotmap/OrderScreen.jsx` — use the exact same import path. Confirm the full prop list already captured in the spec (`mode`, `restaurantId`, `table`, `lineItems`, `total`, `appliedCombos`, `discounts`, `upiId`, `offers`, `offerId`, `customerName`, `customerPhone`, `primaryLabel`, `onConfirm`, `onClose`) by re-reading `OrderScreen.jsx:2841-2865` if any prop's exact shape is unclear before writing Step 4's code.

- [ ] **Step 2: Write the failing test**

```jsx
// client/src/pages/owner/spotmap/__tests__/SuperFlashScreen.test.jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: { order: { _id: 'o1' } } })) },
}));

import axios from '../../../../api/axiosInstance.js';
import SuperFlashScreen from '../SuperFlashScreen.jsx';

const menu = [
  { _id: 'm1', name: 'Cold Coffee', price: 120, category: 'Beverages', isAvailable: true },
  { _id: 'm2', name: 'Fries', price: 99, category: 'Snacks', isAvailable: true },
];

const props = (over = {}) => ({
  restaurantId: 'r1',
  target: { label: 'Counter' },
  menu,
  categoryColors: {},
  presetCharges: [],
  offers: [],
  restaurant: { _id: 'r1', settings: { fastPos: { captureCustomer: true } } },
  fastKeys: {},
  initialCart: [],
  onPunched: vi.fn(),
  onBack: vi.fn(),
  onHold: vi.fn(),
  ...over,
});

describe('SuperFlashScreen', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows an empty-cart state and no Pay button with nothing punched yet', () => {
    render(<SuperFlashScreen {...props()} />);
    expect(screen.getByText(/cart empty/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^pay/i })).not.toBeInTheDocument();
  });

  it('adding an item shows the running total and a Pay button, no "view cart" step', () => {
    render(<SuperFlashScreen {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    expect(screen.getByText('₹120')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^pay/i })).toBeInTheDocument();
  });

  it('tapping Pay opens SettleSheet with the cart as lineItems', () => {
    render(<SuperFlashScreen {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    fireEvent.click(screen.getByRole('button', { name: /^pay/i }));
    expect(screen.getByText(/pay & punch/i)).toBeInTheDocument();
    expect(screen.getByText('Cold Coffee')).toBeInTheDocument(); // line item listed inside SettleSheet
  });

  it('confirming SettleSheet punches via POST /orders/manual with paymentMethod set (single atomic call)', async () => {
    render(<SuperFlashScreen {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    fireEvent.click(screen.getByRole('button', { name: /^pay/i }));
    fireEvent.click(screen.getByRole('button', { name: /cash/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
      '/restaurants/r1/orders/manual',
      expect.objectContaining({
        orderType: 'counter',
        isTakeaway: true,
        paymentMethod: 'cash',
        items: expect.arrayContaining([expect.objectContaining({ menuItemId: 'm1', quantity: 1 })]),
      }),
    ));
  });

  it('after a successful punch, calls onPunched and clears the cart', async () => {
    const onPunched = vi.fn();
    render(<SuperFlashScreen {...props({ onPunched })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    fireEvent.click(screen.getByRole('button', { name: /^pay/i }));
    fireEvent.click(screen.getByRole('button', { name: /cash/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm/i }));
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
    expect(screen.getByText(/cart empty/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SuperFlashScreen.test.jsx`
Expected: FAIL — `SuperFlashScreen.jsx` doesn't exist. (Some assertions' exact button/text matchers may need adjusting once `SettleSheet`'s real markup is confirmed in Step 1 — treat mismatches there as test bugs to fix, not reasons to change `SettleSheet`.)

- [ ] **Step 4: Write the component**

```jsx
// client/src/pages/owner/spotmap/SuperFlashScreen.jsx
//
// Owns cart state + the persistent cart / Pay handoff for Super Flash POS.
// SuperFlashHome (the grid) is presentational; this is where punching happens,
// mirroring OrderScreen's punchWithPayload/payAndPunch (OrderScreen.jsx:1030-1109)
// exactly — same POST /orders/manual shape, same single atomic call.
import { useState } from 'react';
import axios from '../../../api/axiosInstance.js';
import SuperFlashHome from './SuperFlashHome.jsx';
import SettleSheet from './SettleSheet.jsx';
import { getDeviceId } from '../../../services/offlineDevice.js';

const rupee = (n) => `₹${Number(n || 0)}`;

export default function SuperFlashScreen({
  restaurantId, target = {}, menu = [], categoryColors = {}, presetCharges = [],
  offers = [], restaurant, fastKeys = {}, initialCart = [], onPunched, onBack, onHold,
}) {
  const [cart, setCart] = useState(initialCart);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [skipKot, setSkipKot] = useState(false);
  const [showSettle, setShowSettle] = useState(false);
  const [placing, setPlacing] = useState(false);

  const captureCustomer = restaurant?.settings?.fastPos?.captureCustomer ?? true;
  const itemsTotal = cart.reduce((s, c) => s + (c.price + (c.modifierTotal || 0)) * c.quantity, 0);

  const punch = async (paymentBody) => {
    setPlacing(true);
    try {
      const payload = {
        orderType: 'counter',
        isTakeaway: true,
        // Same shape OrderScreen.jsx:959-980 sends: price is the variant price ONLY
        // (never modifier-inclusive — the server re-resolves selectedModifiers and
        // adds the modifier total itself), and selectedModifiers/variantKey must be
        // forwarded or an ItemPickerSheet-picked line silently loses its add-ons and
        // its size on punch — the order would bill and print short of what was picked.
        items: cart.map((c) => ({
          menuItemId: c.menuItemId,
          quantity: c.quantity,
          price: c.price,
          ...(c.variantKey ? { variantKey: c.variantKey, variantLabel: c.variantLabel } : {}),
          ...(c.selectedModifiers?.length
            ? { selectedModifiers: c.selectedModifiers.map((m) => ({ modifierGroupId: m.modifierGroupId, optionId: m.optionId })) }
            : {}),
        })),
        deviceId: getDeviceId(),
      };
      if (skipKot) payload.skipKot = true;
      if (paymentBody?.paymentMethod) payload.paymentMethod = paymentBody.paymentMethod;
      if (paymentBody?.paymentSplits) payload.paymentSplits = paymentBody.paymentSplits;
      if (customerName.trim()) payload.customerName = customerName.trim();
      if (customerPhone.trim()) payload.customerPhone = customerPhone.trim();
      const { data } = await axios.post(`/restaurants/${restaurantId}/orders/manual`, payload);
      setCart([]);
      setCustomerName('');
      setCustomerPhone('');
      setSkipKot(false);
      setShowSettle(false);
      onPunched?.(data);
    } finally {
      setPlacing(false);
    }
  };

  return (
    <div className="flex h-full">
      <div className="flex-1 min-w-0 flex flex-col">
        {captureCustomer && (
          <div className="shrink-0 border-b bg-white px-4 py-2 flex items-center gap-2">
            <input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Customer name (optional)"
              className="flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm"
            />
            <input
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="Phone (optional)"
              className="w-40 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm"
            />
            <label className="flex items-center gap-1.5 text-xs font-medium text-gray-500 whitespace-nowrap pl-1">
              <input type="checkbox" checked={skipKot} onChange={(e) => setSkipKot(e.target.checked)} className="h-4 w-4 rounded border-gray-300" />
              Skip KOT
            </label>
          </div>
        )}
        <div className="flex-1 min-h-0">
          <SuperFlashHome
            restaurantId={restaurantId}
            restaurant={restaurant}
            menu={menu}
            categoryColors={categoryColors}
            cart={cart}
            onCartChange={setCart}
          />
        </div>
      </div>

      {/* Desktop persistent cart */}
      <div className="hidden md:flex w-80 shrink-0 flex-col border-l bg-white">
        <div className="flex-1 overflow-y-auto p-4">
          <h3 className="mb-3 text-sm font-semibold uppercase text-gray-500">Cart · {cart.length} items</h3>
          {cart.length === 0 ? (
            <p className="text-sm text-gray-400">Cart empty — tap items to add</p>
          ) : cart.map((c, i) => (
            <div key={i} className="flex items-center justify-between text-sm py-1">
              <span className="text-gray-700">{c.name} ×{c.quantity}</span>
              <span className="font-semibold">{rupee(c.price * c.quantity)}</span>
            </div>
          ))}
        </div>
        {cart.length > 0 && (
          <div className="shrink-0 border-t p-4 space-y-3">
            <div className="flex justify-between items-baseline">
              <span className="text-sm font-semibold text-gray-500 uppercase">Total</span>
              <span className="text-2xl font-extrabold text-gray-900">{rupee(itemsTotal)}</span>
            </div>
            <button
              onClick={() => setShowSettle(true)}
              className="w-full rounded-2xl bg-primary-600 py-4 text-lg font-extrabold text-white shadow-md hover:bg-primary-700"
            >
              Pay
            </button>
          </div>
        )}
      </div>

      {/* Mobile persistent bottom bar */}
      {cart.length === 0 ? (
        <div className="md:hidden fixed inset-x-0 bottom-0 border-t bg-white px-4 py-3 text-center text-sm text-gray-500">
          Cart empty — tap items to add
        </div>
      ) : (
        <div className="md:hidden fixed inset-x-0 bottom-0 border-t bg-white px-4 py-2.5 flex items-center gap-3">
          <div className="flex-1">
            <div className="text-[10px] text-gray-400">{cart.length} items</div>
            <div className="text-base font-extrabold text-gray-900">{rupee(itemsTotal)}</div>
          </div>
          <button
            onClick={() => setShowSettle(true)}
            className="rounded-xl bg-primary-600 px-6 py-2.5 text-sm font-extrabold text-white shadow-md"
          >
            Pay
          </button>
        </div>
      )}

      {showSettle && (
        <SettleSheet
          mode="cart"
          restaurantId={restaurantId}
          table={{ tableId: null, tableNumber: target.label || 'Counter' }}
          lineItems={cart.map((c) => ({ name: c.name, quantity: c.quantity, price: c.price + (c.modifierTotal || 0) }))}
          total={itemsTotal}
          discounts={[]}
          offers={offers}
          customerName={customerName || undefined}
          customerPhone={customerPhone || undefined}
          primaryLabel="Pay & punch"
          onConfirm={punch}
          onClose={() => setShowSettle(false)}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SuperFlashScreen.test.jsx`
Expected: PASS, all 5. If `SettleSheet` requires additional props to render without erroring (check the component's own required prop-types), add them matching `OrderScreen.jsx:2841-2865`'s values, and adjust the test's button-name matchers (e.g. `/confirm/i`) to whatever `SettleSheet`'s actual confirm-button text is — read `SettleSheet.jsx` directly if the test's guesses don't match.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/spotmap/SuperFlashScreen.jsx client/src/pages/owner/spotmap/__tests__/SuperFlashScreen.test.jsx
git commit -m "feat(spotmap): add SuperFlashScreen — persistent cart + Pay-to-SettleSheet handoff"
```

---

### Task 5: Offline cart handoff

`useCartHandoff(surface, payload, onRestore)` (`client/src/hooks/useCartHandoff.js`) publishes the live cart under a `surface` tag so it survives an automatic switch to the offline hub, and restores whatever the previous origin handed over on arrival. `OrderScreen.jsx:215-225` already calls it with `CART_SURFACES.spotMapOrder`. **`SuperFlashScreen` must NOT reuse that same surface** — `CART_SURFACES.spotMapOrder`'s own doc comment (`client/src/services/cartHandoff.js:31-37`) explains why each punch screen gets its own entry: two screens with different state shapes must never have one's handed-over cart poured into the other. `SuperFlashScreen`'s payload (`items`, `customerName`, `customerPhone`, `skipKot` — no `charges`, no `isTakeaway` toggle) is a different shape than `OrderScreen`'s (`items`, `charges`, `customerName`, `customerPhone`, `isTakeaway`), so it needs its own surface constant.

**Files:**
- Modify: `client/src/services/cartHandoff.js` (add `superFlashOrder` to `CART_SURFACES`)
- Modify: `client/src/pages/owner/spotmap/SuperFlashScreen.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/superFlashScreenCartHandoff.test.jsx`

**Interfaces:**
- Consumes: `useCartHandoff(surface, payload, onRestore)`, `CART_SURFACES.superFlashOrder` (new).

- [ ] **Step 1: Write the failing test**

Modeled directly on `client/src/pages/owner/spotmap/__tests__/orderScreenCartHandoff.test.jsx` (same pattern: no mocking of the handoff mechanism itself, assert against `useConnectionStore`'s `pendingCart`, and drive a restore via `buildHandoffUrl` + `window.location.hash`):

```jsx
// client/src/pages/owner/spotmap/__tests__/superFlashScreenCartHandoff.test.jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    post: vi.fn(() => Promise.resolve({ data: { order: { _id: 'ord1' } } })),
    get: vi.fn(() => Promise.reject(new Error('no server in a test'))),
  },
}));

import SuperFlashScreen from '../SuperFlashScreen.jsx';
import { useConnectionStore } from '../../../../store/connectionStore.js';
import { buildHandoffUrl } from '../../../../services/hubSwitch.js';

const menu = [
  { _id: 'm1', name: 'Cold Coffee', price: 120, category: 'Beverages', isAvailable: true },
  { _id: 'm2', name: 'Fries', price: 99, category: 'Snacks', isAvailable: true },
];

function renderScreen(over = {}) {
  return render(
    <SuperFlashScreen
      restaurantId="r1"
      target={{ label: 'Counter' }}
      menu={menu}
      categoryColors={{}}
      presetCharges={[]}
      offers={[]}
      restaurant={{ _id: 'r1', settings: { fastPos: {} } }}
      fastKeys={{}}
      initialCart={[]}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      {...over}
    />,
  );
}

describe('Super Flash POS punch screen — handing the cart to the hub', () => {
  beforeEach(() => {
    window.location.hash = '';
    useConnectionStore.setState({ pendingCart: null });
  });

  it('publishes the live cart under its own surface, not spotmap-order', async () => {
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    await waitFor(() => {
      const pending = useConnectionStore.getState().pendingCart;
      expect(pending).toBeTruthy();
      expect(pending.surface).toBe('super-flash-order');
      expect(pending.items).toHaveLength(1);
      expect(pending.items[0]).toMatchObject({ menuItemId: 'm1', quantity: 1 });
    });
  });

  it('publishes nothing while the cart is empty', async () => {
    renderScreen();
    await waitFor(() => expect(useConnectionStore.getState().pendingCart).toBeFalsy());
  });

  it('restores a cart handed over on the super-flash-order surface', async () => {
    const handed = {
      surface: 'super-flash-order',
      items: [{ menuItemId: 'm2', name: 'Fries', price: 99, quantity: 2 }],
    };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));
    renderScreen();
    await waitFor(() => expect(screen.getAllByText('Fries').length).toBeGreaterThan(0));
  });

  it('does NOT restore a cart handed over on the plain spotmap-order surface (different shape, must not cross)', async () => {
    const handed = {
      surface: 'spotmap-order',
      items: [{ menuItemId: 'm2', name: 'Fries', price: 99, quantity: 2 }],
      isTakeaway: true,
    };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));
    renderScreen();
    await waitFor(() => expect(screen.getByText(/cart empty/i)).toBeInTheDocument());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/superFlashScreenCartHandoff.test.jsx`
Expected: FAIL — `CART_SURFACES.superFlashOrder` doesn't exist and `SuperFlashScreen` doesn't call `useCartHandoff` at all.

- [ ] **Step 3: Add the new surface**

In `client/src/services/cartHandoff.js`, inside `CART_SURFACES`, add (next to `spotMapOrder`, following the same doc-comment convention):

```js
  /**
   * Super Flash POS's punch screen — `SuperFlashScreen`, mounted by `SpotMapPage`
   * instead of `OrderScreen` when `settings.fastPos.punchScreen === 'super'`. Its
   * own entry because its payload shape differs from `spotMapOrder` (no `charges`,
   * no `isTakeaway` toggle — this screen is always counter/takeaway) — a cart
   * handed from one must not be poured into the other.
   */
  superFlashOrder: 'super-flash-order',
```

- [ ] **Step 4: Wire the hook into `SuperFlashScreen.jsx`**

Import `useCartHandoff` and `CART_SURFACES`, and add the call right after the `cart` state declaration from Task 4 Step 4:

```js
import { useCallback } from 'react';
import useCartHandoff from '../../../hooks/useCartHandoff.js';
import { CART_SURFACES } from '../../../services/cartHandoff.js';
// ...
  const [cart, setCart] = useState(initialCart);
  useCartHandoff(
    CART_SURFACES.superFlashOrder,
    { items: cart, customerName, customerPhone, skipKot },
    useCallback((handed) => {
      setCart(Array.isArray(handed.items) ? handed.items : []);
      setCustomerName(handed.customerName || '');
      setCustomerPhone(handed.customerPhone || '');
      setSkipKot(!!handed.skipKot);
    }, []),
  );
```

(`customerName`/`customerPhone`/`skipKot` state must already be declared above this call — reorder Task 4's state declarations if `cart` was declared before them.)

- [ ] **Step 5: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/superFlashScreenCartHandoff.test.jsx`
Expected: PASS, all 4.

- [ ] **Step 6: Commit**

```bash
git add client/src/services/cartHandoff.js client/src/pages/owner/spotmap/SuperFlashScreen.jsx client/src/pages/owner/spotmap/__tests__/superFlashScreenCartHandoff.test.jsx
git commit -m "feat(spotmap): carry offline cart handoff over to Super Flash POS, on its own surface"
```

---

### Task 6: Wire into `SpotMapPage`

**Files:**
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx:631-658`
- Test: `client/src/pages/owner/spotmap/__tests__/SpotMapSuperFlashPos.test.jsx`

**Interfaces:**
- Consumes: `SuperFlashScreen` (Task 4/5), `restaurant.settings.fastPos.punchScreen` (Task 1).

- [ ] **Step 1: Write the failing test**

Scaffolding copied from `SpotMapHome.test.jsx` (the file already covers "takeaway mode: no grid, shows New order button" at its own line ~161) — same mocks, `mockFastOrderMode` swapped for a `mockPunchScreen` sibling so both axes vary independently:

```jsx
// client/src/pages/owner/spotmap/__tests__/SpotMapSuperFlashPos.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: [] })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }),
}));

let mockPunchScreen = 'standard';

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    settings: {
      fastPos: { captureCustomer: true, punchScreen: mockPunchScreen },
      categoryColors: {},
      discounts: [],
      charges: [],
      fastOrderMode: 'takeaway',
    },
    paymentConfig: { upiId: null },
  }),
}));

vi.mock('../useParkedCarts.js', () => ({
  useParkedCarts: vi.fn(() => ({ parked: [], park: vi.fn(), resume: vi.fn(), remove: vi.fn() })),
}));

vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSpotMapData: vi.fn(() => ({
      tables: [],
      menu: [{ _id: 'm1', name: 'Cold Coffee', price: 120, category: 'Beverages', isAvailable: true }],
      favorites: [],
      loading: false,
      refresh: vi.fn(),
    })),
  };
});

vi.mock('../PendingApprovalBar.jsx', () => ({ default: () => null }));

import SpotMapPage from '../SpotMapPage.jsx';

describe('SpotMapPage — Super Flash POS punch screen selection', () => {
  beforeEach(() => { vi.clearAllMocks(); mockPunchScreen = 'standard'; });

  it('mounts SuperFlashHome (not OrderScreen) when punchScreen is super', () => {
    mockPunchScreen = 'super';
    render(<SpotMapPage />);
    fireEvent.click(screen.getByRole('button', { name: /new order/i }));
    // SuperFlashHome's search box; OrderScreen's is "Search items…" — distinct strings.
    expect(screen.getByPlaceholderText(/search menu items/i)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Search items…')).not.toBeInTheDocument();
  });

  it('mounts OrderScreen (standard) when punchScreen is standard', () => {
    mockPunchScreen = 'standard';
    render(<SpotMapPage />);
    fireEvent.click(screen.getByRole('button', { name: /new order/i }));
    expect(screen.getByPlaceholderText('Search items…')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/search menu items/i)).not.toBeInTheDocument();
  });

  it('mounts OrderScreen when punchScreen is unset (undefined defaults to standard)', () => {
    mockPunchScreen = undefined;
    render(<SpotMapPage />);
    fireEvent.click(screen.getByRole('button', { name: /new order/i }));
    expect(screen.getByPlaceholderText('Search items…')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SpotMapSuperFlashPos.test.jsx`
Expected: FAIL — `SpotMapPage` always renders `OrderScreen` in the takeaway branch today, regardless of `punchScreen`.

- [ ] **Step 3: Wire the branch**

In `SpotMapPage.jsx`, import `SuperFlashScreen` and branch on the setting at the `ordering` render (`:631-658`):

```jsx
import SuperFlashScreen from './SuperFlashScreen.jsx';
// ...
  if (fastOrderMode === 'takeaway') {
    if (ordering) {
      const punchScreen = restaurant?.settings?.fastPos?.punchScreen || 'standard';
      return (
        <div ref={fillRef} style={fillH ? { height: fillH } : undefined} className="flex flex-col">
          {punchScreen === 'super' ? (
            <SuperFlashScreen
              restaurantId={restaurantId}
              target={ordering}
              menu={menu}
              categoryColors={categoryColors}
              presetCharges={presetCharges}
              offers={offers}
              restaurant={restaurant}
              fastKeys={fastKeys}
              initialCart={resumedCart ?? []}
              onPunched={afterPunch}
              onBack={() => { setOrdering(null); setResumedCart(null); }}
              onHold={handleHold}
            />
          ) : (
            <OrderScreen
              fullscreen={fullscreen}
              restaurantId={restaurantId}
              target={ordering}
              menu={menu}
              favorites={favorites}
              categoryColors={categoryColors}
              fastOrderMode="takeaway"
              fastKeys={fastKeys}
              presetCharges={presetCharges}
              offers={offers}
              restaurant={restaurant}
              initialCart={resumedCart ?? []}
              onPunched={afterPunch}
              onBack={() => { setOrdering(null); setResumedCart(null); }}
              onHold={handleHold}
            />
          )}
        </div>
      );
    }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SpotMapSuperFlashPos.test.jsx`
Expected: PASS, both cases.

- [ ] **Step 5: Run the full spotmap suite to confirm no regression**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/`
Expected: same failure count as the pre-existing baseline (this codebase has known pre-existing spotmap failures — see `project_test_suites_cannot_complete`/`project_token_mode_pos` notes; confirm the count didn't INCREASE, not that it's zero).

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/spotmap/SpotMapPage.jsx client/src/pages/owner/spotmap/__tests__/SpotMapSuperFlashPos.test.jsx
git commit -m "feat(spotmap): wire Super Flash POS into the takeaway punch flow"
```

---

### Task 7: Auto-apply offers — price-override + combo, no new UI

Per the spec: price-override offers and auto-stacking combos must keep working automatically. This wasn't wired into Tasks 3-4 yet — `SuperFlashHome`'s cards show plain menu price, and `SuperFlashScreen`'s total ignores combo discounts entirely. This task closes that gap using the exact same utilities `OrderScreen.jsx` already uses (`evaluateOffers` from `./offerEligibility.js`, `resolveAutoCombos` from `./autoCombos.js`, both siblings of `OrderScreen.jsx` in `client/src/pages/owner/spotmap/`) — no new offer logic, just wiring the existing pure functions into the new components.

**Files:**
- Modify: `client/src/pages/owner/spotmap/SuperFlashHome.jsx` (price-override display on cards)
- Modify: `client/src/pages/owner/spotmap/SuperFlashScreen.jsx` (combo discount in total + `SettleSheet`'s `appliedCombos`/`total`)
- Test: `client/src/pages/owner/spotmap/__tests__/SuperFlashOffers.test.jsx`

**Interfaces:**
- Consumes: `evaluateOffers(offers, cartLines, itemsTotal)` and `resolveAutoCombos(comboOffers, cartLines)` — same signatures `OrderScreen.jsx:840-894` calls; read that block again before writing this task's code if the exact return shape (`{offerId, active, type, discountPreview, label}` for `evaluateOffers`; `{appliedCombos, totalDiscount}` for `resolveAutoCombos`) needs confirming.
- Produces: `SuperFlashHome` gains an `offers` prop (pass through from `SuperFlashScreen`) and shows the strikethrough/effective price for any item with an active `price_override` row, matching `OrderScreen.jsx:1976-1992`'s `hasOffer` display exactly (same markup/classes). `SuperFlashScreen`'s total and `SettleSheet` call subtract `autoCombo.totalDiscount` and pass `appliedCombos`, matching `OrderScreen.jsx:2847-2854`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/spotmap/__tests__/SuperFlashOffers.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import SuperFlashScreen from '../SuperFlashScreen.jsx';

const menu = [
  { _id: 'm1', name: 'Cold Coffee', price: 120, category: 'Beverages', isAvailable: true },
];

const priceOverrideOffer = {
  _id: 'off1', type: 'price_override', enabled: true,
  scope: { menuItemIds: ['m1'] }, overridePrice: 90,
};

const props = (over = {}) => ({
  restaurantId: 'r1',
  target: { label: 'Counter' },
  menu,
  categoryColors: {},
  presetCharges: [],
  offers: [priceOverrideOffer],
  restaurant: { _id: 'r1', settings: {} },
  fastKeys: {},
  initialCart: [],
  onPunched: () => {},
  onBack: () => {},
  onHold: () => {},
  ...over,
});

describe('Super Flash POS — auto-apply offers', () => {
  it('shows the dropped price on the card for an active price-override offer', () => {
    render(<SuperFlashScreen {...props()} />);
    expect(screen.getByText('₹90')).toBeInTheDocument(); // effective
    expect(screen.getByText('₹120')).toBeInTheDocument(); // struck-through base
  });

  it('adding the item prices the cart at the overridden price, not the base price', () => {
    render(<SuperFlashScreen {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    // Cart total reflects ₹90, not ₹120
    expect(screen.getByText(/₹90/)).toBeInTheDocument();
  });
});
```

(This test intentionally only covers `price_override` — write the equivalent combo-discount case only if `resolveAutoCombos`'s exact fixture shape is confirmed from `OrderScreen.jsx`'s own combo test, e.g. `orderScreenOffers.test.jsx`; copy a real combo fixture from there rather than inventing one, since a wrong shape would pass against a bug.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SuperFlashOffers.test.jsx`
Expected: FAIL — cards show ₹120 with no strikethrough; offers aren't evaluated at all yet.

- [ ] **Step 3: Wire `evaluateOffers` into `SuperFlashHome`**

Add `offers` to `SuperFlashHome`'s props, compute per-item effective price the same way `OrderScreen.jsx` does around `:840-861`, and render the strikethrough exactly as `OrderScreen.jsx:1976-1992` does (base price struck through, effective price highlighted, "offer" tag). Pass `offers={offers}` down from `SuperFlashScreen`.

- [ ] **Step 4: Wire `resolveAutoCombos` into `SuperFlashScreen`**

In `SuperFlashScreen.jsx`, compute `autoCombo` the same way `OrderScreen.jsx:883-893` does, subtract `autoCombo.totalDiscount` from the displayed total and the `SettleSheet` `total` prop, and pass `appliedCombos={autoCombo.appliedCombos}` to `SettleSheet`.

- [ ] **Step 5: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SuperFlashOffers.test.jsx`
Expected: PASS, both cases.

- [ ] **Step 6: Run the full Super Flash POS test set to confirm no regression**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SuperFlashHome.test.jsx src/pages/owner/spotmap/__tests__/SuperFlashScreen.test.jsx src/pages/owner/spotmap/__tests__/SuperFlashOffers.test.jsx src/pages/owner/spotmap/__tests__/SuperFlashScreenCartHandoff.test.jsx src/pages/owner/spotmap/__tests__/SpotMapSuperFlashPos.test.jsx`
Expected: all PASS.

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/owner/spotmap/SuperFlashHome.jsx client/src/pages/owner/spotmap/SuperFlashScreen.jsx client/src/pages/owner/spotmap/__tests__/SuperFlashOffers.test.jsx
git commit -m "feat(spotmap): auto-apply price-override offers and combos in Super Flash POS"
```

---

### Task 8: GST on the total

Another gap the self-review pass caught: `SuperFlashScreen`'s displayed total and its `SettleSheet` `total` prop are both currently plain `itemsTotal` — no GST. `OrderScreen.jsx:899-907` computes a GST-inclusive `payableTotal` via `gstOnBase` (`client/src/utils/orderBill.js`) and that's what both the on-screen total and `SettleSheet` are quoted. Skipping this would show staff and the customer a total that doesn't match what the server actually bills. `gstOnBase` returns falsy when the restaurant isn't GST-registered, so the existing `?? netTotal` fallback already handles that store correctly — nothing extra to gate on.

**Files:**
- Modify: `client/src/pages/owner/spotmap/SuperFlashScreen.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/SuperFlashScreenGst.test.jsx`

**Interfaces:**
- Consumes: `gstOnBase({ subtotal, exemptSubtotal, discount, chargesTotal, gstRatePercent })` from `client/src/utils/orderBill.js` — same import `OrderScreen.jsx:44` uses, returns `{ grandTotal, ... } | null`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/spotmap/__tests__/SuperFlashScreenGst.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import SuperFlashScreen from '../SuperFlashScreen.jsx';

const menu = [{ _id: 'm1', name: 'Cold Coffee', price: 100, category: 'Beverages', isAvailable: true }];

const props = (over = {}) => ({
  restaurantId: 'r1',
  target: { label: 'Counter' },
  menu,
  categoryColors: {},
  presetCharges: [],
  offers: [],
  fastKeys: {},
  initialCart: [],
  onPunched: () => {},
  onBack: () => {},
  onHold: () => {},
  ...over,
});

describe('Super Flash POS — GST on the total', () => {
  it('quotes a GST-inclusive total for a GST-registered store (5%)', () => {
    render(<SuperFlashScreen {...props({ restaurant: { _id: 'r1', settings: { gstRatePercent: 5 } } })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    expect(screen.getByText('₹105')).toBeInTheDocument();
  });

  it('quotes the plain item total for a store with no GST configured', () => {
    render(<SuperFlashScreen {...props({ restaurant: { _id: 'r1', settings: {} } })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    expect(screen.getByText('₹100')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SuperFlashScreenGst.test.jsx`
Expected: FAIL — first case shows ₹100, not ₹105 (no GST applied yet).

- [ ] **Step 3: Wire `gstOnBase` into the total**

In `SuperFlashScreen.jsx`, import `gstOnBase` and compute the payable total the same way `OrderScreen.jsx:896-907` does (with `offerDiscount` from Task 7's `evaluateOffers` row and `comboDiscount` from Task 7's `autoCombo`, both already in scope by this point in the plan):

```js
import { gstOnBase } from '../../../utils/orderBill.js';
// ...
  const netTotal = Math.max(0, itemsTotal - offerDiscount - comboDiscount);
  const cartGst = gstOnBase({
    subtotal: itemsTotal,
    exemptSubtotal: 0, // Super Flash POS has no open-item / tax-exempt line concept in v1
    discount: offerDiscount + comboDiscount,
    chargesTotal: 0, // no charges UI in Super Flash POS v1 — see spec's Out of Scope
    gstRatePercent: restaurant?.settings?.gstRatePercent,
  });
  const payableTotal = cartGst ? cartGst.grandTotal : netTotal;
```

Replace every place Task 4/7 displayed `rupee(itemsTotal)` (the desktop cart total, the mobile bar total, and `SettleSheet`'s `total` prop) with `rupee(payableTotal)` / `payableTotal` respectively. Leave `lineItems` on `SettleSheet` as the per-line prices (unchanged) — only the summary total changes.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SuperFlashScreenGst.test.jsx`
Expected: PASS, both cases.

- [ ] **Step 5: Run the full Super Flash POS test set to confirm no regression**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SuperFlashHome.test.jsx src/pages/owner/spotmap/__tests__/SuperFlashScreen.test.jsx src/pages/owner/spotmap/__tests__/SuperFlashOffers.test.jsx src/pages/owner/spotmap/__tests__/superFlashScreenCartHandoff.test.jsx src/pages/owner/spotmap/__tests__/SuperFlashScreenGst.test.jsx src/pages/owner/spotmap/__tests__/SpotMapSuperFlashPos.test.jsx`
Expected: all PASS. Note: Task 4's own test fixtures used `restaurant: { _id: 'r1', settings: {} }` (no `gstRatePercent`) — those totals stay unchanged by this task since `gstOnBase` falls back to `netTotal` there; if any assertion there hardcoded a total that happens to collide with a GST-adjusted number, fix the test, not this task's logic.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/spotmap/SuperFlashScreen.jsx client/src/pages/owner/spotmap/__tests__/SuperFlashScreenGst.test.jsx
git commit -m "feat(spotmap): quote a GST-inclusive total in Super Flash POS, matching OrderScreen"
```

---

## Manual verification (after all tasks, before calling this done)

Per the standing rule to only ever test on Sip & Kush or `restrobomb_test`: on `restrobomb_test`, seed or reuse a `takeaway`-mode restaurant, flip `settings.fastPos.punchScreen` to `'super'` via the new Settings radio, and walk through: search → tap a plain item (badge/stepper appears) → tap a variant item (`ItemPickerSheet` opens) → Pay → `SettleSheet` → cash payment → confirm → order appears on the token board, cart clears. Then flip back to `'standard'` and confirm `OrderScreen` still renders exactly as before (no regression).
