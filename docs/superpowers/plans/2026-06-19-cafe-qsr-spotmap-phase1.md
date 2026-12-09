# Cafe/QSR Spot-Map Order-Taking — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the flag-gated spot-map-first order-taking experience for cafe/QSR — a colour-coded spot map home with a Spot↔Counter toggle, a 2-tap punch (favorites-first item grid + live cart), a running-order view, and counter mode with live tokens — without touching the existing screens.

**Architecture:** A new per-restaurant flag `spotMapOrdering` (superadmin-toggled, default-on for new cafe/qsr) gates a new `SpotMapPage` via a route gate that mirrors `InventoryRouteGate`. The new page reuses existing data endpoints (`/menu/items`, `/orders/active-by-table`, `/orders/manual`, `/orders`) and the existing `createOrder`/KOT path — Phase 1 is almost entirely additive frontend plus two small backend edits (the flag + superadmin toggle).

**Tech Stack:** Node ESM + Express + Mongoose (`node --test`); React + Vite + Tailwind + Zustand; Vitest + Testing Library (node 22 x64).

## Global Constraints

- **ES modules** throughout server. Spec §12.
- **Server tests:** `node --test`; DB tests prefix `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`. (Local env quirk — mongodb-memory-server can't exec its own binary.)
- **Client tests:** Vitest + Testing Library, run from `client/`, node 22 x64.
- **No emoji in UI — real inline `<svg>` icons only.** Spec §13 (standing project rule).
- **Additive + reversible:** do NOT modify the existing `QsrPosPage.jsx` / `TableMapPage.jsx` / KDS. The new experience is a separate page gated by `restaurant.flags.spotMapOrdering`. Spec §2.
- **Flag default:** new cafe/qsr restaurants → `spotMapOrdering: true`; everyone else → false (off). Superadmin can toggle per restaurant. Spec §2.
- **Order creation reuses `POST /restaurants/:rid/orders/manual`** (existing `createManualOrder`) — spot order = `{ tableId }`; counter/takeaway = `{ orderType:'counter', isTakeaway }`. KOT already auto-prints server-side.
- **Customer capture off by default** in the fast/counter flow. Spec §10.
- **Colour language:** green=free · amber=making(received/preparing) · blue=ready · grey=bill asked · orange=takeaway/token. Spec §3.

---

## File Structure

**Server — modify:**
- `server/src/models/Restaurant.js` — add `flags.spotMapOrdering`
- `server/src/controllers/auth.controller.js` — default flag on register (cafe/qsr)
- `server/src/controllers/superadmin.controller.js` — default flag on createRestaurant + accept `flags` in updateRestaurant
- Tests: `server/src/controllers/spotMapFlag.test.js`

**Client — create:**
- `client/src/pages/owner/spotmap/spotIcons.jsx` — inline-SVG icons
- `client/src/pages/owner/spotmap/useSpotMapData.js` — data hooks (menu, favorites, active tables, active counter orders)
- `client/src/pages/owner/spotmap/ItemGridCart.jsx` — item grid + live cart + punch (shared by spot & counter)
- `client/src/pages/owner/spotmap/SpotGrid.jsx` — colour-coded tiles + legend + takeaway lane
- `client/src/pages/owner/spotmap/RunningOrderSheet.jsx` — occupied-spot running order
- `client/src/pages/owner/spotmap/CounterMode.jsx` — counter punching + live token strip + park
- `client/src/pages/owner/spotmap/SpotMapPage.jsx` — host: mode toggle + composes the above
- `client/src/pages/owner/SpotMapRouteGate.jsx` — flag gate

**Client — modify:**
- `client/src/App.jsx` — gate the cafe/qsr take-order route
- `client/src/pages/superadmin/RestaurantDetailPage.jsx` — flag toggle UI
- `client/src/api/superadmin.js` (or the existing superadmin API module) — flag patch helper

---

## Task 1: `spotMapOrdering` flag + creation defaults

**Files:**
- Modify: `server/src/models/Restaurant.js` (the `flags` subdoc, ~line 358)
- Modify: `server/src/controllers/auth.controller.js` (register `Restaurant.create`, ~line 108)
- Modify: `server/src/controllers/superadmin.controller.js` (createRestaurant)
- Test: `server/src/controllers/spotMapFlag.test.js`

**Interfaces:**
- Produces: `Restaurant.flags.spotMapOrdering` (Boolean, default false). New cafe/qsr restaurants created with it `true`.

- [ ] **Step 1: Write the failing test** (DB-backed)

```javascript
// server/src/controllers/spotMapFlag.test.js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('spotMapOrdering flag', () => {
  let mongoServer, Restaurant;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('flag defaults to false when unset', async () => {
    const r = await Restaurant.create({ name: 'X', owner: { name: 'O', email: 'a@b.c', phone: '1', passwordHash: 'h' }, segment: 'restro' });
    assert.equal(r.flags.spotMapOrdering, false);
  });
  test('flag can be set true at creation', async () => {
    const r = await Restaurant.create({ name: 'Y', owner: { name: 'O', email: 'd@b.c', phone: '2', passwordHash: 'h' }, segment: 'cafe', flags: { spotMapOrdering: true } });
    assert.equal(r.flags.spotMapOrdering, true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/spotMapFlag.test.js`
Expected: FAIL — `r.flags.spotMapOrdering` is `undefined` (field absent).

- [ ] **Step 3: Add the flag to the schema**

In `server/src/models/Restaurant.js`, change the `flags` subdoc:
```javascript
    flags: {
      unifiedInventory: { type: Boolean, default: false },
      unifiedInventoryPage: { type: Boolean, default: false },
      spotMapOrdering: { type: Boolean, default: false },
    },
```

- [ ] **Step 4: Default the flag on at creation (register)**

In `server/src/controllers/auth.controller.js`, in the `register` `Restaurant.create({...})`, add a `flags` line after `segment: segmentVal,`:
```javascript
    segment: segmentVal,
    flags: (segmentVal === 'cafe' || segmentVal === 'qsr') ? { spotMapOrdering: true } : {},
```

In `server/src/controllers/superadmin.controller.js` `createRestaurant`, set the same on the created restaurant (match the local segment variable name used there): add `flags: (segment === 'cafe' || segment === 'qsr') ? { spotMapOrdering: true } : {},` to the create payload.

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/spotMapFlag.test.js`
Expected: PASS (2 tests). Also `node --check src/controllers/auth.controller.js src/controllers/superadmin.controller.js`.

- [ ] **Step 6: Commit**

```bash
git add server/src/models/Restaurant.js server/src/controllers/auth.controller.js server/src/controllers/superadmin.controller.js server/src/controllers/spotMapFlag.test.js
git commit -m "feat(spotmap): add spotMapOrdering flag, default-on for new cafe/qsr"
```

---

## Task 2: Superadmin flag toggle (backend)

**Files:**
- Modify: `server/src/controllers/superadmin.controller.js` (`updateRestaurant`)
- Test: add to `server/src/controllers/spotMapFlag.test.js`

**Interfaces:**
- Produces: `PATCH /api/v1/superadmin/restaurants/:id` accepts `{ flags: { spotMapOrdering: boolean } }` and persists it (whitelisted keys only).

- [ ] **Step 1: Write the failing test** (append, pure unit on the sanitizer — but updateRestaurant needs req/res; use a DB-backed call)

```javascript
test('updateRestaurant persists a whitelisted flag', async () => {
  const Restaurant2 = (await import('../models/Restaurant.js')).default;
  const { updateRestaurant } = await import('./superadmin.controller.js');
  const r = await Restaurant2.create({ name: 'Z', owner: { name: 'O', email: 'z@b.c', phone: '9', passwordHash: 'h' }, segment: 'cafe' });
  let body = null;
  const req = { params: { id: r._id.toString() }, body: { flags: { spotMapOrdering: true, hackerKey: true } }, user: { role: 'root' } };
  const res = { status() { return this; }, json(b) { body = b; return this; } };
  await updateRestaurant(req, res, (e) => { if (e) throw e; });
  const fresh = await Restaurant2.findById(r._id).lean();
  assert.equal(fresh.flags.spotMapOrdering, true);
  assert.equal(fresh.flags.hackerKey, undefined); // non-whitelisted dropped
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/spotMapFlag.test.js`
Expected: FAIL — `flags.spotMapOrdering` not persisted (updateRestaurant ignores `flags`).

- [ ] **Step 3: Extend `updateRestaurant` to accept whitelisted flags**

In `server/src/controllers/superadmin.controller.js` `updateRestaurant`, where the `update` object is assembled (alongside the existing `suspend` handling), add:
```javascript
  const FLAG_WHITELIST = ['spotMapOrdering', 'unifiedInventory', 'unifiedInventoryPage'];
  if (req.body.flags && typeof req.body.flags === 'object') {
    for (const key of Object.keys(req.body.flags)) {
      if (FLAG_WHITELIST.includes(key) && typeof req.body.flags[key] === 'boolean') {
        update[`flags.${key}`] = req.body.flags[key];
      }
    }
  }
```
(Use the same `update` object / `$set` mechanism the function already uses to persist changes. If it uses `findByIdAndUpdate(id, update)`, dotted keys work directly.)

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/spotMapFlag.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/superadmin.controller.js server/src/controllers/spotMapFlag.test.js
git commit -m "feat(spotmap): superadmin can toggle restaurant feature flags (whitelisted)"
```

---

## Task 3: Superadmin flag toggle (client UI)

**Files:**
- Modify: `client/src/pages/superadmin/RestaurantDetailPage.jsx` (Overview tab)
- Test: `client/src/pages/superadmin/__tests__/RestaurantDetailFlags.test.jsx`

**Interfaces:**
- Consumes: `PATCH /superadmin/restaurants/:id` with `{ flags: { spotMapOrdering } }`.
- Produces: a Feature-Flags card with a `spotMapOrdering` checkbox that PATCHes and refetches.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/superadmin/__tests__/RestaurantDetailFlags.test.jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import FlagsCard from '../FlagsCard.jsx';

describe('FlagsCard', () => {
  it('renders the spot map ordering toggle reflecting current state', () => {
    render(<FlagsCard restaurant={{ _id: 'r1', flags: { spotMapOrdering: true } }} onToggle={() => {}} />);
    const cb = screen.getByLabelText(/spot map ordering/i);
    expect(cb).toBeChecked();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/RestaurantDetailFlags.test.jsx`
Expected: FAIL — `FlagsCard` module not found.

- [ ] **Step 3: Create the FlagsCard component**

```jsx
// client/src/pages/superadmin/FlagsCard.jsx
const FLAGS = [
  { key: 'spotMapOrdering', label: 'Spot map ordering (cafe/QSR)' },
  { key: 'unifiedInventoryPage', label: 'Unified inventory page' },
];

export default function FlagsCard({ restaurant, onToggle }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white p-5">
      <h3 className="mb-3 text-sm font-semibold text-gray-700">Feature flags</h3>
      <div className="space-y-3">
        {FLAGS.map((f) => (
          <label key={f.key} className="flex items-center gap-3 text-sm text-gray-700">
            <input
              type="checkbox"
              aria-label={f.label}
              checked={restaurant.flags?.[f.key] ?? false}
              onChange={(e) => onToggle(f.key, e.target.checked)}
              className="rounded border-gray-300"
            />
            {f.label}
          </label>
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/RestaurantDetailFlags.test.jsx`
Expected: PASS.

- [ ] **Step 5: Wire FlagsCard into RestaurantDetailPage with a PATCH handler**

In `client/src/pages/superadmin/RestaurantDetailPage.jsx`, import `FlagsCard` and render it in the Overview tab next to the plan/segment cards. Add the handler (use the page's existing superadmin axios instance + refetch fn — match the names already in the file):
```jsx
import FlagsCard from './FlagsCard.jsx';
// inside the Overview component, with `restaurant` + `refetch` already in scope:
const handleFlagToggle = async (flag, value) => {
  try {
    await api.patch(`/superadmin/restaurants/${restaurant._id}`, { flags: { [flag]: value } });
    refetch();
  } catch (e) {
    alert(e?.response?.data?.error || 'Failed to update flag');
  }
};
// in JSX:
<FlagsCard restaurant={restaurant} onToggle={handleFlagToggle} />
```

- [ ] **Step 6: Verify build + commit**

Run: `cd client && npm run build` → success.
```bash
git add client/src/pages/superadmin/FlagsCard.jsx client/src/pages/superadmin/RestaurantDetailPage.jsx client/src/pages/superadmin/__tests__/RestaurantDetailFlags.test.jsx
git commit -m "feat(spotmap): superadmin UI toggle for spotMapOrdering flag"
```

---

## Task 4: Spot-map icons (inline SVG, no emoji)

**Files:**
- Create: `client/src/pages/owner/spotmap/spotIcons.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/spotIcons.test.jsx`

**Interfaces:**
- Produces: named exports `PlusIcon, MinusIcon, CheckIcon, ReceiptIcon, ClockIcon, SearchIcon, ParkIcon, CashIcon` — each renders an `<svg>` accepting `className`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/spotmap/__tests__/spotIcons.test.jsx
import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { PlusIcon, CheckIcon } from '../spotIcons.jsx';

describe('spotIcons', () => {
  it('renders svg, no emoji/text', () => {
    const { container } = render(<PlusIcon className="w-5 h-5" />);
    expect(container.querySelector('svg')).toBeTruthy();
    expect(container.textContent).toBe('');
  });
  it('CheckIcon renders svg', () => {
    const { container } = render(<CheckIcon />);
    expect(container.querySelector('svg')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/spotIcons.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Create the icons**

```jsx
// client/src/pages/owner/spotmap/spotIcons.jsx
function Svg({ className = 'w-5 h-5', children }) {
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}
export function PlusIcon(p) { return <Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>; }
export function MinusIcon(p) { return <Svg {...p}><path d="M5 12h14" /></Svg>; }
export function CheckIcon(p) { return <Svg {...p}><path d="M20 6 9 17l-5-5" /></Svg>; }
export function ReceiptIcon(p) { return <Svg {...p}><path d="M6 2h12v20l-3-2-3 2-3-2-3 2z" /><path d="M9 7h6M9 11h6" /></Svg>; }
export function ClockIcon(p) { return <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Svg>; }
export function SearchIcon(p) { return <Svg {...p}><circle cx="11" cy="11" r="7" /><path d="m21 21-4-4" /></Svg>; }
export function ParkIcon(p) { return <Svg {...p}><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></Svg>; }
export function CashIcon(p) { return <Svg {...p}><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></Svg>; }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/spotIcons.test.jsx`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/spotIcons.jsx client/src/pages/owner/spotmap/__tests__/spotIcons.test.jsx
git commit -m "feat(spotmap): inline-SVG icon set (no emoji)"
```

---

## Task 5: Data hook + status→colour helper

**Files:**
- Create: `client/src/pages/owner/spotmap/useSpotMapData.js`
- Test: `client/src/pages/owner/spotmap/__tests__/spotStatus.test.js`

**Interfaces:**
- Produces:
  - `statusColor(status)` → `{ key, label, dot, border, tint, text }` for `free|received|preparing|ready|pending_bill|takeaway`.
  - `useSpotMapData(restaurantId)` → `{ tables, menu, favorites, counterOrders, loading, refresh }`. `tables` from `GET /restaurants/:rid/orders/active-by-table`; `menu` from `GET /restaurants/:rid/menu/items`; `favorites` from `GET /restaurants/me/frequent-items` (falls back to `menu` when empty); `counterOrders` from `GET /restaurants/:rid/orders?status=received,preparing,ready&scope=counter` filtered client-side to exclude served/delivered/cancelled.

- [ ] **Step 1: Write the failing test** (pure: `statusColor`)

```javascript
// client/src/pages/owner/spotmap/__tests__/spotStatus.test.js
import { describe, it, expect } from 'vitest';
import { statusColor } from '../useSpotMapData.js';

describe('statusColor', () => {
  it('free is green', () => { expect(statusColor('free').key).toBe('free'); expect(statusColor('free').label).toMatch(/free/i); });
  it('preparing maps to making (amber)', () => { expect(statusColor('preparing').label).toMatch(/making/i); });
  it('ready is blue', () => { expect(statusColor('ready').label).toMatch(/ready/i); });
  it('pending_bill maps to bill asked', () => { expect(statusColor('pending_bill').label).toMatch(/bill/i); });
  it('unknown falls back to free', () => { expect(statusColor('weird').key).toBe('free'); });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/spotStatus.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the helper + hook**

```javascript
// client/src/pages/owner/spotmap/useSpotMapData.js
import { useState, useEffect, useCallback } from 'react';
import axios from '../../../api/axiosInstance.js';

const COLORS = {
  free:        { key: 'free',     label: 'Free',      dot: '#22c55e', border: '#22c55e', tint: '#ffffff', text: '#16a34a' },
  received:    { key: 'making',   label: 'Making',    dot: '#f59e0b', border: '#f59e0b', tint: '#fffbeb', text: '#b45309' },
  preparing:   { key: 'making',   label: 'Making',    dot: '#f59e0b', border: '#f59e0b', tint: '#fffbeb', text: '#b45309' },
  ready:       { key: 'ready',    label: 'Ready',     dot: '#3b82f6', border: '#3b82f6', tint: '#eff6ff', text: '#1d4ed8' },
  pending_bill:{ key: 'bill',     label: 'Bill asked',dot: '#6b7280', border: '#6b7280', tint: '#ffffff', text: '#374151' },
  takeaway:    { key: 'takeaway', label: 'Takeaway',  dot: '#fb923c', border: '#fb923c', tint: '#fff7ed', text: '#c2410c' },
};

export function statusColor(status) {
  return COLORS[status] || COLORS.free;
}

export function useSpotMapData(restaurantId) {
  const [tables, setTables] = useState([]);
  const [menu, setMenu] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [counterOrders, setCounterOrders] = useState([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(() => {
    if (!restaurantId) return;
    Promise.allSettled([
      axios.get(`/restaurants/${restaurantId}/orders/active-by-table`),
      axios.get(`/restaurants/${restaurantId}/menu/items`),
      axios.get(`/restaurants/me/frequent-items`),
      axios.get(`/restaurants/${restaurantId}/orders`, { params: { status: 'received,preparing,ready', scope: 'counter' } }),
    ]).then(([t, m, f, o]) => {
      const menuItems = m.status === 'fulfilled' ? (Array.isArray(m.value.data) ? m.value.data : m.value.data.items || []) : [];
      setTables(t.status === 'fulfilled' ? (t.value.data.tables || t.value.data || []) : []);
      setMenu(menuItems);
      const fav = f.status === 'fulfilled' && Array.isArray(f.value.data) ? f.value.data : [];
      setFavorites(fav.length ? fav : menuItems);
      const orders = o.status === 'fulfilled' ? (o.value.data.orders || o.value.data || []) : [];
      setCounterOrders(orders.filter((x) => x.orderType === 'counter' && x.status !== 'served' && x.status !== 'delivered' && x.status !== 'cancelled'));
    }).finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { refresh(); }, [refresh]);

  return { tables, menu, favorites, counterOrders, loading, refresh };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/spotStatus.test.js`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/useSpotMapData.js client/src/pages/owner/spotmap/__tests__/spotStatus.test.js
git commit -m "feat(spotmap): data hook + status->colour helper"
```

---

## Task 6: ItemGridCart (item grid + live cart + punch)

**Files:**
- Create: `client/src/pages/owner/spotmap/ItemGridCart.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/ItemGridCart.test.jsx`

**Interfaces:**
- Consumes: `spotIcons`; props `{ restaurantId, menu, favorites, target, onPunched }` where `target` is `{ tableId }` (spot) or `{ counter: true, isTakeaway }` (counter/takeaway).
- Produces: `ItemGridCart` default export. Renders favorites-first grid (tap to add, tap again +1), live cart with steppers + total, PUNCH button. On punch, POSTs `/restaurants/:rid/orders/manual` with the target payload, then calls `onPunched(order)` and clears the cart.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/spotmap/__tests__/ItemGridCart.test.jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
vi.mock('../../../../api/axiosInstance.js', () => ({ default: { post: vi.fn(() => Promise.resolve({ data: { tokenNumber: 7 } })) } }));
import axios from '../../../../api/axiosInstance.js';
import ItemGridCart from '../ItemGridCart.jsx';

const menu = [{ _id: 'm1', name: 'Cappuccino', price: 180, category: 'Coffee' }];

describe('ItemGridCart', () => {
  it('tap item adds it to the cart (name now appears in grid + cart)', async () => {
    render(<ItemGridCart restaurantId="r1" menu={menu} favorites={menu} target={{ tableId: 't1' }} onPunched={() => {}} />);
    expect(screen.getAllByText('Cappuccino')).toHaveLength(1); // grid only
    fireEvent.click(screen.getByText('Cappuccino'));
    await waitFor(() => expect(screen.getAllByText('Cappuccino')).toHaveLength(2)); // grid + cart line
  });
  it('punch posts the order with tableId and calls onPunched', async () => {
    const onPunched = vi.fn();
    render(<ItemGridCart restaurantId="r1" menu={menu} favorites={menu} target={{ tableId: 't1' }} onPunched={onPunched} />);
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/orders/manual', expect.objectContaining({ tableId: 't1', items: expect.any(Array) })));
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/ItemGridCart.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the component**

```jsx
// client/src/pages/owner/spotmap/ItemGridCart.jsx
import { useState, useMemo } from 'react';
import axios from '../../../api/axiosInstance.js';
import { PlusIcon, MinusIcon, CheckIcon, SearchIcon } from './spotIcons.jsx';

const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;

export default function ItemGridCart({ restaurantId, menu, favorites, target, onPunched }) {
  const [cat, setCat] = useState('favorites');
  const [q, setQ] = useState('');
  const [cart, setCart] = useState([]); // { menuItemId, name, price, quantity }
  const [placing, setPlacing] = useState(false);

  const categories = useMemo(() => ['favorites', 'all', ...Array.from(new Set((menu || []).map((m) => m.category).filter(Boolean)))], [menu]);
  const shown = useMemo(() => {
    let list = cat === 'favorites' ? favorites : menu;
    if (cat !== 'favorites' && cat !== 'all') list = menu.filter((m) => m.category === cat);
    if (q.trim()) list = (menu).filter((m) => m.name.toLowerCase().includes(q.trim().toLowerCase()));
    return (list || []).filter((m) => m.isAvailable !== false);
  }, [cat, q, menu, favorites]);

  const qtyOf = (id) => cart.find((c) => c.menuItemId === id)?.quantity || 0;
  const add = (m) => setCart((c) => {
    const i = c.findIndex((x) => x.menuItemId === m._id);
    if (i >= 0) { const n = [...c]; n[i] = { ...n[i], quantity: n[i].quantity + 1 }; return n; }
    return [...c, { menuItemId: m._id, name: m.name, price: m.price, quantity: 1 }];
  });
  const dec = (id) => setCart((c) => c.flatMap((x) => x.menuItemId === id ? (x.quantity > 1 ? [{ ...x, quantity: x.quantity - 1 }] : []) : [x]));
  const total = cart.reduce((s, c) => s + c.price * c.quantity, 0);

  async function punch() {
    if (placing || cart.length === 0) return;
    setPlacing(true);
    try {
      const payload = { items: cart.map((c) => ({ menuItemId: c.menuItemId, quantity: c.quantity, price: c.price })) };
      if (target.tableId) payload.tableId = target.tableId;
      else { payload.orderType = 'counter'; payload.isTakeaway = !!target.isTakeaway; }
      const { data } = await axios.post(`/restaurants/${restaurantId}/orders/manual`, payload);
      setCart([]);
      onPunched?.(data);
    } catch (e) {
      alert(e?.response?.data?.error || 'Failed to punch order');
    } finally { setPlacing(false); }
  }

  return (
    <div className="flex h-full">
      <div className="flex-[1.7] p-3 border-r border-gray-200 overflow-y-auto">
        <div className="flex items-center gap-2 mb-2 bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm">
          <SearchIcon className="w-4 h-4 text-gray-400" />
          <input className="flex-1 outline-none" placeholder="Search item" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex gap-2 mb-3 flex-wrap">
          {categories.map((c) => (
            <button key={c} onClick={() => setCat(c)} className={`rounded-full px-3 py-1.5 text-sm font-bold ${cat === c ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-700'}`}>
              {c === 'favorites' ? '★ Favorites' : c === 'all' ? 'All' : c}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          {shown.map((m) => (
            <button key={m._id} onClick={() => add(m)} className={`relative text-left bg-white rounded-xl overflow-hidden border-2 ${qtyOf(m._id) ? 'border-blue-600' : 'border-gray-200'}`}>
              <div className="h-14 bg-gradient-to-br from-amber-200 to-rose-300" style={m.imageUrl ? { backgroundImage: `url(${m.imageUrl})`, backgroundSize: 'cover' } : undefined} />
              <div className="p-2"><div className="text-[13px] font-semibold leading-tight">{m.name}</div><div className="text-[15px] font-black">{rupee(m.price)}</div></div>
              <span className={`absolute top-1.5 right-1.5 w-6 h-6 rounded-full flex items-center justify-center font-black text-xs text-white ${qtyOf(m._id) ? 'bg-blue-600' : 'bg-green-500'}`}>{qtyOf(m._id) || '+'}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 p-3 bg-white flex flex-col">
        <div className="font-black text-[15px] mb-2">Cart</div>
        <div className="flex-1 overflow-y-auto">
          {cart.length === 0 && <div className="text-gray-400 text-sm">Tap items to add…</div>}
          {cart.map((c) => (
            <div key={c.menuItemId} className="flex items-center justify-between py-2 border-b border-gray-100">
              <div className="text-sm"><b>{c.name}</b><div className="text-gray-400 text-xs">{rupee(c.price)}</div></div>
              <div className="flex items-center gap-2">
                <button onClick={() => dec(c.menuItemId)} className="w-7 h-7 rounded-lg bg-gray-100 flex items-center justify-center"><MinusIcon className="w-4 h-4" /></button>
                <b>{c.quantity}</b>
                <button onClick={() => add({ _id: c.menuItemId, name: c.name, price: c.price })} className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center"><PlusIcon className="w-4 h-4" /></button>
              </div>
            </div>
          ))}
        </div>
        <div className="border-t-2 border-dashed border-gray-200 pt-2 flex justify-between text-xl font-black"><span>Total</span><span>{rupee(total)}</span></div>
        <button onClick={punch} disabled={placing || cart.length === 0} className="mt-2 w-full bg-green-600 disabled:opacity-50 text-white rounded-2xl py-4 text-lg font-black flex items-center justify-center gap-2">
          <CheckIcon className="w-5 h-5" /> {placing ? 'Punching…' : 'PUNCH · KOT prints'}
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/ItemGridCart.test.jsx`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/ItemGridCart.jsx client/src/pages/owner/spotmap/__tests__/ItemGridCart.test.jsx
git commit -m "feat(spotmap): item grid + live cart + punch (shared spot/counter)"
```

---

## Task 7: SpotGrid (colour tiles + legend + takeaway lane)

**Files:**
- Create: `client/src/pages/owner/spotmap/SpotGrid.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/SpotGrid.test.jsx`

**Interfaces:**
- Consumes: `statusColor` (Task 5); props `{ tables, counterOrders, onTapSpot, onNewTakeaway, onTapToken }`.
- Produces: `SpotGrid` default export. Renders the always-visible colour KEY, a grid of spot tiles (colour by `statusColor(table.status)`, showing number + status label + items/₹/name when occupied), and a takeaway/token lane (one tile per `counterOrders` entry + a ＋ NEW button). `onTapSpot(table)` fires for any tile; `onNewTakeaway()` for ＋ NEW; `onTapToken(order)` for a token tile.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/spotmap/__tests__/SpotGrid.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import SpotGrid from '../SpotGrid.jsx';

const tables = [
  { tableId: 't1', tableNumber: 1, status: 'free' },
  { tableId: 't2', tableNumber: 2, status: 'preparing', runningTotal: 420, orderNumber: 'ORD-2', customerName: 'Ravi' },
];

describe('SpotGrid', () => {
  it('shows the colour key and tiles', () => {
    render(<SpotGrid tables={tables} counterOrders={[]} onTapSpot={() => {}} onNewTakeaway={() => {}} onTapToken={() => {}} />);
    expect(screen.getByText(/KEY/i)).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('Making')).toBeInTheDocument();
  });
  it('tapping a free tile calls onTapSpot', () => {
    const onTapSpot = vi.fn();
    render(<SpotGrid tables={tables} counterOrders={[]} onTapSpot={onTapSpot} onNewTakeaway={() => {}} onTapToken={() => {}} />);
    fireEvent.click(screen.getByText('1'));
    expect(onTapSpot).toHaveBeenCalledWith(tables[0]);
  });
  it('NEW takeaway button fires its handler', () => {
    const onNew = vi.fn();
    render(<SpotGrid tables={tables} counterOrders={[]} onTapSpot={() => {}} onNewTakeaway={onNew} onTapToken={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /new/i }));
    expect(onNew).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SpotGrid.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement SpotGrid**

```jsx
// client/src/pages/owner/spotmap/SpotGrid.jsx
import { statusColor } from './useSpotMapData.js';
import { PlusIcon } from './spotIcons.jsx';

const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;
const KEY = ['free', 'preparing', 'ready', 'pending_bill', 'takeaway'];

export default function SpotGrid({ tables, counterOrders, onTapSpot, onNewTakeaway, onTapToken }) {
  return (
    <div>
      {/* always-visible colour key */}
      <div className="flex gap-3 flex-wrap items-center bg-white border border-gray-200 rounded-lg px-3 py-2 mb-3 text-xs font-bold">
        <span className="text-gray-500">KEY:</span>
        {KEY.map((s) => { const c = statusColor(s); return (
          <span key={s} className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm" style={{ background: c.dot }} /> {c.label}</span>
        ); })}
      </div>

      <div className="grid grid-cols-4 gap-2.5">
        {tables.map((t) => { const c = statusColor(t.status); const occupied = t.status && t.status !== 'free'; return (
          <button key={t.tableId} onClick={() => onTapSpot(t)} className="text-left rounded-xl bg-white border-2 p-3 min-h-[84px]" style={{ borderColor: '#e5e7eb', borderTopWidth: 7, borderTopColor: c.border, background: c.tint }}>
            <div className="text-[22px] font-black text-gray-900">{t.tableNumber}</div>
            <div className="text-xs font-bold" style={{ color: c.text }}>{c.label.toUpperCase()}</div>
            {occupied && (t.runningTotal != null) && <div className="text-xs text-gray-600 mt-0.5">{rupee(t.runningTotal)}</div>}
            {occupied && t.customerName && <div className="text-[11px] text-gray-400">{t.customerName}</div>}
          </button>
        ); })}
      </div>

      {/* takeaway / token lane */}
      <div className="mt-3.5 rounded-xl bg-orange-50 border-2 border-dashed border-orange-300 p-2.5">
        <div className="text-xs font-extrabold text-orange-700 tracking-wide">TAKEAWAY / TOKENS</div>
        <div className="flex gap-2 mt-2 flex-wrap">
          {counterOrders.map((o) => { const c = statusColor(o.status); return (
            <button key={o._id} onClick={() => onTapToken(o)} className="rounded-lg px-3 py-2 min-w-[70px] text-center border-2" style={{ borderColor: c.border, background: c.tint }}>
              <div className="text-[11px]" style={{ color: c.text }}>TOKEN</div>
              <div className="text-xl font-black">{o.tokenNumber ? `T-${o.tokenNumber}` : o.orderNumber}</div>
              <div className="text-[11px] font-bold" style={{ color: c.text }}>{c.label.toUpperCase()}</div>
            </button>
          ); })}
          <button onClick={onNewTakeaway} className="rounded-lg px-3 py-2 min-w-[70px] bg-green-600 text-white flex flex-col items-center justify-center font-extrabold">
            <PlusIcon className="w-6 h-6" /><span className="text-[11px]">NEW</span>
          </button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SpotGrid.test.jsx`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/SpotGrid.jsx client/src/pages/owner/spotmap/__tests__/SpotGrid.test.jsx
git commit -m "feat(spotmap): colour-coded spot grid + legend + takeaway lane"
```

---

## Task 8: RunningOrderSheet (occupied-spot view)

**Files:**
- Create: `client/src/pages/owner/spotmap/RunningOrderSheet.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/RunningOrderSheet.test.jsx`

**Interfaces:**
- Consumes: `spotIcons`; props `{ table, onAddItems, onBill, onClose }`.
- Produces: `RunningOrderSheet` default export. Shows the table's status, customer/total, and three big actions — Add items (`onAddItems`), Bill (`onBill`), Close (`onClose`). (Item-line detail comes from a follow-up fetch in Phase 2; Phase 1 shows the summary from the table payload.)

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/spotmap/__tests__/RunningOrderSheet.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import RunningOrderSheet from '../RunningOrderSheet.jsx';

const table = { tableId: 't2', tableNumber: 2, status: 'preparing', runningTotal: 420, customerName: 'Ravi' };

describe('RunningOrderSheet', () => {
  it('shows running total and Add items, fires onAddItems', () => {
    const onAddItems = vi.fn();
    render(<RunningOrderSheet table={table} onAddItems={onAddItems} onBill={() => {}} onClose={() => {}} />);
    expect(screen.getByText(/₹420/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /add items/i }));
    expect(onAddItems).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/RunningOrderSheet.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement RunningOrderSheet**

```jsx
// client/src/pages/owner/spotmap/RunningOrderSheet.jsx
import { statusColor } from './useSpotMapData.js';
import { PlusIcon, ReceiptIcon } from './spotIcons.jsx';

const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;

export default function RunningOrderSheet({ table, onAddItems, onBill, onClose }) {
  const c = statusColor(table.status);
  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center sm:justify-center bg-black/30" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4" style={{ background: c.tint }}>
          <div>
            <div className="text-2xl font-black">Spot {table.tableNumber}</div>
            {table.customerName && <div className="text-xs text-gray-500">{table.customerName}</div>}
          </div>
          <div className="text-white font-extrabold text-xs px-3 py-1.5 rounded-full" style={{ background: c.border }}>{c.label.toUpperCase()}</div>
        </div>
        <div className="px-4 py-3 flex justify-between text-lg font-black"><span>Running total</span><span>{rupee(table.runningTotal)}</span></div>
        <div className="flex gap-2 p-3 border-t border-gray-100">
          <button onClick={onAddItems} className="flex-[2] flex items-center justify-center gap-2 bg-blue-600 text-white rounded-xl py-4 text-base font-extrabold"><PlusIcon className="w-5 h-5" /> Add items</button>
          <button onClick={onBill} className="flex-1 flex flex-col items-center gap-1 bg-gray-100 rounded-xl py-3 text-sm font-extrabold"><ReceiptIcon className="w-5 h-5" /> Bill</button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/RunningOrderSheet.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/RunningOrderSheet.jsx client/src/pages/owner/spotmap/__tests__/RunningOrderSheet.test.jsx
git commit -m "feat(spotmap): running-order sheet for occupied spots"
```

---

## Task 9: SpotMapPage host + mode toggle + counter mode

**Files:**
- Create: `client/src/pages/owner/spotmap/CounterMode.jsx`
- Create: `client/src/pages/owner/spotmap/SpotMapPage.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/SpotMapPage.test.jsx`

**Interfaces:**
- Consumes: `useSpotMapData`, `SpotGrid`, `ItemGridCart`, `RunningOrderSheet`.
- Produces: `CounterMode` ({ restaurantId, menu, favorites, counterOrders, onPunched }) — renders a live-token strip + `ItemGridCart` with `target={{counter:true,isTakeaway:true}}`. `SpotMapPage` default export — mode toggle (Spot/Counter); Spot mode shows `SpotGrid`; tapping a free tile opens `ItemGridCart` for that spot, an occupied tile opens `RunningOrderSheet`; after punch returns to the grid and refreshes.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/spotmap/__tests__/SpotMapPage.test.jsx
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }) }));
vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return { ...actual, useSpotMapData: () => ({ tables: [{ tableId: 't1', tableNumber: 1, status: 'free' }], menu: [], favorites: [], counterOrders: [], loading: false, refresh: vi.fn() }) };
});
import SpotMapPage from '../SpotMapPage.jsx';

describe('SpotMapPage', () => {
  it('renders the mode toggle and the spot grid by default', async () => {
    render(<SpotMapPage />);
    expect(screen.getByRole('button', { name: /counter/i })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SpotMapPage.test.jsx`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement CounterMode**

```jsx
// client/src/pages/owner/spotmap/CounterMode.jsx
import { statusColor } from './useSpotMapData.js';
import ItemGridCart from './ItemGridCart.jsx';

export default function CounterMode({ restaurantId, menu, favorites, counterOrders, onPunched }) {
  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 p-2.5 bg-white border-b border-gray-200 overflow-x-auto">
        <span className="text-[11px] font-extrabold text-gray-500 whitespace-nowrap">LIVE TOKENS</span>
        {counterOrders.map((o) => { const c = statusColor(o.status); return (
          <div key={o._id} className="rounded-lg px-2.5 py-1.5 min-w-[58px] text-center border-2" style={{ borderColor: c.border, background: c.tint }}>
            <div className="text-base font-black">{o.tokenNumber ? `T-${o.tokenNumber}` : o.orderNumber}</div>
            <div className="text-[10px] font-bold" style={{ color: c.text }}>{c.label.toUpperCase()}</div>
          </div>
        ); })}
        {counterOrders.length === 0 && <span className="text-xs text-gray-400">none yet</span>}
      </div>
      <div className="flex-1 min-h-0">
        <ItemGridCart restaurantId={restaurantId} menu={menu} favorites={favorites} target={{ counter: true, isTakeaway: true }} onPunched={onPunched} />
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Implement SpotMapPage**

```jsx
// client/src/pages/owner/spotmap/SpotMapPage.jsx
import { useState } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import { useSpotMapData } from './useSpotMapData.js';
import SpotGrid from './SpotGrid.jsx';
import ItemGridCart from './ItemGridCart.jsx';
import RunningOrderSheet from './RunningOrderSheet.jsx';
import CounterMode from './CounterMode.jsx';

export default function SpotMapPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const { tables, menu, favorites, counterOrders, loading, refresh } = useSpotMapData(restaurantId);
  const [mode, setMode] = useState('spot'); // 'spot' | 'counter'
  const [ordering, setOrdering] = useState(null);   // a table object when punching for a spot
  const [sheet, setSheet] = useState(null);          // a table object for the running-order sheet

  const tab = (m, label) => (
    <button onClick={() => setMode(m)} className={`flex-1 py-3 font-extrabold text-base ${mode === m ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700'}`}>{label}</button>
  );

  function tapSpot(t) {
    if (!t.status || t.status === 'free') setOrdering(t);
    else setSheet(t);
  }
  function afterPunch() { setOrdering(null); refresh(); }

  return (
    <div className="h-[calc(100vh-3.5rem)] flex flex-col p-3">
      <div className="flex max-w-md mx-auto w-full mb-3 border-2 border-gray-300 rounded-2xl overflow-hidden">
        {tab('spot', 'Spot / Fast order')}{tab('counter', 'Counter')}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 rounded-xl p-3">
        {mode === 'counter' ? (
          <div className="h-full bg-white rounded-xl overflow-hidden"><CounterMode restaurantId={restaurantId} menu={menu} favorites={favorites} counterOrders={counterOrders} onPunched={() => refresh()} /></div>
        ) : ordering ? (
          <div className="h-full bg-white rounded-xl overflow-hidden flex flex-col">
            <div className="flex items-center gap-2 p-2 border-b"><button onClick={() => setOrdering(null)} className="text-sm font-bold text-blue-600">‹ Back to map</button><span className="font-black">Spot {ordering.tableNumber}</span></div>
            <div className="flex-1 min-h-0"><ItemGridCart restaurantId={restaurantId} menu={menu} favorites={favorites} target={{ tableId: ordering.tableId }} onPunched={afterPunch} /></div>
          </div>
        ) : loading ? (
          <div className="text-sm text-gray-500">Loading…</div>
        ) : (
          <SpotGrid tables={tables} counterOrders={counterOrders} onTapSpot={tapSpot} onNewTakeaway={() => setMode('counter')} onTapToken={() => setMode('counter')} />
        )}
      </div>

      {sheet && <RunningOrderSheet table={sheet} onAddItems={() => { setOrdering(sheet); setSheet(null); }} onBill={() => { setSheet(null); /* Phase 3: open bill */ }} onClose={() => setSheet(null)} />}
    </div>
  );
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SpotMapPage.test.jsx`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/spotmap/CounterMode.jsx client/src/pages/owner/spotmap/SpotMapPage.jsx client/src/pages/owner/spotmap/__tests__/SpotMapPage.test.jsx
git commit -m "feat(spotmap): SpotMapPage host + mode toggle + counter mode"
```

---

## Task 10: Route gate + wire into App

**Files:**
- Create: `client/src/pages/owner/SpotMapRouteGate.jsx`
- Modify: `client/src/App.jsx`
- Test: `client/src/pages/owner/__tests__/SpotMapRouteGate.test.jsx`

**Interfaces:**
- Consumes: `useRestaurant` (flag), `SpotMapPage`.
- Produces: `SpotMapRouteGate` ({ legacy, spotMap }) — renders `spotMap` when `restaurant.flags.spotMapOrdering`, else `legacy`. Wired so the cafe/qsr Fast-POS route (`/qsr-pos`) renders the new page when the flag is on, else the existing `QsrPosPage`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/__tests__/SpotMapRouteGate.test.jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
let flags = {};
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => ({ flags }) }));
import SpotMapRouteGate from '../SpotMapRouteGate.jsx';

describe('SpotMapRouteGate', () => {
  it('renders legacy when flag off', () => {
    flags = { spotMapOrdering: false };
    render(<SpotMapRouteGate legacy={<div>LEGACY</div>} spotMap={<div>SPOTMAP</div>} />);
    expect(screen.getByText('LEGACY')).toBeInTheDocument();
  });
  it('renders spotMap when flag on', () => {
    flags = { spotMapOrdering: true };
    render(<SpotMapRouteGate legacy={<div>LEGACY</div>} spotMap={<div>SPOTMAP</div>} />);
    expect(screen.getByText('SPOTMAP')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/__tests__/SpotMapRouteGate.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the gate**

```jsx
// client/src/pages/owner/SpotMapRouteGate.jsx
import { useRestaurant } from '../../context/RestaurantContext.jsx';

export default function SpotMapRouteGate({ legacy, spotMap }) {
  const restaurant = useRestaurant();
  return restaurant?.flags?.spotMapOrdering ? spotMap : legacy;
}
```

- [ ] **Step 4: Wire into App.jsx**

In `client/src/App.jsx`, import both and gate the `/qsr-pos` route:
```jsx
import SpotMapRouteGate from './pages/owner/SpotMapRouteGate.jsx';
import SpotMapPage from './pages/owner/spotmap/SpotMapPage.jsx';
```
Replace the existing `<Route path="qsr-pos" element={<QsrPosPage />} />` with:
```jsx
<Route path="qsr-pos" element={<SpotMapRouteGate legacy={<QsrPosPage />} spotMap={<SpotMapPage />} />} />
```
(Leave the `/take-order` and `/tables` routes unchanged for now — the cafe Fast-POS entry is `/qsr-pos` per the nav config; this keeps the change minimal and additive.)

- [ ] **Step 5: Run test + build**

Run: `cd client && npx vitest run src/pages/owner/__tests__/SpotMapRouteGate.test.jsx` → PASS.
Run: `cd client && npm run build` → success.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/SpotMapRouteGate.jsx client/src/App.jsx client/src/pages/owner/__tests__/SpotMapRouteGate.test.jsx
git commit -m "feat(spotmap): flag-gated route — new SpotMapPage vs legacy QsrPosPage"
```

---

## Task 11: Phase 1 verification

**Files:** none (verification only).

- [ ] **Step 1: Server tests** — `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/spotMapFlag.test.js` → all pass.
- [ ] **Step 2: Client spotmap tests** — `cd client && npx vitest run src/pages/owner/spotmap src/pages/owner/__tests__/SpotMapRouteGate.test.jsx src/pages/superadmin/__tests__/RestaurantDetailFlags.test.jsx` → all pass.
- [ ] **Step 3: Build** — `cd client && npm run build` → success.
- [ ] **Step 4: Manual smoke (note for deploy):** with `spotMapOrdering` on for a cafe/qsr restaurant, `/qsr-pos` shows the spot map; tap free spot → grid → punch → KOT prints, returns to map; Counter toggle → token punch. With the flag off, `/qsr-pos` shows the unchanged legacy page.
- [ ] **Step 5: Commit any fixups** — `git add -A && git commit -m "test(spotmap): Phase 1 green" || echo "nothing to commit"`.

---

## Deploy Notes (Phase 1)

- New restaurants (cafe/qsr) get `spotMapOrdering` on automatically. Existing restaurants stay on the legacy flow until a superadmin toggles the flag on `RestaurantDetailPage`.
- No data migration; the flag defaults false for all existing docs.
- Favorites use the existing `frequent-items` endpoint; when empty the grid falls back to all menu items (owner-curation UI is a later phase).
- Phase 2 (per-item serve board + auto-serve) and Phase 3 (extra charges + customizable bill) are separate plans against the same flag.
