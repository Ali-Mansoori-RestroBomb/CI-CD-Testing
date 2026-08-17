# Fast POS Mobile Spot Map — Implementation Plan (Phase 1 of the premium redesign)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Reimagine the Fast POS **spot map** for mobile — premium 4-up grid, simplest free tiles, active tiles keeping ₹/timer, Edit-mode delete — **mobile only; desktop & tablet (`md`+) byte-for-byte unchanged.** (SettleSheet and RunningOrderSheet premium passes are separate follow-up plans.)

**Architecture:** Fork rendering by breakpoint. `SpotTileGrid` keeps its **current grid as the `hidden md:block` desktop branch** and gains a **new `md:hidden` premium mobile branch**. All data/handlers (`statusColor`, `elapsedLabel`, `isOverdue`, `onTapSpot`, `onDeleteSpot`, `SPOT_FILTERS`) are reused — only JSX forks. A new `editMode` toggle controls per-tile delete on mobile (desktop keeps its always-on free-tile X).

**Tech Stack:** React 18 + Vite + Tailwind. Tests: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run <path>` (local binary, NOT `npx`). JSX compile check: `./node_modules/.bin/esbuild <file>.jsx --bundle --format=esm --outfile=/dev/null --packages=external --loader:.jsx=jsx`.

## Global Constraints

- **Desktop/tablet (`md`+) unchanged.** The existing desktop tile markup is preserved verbatim inside a `hidden md:block` wrapper; the mobile branch is `md:hidden`. No shared class edits that alter `md`+.
- **Faithful — no behaviour change.** Tap opens the same flow; delete calls the same `onDeleteSpot`; statuses/colours/zones/Lucky-bill/trays unchanged. Premium is presentation only.
- **Premium tokens (mobile):** warm canvas already on page; pure-white cards with soft layered shadow (`shadow-[0_1px_2px_rgba(12,10,9,0.05),0_10px_22px_-16px_rgba(12,10,9,0.35)]`), `rounded-2xl`, tabular tight numerals (`tabular-nums tracking-tight`), status dot + subtle tint, ≥44px targets, SVG only, `active:scale-[0.98] transition` ≤200ms, `motion-reduce` safe.
- **Status palette (unchanged meaning):** reuse `statusColor(status)` — `.border`/`.text`/`.tint`/`.dot`/`.label`.
- Dev server (Sip & Kush) already running for manual checks; `useUiStore` bottom-nav hide during flows already shipped.

---

## File Structure

- Modify: `client/src/pages/owner/spotmap/SpotGrid.jsx` — fork `SpotTileGrid` (desktop `hidden md:block` + new mobile `md:hidden`); thread `editMode`; mobile zone-header "Edit" toggle already lives in SpotMapPage (Task 3).
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx` — `editMode` state + premium mobile chip styling; pass `editMode` into `<SpotGrid>`.
- Create: `client/src/pages/owner/spotmap/__tests__/spotTileClass.test.js` — unit tests for the extracted mobile-tile classification helper.

---

## Task 1: Extract mobile-tile classification helper (pure, TDD)

Keep the mobile branch's per-tile decisions (occupied? overdue? which accent?) in a tiny pure helper so it's unit-tested and the JSX stays declarative.

**Files:**
- Modify: `client/src/pages/owner/spotmap/useSpotMapData.js` (add `spotTileView`)
- Test: `client/src/pages/owner/spotmap/__tests__/spotTileClass.test.js`

**Interfaces:**
- Produces: `spotTileView(tile, { now, limitMin, bufferMin }) → { occupied, overdue, startedAt, color }` where `color = statusColor(tile.status)`. Null-safe.

- [ ] **Step 1: Write the failing test**

```js
// client/src/pages/owner/spotmap/__tests__/spotTileClass.test.js
import { describe, it, expect } from 'vitest';
import { spotTileView } from '../useSpotMapData.js';

const now = 1_000_000_000_000;
describe('spotTileView', () => {
  it('free tile: not occupied, not overdue', () => {
    const v = spotTileView({ status: 'free' }, { now });
    expect(v.occupied).toBe(false);
    expect(v.overdue).toBe(false);
    expect(v.color.label).toBe('Free');
  });
  it('making tile within time: occupied, not overdue', () => {
    const v = spotTileView({ status: 'received', sessionStartedAt: new Date(now - 5 * 60000).toISOString() }, { now, limitMin: 30, bufferMin: 5 });
    expect(v.occupied).toBe(true);
    expect(v.overdue).toBe(false);
    expect(v.color.label).toBe('Making');
  });
  it('making tile past limit: overdue', () => {
    const v = spotTileView({ status: 'preparing', sessionStartedAt: new Date(now - 90 * 60000).toISOString() }, { now, limitMin: 30, bufferMin: 5 });
    expect(v.occupied).toBe(true);
    expect(v.overdue).toBe(true);
  });
  it('occupied with no start time: not overdue, no startedAt', () => {
    const v = spotTileView({ status: 'ready' }, { now });
    expect(v.occupied).toBe(true);
    expect(v.startedAt).toBe(null);
    expect(v.overdue).toBe(false);
  });
});
```

- [ ] **Step 2: Run — verify it fails**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/spotTileClass.test.js`
Expected: FAIL — `spotTileView` not exported.

- [ ] **Step 3: Add the helper to `useSpotMapData.js`** (after `isOverdue`)

```js
/** Derived view-state for a spot tile: occupied/overdue/startedAt + its status colour. */
export function spotTileView(t, { now = Date.now(), limitMin = 30, bufferMin = 5 } = {}) {
  const color = statusColor(t.status);
  const occupied = !!t.status && t.status !== 'free';
  const startedAt = occupied && t.sessionStartedAt ? new Date(t.sessionStartedAt).getTime() : null;
  const overdue = startedAt ? isOverdue(startedAt, now, t.prepMinutes, limitMin, bufferMin) : false;
  return { occupied, overdue, startedAt, color };
}
```

- [ ] **Step 4: Run — verify it passes** (same command as Step 2). Expected: PASS (4).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/useSpotMapData.js client/src/pages/owner/spotmap/__tests__/spotTileClass.test.js
git commit -m "feat(spotmap): spotTileView helper for mobile tile rendering"
```

---

## Task 2: Fork SpotTileGrid — desktop preserved + premium mobile branch

**Files:**
- Modify: `client/src/pages/owner/spotmap/SpotGrid.jsx`

**Interfaces:**
- Consumes: `spotTileView` (Task 1), existing `elapsedLabel`, `onTapSpot`, `onDeleteSpot`, `highlightTableNumber`, `now`, `limitMin`, `bufferMin`, plus new `editMode` (bool).
- `SpotTileGrid` now renders both branches; desktop branch is the *exact current markup*.

- [ ] **Step 1: Add `editMode` to the signature + import the helper**

In `SpotGrid.jsx`, add `spotTileView` to the `useSpotMapData` import. Change `function SpotTileGrid({ tiles, onTapSpot, onDeleteSpot, highlightTableNumber, now = Date.now(), limitMin = 30, bufferMin = 5 })` → add `, editMode = false` to the destructure. Thread `editMode` from `SpotGrid`'s props to every `<SpotTileGrid …>` call (add `editMode={editMode}`), and add `editMode = false` to `SpotGrid`'s own signature.

- [ ] **Step 2: Wrap the existing grid as the desktop branch**

Wrap the current `return ( <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2.5"> … </div> )` so the existing markup is unchanged but only shows at `md`+:

```jsx
  return (
    <>
      {/* Desktop / tablet (md+) — unchanged */}
      <div className="hidden md:grid grid-cols-6 gap-2.5">
        {tiles.map((t) => { /* …EXISTING tile JSX verbatim… */ })}
      </div>
      {/* Mobile (below md) — premium branch (Step 3) */}
      <div className="grid grid-cols-4 gap-2 md:hidden">
        {tiles.map((t) => renderMobileTile(t))}
      </div>
    </>
  );
```

(Keep the existing `.map` body exactly as-is in the desktop grid; only its wrapper classes change from `grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6` to `hidden md:grid grid-cols-6`. The `highlightRef` stays on the desktop tile.)

- [ ] **Step 3: Add the premium mobile tile renderer** (inside `SpotTileGrid`, before `return`)

```jsx
  const renderMobileTile = (t) => {
    const { occupied, overdue, startedAt, color } = spotTileView(t, { now, limitMin, bufferMin });
    return (
      <div key={t.tableId} className="relative">
        <button
          onClick={() => onTapSpot(t)}
          className={`w-full text-left rounded-2xl bg-white p-3 min-h-[76px] shadow-[0_1px_2px_rgba(12,10,9,0.05),0_10px_22px_-16px_rgba(12,10,9,0.35)] transition active:scale-[0.98] motion-reduce:active:scale-100 ${occupied ? '' : ''}`}
          style={occupied ? { background: 'linear-gradient(180deg,#fffdf8,#fff)' } : undefined}
        >
          {/* status dot */}
          <span className="absolute top-3 right-3 h-2 w-2 rounded-full" style={{ background: color.dot, boxShadow: `0 0 0 3px ${color.dot}22` }} aria-hidden="true" />
          <div className="mt-0.5 text-[22px] font-extrabold leading-none tracking-tight tabular-nums text-gray-900">{t.tableNumber}</div>
          <div className="mt-1.5 text-[9px] font-extrabold uppercase tracking-wider" style={{ color: color.text }}>{color.label}</div>
          {occupied && t.runningTotal != null && (
            <div className="mt-0.5 text-[12px] font-extrabold tabular-nums tracking-tight text-gray-900">&#8377;{Math.round(Number(t.runningTotal) || 0)}</div>
          )}
        </button>
        {occupied && startedAt && (
          <span className={`pointer-events-none absolute bottom-2 right-2 z-10 rounded-md px-1.5 py-0.5 text-[8px] font-bold leading-none ${overdue ? 'bg-red-600 text-white shadow-[0_3px_8px_-3px_rgba(220,38,38,0.6)]' : 'bg-gray-100 text-gray-500'}`}>
            {elapsedLabel(startedAt, now)}
          </span>
        )}
        {/* Delete — mobile only in Edit mode (desktop keeps its always-on X) */}
        {!occupied && editMode && onDeleteSpot && (
          <button
            onClick={(e) => { e.stopPropagation(); onDeleteSpot(t); }}
            aria-label={`Delete spot ${t.tableNumber}`}
            className="absolute -top-1.5 -right-1.5 z-20 flex h-7 w-7 items-center justify-center rounded-full bg-white text-red-500 shadow-[0_2px_8px_rgba(220,38,38,0.35)] ring-1 ring-red-100"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        )}
      </div>
    );
  };
```

- [ ] **Step 4: Compile check**

Run: `cd client && ./node_modules/.bin/esbuild src/pages/owner/spotmap/SpotGrid.jsx --bundle --format=esm --outfile=/dev/null --packages=external --loader:.jsx=jsx`
Expected: no errors.

- [ ] **Step 5: Manual verify (dev server, narrow viewport)**

Mobile: 4-up premium tiles; free = number + green dot + "Free" (no AC badge, no X); Making = tint + ₹ + timer (red when overdue); tap opens the running/order flow. Desktop (≥768px): identical 6-col grid as before (AC badges, always-on free-tile X, borders).

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/spotmap/SpotGrid.jsx
git commit -m "feat(spotmap): premium md:hidden mobile tile grid; desktop grid preserved"
```

---

## Task 3: Edit-mode toggle + premium mobile chips (SpotMapPage)

**Files:**
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx`

**Interfaces:**
- Consumes: `SpotGrid` new `editMode` prop.

- [ ] **Step 1: Add `editMode` state** (near `spotFilter`)

```jsx
  const [editMode, setEditMode] = useState(false);
```

- [ ] **Step 2: Add an "Edit / Done" toggle in the chip row (mobile only) + pass editMode to SpotGrid**

In the filter chip row block, append after the chips a mobile-only toggle:

```jsx
  <button
    type="button"
    onClick={() => setEditMode((v) => !v)}
    className={`md:hidden shrink-0 min-h-[44px] rounded-xl px-3 text-sm font-bold transition-colors ${editMode ? 'bg-gray-900 text-white' : 'bg-white text-gray-600 shadow-sm'}`}
  >
    {editMode ? 'Done' : 'Edit'}
  </button>
```

Add `editMode={editMode}` to the `<SpotGrid …>` props.

- [ ] **Step 3: Premium mobile chip styling** (scope to below `md` so desktop chips are unchanged)

Update the chip `className` to add mobile-premium finish without touching `md`+: e.g. keep the current classes and append `rounded-2xl md:rounded-lg shadow-[0_1px_2px_rgba(12,10,9,0.04),0_6px_16px_-12px_rgba(12,10,9,0.25)] md:shadow-none`. (Active state already handled; leave it.)

- [ ] **Step 4: Compile + manual verify**

Run the esbuild check on `SpotMapPage.jsx`. Then on the dev server: mobile shows Edit/Done toggle → tapping reveals per-tile delete on free spots; premium chip finish on mobile; desktop chips + grid unchanged.

- [ ] **Step 5: Run the spotmap suite (no new failures) + commit**

```bash
cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/spotFilters.test.js src/pages/owner/spotmap/__tests__/spotStatus.test.js src/pages/owner/spotmap/__tests__/spotTileClass.test.js
git add client/src/pages/owner/spotmap/SpotMapPage.jsx
git commit -m "feat(spotmap): mobile Edit-mode delete toggle + premium chip finish"
```

---

## Final verification

- [ ] Unit tests green: `./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/spotFilters.test.js src/pages/owner/spotmap/__tests__/spotStatus.test.js src/pages/owner/spotmap/__tests__/spotTileClass.test.js` (the ~30 pre-existing IndexedDB/happy-dom failures are environmental — ignore).
- [ ] **Desktop parity:** at ≥768px the spot map renders exactly as before (6-col, AC badges, always-on free-tile X, borders). The mobile branch is `md:hidden`.
- [ ] Manual mobile smoke on Sip & Kush: 4-up premium tiles, filter chips, Edit-mode delete, tap free → order, tap running → sheet.
- [ ] superpowers:finishing-a-development-branch (branch `feat/mobile-first-admin-shell`, base `main`) — do NOT push origin / merge without explicit OK.

## Follow-up plans (not in this plan)

- **Phase 2 — SettleSheet premium mobile** (bill break + discount/customer + split + all actions), `md:hidden` branch; desktop centered modal untouched.
- **Phase 3 — RunningOrderSheet premium mobile** (items −/＋/× · Add items/Bill/Transfer/Merge/Cancel), `md:hidden` branch.
