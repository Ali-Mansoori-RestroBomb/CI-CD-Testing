# Fast POS Mobile Interactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the two approved Fast POS mobile interactions — an on-card quantity stepper in `OrderScreen`, and a status count + filter row on the `SpotMapPage` spot grid — faithful to the existing components, additive, and desktop-safe.

**Architecture:** Both are additive UI on live POS components. The spot filter's logic is extracted into pure, unit-tested helpers in `useSpotMapData.js`; the wiring and the on-card stepper are in-component JSX verified against the running dev server (these components have no render-level unit tests, and are too heavy to add them for this change).

**Tech Stack:** React 18 + Vite + Tailwind. Tests: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run <path>` (local binary — NOT `npx`). JSX compile check: `./node_modules/.bin/esbuild <file>.jsx --bundle --format=esm --outfile=/dev/null --packages=external --loader:.jsx=jsx`.

## Global Constraints

- **Faithful replica, additive only.** No change to existing functionality/labels; these are the two interactions the user approved. No new server/API calls.
- **Reuse existing handlers.** On-card stepper uses `OrderScreen`'s `add(item)` (:457), `dec(id)` (:477), `qtyOf(id)` (:455), `needsPicker(item)` (:529). Filter uses table `.status` values (`free` | `received` | `preparing` | `ready` | `pending_bill`).
- **No nested `<button>`.** The OrderScreen item card is a `<button>`; stepper controls must be `<span role="button">` with `stopPropagation`, never nested `<button>`.
- **Real inline SVG / text only — never emoji.**
- **Dev servers are already running** (client :5173 from this branch, API :8000 on `restrobomb_test`) for manual verification.

---

## File Structure

- Modify: `client/src/pages/owner/spotmap/useSpotMapData.js` — add pure `SPOT_FILTERS`, `spotCounts`, `filterSpots`.
- Create: `client/src/pages/owner/spotmap/__tests__/spotFilters.test.js` — unit tests for those helpers.
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx` — filter state + chip row + filtered `tables` into `<SpotGrid>`.
- Modify: `client/src/pages/owner/spotmap/OrderScreen.jsx` — on-card stepper in the item grid card.

---

## Task 0: Commit the pending kiosk/QR spot-map work (clean base)

The working tree carries the finished, tested Q2 kiosk/QR channel-badge work (`SpotMapPage.jsx`, `useSpotMapData.js`, `spotStatus.test.js`). Commit it first so the filter changes build on a clean base (they touch the same two files).

- [ ] **Step 1: Verify the Q2 tests pass**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/spotStatus.test.js`
Expected: PASS.

- [ ] **Step 2: Commit exactly those three files**

```bash
git add client/src/pages/owner/spotmap/SpotMapPage.jsx client/src/pages/owner/spotmap/useSpotMapData.js client/src/pages/owner/spotmap/__tests__/spotStatus.test.js
git commit -m "feat(spotmap): Kiosk/QR channel badges on counter tiles"
```

---

## Task 1: Spot-map filter helpers (pure, TDD)

**Files:**
- Modify: `client/src/pages/owner/spotmap/useSpotMapData.js`
- Test: `client/src/pages/owner/spotmap/__tests__/spotFilters.test.js`

**Interfaces:**
- Produces:
  - `SPOT_FILTERS: Array<{ key, label, match(table): boolean }>` — order: `all`, `free`, `running`, `bill`.
  - `spotCounts(tables): { all, free, running, bill }`.
  - `filterSpots(tables, key): table[]`.
  - `running` = status in `received|preparing|ready`; `bill` = `pending_bill`; `free` = no status or `free`.

- [ ] **Step 1: Write the failing test**

```js
// client/src/pages/owner/spotmap/__tests__/spotFilters.test.js
import { describe, it, expect } from 'vitest';
import { SPOT_FILTERS, spotCounts, filterSpots } from '../useSpotMapData.js';

const tables = [
  { tableId: '1' },                        // no status → free
  { tableId: '2', status: 'free' },
  { tableId: '3', status: 'received' },    // running
  { tableId: '4', status: 'preparing' },   // running
  { tableId: '5', status: 'ready' },       // running
  { tableId: '6', status: 'pending_bill' },// bill
];

describe('spot filters', () => {
  it('SPOT_FILTERS is [all, free, running, bill]', () => {
    expect(SPOT_FILTERS.map((f) => f.key)).toEqual(['all', 'free', 'running', 'bill']);
  });
  it('spotCounts tallies each bucket', () => {
    expect(spotCounts(tables)).toEqual({ all: 6, free: 2, running: 3, bill: 1 });
  });
  it('spotCounts is safe on empty/undefined', () => {
    expect(spotCounts(undefined)).toEqual({ all: 0, free: 0, running: 0, bill: 0 });
  });
  it('filterSpots("free") keeps only free/no-status tables', () => {
    expect(filterSpots(tables, 'free').map((t) => t.tableId)).toEqual(['1', '2']);
  });
  it('filterSpots("running") keeps received/preparing/ready', () => {
    expect(filterSpots(tables, 'running').map((t) => t.tableId)).toEqual(['3', '4', '5']);
  });
  it('filterSpots("bill") keeps pending_bill', () => {
    expect(filterSpots(tables, 'bill').map((t) => t.tableId)).toEqual(['6']);
  });
  it('filterSpots("all") and unknown key return everything', () => {
    expect(filterSpots(tables, 'all')).toHaveLength(6);
    expect(filterSpots(tables, 'nope')).toHaveLength(6);
  });
});
```

- [ ] **Step 2: Run — verify it fails**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/spotFilters.test.js`
Expected: FAIL — `SPOT_FILTERS`/`spotCounts`/`filterSpots` are not exported.

- [ ] **Step 3: Add the helpers to `useSpotMapData.js`**

Add near the other exports (e.g. after `statusColor`):

```js
const RUNNING_STATUSES = ['received', 'preparing', 'ready'];
const isFreeSpot = (t) => !t.status || t.status === 'free';

/** Spot-grid filter definitions. Order drives the chip row. */
export const SPOT_FILTERS = [
  { key: 'all',     label: 'All',     match: () => true },
  { key: 'free',    label: 'Free',    match: isFreeSpot },
  { key: 'running', label: 'Running', match: (t) => RUNNING_STATUSES.includes(t.status) },
  { key: 'bill',    label: 'Bill',    match: (t) => t.status === 'pending_bill' },
];

/** Tally spots into { all, free, running, bill }. Null-safe. */
export function spotCounts(tables) {
  const out = { all: 0, free: 0, running: 0, bill: 0 };
  for (const t of tables || []) {
    out.all++;
    if (isFreeSpot(t)) out.free++;
    else if (RUNNING_STATUSES.includes(t.status)) out.running++;
    else if (t.status === 'pending_bill') out.bill++;
  }
  return out;
}

/** Filter tables by a SPOT_FILTERS key (unknown key → all). */
export function filterSpots(tables, key) {
  const f = SPOT_FILTERS.find((x) => x.key === key) || SPOT_FILTERS[0];
  return (tables || []).filter(f.match);
}
```

- [ ] **Step 4: Run — verify it passes**

Run the same command as Step 2. Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/useSpotMapData.js client/src/pages/owner/spotmap/__tests__/spotFilters.test.js
git commit -m "feat(spotmap): pure spot-status filter + count helpers"
```

---

## Task 2: Filter chip row wired into SpotMapPage

**Files:**
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx`

**Interfaces:**
- Consumes: `SPOT_FILTERS`, `spotCounts`, `filterSpots` (Task 1). Existing `tables` state, `<SpotGrid tables=…>` usage (:642).

- [ ] **Step 1: Import the helpers**

In `SpotMapPage.jsx`, extend the existing `useSpotMapData.js` import to include `SPOT_FILTERS, spotCounts, filterSpots` (it already imports from that module — add the names).

- [ ] **Step 2: Add filter state (with the other `useState` hooks, ~line 122)**

```jsx
  const [spotFilter, setSpotFilter] = useState('all');
```

- [ ] **Step 3: Render the chip row + pass filtered tables**

Locate the `{loading ? (…) : (<SpotGrid … tables={tables} … />)}` block (~:639-655). Immediately BEFORE it (still inside the `overflow-y-auto` container), insert the chip row; and change `tables={tables}` → `tables={filterSpots(tables, spotFilter)}`:

```jsx
        {(() => {
          const counts = spotCounts(tables);
          return (
            <div className="mb-3 flex gap-1.5 overflow-x-auto" role="tablist" aria-label="Filter spots">
              {SPOT_FILTERS.map((f) => {
                const active = spotFilter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSpotFilter(f.key)}
                    className={`min-h-[44px] shrink-0 rounded-lg px-3 text-sm font-bold transition-colors ${
                      active ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-300' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {f.label} <span className="tabular-nums opacity-70">{counts[f.key]}</span>
                  </button>
                );
              })}
            </div>
          );
        })()}
```

Then `tables={filterSpots(tables, spotFilter)}` on the `<SpotGrid>` (the count row still reads the full `tables`, so counts never change when a filter is active).

- [ ] **Step 4: Compile check + manual verify**

Run: `cd client && ./node_modules/.bin/esbuild src/pages/owner/spotmap/SpotMapPage.jsx --bundle --format=esm --outfile=/dev/null --packages=external --loader:.jsx=jsx`
Expected: no errors.
Then in the browser (dev server): open the spot map, confirm the chip row shows counts, tapping a chip filters the tiles, "All" restores them, and counts don't change when filtering.

- [ ] **Step 5: Run the spotmap test suite (no regression) + commit**

```bash
cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/
```
Expected: existing spotmap tests still green (the pre-existing `fullScreenPos` failure documented earlier is unrelated).

```bash
git add client/src/pages/owner/spotmap/SpotMapPage.jsx
git commit -m "feat(spotmap): status count + filter chip row above the spot grid"
```

---

## Task 3: On-card qty stepper in OrderScreen

Show a `− n +` stepper on item cards already in the cart (non-picker items only). Picker items (variants/add-ons/upsell) keep the qty badge — their quantity can't be adjusted inline because each configured add is its own line.

**Files:**
- Modify: `client/src/pages/owner/spotmap/OrderScreen.jsx`

**Interfaces:**
- Consumes: `qtyOf` (:455), `add` (:457), `dec` (:477), `needsPicker` (:529). `qty` is already computed per card (`const qty = qtyOf(m._id)`, :1320).

- [ ] **Step 1: Gate the top-right badge to picker items only**

In the item card, the "Qty badge OR veg dot" block currently shows the qty badge whenever `qty > 0`. Change it so the badge shows only when the stepper will NOT (i.e. for picker items), else the veg dot:

Replace the `{qty > 0 ? (<qty badge>) : m.isVeg ? (<veg dot>) : null}` conditional with:

```jsx
                    {qty > 0 && needsPicker(m) ? (
                      <span className="absolute top-1.5 right-1.5 z-10 bg-blue-600 text-white rounded-full text-[11px] font-black min-w-[20px] h-5 flex items-center justify-center px-1">
                        {qty}
                      </span>
                    ) : qty === 0 && m.isVeg ? (
                      <span
                        className="absolute top-2 right-2 z-10 w-3 h-3 rounded-full border-2 border-white"
                        style={{ backgroundColor: '#22c55e' }}
                        aria-label="Veg"
                      />
                    ) : null}
```

- [ ] **Step 2: Add the stepper in the card's Info section**

In the card's `<div className="p-2">` info block, after the name/price row, append the stepper — shown only for non-picker items with qty. Controls are `<span role="button">` (NOT `<button>`) with `stopPropagation` so the card's `handleItemTap` never fires:

```jsx
                      {qty > 0 && !needsPicker(m) && (
                        <span
                          className="mt-1.5 inline-flex items-center overflow-hidden rounded-lg border-2 border-blue-600"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span
                            role="button"
                            tabIndex={0}
                            aria-label={`Remove one ${m.name}`}
                            onClick={(e) => { e.stopPropagation(); dec(m._id); }}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); dec(m._id); } }}
                            className="flex h-8 w-8 select-none items-center justify-center text-lg font-black text-blue-600"
                          >
                            −
                          </span>
                          <span className="w-6 select-none text-center text-sm font-black tabular-nums text-slate-900">{qty}</span>
                          <span
                            role="button"
                            tabIndex={0}
                            aria-label={`Add one ${m.name}`}
                            onClick={(e) => { e.stopPropagation(); add(m); }}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); add(m); } }}
                            className="flex h-8 w-8 select-none items-center justify-center bg-blue-600 text-lg font-black text-white"
                          >
                            +
                          </span>
                        </span>
                      )}
```

- [ ] **Step 3: Compile check**

Run: `cd client && ./node_modules/.bin/esbuild src/pages/owner/spotmap/OrderScreen.jsx --bundle --format=esm --outfile=/dev/null --packages=external --loader:.jsx=jsx`
Expected: no errors.

- [ ] **Step 4: Manual verify on the dev server**

Open a spot → OrderScreen. Confirm:
- A plain item (no variants): tap adds → card now shows `− 1 +`; `+` increments, `−` decrements, `−` at 1 removes it (veg dot / no stepper returns). The card body tap still adds.
- A variant/add-on item: tapping still opens the picker; card shows the qty **badge**, NOT the stepper.
- Tapping `−`/`+` does not also trigger a card-body add (no double count).

- [ ] **Step 5: Run the spotmap suite (no regression) + commit**

```bash
cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/
git add client/src/pages/owner/spotmap/OrderScreen.jsx
git commit -m "feat(pos): on-card qty stepper for in-cart items in OrderScreen"
```

---

## Final verification

- [ ] Spotmap + filter unit tests green: `./node_modules/.bin/vitest run src/pages/owner/spotmap/`.
- [ ] Manual smoke on the dev server: filter chips filter tiles; on-card stepper adjusts qty for non-picker items and leaves picker items on the badge+picker path; desktop spot grid still renders normally.
- [ ] Use superpowers:finishing-a-development-branch (branch `feat/mobile-first-admin-shell`, base `main`) — but per standing rule, do NOT push origin or merge without explicit OK.

## Follow-up (not in this plan)

- **SettleSheet mobile refinements** (approved design): smaller 2×2 tiles, the 3-button action row (Print only · No print · e-bill), and the Cash-received→Change strip (new cash-received field). Its own plan.
- **Orders page cards** (`DataView` adoption) — next design + plan.
