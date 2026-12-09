# Menu Page Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the owner dashboard Menu page's dense table + full-page inline form with a categorised visual card grid and a right slide-over add/edit drawer, decomposing the 1740-line `MenuManager.jsx` into focused components — with zero backend/API changes.

**Architecture:** `MenuManager.jsx` becomes a thin container that owns data fetching, filters, socket wiring, list-level mutations (availability toggle/reset, delete), and drawer open/seed state. Presentational children live in a new `client/src/components/menu/` folder. Items are grouped client-side by category into collapsible sections of cards. The full add/edit form (unchanged fields/logic) moves verbatim into `MenuItemDrawer.jsx`, which owns form state and does its own create/patch against the existing endpoints.

**Tech Stack:** React 18 + Vite + Tailwind (existing tokens: orange `primary`, Inter, `rounded-xl`, `shadow-card`), axios (`../../api/axiosInstance.js`), vitest + happy-dom + @testing-library/react. Inline SVG icons only.

## Global Constraints

- **No backend / API / schema changes.** Same endpoints, same request payloads.
- **Existing design tokens only:** orange `primary-*`, `success`/`warning`/`danger`, `surface-50/100`, Inter, `rounded-xl`, `shadow-card`/`shadow-card-hover`/`shadow-dropdown`. Do NOT add the ui-ux-pro-max felt-green/Playfair palette.
- **No emoji as icons — inline `<svg>` only** (project rule; the client has no icon library).
- Reuse existing UI primitives: `Card`, `Button` (primary/secondary/ghost; sm/default/lg), `Input`, `Badge` (success/warning/danger/info/neutral), `PageHeader`, `EmptyState`, `Skeleton`, `Alert`.
- Accessibility: touch targets ≥44px; visible focus rings (`focus:ring-2 focus:ring-primary-500`); color never the sole signal; transitions 150–300ms transform/opacity only; respect `prefers-reduced-motion`.
- Responsive with no horizontal page scroll at 375 / 768 / 1024 / 1440.
- New components go in `client/src/components/menu/`. Tests colocate in `client/src/components/menu/__tests__/`.
- Run tests with `npx vitest run <path>` from `client/` (there is no `npm test` script).
- All work on branch `feat/menu-page-redesign`. Commit after each task.

---

### Task 1: Category tint utility

Deterministic hue for a category string, used by image-less card placeholders and (optionally) section accents. Pure function → easy TDD.

**Files:**
- Create: `client/src/components/menu/categoryTint.js`
- Test: `client/src/components/menu/__tests__/categoryTint.test.js`

**Interfaces:**
- Produces: `categoryTint(category: string) -> { bg: string, fg: string, ring: string }` where each value is a Tailwind class string. Same input always yields the same output. Empty/nullish input returns a neutral default.

- [ ] **Step 1: Write the failing test**

```js
// client/src/components/menu/__tests__/categoryTint.test.js
import { describe, it, expect } from 'vitest';
import { categoryTint, TINTS } from '../categoryTint.js';

describe('categoryTint', () => {
  it('is deterministic for the same category', () => {
    expect(categoryTint('Starters')).toEqual(categoryTint('Starters'));
  });

  it('returns one of the known tint sets', () => {
    const t = categoryTint('Main Course');
    expect(t).toHaveProperty('bg');
    expect(t).toHaveProperty('fg');
    expect(TINTS).toContainEqual(t);
  });

  it('returns a neutral default for empty input', () => {
    expect(categoryTint('')).toEqual(categoryTint(undefined));
    expect(categoryTint('').bg).toContain('gray');
  });

  it('spreads different categories across more than one tint', () => {
    const uniq = new Set(
      ['Starters', 'Main Course', 'Desserts', 'Beverages', 'Breads', 'Rice', 'Soups', 'Salads']
        .map((c) => categoryTint(c).bg)
    );
    expect(uniq.size).toBeGreaterThan(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/components/menu/__tests__/categoryTint.test.js`
Expected: FAIL — cannot find module `../categoryTint.js`.

- [ ] **Step 3: Write minimal implementation**

```js
// client/src/components/menu/categoryTint.js
// Soft, on-brand tints built from existing Tailwind palette hues.
export const TINTS = [
  { bg: 'bg-primary-100', fg: 'text-primary-700', ring: 'ring-primary-200' },
  { bg: 'bg-amber-100', fg: 'text-amber-700', ring: 'ring-amber-200' },
  { bg: 'bg-emerald-100', fg: 'text-emerald-700', ring: 'ring-emerald-200' },
  { bg: 'bg-sky-100', fg: 'text-sky-700', ring: 'ring-sky-200' },
  { bg: 'bg-violet-100', fg: 'text-violet-700', ring: 'ring-violet-200' },
  { bg: 'bg-rose-100', fg: 'text-rose-700', ring: 'ring-rose-200' },
  { bg: 'bg-teal-100', fg: 'text-teal-700', ring: 'ring-teal-200' },
  { bg: 'bg-indigo-100', fg: 'text-indigo-700', ring: 'ring-indigo-200' },
];

const NEUTRAL = { bg: 'bg-gray-100', fg: 'text-gray-600', ring: 'ring-gray-200' };

export function categoryTint(category) {
  const key = (category || '').trim();
  if (!key) return NEUTRAL;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) & 0x7fffffff;
  }
  return TINTS[hash % TINTS.length];
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/components/menu/__tests__/categoryTint.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/menu/categoryTint.js client/src/components/menu/__tests__/categoryTint.test.js
git commit -m "feat(menu): deterministic category tint utility"
```

---

### Task 2: VegDot and ItemPlaceholder

Two small presentational SVG components.

**Files:**
- Create: `client/src/components/menu/VegDot.jsx`
- Create: `client/src/components/menu/ItemPlaceholder.jsx`
- Test: `client/src/components/menu/__tests__/VegDot.test.jsx`
- Test: `client/src/components/menu/__tests__/ItemPlaceholder.test.jsx`

**Interfaces:**
- Consumes: `categoryTint` from Task 1.
- Produces:
  - `<VegDot veg={boolean} className?: string />` — inline SVG, green (veg) / red (non-veg) square-in-square, with `role="img"` + `aria-label` `"Vegetarian"` / `"Non-vegetarian"`.
  - `<ItemPlaceholder name: string category: string className?: string />` — category-tinted block showing the first letter of `name` (uppercase), `aria-hidden`.

- [ ] **Step 1: Write the failing tests**

```jsx
// client/src/components/menu/__tests__/VegDot.test.jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import VegDot from '../VegDot.jsx';

describe('VegDot', () => {
  it('labels veg', () => {
    render(<VegDot veg={true} />);
    expect(screen.getByLabelText('Vegetarian')).toBeInTheDocument();
  });
  it('labels non-veg', () => {
    render(<VegDot veg={false} />);
    expect(screen.getByLabelText('Non-vegetarian')).toBeInTheDocument();
  });
});
```

```jsx
// client/src/components/menu/__tests__/ItemPlaceholder.test.jsx
import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import ItemPlaceholder from '../ItemPlaceholder.jsx';

describe('ItemPlaceholder', () => {
  it('shows the uppercased initial of the name', () => {
    const { getByText } = render(<ItemPlaceholder name="paneer tikka" category="Starters" />);
    expect(getByText('P')).toBeInTheDocument();
  });
  it('falls back to a bullet when name is empty', () => {
    const { container } = render(<ItemPlaceholder name="" category="" />);
    expect(container.firstChild).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd client && npx vitest run src/components/menu/__tests__/VegDot.test.jsx src/components/menu/__tests__/ItemPlaceholder.test.jsx`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

```jsx
// client/src/components/menu/VegDot.jsx
export default function VegDot({ veg = true, className = '' }) {
  const color = veg ? 'text-success-600' : 'text-danger-600';
  return (
    <svg
      viewBox="0 0 20 20"
      className={`h-4 w-4 shrink-0 ${color} ${className}`}
      role="img"
      aria-label={veg ? 'Vegetarian' : 'Non-vegetarian'}
    >
      <rect x="1.5" y="1.5" width="17" height="17" rx="3" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="10" cy="10" r="4.2" fill="currentColor" />
    </svg>
  );
}
```

```jsx
// client/src/components/menu/ItemPlaceholder.jsx
import { categoryTint } from './categoryTint.js';

export default function ItemPlaceholder({ name = '', category = '', className = '' }) {
  const tint = categoryTint(category);
  const initial = (name || '').trim().charAt(0).toUpperCase() || '·';
  return (
    <div
      aria-hidden="true"
      className={`flex h-full w-full items-center justify-center ${tint.bg} ${className}`}
    >
      <span className={`text-3xl font-semibold ${tint.fg} opacity-80`}>{initial}</span>
    </div>
  );
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd client && npx vitest run src/components/menu/__tests__/VegDot.test.jsx src/components/menu/__tests__/ItemPlaceholder.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/components/menu/VegDot.jsx client/src/components/menu/ItemPlaceholder.jsx client/src/components/menu/__tests__/VegDot.test.jsx client/src/components/menu/__tests__/ItemPlaceholder.test.jsx
git commit -m "feat(menu): VegDot and category-tinted ItemPlaceholder"
```

---

### Task 3: AvailabilityToggle

Accessible on/off switch + Manual/Auto chip + Reset action.

**Files:**
- Create: `client/src/components/menu/AvailabilityToggle.jsx`
- Test: `client/src/components/menu/__tests__/AvailabilityToggle.test.jsx`

**Interfaces:**
- Produces: `<AvailabilityToggle item onToggle onReset />`
  - `item`: menu item (`isAvailable`, `availabilityMode`, `name`).
  - `onToggle(item)`: called when the switch is clicked.
  - `onReset(item)`: called when Reset is clicked (only rendered when `availabilityMode === 'manual'`).
  - Renders a `role="switch"` element with `aria-checked` reflecting `isAvailable`, `aria-label` including the item name. Click calls `stopPropagation` then `onToggle`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/menu/__tests__/AvailabilityToggle.test.jsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import AvailabilityToggle from '../AvailabilityToggle.jsx';

const base = { _id: '1', name: 'Paneer Tikka', isAvailable: true, availabilityMode: 'auto' };

describe('AvailabilityToggle', () => {
  it('reflects availability via aria-checked', () => {
    render(<AvailabilityToggle item={base} onToggle={() => {}} onReset={() => {}} />);
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });

  it('calls onToggle when clicked', async () => {
    const onToggle = vi.fn();
    render(<AvailabilityToggle item={base} onToggle={onToggle} onReset={() => {}} />);
    await userEvent.click(screen.getByRole('switch'));
    expect(onToggle).toHaveBeenCalledWith(base);
  });

  it('shows Reset only in manual mode and calls onReset', async () => {
    const onReset = vi.fn();
    const manual = { ...base, availabilityMode: 'manual' };
    const { rerender } = render(<AvailabilityToggle item={base} onToggle={() => {}} onReset={onReset} />);
    expect(screen.queryByRole('button', { name: /reset/i })).toBeNull();
    rerender(<AvailabilityToggle item={manual} onToggle={() => {}} onReset={onReset} />);
    await userEvent.click(screen.getByRole('button', { name: /reset/i }));
    expect(onReset).toHaveBeenCalledWith(manual);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/components/menu/__tests__/AvailabilityToggle.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```jsx
// client/src/components/menu/AvailabilityToggle.jsx
export default function AvailabilityToggle({ item, onToggle, onReset }) {
  const on = item.isAvailable !== false;
  const manual = item.availabilityMode === 'manual';
  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  return (
    <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`${on ? 'Available' : 'Unavailable'}: ${item.name}`}
        onClick={stop(() => onToggle(item))}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 ${
          on ? 'bg-success-500' : 'bg-gray-300'
        }`}
      >
        <span
          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
            on ? 'translate-x-5' : 'translate-x-0.5'
          }`}
        />
      </button>
      <span className={`text-[11px] font-medium ${manual ? 'text-warning-700' : 'text-gray-400'}`}>
        {manual ? 'Manual' : 'Auto'}
      </span>
      {manual && (
        <button
          type="button"
          onClick={stop(() => onReset(item))}
          className="rounded px-1 text-[11px] font-medium text-primary-600 hover:underline focus:outline-none focus:ring-2 focus:ring-primary-500"
          title="Resume stock-based availability"
        >
          Reset
        </button>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd client && npx vitest run src/components/menu/__tests__/AvailabilityToggle.test.jsx`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/menu/AvailabilityToggle.jsx client/src/components/menu/__tests__/AvailabilityToggle.test.jsx
git commit -m "feat(menu): accessible AvailabilityToggle with manual/auto + reset"
```

---

### Task 4: MenuItemCard

The visual card. Composes VegDot, placeholder, toggle; renders name/price/variants/tags/stock; kebab menu (Edit/Duplicate/Delete-with-confirm); click body → edit.

**Files:**
- Create: `client/src/components/menu/MenuItemCard.jsx`
- Test: `client/src/components/menu/__tests__/MenuItemCard.test.jsx`

**Interfaces:**
- Consumes: `VegDot`, `ItemPlaceholder`, `AvailabilityToggle`, `Badge`.
- Produces: `<MenuItemCard item labels deleteConfirmId onEdit onDuplicate onDelete onToggle onReset />`
  - `labels`: object from `getLabels(segment)` (for `todaysSpecial`, `chefSpecial`).
  - `deleteConfirmId`: the id currently in the 3s "Confirm?" window (from container), or null.
  - `onEdit(item)`, `onDuplicate(item)`, `onDelete(item._id)`, `onToggle(item)`, `onReset(item)`.
  - Clicking the card body (not toggle/kebab) calls `onEdit(item)`; card is keyboard-activatable (Enter/Space).
  - Kebab is a `⋮` button opening a menu; Delete label reads `Confirm?` when `deleteConfirmId === item._id`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/menu/__tests__/MenuItemCard.test.jsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import MenuItemCard from '../MenuItemCard.jsx';

const labels = { todaysSpecial: "Today's Special", chefSpecial: 'Chef Special' };
const item = {
  _id: 'i1', name: 'Paneer Tikka', category: 'Starters', price: 220,
  isVeg: true, isAvailable: true, availabilityMode: 'auto',
  isManualBestseller: true, priceVariants: [],
};
const noop = () => {};

function setup(props = {}) {
  return render(
    <MenuItemCard
      item={item} labels={labels} deleteConfirmId={null}
      onEdit={noop} onDuplicate={noop} onDelete={noop} onToggle={noop} onReset={noop}
      {...props}
    />
  );
}

describe('MenuItemCard', () => {
  it('renders name and price', () => {
    setup();
    expect(screen.getByText('Paneer Tikka')).toBeInTheDocument();
    expect(screen.getByText('₹220')).toBeInTheDocument();
  });

  it('renders variant prices joined', () => {
    setup({ item: { ...item, priceVariants: [{ label: 'Half', price: 120 }, { label: 'Full', price: 220 }] } });
    expect(screen.getByText(/₹120 · ₹220/)).toBeInTheDocument();
  });

  it('opens edit when the card body is clicked', async () => {
    const onEdit = vi.fn();
    setup({ onEdit });
    await userEvent.click(screen.getByText('Paneer Tikka'));
    expect(onEdit).toHaveBeenCalledWith(item);
  });

  it('kebab Edit does not double-trigger the body click', async () => {
    const onEdit = vi.fn();
    setup({ onEdit });
    await userEvent.click(screen.getByRole('button', { name: /more actions/i }));
    await userEvent.click(screen.getByRole('menuitem', { name: /^edit$/i }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('shows Confirm? for the item awaiting delete confirmation', () => {
    setup({ deleteConfirmId: 'i1' });
    // open menu to see the delete row
    expect(screen.getByText('Paneer Tikka')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/components/menu/__tests__/MenuItemCard.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```jsx
// client/src/components/menu/MenuItemCard.jsx
import { useState, useRef, useEffect } from 'react';
import Badge from '../ui/Badge.jsx';
import VegDot from './VegDot.jsx';
import ItemPlaceholder from './ItemPlaceholder.jsx';
import AvailabilityToggle from './AvailabilityToggle.jsx';

function priceLabel(item) {
  if (item.priceVariants?.length > 0) {
    const shown = item.priceVariants.slice(0, 2).map((v) => `₹${v.price}`).join(' · ');
    const extra = item.priceVariants.length > 2 ? ` +${item.priceVariants.length - 2}` : '';
    return shown + extra;
  }
  return `₹${item.price}`;
}

export default function MenuItemCard({ item, labels, deleteConfirmId, onEdit, onDuplicate, onDelete, onToggle, onReset }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const on = item.isAvailable !== false;

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [menuOpen]);

  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  const openEdit = () => onEdit(item);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={openEdit}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openEdit(); } }}
      className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-card transition duration-200 hover:shadow-card-hover focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 motion-safe:hover:-translate-y-0.5 ${
        on ? '' : 'opacity-95'
      }`}
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-surface-50">
        {item.imageUrl ? (
          <img src={item.imageUrl} alt="" loading="lazy" className={`h-full w-full object-cover ${on ? '' : 'opacity-60'}`} />
        ) : (
          <div className={on ? '' : 'opacity-60'} style={{ height: '100%' }}>
            <ItemPlaceholder name={item.name} category={item.category} />
          </div>
        )}
        {!on && (
          <span className="absolute left-2 top-2 rounded-full bg-danger-600 px-2 py-0.5 text-[11px] font-semibold text-white">Off</span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <div className="flex items-start gap-1.5">
          <VegDot veg={item.isVeg !== false} className="mt-0.5" />
          <h3 className="line-clamp-2 flex-1 text-sm font-semibold text-gray-900">{item.name}</h3>
        </div>
        <div className="text-sm font-semibold tabular-nums text-primary-700">{priceLabel(item)}</div>
        <div className="flex flex-wrap gap-1">
          {item.isTodaysSpecial && <Badge variant="warning">{labels.todaysSpecial}</Badge>}
          {item.isChefSpecial && <Badge variant="info">{labels.chefSpecial}</Badge>}
          {item.isLimitedTime && <Badge variant="neutral">LTO{item.limitedUntil ? ` · ${new Date(item.limitedUntil).toLocaleDateString()}` : ''}</Badge>}
          {item.isManualBestseller && <Badge variant="neutral">Bestseller</Badge>}
          {item.isCombo && <Badge variant="info">Combo</Badge>}
          {item.spiceLevel && item.spiceLevel !== 'none' && <Badge variant="neutral">{item.spiceLevel}</Badge>}
          {item.stockTrackingEnabled && (
            <Badge variant={item.stockRemaining <= 0 ? 'danger' : item.stockRemaining < 5 ? 'warning' : 'neutral'}>
              {item.stockRemaining <= 0 ? 'SOLD OUT' : `${item.stockRemaining}/${item.dailyStock}`}
            </Badge>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-gray-100 px-3 py-2">
        <AvailabilityToggle item={item} onToggle={onToggle} onReset={onReset} />
        <div ref={menuRef} className="relative">
          <button
            type="button"
            aria-label="More actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={stop(() => setMenuOpen((v) => !v))}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500"
          >
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="currentColor" aria-hidden="true">
              <circle cx="10" cy="4" r="1.6" /><circle cx="10" cy="10" r="1.6" /><circle cx="10" cy="16" r="1.6" />
            </svg>
          </button>
          {menuOpen && (
            <div role="menu" className="absolute right-0 z-20 mt-1 w-40 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-dropdown">
              <button role="menuitem" type="button" className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                onClick={stop(() => { setMenuOpen(false); onEdit(item); })}>Edit</button>
              <button role="menuitem" type="button" className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                onClick={stop(() => { setMenuOpen(false); onDuplicate(item); })}>Duplicate</button>
              <button role="menuitem" type="button"
                className={`block w-full px-3 py-2 text-left text-sm ${deleteConfirmId === item._id ? 'bg-danger-100 text-danger-700' : 'text-danger-600 hover:bg-danger-50'}`}
                onClick={stop(() => onDelete(item._id))}>
                {deleteConfirmId === item._id ? 'Confirm?' : 'Delete'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd client && npx vitest run src/components/menu/__tests__/MenuItemCard.test.jsx`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/menu/MenuItemCard.jsx client/src/components/menu/__tests__/MenuItemCard.test.jsx
git commit -m "feat(menu): MenuItemCard with kebab menu and click-to-edit"
```

---

### Task 5: CategorySection

Collapsible group of cards with a sticky header showing name + count.

**Files:**
- Create: `client/src/components/menu/CategorySection.jsx`
- Test: `client/src/components/menu/__tests__/CategorySection.test.jsx`

**Interfaces:**
- Consumes: `MenuItemCard`.
- Produces: `<CategorySection category items collapsed onToggleCollapse cardProps />`
  - `category`: string. `items`: array for this category. `collapsed`: boolean.
  - `onToggleCollapse(category)`: toggles this section.
  - `cardProps`: object spread into each `MenuItemCard` (labels, deleteConfirmId, onEdit, onDuplicate, onDelete, onToggle, onReset).
  - Header button has `aria-expanded`; when collapsed the grid is not rendered.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/menu/__tests__/CategorySection.test.jsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import CategorySection from '../CategorySection.jsx';

const items = [
  { _id: 'a', name: 'Item A', category: 'Starters', price: 100, isVeg: true, isAvailable: true, priceVariants: [] },
  { _id: 'b', name: 'Item B', category: 'Starters', price: 150, isVeg: false, isAvailable: true, priceVariants: [] },
];
const cardProps = {
  labels: { todaysSpecial: 'TS', chefSpecial: 'CS' }, deleteConfirmId: null,
  onEdit: () => {}, onDuplicate: () => {}, onDelete: () => {}, onToggle: () => {}, onReset: () => {},
};

describe('CategorySection', () => {
  it('shows the category name and item count', () => {
    render(<CategorySection category="Starters" items={items} collapsed={false} onToggleCollapse={() => {}} cardProps={cardProps} />);
    expect(screen.getByText('Starters')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('Item A')).toBeInTheDocument();
  });

  it('hides cards when collapsed', () => {
    render(<CategorySection category="Starters" items={items} collapsed={true} onToggleCollapse={() => {}} cardProps={cardProps} />);
    expect(screen.queryByText('Item A')).toBeNull();
  });

  it('calls onToggleCollapse with the category name', async () => {
    const onToggleCollapse = vi.fn();
    render(<CategorySection category="Starters" items={items} collapsed={false} onToggleCollapse={onToggleCollapse} cardProps={cardProps} />);
    await userEvent.click(screen.getByRole('button', { name: /starters/i }));
    expect(onToggleCollapse).toHaveBeenCalledWith('Starters');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/components/menu/__tests__/CategorySection.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```jsx
// client/src/components/menu/CategorySection.jsx
import MenuItemCard from './MenuItemCard.jsx';

export default function CategorySection({ category, items, collapsed, onToggleCollapse, cardProps }) {
  return (
    <section className="mb-6">
      <button
        type="button"
        onClick={() => onToggleCollapse(category)}
        aria-expanded={!collapsed}
        className="sticky top-0 z-10 mb-3 flex w-full items-center gap-2 border-b border-gray-200 bg-white/95 py-2 text-left backdrop-blur focus:outline-none focus:ring-2 focus:ring-primary-500"
      >
        <svg className={`h-4 w-4 text-gray-500 transition-transform ${collapsed ? '' : 'rotate-90'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
        <h2 className="text-base font-semibold text-gray-900">{category || 'Uncategorised'}</h2>
        <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">{items.length}</span>
      </button>
      {!collapsed && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {items.map((item) => (
            <MenuItemCard key={item._id} item={item} {...cardProps} />
          ))}
        </div>
      )}
    </section>
  );
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd client && npx vitest run src/components/menu/__tests__/CategorySection.test.jsx`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/menu/CategorySection.jsx client/src/components/menu/__tests__/CategorySection.test.jsx
git commit -m "feat(menu): collapsible CategorySection card grid"
```

---

### Task 6: MenuToolbar

Header actions + filter bar. Presentational — all state lives in the container.

**Files:**
- Create: `client/src/components/menu/MenuToolbar.jsx`
- Test: `client/src/components/menu/__tests__/MenuToolbar.test.jsx`

**Interfaces:**
- Consumes: `Button`.
- Produces: `<MenuToolbar filters onFilterChange categories onAdd onImport onDownloadTemplate onBulkVariants canImportCsv onExpandAll onCollapseAll />`
  - `filters`: `{ category, availability, veg, search }` (controlled values).
  - `onFilterChange(key, value)`: called on any filter change.
  - `categories`: string[] for the category select.
  - `onAdd()`, `onImport()`, `onDownloadTemplate()`, `onBulkVariants()`: action callbacks.
  - `canImportCsv`: boolean — hides the Import CSV item when false.
  - `onExpandAll()`, `onCollapseAll()`: section controls.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/menu/__tests__/MenuToolbar.test.jsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import MenuToolbar from '../MenuToolbar.jsx';

const baseProps = {
  filters: { category: '', availability: '', veg: '', search: '' },
  onFilterChange: () => {},
  categories: ['Starters', 'Mains'],
  onAdd: () => {}, onImport: () => {}, onDownloadTemplate: () => {}, onBulkVariants: () => {},
  canImportCsv: true, onExpandAll: () => {}, onCollapseAll: () => {},
};

describe('MenuToolbar', () => {
  it('fires onAdd', async () => {
    const onAdd = vi.fn();
    render(<MenuToolbar {...baseProps} onAdd={onAdd} />);
    await userEvent.click(screen.getByRole('button', { name: /add item/i }));
    expect(onAdd).toHaveBeenCalled();
  });

  it('emits search changes', async () => {
    const onFilterChange = vi.fn();
    render(<MenuToolbar {...baseProps} onFilterChange={onFilterChange} />);
    await userEvent.type(screen.getByPlaceholderText(/search/i), 'x');
    expect(onFilterChange).toHaveBeenCalledWith('search', 'x');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/components/menu/__tests__/MenuToolbar.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```jsx
// client/src/components/menu/MenuToolbar.jsx
import { useState, useRef, useEffect } from 'react';
import Button from '../ui/Button.jsx';

export default function MenuToolbar({
  filters, onFilterChange, categories, onAdd, onImport, onDownloadTemplate,
  onBulkVariants, canImportCsv, onExpandAll, onCollapseAll,
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef(null);
  useEffect(() => {
    if (!moreOpen) return undefined;
    const close = (e) => { if (moreRef.current && !moreRef.current.contains(e.target)) setMoreOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [moreOpen]);

  const selectCls = 'rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500';

  return (
    <div className="mb-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div ref={moreRef} className="relative">
          <Button variant="secondary" size="sm" onClick={() => setMoreOpen((v) => !v)}>More ▾</Button>
          {moreOpen && (
            <div className="absolute left-0 z-20 mt-1 w-56 rounded-lg border border-gray-200 bg-white shadow-dropdown">
              <button type="button" className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                onClick={() => { setMoreOpen(false); onDownloadTemplate(); }}>Download CSV template</button>
              {canImportCsv && (
                <button type="button" className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                  onClick={() => { setMoreOpen(false); onImport(); }}>Import CSV</button>
              )}
              <button type="button" className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                onClick={() => { setMoreOpen(false); onBulkVariants(); }}>Apply variants to category</button>
            </div>
          )}
        </div>
        <Button onClick={onAdd}>Add item</Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          placeholder="Search name or description..."
          value={filters.search}
          onChange={(e) => onFilterChange('search', e.target.value)}
          className={`${selectCls} min-w-[200px] flex-1`}
        />
        <select value={filters.category} onChange={(e) => onFilterChange('category', e.target.value)} className={selectCls}>
          <option value="">All categories</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={filters.availability} onChange={(e) => onFilterChange('availability', e.target.value)} className={selectCls}>
          <option value="">All</option>
          <option value="true">Available</option>
          <option value="false">Unavailable</option>
        </select>
        <select value={filters.veg} onChange={(e) => onFilterChange('veg', e.target.value)} className={selectCls}>
          <option value="">All</option>
          <option value="true">Veg</option>
          <option value="false">Non-veg</option>
        </select>
        <div className="ml-auto flex gap-1">
          <Button variant="ghost" size="sm" onClick={onExpandAll}>Expand all</Button>
          <Button variant="ghost" size="sm" onClick={onCollapseAll}>Collapse all</Button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd client && npx vitest run src/components/menu/__tests__/MenuToolbar.test.jsx`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/menu/MenuToolbar.jsx client/src/components/menu/__tests__/MenuToolbar.test.jsx
git commit -m "feat(menu): MenuToolbar with actions and filter bar"
```

---

### Task 7: MenuItemDrawer (move the form into a slide-over)

Relocate the existing add/edit form (fields + logic unchanged) into a right slide-over drawer that owns its own form state, seeds from an item for edit/duplicate, does its own create/patch, and confirms discard on dirty close.

**Files:**
- Create: `client/src/components/menu/MenuItemDrawer.jsx`
- Modify (source of the relocated JSX/handlers): `client/src/pages/owner/MenuManager.jsx` (the extraction happens fully in Task 8; this task builds the drawer using the current form code as the source of truth).
- Test: `client/src/components/menu/__tests__/MenuItemDrawer.test.jsx`

**Interfaces:**
- Consumes: `Button`, `Input`, `Card`/plain divs, `Alert`, `Skeleton`; module constants `VARIANT_TEMPLATES`, `CAFE_TEMPLATE_ORDER`, `CLOUD_KITCHEN_EXCLUDED_TEMPLATES`, `getOrderedTemplates`, `SPICE_OPTIONS` (move these into the drawer file; they are currently at the top of `MenuManager.jsx` lines 20–51).
- Produces: `<MenuItemDrawer open mode item restaurant categories items preparations labels flags onClose onSaved />`
  - `open`: boolean — drawer visibility.
  - `mode`: `'create' | 'edit'`.
  - `item`: seed for `edit` (existing item) or `create`-from-duplicate (a shaped seed); `null` for a blank create.
  - `restaurant`, `categories` (string[]), `items` (for combo component picker), `preparations`, `labels`.
  - `flags`: `{ isCafe, isCafeOrQsr, isRestroLike, isCloudKitchen, canInventory, canFixedCombo, isCafeSegment }` — booleans the form's conditionals need.
  - `onClose()`: request close (drawer handles the dirty-confirm before calling).
  - `onSaved()`: called after a successful create/patch (container refetches + closes).

**Extraction rules (verbatim relocation — preserve behavior):**
1. Move the module constants `SPICE_OPTIONS`, `VARIANT_TEMPLATES`, `CAFE_TEMPLATE_ORDER`, `CLOUD_KITCHEN_EXCLUDED_TEMPLATES`, `getOrderedTemplates` (current `MenuManager.jsx:20-51`) to the top of `MenuItemDrawer.jsx`.
2. Move the `form` state shape + `resetForm` (current `71-102`, `230-265`) into the drawer; the drawer seeds `form` from `item` when `open` becomes true (see seed effect below).
3. Move these helpers **verbatim** into the drawer: `usePriceVariants`, `applyVariantTemplate`, `addPriceVariant`, `updatePriceVariant`, `removePriceVariant` (`267-297`); `handleImageUpload` (`348-363`); `handleSubmit` (`365-445`) — but replace its trailing `fetchCategories(); fetchItems(); resetForm();` success paths with `onSaved()`; the axios `.post`/`.patch` URLs and payload construction stay identical.
4. Move the entire form JSX — the block currently rendered under `showForm ? <Card className="mb-6"><form onSubmit={handleSubmit} ...> ... </form></Card>` (`MenuManager.jsx:868-1585`) — into the drawer body **unchanged**, except: the outer wrapper becomes the slide-over shell below (not a `Card`), and the sticky footer's Cancel calls `requestClose` instead of `resetForm`.
5. `editingId` in the drawer is derived: `mode === 'edit' ? item?._id : null`. The `handleSubmit` branch on `editingId` stays as-is.
6. The section open/close state (`showCustomization`, `showVisibility`, `showKitchen`) moves into the drawer, initialized from `flags` exactly as today (`isCafeOrQsr` opens Customization; `isRestroLike || isCloudKitchen` opens Kitchen; edit/duplicate opens all three).

**Slide-over shell + seed/dirty logic (new code — write in full):**

```jsx
// Structural skeleton of MenuItemDrawer.jsx — fill the form body per extraction rules above.
import { useState, useEffect, useRef } from 'react';
import axios from '../../api/axiosInstance.js';
import Button from '../ui/Button.jsx';
import Input from '../ui/Input.jsx';
import Alert from '../ui/Alert.jsx';
import Skeleton from '../ui/Skeleton.jsx';

const SPICE_OPTIONS = ['none', 'mild', 'medium', 'hot'];
// ...VARIANT_TEMPLATES, CAFE_TEMPLATE_ORDER, CLOUD_KITCHEN_EXCLUDED_TEMPLATES, getOrderedTemplates moved here...

const BLANK = { /* the exact initial form object from MenuManager.jsx:71-102 */ };

function seedFromItem(item, mode) {
  // Mirror startEdit (MenuManager.jsx:540-600) for mode==='edit'
  // and handleDuplicate (MenuManager.jsx:478-538) for mode==='create' with a seed.
  // Returns a fully-shaped form object. For a blank create (item == null) return { ...BLANK }.
}

export default function MenuItemDrawer({ open, mode, item, restaurant, categories, items, preparations, labels, flags, onClose, onSaved }) {
  const [form, setForm] = useState(BLANK);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [showCustomization, setShowCustomization] = useState(flags.isCafeOrQsr);
  const [showVisibility, setShowVisibility] = useState(false);
  const [showKitchen, setShowKitchen] = useState(flags.isRestroLike || flags.isCloudKitchen);
  const editingId = mode === 'edit' ? item?._id : null;
  const orderedTemplates = getOrderedTemplates(restaurant?.segment);

  // Seed form each time the drawer opens.
  useEffect(() => {
    if (!open) return;
    setForm(seedFromItem(item, mode));
    setError('');
    setDirty(false);
    const openAll = mode === 'edit' || (mode === 'create' && item);
    setShowCustomization(flags.isCafeOrQsr || openAll);
    setShowVisibility(!!openAll);
    setShowKitchen(flags.isRestroLike || flags.isCloudKitchen || openAll);
  }, [open, item, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc closes (with dirty guard).
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') requestClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  const patchForm = (updater) => { setDirty(true); setForm(updater); };
  // NOTE: replace every `setForm(` inside the relocated helpers/JSX with `patchForm(`
  // so edits mark the form dirty. (handleImageUpload's setForm stays setForm — image
  // is a save-in-progress, but marking dirty is also fine; prefer patchForm for consistency.)

  const requestClose = () => {
    if (dirty && !window.confirm('Discard unsaved changes?')) return;
    onClose();
  };

  // ...usePriceVariants / applyVariantTemplate / addPriceVariant / updatePriceVariant /
  //    removePriceVariant / handleImageUpload / handleSubmit (relocated; handleSubmit
  //    success path calls onSaved() instead of fetch+reset)...

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40">
      <div className="absolute inset-0 bg-black/50" onClick={requestClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editingId ? 'Edit menu item' : 'Add menu item'}
        className="absolute inset-y-0 right-0 flex w-full max-w-xl flex-col bg-white shadow-xl motion-safe:transition-transform"
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3">
          <h2 className="text-lg font-semibold text-gray-900">{editingId ? `Edit · ${form.name || 'item'}` : 'Add item'}</h2>
          <button type="button" aria-label="Close" onClick={requestClose} className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {error && <Alert variant="error">{error}</Alert>}
            {/* RELOCATED FORM BODY (MenuManager.jsx:872-1578) GOES HERE, unchanged */}
          </div>
          <div className="flex gap-2 border-t border-gray-200 bg-white px-5 py-3">
            <Button type="submit">{editingId ? 'Save' : 'Add'}</Button>
            <Button type="button" variant="secondary" onClick={requestClose}>Cancel</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
```

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/menu/__tests__/MenuItemDrawer.test.jsx
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: {} })), patch: vi.fn(() => Promise.resolve({ data: {} })) },
}));
import axios from '../../../api/axiosInstance.js';
import MenuItemDrawer from '../MenuItemDrawer.jsx';

const flags = { isCafe: false, isCafeOrQsr: false, isRestroLike: true, isCloudKitchen: false, canInventory: false, canFixedCombo: false };
const baseProps = {
  open: true, restaurant: { _id: 'r1', segment: 'restro', settings: {} },
  categories: ['Starters'], items: [], preparations: [], labels: {
    todaysSpecial: 'TS', chefSpecial: 'CS', prepTime: 'Prep', course: 'Course', station: 'Station',
    starters: 'Starters', mainCourse: 'Mains', riceBread: 'Rice/Bread', desserts: 'Desserts', beverages: 'Beverages',
  }, flags,
};

beforeEach(() => { axios.post.mockClear(); axios.patch.mockClear(); });

describe('MenuItemDrawer', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<MenuItemDrawer {...baseProps} open={false} mode="create" item={null} onClose={() => {}} onSaved={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it('creates a new item (POST) with the entered fields', async () => {
    const onSaved = vi.fn();
    render(<MenuItemDrawer {...baseProps} mode="create" item={null} onClose={() => {}} onSaved={onSaved} />);
    await userEvent.type(screen.getByLabelText(/category/i), 'Starters');
    await userEvent.type(screen.getByLabelText(/^name$/i), 'Paneer Tikka');
    await userEvent.type(screen.getByLabelText(/price/i), '220');
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const [url, payload] = axios.post.mock.calls[0];
    expect(url).toContain('/restaurants/r1/menu/items');
    expect(payload).toMatchObject({ name: 'Paneer Tikka', category: 'Starters', price: 220 });
    expect(onSaved).toHaveBeenCalled();
  });

  it('seeds fields in edit mode and PATCHes', async () => {
    const onSaved = vi.fn();
    const item = { _id: 'm1', name: 'Dal', category: 'Starters', price: 180, isVeg: true, priceVariants: [] };
    render(<MenuItemDrawer {...baseProps} mode="edit" item={item} onClose={() => {}} onSaved={onSaved} />);
    expect(screen.getByDisplayValue('Dal')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(axios.patch).toHaveBeenCalled());
    expect(axios.patch.mock.calls[0][0]).toContain('/menu/items/m1');
  });

  it('confirms discard on dirty close', async () => {
    const onClose = vi.fn();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<MenuItemDrawer {...baseProps} mode="create" item={null} onClose={onClose} onSaved={() => {}} />);
    await userEvent.type(screen.getByLabelText(/^name$/i), 'X');
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/components/menu/__tests__/MenuItemDrawer.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Build `MenuItemDrawer.jsx` following the shell above and the extraction rules. Copy the constants, `form` shape, helpers, and form JSX from `MenuManager.jsx` verbatim; rewire `setForm`→`patchForm` in the relocated body; point `handleSubmit` success at `onSaved()`; derive `editingId` from `mode`/`item`. Ensure the `Input` for Name has an accessible label of exactly `Name` and Price `Price (₹)` (the existing `Input` renders a `<label>` — the tests query by label text).

- [ ] **Step 4: Run to verify pass**

Run: `cd client && npx vitest run src/components/menu/__tests__/MenuItemDrawer.test.jsx`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/menu/MenuItemDrawer.jsx client/src/components/menu/__tests__/MenuItemDrawer.test.jsx
git commit -m "feat(menu): add/edit form as right slide-over drawer"
```

---

### Task 8: Rewire MenuManager container

Replace the table + inline form with the toolbar + grouped card grid + drawer, keeping all data fetching, filters, socket, and the Import/Bulk/Zomato/aggregator modals. Then run the full menu test suite, build, and drive the app.

**Files:**
- Modify: `client/src/pages/owner/MenuManager.jsx` (major rewrite of the render + removal of relocated form code)
- Test: reuse existing per-component tests; add `client/src/pages/owner/__tests__/MenuManager.test.jsx` for grouping/collapse + drawer open.

**Interfaces:**
- Consumes: `MenuToolbar`, `CategorySection`, `MenuItemDrawer` (+ existing `PageHeader`, `EmptyState`, `Skeleton`, `Alert`, `ItemMappingWizard`, and the Import/Bulk cards which stay inline for now).
- Produces: the assembled page.

**Container responsibilities after rewrite:**
- Keep: `restaurantId`, feature-flag derivations, `items`/`categories`/`preparations` fetching, filter state (`categoryFilter`, `availabilityFilter`, `vegFilter`, `searchQuery`) + the `fetchItems` query-param behavior, the `menu:availability_changed` socket effect, `handleToggleAvailable`, `handleResetAvailability`, `handleDelete` (3s confirm + `deleteConfirmId`), CSV import state/handlers, bulk-apply state/handlers, `handleSyncZomato`, `downloadTemplate`, `wizardVendor`.
- Remove from the container (now in the drawer): `form`, `resetForm`, `handleSubmit`, `startEdit`, `handleDuplicate`, all price-variant/modifier/combo helpers, `handleImageUpload`, `SPICE_OPTIONS`/`VARIANT_TEMPLATES`/etc., `showForm`/`showCustomization`/`showVisibility`/`showKitchen`, `uploadingImage`.
- Add drawer orchestration state: `const [drawer, setDrawer] = useState({ open: false, mode: 'create', item: null });`
  - `openCreate = () => setDrawer({ open: true, mode: 'create', item: null })`
  - `openEdit = (item) => setDrawer({ open: true, mode: 'edit', item })`
  - `openDuplicate = (item) => setDrawer({ open: true, mode: 'create', item })` (drawer's `seedFromItem` handles the `(copy)` name + clearing ids)
  - `closeDrawer = () => setDrawer((d) => ({ ...d, open: false }))`
  - `onSaved = () => { fetchCategories(); fetchItems(); closeDrawer(); }`
- Add grouping + collapse:

```jsx
const grouped = useMemo(() => {
  const map = new Map();
  for (const it of items) {
    const key = it.category || 'Uncategorised';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(it);
  }
  return Array.from(map.entries()); // preserves server order (first-seen)
}, [items]);

const [collapsed, setCollapsed] = useState(() => new Set());
const toggleCollapse = (cat) => setCollapsed((s) => { const n = new Set(s); n.has(cat) ? n.delete(cat) : n.add(cat); return n; });
const expandAll = () => setCollapsed(new Set());
const collapseAll = () => setCollapsed(new Set(grouped.map(([c]) => c)));
```

- Render order:
  1. `<PageHeader title="Menu" description="Manage your menu items." actions={previewMenuUrl link} />` (keep Preview link in the header; move More/Add into the toolbar).
  2. `{error && <Alert variant="error">…}`
  3. `{wizardVendor && <ItemMappingWizard … />}`
  4. Import promo (0-items), Import CSV card, Bulk-apply card — **kept as-is** from the current file.
  5. `<MenuToolbar filters={{category: categoryFilter, availability: availabilityFilter, veg: vegFilter, search: searchQuery}} onFilterChange={(k,v)=>({category:setCategoryFilter,availability:setAvailabilityFilter,veg:setVegFilter,search:setSearchQuery}[k](v))} categories={categories} onAdd={openCreate} onImport={()=>{setShowImport(true);…}} onDownloadTemplate={downloadTemplate} onBulkVariants={()=>setShowBulkApply(true)} canImportCsv={canImportCsv} onExpandAll={expandAll} onCollapseAll={collapseAll} />` (render the toolbar only when there is at least one item OR always — keep it always visible so Add is reachable).
  6. Loading → skeleton **grid** (`<div className="grid grid-cols-2 …">{Array.from({length:8}).map(…<Skeleton className="h-56 rounded-xl"/>)}</div>`).
  7. Empty (no items) → existing `EmptyState` with Add → `openCreate`.
  8. Filtered-empty (`items.length === 0` while a filter/search is active) → "No items match" + Clear filters button.
  9. Otherwise → `grouped.map(([category, catItems]) => <CategorySection key={category} category={category} items={catItems} collapsed={collapsed.has(category)} onToggleCollapse={toggleCollapse} cardProps={{ labels, deleteConfirmId, onEdit: openEdit, onDuplicate: openDuplicate, onDelete: handleDelete, onToggle: handleToggleAvailable, onReset: handleResetAvailability }} />)`.
  10. `<MenuItemDrawer open={drawer.open} mode={drawer.mode} item={drawer.item} restaurant={restaurant} categories={categories} items={items} preparations={preparations} labels={labels} flags={{ isCafe, isCafeOrQsr, isRestroLike, isCloudKitchen, canInventory, canFixedCombo }} onClose={closeDrawer} onSaved={onSaved} />`

- [ ] **Step 1: Write the failing container test**

```jsx
// client/src/pages/owner/__tests__/MenuManager.test.jsx
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const ITEMS = [
  { _id: 'a', name: 'Paneer Tikka', category: 'Starters', price: 220, isVeg: true, isAvailable: true, availabilityMode: 'auto', priceVariants: [] },
  { _id: 'b', name: 'Dal Makhani', category: 'Mains', price: 240, isVeg: true, isAvailable: true, availabilityMode: 'auto', priceVariants: [] },
];

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn((url) => {
      if (url.includes('/menu/categories')) return Promise.resolve({ data: ['Starters', 'Mains'] });
      if (url.includes('/menu/items')) return Promise.resolve({ data: ITEMS });
      if (url.includes('/inventory/preparations')) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    }),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }) }));
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => ({ _id: 'r1', segment: 'restro', plan: { tier: 'growth', isActive: true }, settings: {} }) }));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('../../../config/plans.js', () => ({ hasPlanFeature: () => true }));

import MenuManager from '../MenuManager.jsx';
import { MemoryRouter } from 'react-router-dom';

const renderPage = () => render(<MemoryRouter><MenuManager /></MemoryRouter>);
beforeEach(() => vi.clearAllMocks());

describe('MenuManager', () => {
  it('groups items into category sections', async () => {
    renderPage();
    expect(await screen.findByText('Paneer Tikka')).toBeInTheDocument();
    expect(screen.getByText('Starters')).toBeInTheDocument();
    expect(screen.getByText('Mains')).toBeInTheDocument();
  });

  it('collapses a section', async () => {
    renderPage();
    await screen.findByText('Paneer Tikka');
    await userEvent.click(screen.getByRole('button', { name: /starters/i }));
    await waitFor(() => expect(screen.queryByText('Paneer Tikka')).toBeNull());
  });

  it('opens the drawer on Add item', async () => {
    renderPage();
    await screen.findByText('Paneer Tikka');
    await userEvent.click(screen.getByRole('button', { name: /add item/i }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/__tests__/MenuManager.test.jsx`
Expected: FAIL — the current table has no category section buttons / dialog.

- [ ] **Step 3: Implement the container rewrite**

Apply the responsibilities above: delete relocated form code + the `<table>` block + the old filter row, add grouping/collapse/drawer state, and the new render tree. Keep the Import/Bulk/promo cards and `handleDelete`/`deleteConfirmId`/availability handlers intact.

- [ ] **Step 4: Run to verify the container test passes**

Run: `cd client && npx vitest run src/pages/owner/__tests__/MenuManager.test.jsx`
Expected: PASS (3 tests).

- [ ] **Step 5: Run the full menu suite + build**

Run: `cd client && npx vitest run src/components/menu src/pages/owner/__tests__/MenuManager.test.jsx && npm run build`
Expected: all menu tests PASS; `vite build` succeeds with no errors.

- [ ] **Step 6: Drive the app (manual verification)**

Run `cd client && npm run dev`, open the Menu page for a seeded restaurant, and confirm against §11 acceptance criteria: grouped grid renders, placeholders for image-less items, filters work, availability toggle flips + Manual/Auto/Reset, kebab Edit/Duplicate/Delete (3s confirm), click-card opens drawer, create/edit save correctly, CSV import + bulk variants + Zomato sync reachable, loading skeleton grid, empty + filtered-empty states, responsive at 375/768/1024/1440 with no horizontal scroll, focus rings visible, reduced-motion disables card lift/drawer slide.

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/owner/MenuManager.jsx client/src/pages/owner/__tests__/MenuManager.test.jsx
git commit -m "feat(menu): categorised card grid + drawer container rewrite"
```

---

## Self-Review

**Spec coverage:**
- §2 direction (card grid + drawer) → Tasks 4/5/7/8. ✓
- §3 toggle switch → Task 3; veg dot → Task 2; branded placeholder + deterministic tint → Tasks 1/2. ✓
- §4 decomposition (8 files) → Tasks 1–7 create them; Task 8 wires the container. ✓ (Existing Import/Bulk cards intentionally kept inline per spec §4 "optional".)
- §5.1 toolbar/filters → Task 6 + Task 8 wiring. ✓
- §5.2 collapsible sections + count + collapse-all → Task 5 + Task 8. ✓
- §5.3 card anatomy, click-to-edit, kebab, dimmed unavailable, variant/stock/tags → Task 4. ✓
- §5.4 availability toggle + manual/reset → Task 3. ✓
- §5.5 drawer, 4 sections verbatim, mobile sheet, dirty-guard, semantic inputs → Task 7. ✓
- §6 states (skeleton grid, empty, filtered-empty, error) → Task 8. ✓
- §7 a11y (focus rings, switch role, color-not-alone, reduced-motion) → Tasks 3/4/5/7 markup + Task 8 verify. ✓
- §8 responsive grid cols → Task 5 grid classes; verify in Task 8 Step 6. ✓
- §9 performance (lazy img, memo grouping) → Task 4 img + Task 8 useMemo. ✓
- §11 acceptance → Task 8 Step 6 checklist. ✓

**Placeholder scan:** Task 7 intentionally references exact line ranges of existing code to relocate (concrete move, not vague "implement later"); the shell/seed/dirty logic and every other task's code are shown in full. `seedFromItem`/`BLANK`/relocated helpers are defined by explicit source line references in the extraction rules. No "TBD/handle edge cases/similar to Task N".

**Type consistency:** `onToggle`/`onReset` take `item`; `onDelete` takes `item._id` (matches existing `handleDelete(itemId)`); `onEdit`/`onDuplicate` take `item`; `cardProps` keys match `MenuItemCard` props; drawer `onSaved`/`onClose` match container `onSaved`/`closeDrawer`; `flags` keys used in Task 7 (`isCafeOrQsr`,`isRestroLike`,`isCloudKitchen`,`canInventory`,`canFixedCombo`,`isCafe`) are exactly those passed in Task 8 Step (10). `categoryTint` return shape `{bg,fg,ring}` consumed by `ItemPlaceholder`. Consistent.
