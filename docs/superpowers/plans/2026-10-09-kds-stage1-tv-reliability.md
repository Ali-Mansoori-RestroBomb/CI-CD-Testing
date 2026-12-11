# KDS Stage 1 — TV Reliability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a paired kitchen TV, every tap (air mouse, D-pad + OK, touch) reaches the server; a dead board recovers by itself; the owner sees on the dashboard when a screen is down.

**Architecture:** Web board (`client/src/pages/kitchen/unified/*`) gets identity-keyed press handling, a roving D-pad focus and lost-press counting — ships with the web deploy. The TV app (`print-agent-android/tv-kds`) moves from a Trusted Web Activity to a WebView shell (pattern: `pos-shell`) with a watchdog the page feeds through a JS bridge. The once-a-minute `/kds/bootstrap` poll carries health (lost presses; app + WebView version via User-Agent) to the server; `GET /restaurants/me/kds-devices` exposes it and the dashboard shows a banner.

**Tech Stack:** React 18 + Vitest + Testing Library (client), Node/Express + Mongoose + `node:test` + mongodb-memory-server (server), Kotlin 2.0 / AGP 8.5 / JUnit 4 (TV app).

**Spec:** `docs/superpowers/specs/2026-10-09-kds-proper-design.md` (Stage 1).

## Global Constraints

- Unified board only (`flags.unifiedKds`). The rail / cafe / plain boards are not touched.
- Every board control stays a real `<button>`, ≥ 56 px, no `window.prompt`, no emoji (inline `<svg>` only).
- Board cards are never re-sorted; new orders only append.
- A device token never goes in a query string (it rides the URL fragment; `BoardUrl.kt` + `client/src/utils/kdsDeviceToken.js`).
- TV app: same `applicationId` `com.restrobomb.kds`, `versionCode` 2, `versionName` `1.1.0`, release-signed with `print-agent-android/restrobomb-kds.keystore` via the gitignored `print-agent-android/keystore.properties`. Signing SHA-256 must be `B2:3A:FB:1D:32:14:39:59:45:A8:27:66:01:42:D7:EE:B9:3C:8B:F7:C7:32:CC:07:15:93:8B:95:75:F8:A3:4A`. Never print or commit the keystore password.
- Watchdog: page `alive` every 5 s; reload after 30 s silent; restart the activity if still silent 30 s after the reload.
- Owner banner: a paired screen not seen for > 3 min while `isRestaurantOpen` is true. Never-seen screens show "never connected".
- Tests: client `cd client && npx vitest run <path>`; server `cd server && node --test --test-force-exit <file>`; Android `cd print-agent-android && ./gradlew :tv-kds:testDebugUnitTest`.
- Commit after every task, staging files explicitly (never `git add -A`). Branch `feat/kds-proper`.

## Note on the root cause (changes the spec's "prove first" step)

Reading the board code: cards are keyed by `order._id` and rows by `r.index`, so React re-uses the
same `<button>` across re-renders — the "DOM node replaced mid-press" theory is unlikely on its own,
and jsdom cannot reproduce browser click synthesis anyway, so a unit test cannot prove or disprove it.
The stronger lead: with > 4 orders a 2-column 960×540 TV board **scrolls**, and a touch-type pointer
(many air mice) that drifts past the touch slop on a scrollable page becomes a scroll — the browser
fires `pointercancel`, never `click`. Order 6 is exactly the first card below the fold.

So Task 1 handles all three candidate causes in one mechanism (node swap, browser cancel/scroll,
pointer drift), and Task 4's lost-press counter tells us from the field which one was real, before and
after. Task 9 updates the spec paragraph to say this.

## Review Focus

1. Air mouse that reports as `pointerType: 'touch'` on a scrolled board → the tap must still land (row `touch-action: none` on a paired screen; `pointerup` path) — Task 2 test "touch press on a paired screen sets touch-action none".
2. Keyboard / D-pad OK (a `click` with `detail === 0`) → fires exactly once, never swallowed as a "duplicate" — Task 1 test "keyboard click fires".
3. Fast double press on one row → two separate taps reach `onTap` only if they are two presses; one press never fires twice — Task 1 test "one press fires once even with the trailing click".
4. Focused order leaves the board (ready-cleared) while the D-pad highlight is on it → focus moves to the nearest card, never to `<body>` (remote looks dead) — Task 3 test "focus survives the focused card leaving".
5. Network down at boot (TV boots before wifi) → watchdog must not reboot-loop: alive pings come from the page's JS timer, not from successful fetches — Task 7 test "alive without network keeps the watchdog quiet".

---

## File Structure

| File | Responsibility |
|---|---|
| `client/src/pages/kitchen/unified/pressTracker.js` (new) | Pure press state machine: down/up/cancel/click → tap or lost |
| `client/src/pages/kitchen/unified/usePressTap.js` (new) | React hook turning a tracker + identity into button props |
| `client/src/pages/kitchen/unified/boardFocus.js` (new) | Pure D-pad navigation (`nextCardIndex`) |
| `client/src/pages/kitchen/unified/useBoardFocus.js` (new) | Keydown handling + focus anchoring by identity |
| `client/src/pages/kitchen/unified/TicketCard.jsx`, `ReadyStrip.jsx`, `UnifiedBoard.jsx` (modify) | Wire the above |
| `client/src/pages/kitchen/unified/kdsHealth.js` (new) | Lost-press counter shared by board and layout; `RbKds.alive` ping |
| `client/src/layouts/KdsDeviceLayout.jsx` (modify) | Sends `lost` on bootstrap; alive pings; offline overlay |
| `server/src/models/Restaurant.js` (modify) | `kdsDevices[].health` subdoc |
| `server/src/controllers/kdsBootstrap.controller.js` (modify) | Records health from UA + `lost` |
| `server/src/utils/kdsScreenHealth.js` (new) | Pure: UA parsing, stale/outdated rules |
| `server/src/controllers/restaurant.controller.js` (modify `getKdsDevices`) | Exposes health, `stale`, `outdated`, `storeOpen` |
| `client/src/components/owner/KitchenScreensBanner.jsx` (new) | Dashboard warning |
| `client/src/pages/owner/Dashboard.jsx`, `settings/sections/KdsScreensSection.jsx` (modify) | Show the warning / per-screen status |
| `print-agent-android/tv-kds/.../Watchdog.kt`, `UrlPolicy.kt`, `KdsActivity.kt` (new/rewrite) | WebView shell |

---

### Task 1: Press tracker (pure) + `usePressTap` hook

**Files:**
- Create: `client/src/pages/kitchen/unified/pressTracker.js`
- Create: `client/src/pages/kitchen/unified/usePressTap.js`
- Test: `client/src/pages/kitchen/unified/__tests__/pressTracker.test.js`

**Interfaces:**
- Produces: `createPressTracker({ slopPx = 30, clickDedupeMs = 700, onLost } = {})` → `{ down(id, x, y, t), up(id, x, y, t): boolean, cancel(id, t), click(id, detail, t): boolean, lostCount(): number, resetLost(): void }`.
  `up` returns true when it is a tap. `click` returns true when the click should fire `onTap` (keyboard click, or a click no pointer press handled).
- Produces: `usePressTap(tracker, id, onTap, { disabled })` → `{ onPointerDown, onPointerUp, onPointerCancel, onClick }`.

- [ ] **Step 1: Write the failing tests**

```js
// client/src/pages/kitchen/unified/__tests__/pressTracker.test.js
import { describe, it, expect, vi } from 'vitest';
import { createPressTracker } from '../pressTracker.js';

describe('pressTracker', () => {
  it('a press and release on the same identity is a tap, even if the element was replaced', () => {
    const t = createPressTracker();
    t.down('o1:0', 100, 100, 0);
    expect(t.up('o1:0', 110, 104, 300)).toBe(true);
  });
  it('release on a different identity is not a tap and counts as lost', () => {
    const t = createPressTracker();
    t.down('o1:0', 100, 100, 0);
    expect(t.up('o1:1', 100, 160, 200)).toBe(false);
    expect(t.lostCount()).toBe(1);
  });
  it('drift beyond the slop is not a tap and counts as lost', () => {
    const t = createPressTracker({ slopPx: 30 });
    t.down('o1:0', 100, 100, 0);
    expect(t.up('o1:0', 140, 100, 200)).toBe(false);
    expect(t.lostCount()).toBe(1);
  });
  it('drift within the slop on a long press is still a tap (no time limit)', () => {
    const t = createPressTracker();
    t.down('o1:0', 100, 100, 0);
    expect(t.up('o1:0', 120, 115, 5000)).toBe(true);
  });
  it('one press fires once even with the trailing click', () => {
    const t = createPressTracker();
    t.down('o1:0', 0, 0, 0);
    expect(t.up('o1:0', 0, 0, 100)).toBe(true);
    expect(t.click('o1:0', 1, 120)).toBe(false);
  });
  it('keyboard click fires (detail 0), even right after a pointer tap on the same row', () => {
    const t = createPressTracker();
    t.down('o1:0', 0, 0, 0); t.up('o1:0', 0, 0, 100);
    expect(t.click('o1:0', 0, 150)).toBe(true);
  });
  it('a mouse click no pointer press handled still fires', () => {
    const t = createPressTracker();
    expect(t.click('o1:0', 1, 1000)).toBe(true);
  });
  it('pointercancel counts as lost and calls onLost; a later up is not a tap', () => {
    const onLost = vi.fn();
    const t = createPressTracker({ onLost });
    t.down('o1:0', 0, 0, 0);
    t.cancel('o1:0', 50);
    expect(onLost).toHaveBeenCalledWith('cancel');
    expect(t.up('o1:0', 0, 0, 80)).toBe(false);
    expect(t.lostCount()).toBe(1);
  });
  it('resetLost zeroes the counter', () => {
    const t = createPressTracker();
    t.down('a', 0, 0, 0); t.cancel('a', 1);
    t.resetLost();
    expect(t.lostCount()).toBe(0);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd client && npx vitest run src/pages/kitchen/unified/__tests__/pressTracker.test.js`
Expected: FAIL — cannot resolve `../pressTracker.js`.

- [ ] **Step 3: Implement**

```js
// client/src/pages/kitchen/unified/pressTracker.js
/**
 * One press = pointerdown → pointerup on the same IDENTITY (orderId:row), not the
 * same DOM element. A browser only fires `click` when down and up land on the
 * same element and it did not take the press over for scrolling; on a kitchen TV
 * (air mouse that reports as touch, a board that scrolls past 4 orders) that is
 * how taps vanished at Benne Podi (2026-10-08). Here a press counts if it is
 * released on the same item within `slopPx`, however long it was held.
 *
 * Kept free of React and the DOM so every rule is unit-tested.
 */
export function createPressTracker({ slopPx = 30, clickDedupeMs = 700, onLost } = {}) {
  let active = null;          // { id, x, y }
  const handledAt = new Map(); // id -> time the pointer path fired
  let lost = 0;
  const loseIt = (why) => { lost += 1; onLost?.(why); };

  return {
    down(id, x, y) { active = { id, x, y }; },
    up(id, x, y, t) {
      const a = active; active = null;
      if (!a) return false;
      if (a.id !== id || Math.hypot(x - a.x, y - a.y) > slopPx) { loseIt('moved'); return false; }
      handledAt.set(id, t);
      return true;
    },
    cancel() { if (active) { active = null; loseIt('cancel'); } },
    click(id, detail, t) {
      if (detail === 0) return true; // keyboard / D-pad OK
      const h = handledAt.get(id);
      if (h != null && t - h <= clickDedupeMs) { handledAt.delete(id); return false; }
      return true;
    },
    lostCount: () => lost,
    resetLost() { lost = 0; },
  };
}
```

```js
// client/src/pages/kitchen/unified/usePressTap.js
import { useCallback } from 'react';

const now = () => performance.now();

/** Button props that route a press through `tracker` (see pressTracker.js). */
export default function usePressTap(tracker, id, onTap, { disabled = false } = {}) {
  const fire = useCallback(() => { if (!disabled) onTap(); }, [disabled, onTap]);
  return {
    onPointerDown: (e) => { if (e.button === 0 || e.pointerType !== 'mouse') tracker.down(id, e.clientX, e.clientY, now()); },
    onPointerUp: (e) => { if (tracker.up(id, e.clientX, e.clientY, now())) fire(); },
    onPointerCancel: () => tracker.cancel(id, now()),
    onClick: (e) => { if (tracker.click(id, e.detail, now())) fire(); },
  };
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd client && npx vitest run src/pages/kitchen/unified/__tests__/pressTracker.test.js`
Expected: PASS (9 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/kitchen/unified/pressTracker.js client/src/pages/kitchen/unified/usePressTap.js client/src/pages/kitchen/unified/__tests__/pressTracker.test.js
git commit -m "feat(kds): press tracker — a tap is down+up on the same item, not the same element"
```

---

### Task 2: Wire presses into the board

**Files:**
- Modify: `client/src/pages/kitchen/unified/UnifiedBoard.jsx` (create one tracker per board, pass down; accept `isScreen`)
- Modify: `client/src/pages/kitchen/unified/TicketCard.jsx` (rows, All done, Undo use `usePressTap`)
- Modify: `client/src/pages/kitchen/unified/ReadyStrip.jsx` (Served, Undo)
- Modify: `client/src/pages/kitchen/KitchenDisplay.jsx` (pass `isScreen={!!kdsDeviceSession(user)}` to `UnifiedBoard`)
- Create: `client/src/pages/kitchen/unified/kdsHealth.js`
- Test: `client/src/pages/kitchen/unified/__tests__/TicketCardPress.test.jsx`

**Interfaces:**
- Consumes: `createPressTracker`, `usePressTap` (Task 1).
- Produces: `kdsHealth.js` → `export const boardTracker = createPressTracker()` (module singleton — one board per page) and `export function takeLostPresses(): number` (returns `boardTracker.lostCount()` then `resetLost()`). Used by Task 4.
- Produces: `TicketCard` new props `tracker`, `isScreen`. Row identity `${order._id}:${index}`, All done `${order._id}:all`, Undo `${order._id}:undo`. Rows carry `data-kds-nav` = identity (Task 3 uses it) and cards `data-kds-card={order._id}`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/kitchen/unified/__tests__/TicketCardPress.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import TicketCard from '../TicketCard.jsx';
import { createPressTracker } from '../pressTracker.js';

const card = {
  order: { _id: 'o1', orderNumber: 'ORD-0541', createdAt: new Date().toISOString(), orderType: 'counter' },
  rows: [{ index: 0, quantity: 1, name: 'Set Dose', tappable: true, done: false }],
  canFinish: true,
};
const base = { pending: undefined, error: null, undoable: false, onAllDone: () => {}, onUndo: () => {} };

describe('TicketCard presses', () => {
  it('re-render between press and release still marks the row', () => {
    const onTapRow = vi.fn();
    const tracker = createPressTracker();
    const { rerender } = render(<TicketCard {...base} card={card} tracker={tracker} onTapRow={onTapRow} />);
    fireEvent.pointerDown(screen.getByText('Set Dose').closest('button'), { clientX: 10, clientY: 10, pointerType: 'touch' });
    rerender(<TicketCard {...base} card={{ ...card, rows: card.rows.map((r) => ({ ...r })) }} tracker={tracker} onTapRow={onTapRow} />);
    const btn = screen.getByText('Set Dose').closest('button');
    fireEvent.pointerUp(btn, { clientX: 14, clientY: 12, pointerType: 'touch' });
    fireEvent.click(btn, { detail: 1 });
    expect(onTapRow).toHaveBeenCalledTimes(1);
    expect(onTapRow).toHaveBeenCalledWith(0);
  });

  it('a busy row ignores the press', () => {
    const onTapRow = vi.fn();
    render(<TicketCard {...base} pending={[0]} card={card} tracker={createPressTracker()} onTapRow={onTapRow} />);
    const btn = screen.getByText('Set Dose').closest('button');
    fireEvent.pointerDown(btn, { clientX: 0, clientY: 0, pointerType: 'mouse', button: 0 });
    fireEvent.pointerUp(btn, { clientX: 0, clientY: 0, pointerType: 'mouse' });
    expect(onTapRow).not.toHaveBeenCalled();
  });

  it('touch press on a paired screen sets touch-action none on rows', () => {
    render(<TicketCard {...base} card={card} tracker={createPressTracker()} onTapRow={() => {}} isScreen />);
    expect(screen.getByText('Set Dose').closest('button').style.touchAction).toBe('none');
  });

  it('rows and the card carry navigation identities', () => {
    const { container } = render(<TicketCard {...base} card={card} tracker={createPressTracker()} onTapRow={() => {}} />);
    expect(container.querySelector('[data-kds-card="o1"]')).not.toBeNull();
    expect(container.querySelector('[data-kds-nav="o1:0"]')).not.toBeNull();
    expect(container.querySelector('[data-kds-nav="o1:all"]')).not.toBeNull();
  });
});
```

Note: jsdom may not carry `clientX`/`pointerType` on synthetic pointer events (no `PointerEvent` constructor in some versions). The tests are written so they still hold when those read as `0`/`undefined`; do not "fix" them by adding a PointerEvent polyfill that changes production code paths.

- [ ] **Step 2: Run to verify failure**

Run: `cd client && npx vitest run src/pages/kitchen/unified/__tests__/TicketCardPress.test.jsx`
Expected: FAIL — first test calls `onTapRow` 0 times (no pointer handling yet); `data-kds-card` missing.

- [ ] **Step 3: Implement**

`kdsHealth.js`:

```js
// client/src/pages/kitchen/unified/kdsHealth.js
import { createPressTracker } from './pressTracker.js';

/** One board per page, so one tracker. KdsDeviceLayout reports its lost-press count. */
export const boardTracker = createPressTracker();

/** Lost presses since the last call, then reset. */
export function takeLostPresses() {
  const n = boardTracker.lostCount();
  boardTracker.resetLost();
  return n;
}
```

In `TicketCard.jsx`, extract a `PressButton` component (hooks cannot run inside `.map`):

```jsx
// at the top of TicketCard.jsx
import usePressTap from './usePressTap.js';

function PressButton({ tracker, id, onTap, disabled, ignore, isScreen, className, children, ...rest }) {
  const press = usePressTap(tracker, id, onTap, { disabled: disabled || ignore });
  return (
    <button type="button" data-kds-nav={id} disabled={disabled}
      style={isScreen ? { touchAction: 'none' } : undefined}
      className={className} {...press} {...rest}>
      {children}
    </button>
  );
}
```

Replace the row `<button>`:

```jsx
<PressButton
  tracker={tracker} isScreen={isScreen} id={`${order._id}:${r.index}`}
  disabled={!r.tappable}
  ignore={rowBusy(r.index)}
  aria-disabled={!r.tappable || rowBusy(r.index) ? 'true' : undefined}
  onTap={() => onTapRow(r.index)}
  className={/* unchanged className expression */}
>
  {/* unchanged children */}
</PressButton>
```

All done → `PressButton id={`${order._id}:all`} ignore={allBusy} onTap={onAllDone}`; Undo → `PressButton id={`${order._id}:undo`} onTap={onUndo}`. Keep their classNames and `aria-disabled`. Add `data-kds-card={order._id}` to the card's outer `<div>`. Signature: `TicketCard({ card, pending, error, undoable, onTapRow, onAllDone, onUndo, tracker, isScreen })`.

`UnifiedBoard.jsx`: `import { boardTracker } from './kdsHealth.js';`, new prop `isScreen = false`, pass `tracker={boardTracker} isScreen={isScreen}` to each `TicketCard` and to `ReadyStrip`. In `ReadyStrip.jsx`, wrap the Served and Undo buttons the same way (ids `${id}:served`, `${id}:undo`); define `PressButton` there by importing it — move `PressButton` to its own file `client/src/pages/kitchen/unified/PressButton.jsx` and import it in both.

`KitchenDisplay.jsx`: in the unified branch pass `isScreen={!!kdsDeviceSession(user)}` (import `kdsDeviceSession` from `../../utils/kdsDeviceToken.js`; `user` from `useAuthStore`, already used in that file — confirm by reading it).

- [ ] **Step 4: Run tests**

Run: `cd client && npx vitest run src/pages/kitchen`
Expected: PASS — new 4 tests plus the existing kitchen suite (133 before this task).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/kitchen/unified/PressButton.jsx client/src/pages/kitchen/unified/kdsHealth.js client/src/pages/kitchen/unified/TicketCard.jsx client/src/pages/kitchen/unified/ReadyStrip.jsx client/src/pages/kitchen/unified/UnifiedBoard.jsx client/src/pages/kitchen/KitchenDisplay.jsx client/src/pages/kitchen/unified/__tests__/TicketCardPress.test.jsx
git commit -m "fix(kds): board taps go through the press tracker; rows never scroll-steal on a paired screen"
```

---

### Task 3: D-pad navigation with a highlight that stays put

**Files:**
- Create: `client/src/pages/kitchen/unified/boardFocus.js`
- Create: `client/src/pages/kitchen/unified/useBoardFocus.js`
- Modify: `client/src/pages/kitchen/unified/UnifiedBoard.jsx` (attach hook to the grid wrapper)
- Modify: `client/src/pages/kitchen/unified/PressButton.jsx` (focus ring ≥ 4 px; focus on pointer tap)
- Test: `client/src/pages/kitchen/unified/__tests__/boardFocus.test.js`, `__tests__/useBoardFocus.test.jsx`

**Interfaces:**
- Consumes: `data-kds-card`, `data-kds-nav` attributes (Task 2).
- Produces: `nextCardIndex(rects, from, dir)` where `rects` is `[{ x, y, w, h }]` in card order, `dir` ∈ `'left'|'right'|'up'|'down'`; returns an index or `null`.
- Produces: `useBoardFocus(containerRef, cardIds)` (no return value).

- [ ] **Step 1: Write the failing tests**

```js
// client/src/pages/kitchen/unified/__tests__/boardFocus.test.js
import { describe, it, expect } from 'vitest';
import { nextCardIndex } from '../boardFocus.js';

// 2 columns: 0 1 / 2 3 / 4
const R = [
  { x: 0, y: 0, w: 100, h: 100 }, { x: 110, y: 0, w: 100, h: 140 },
  { x: 0, y: 110, w: 100, h: 100 }, { x: 110, y: 150, w: 100, h: 100 },
  { x: 0, y: 220, w: 100, h: 100 },
];
describe('nextCardIndex', () => {
  it('right goes to the card beside', () => expect(nextCardIndex(R, 0, 'right')).toBe(1));
  it('left goes back', () => expect(nextCardIndex(R, 3, 'left')).toBe(2));
  it('right at the edge stays', () => expect(nextCardIndex(R, 1, 'right')).toBe(null));
  it('down goes to the card below in the same column', () => expect(nextCardIndex(R, 0, 'down')).toBe(2));
  it('down from the last row is null', () => expect(nextCardIndex(R, 4, 'down')).toBe(null));
});
```

```jsx
// client/src/pages/kitchen/unified/__tests__/useBoardFocus.test.jsx
import { describe, it, expect } from 'vitest';
import { useRef } from 'react';
import { render, fireEvent } from '@testing-library/react';
import useBoardFocus from '../useBoardFocus.js';

function Board({ cards }) {
  const ref = useRef(null);
  useBoardFocus(ref, cards.map((c) => c.id));
  return (
    <div ref={ref}>
      {cards.map((c) => (
        <div key={c.id} data-kds-card={c.id}>
          {c.rows.map((r) => <button key={r} data-kds-nav={`${c.id}:${r}`}>{`${c.id}:${r}`}</button>)}
        </div>
      ))}
    </div>
  );
}
const two = [{ id: 'a', rows: ['0', '1', 'all'] }, { id: 'b', rows: ['0', 'all'] }];

describe('useBoardFocus', () => {
  it('ArrowDown moves to the next control in the same card', () => {
    const { getByText } = render(<Board cards={two} />);
    getByText('a:0').focus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement.textContent).toBe('a:1');
  });
  it('ArrowUp at the top of a card stays', () => {
    const { getByText } = render(<Board cards={two} />);
    getByText('a:0').focus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement.textContent).toBe('a:0');
  });
  it('focus survives a re-render', () => {
    const { getByText, rerender } = render(<Board cards={two} />);
    getByText('b:0').focus();
    rerender(<Board cards={[...two, { id: 'c', rows: ['0'] }]} />);
    expect(document.activeElement.textContent).toBe('b:0');
  });
  it('focus survives the focused card leaving', () => {
    const { getByText, rerender } = render(<Board cards={two} />);
    getByText('b:0').focus();
    rerender(<Board cards={[two[0]]} />);
    expect(document.activeElement.getAttribute('data-kds-nav')).toBe('a:0');
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd client && npx vitest run src/pages/kitchen/unified/__tests__/boardFocus.test.js src/pages/kitchen/unified/__tests__/useBoardFocus.test.jsx`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

```js
// client/src/pages/kitchen/unified/boardFocus.js
/**
 * Which card a D-pad arrow lands on, from the cards' on-screen boxes. Pure so the
 * grid rules are tested without a layout engine (jsdom has none).
 * Left/right: nearest card whose centre is on that side and whose vertical span
 * overlaps most. Up/down: nearest card on that side within the same column.
 */
export function nextCardIndex(rects, from, dir) {
  const c = (r) => ({ cx: r.x + r.w / 2, cy: r.y + r.h / 2 });
  const a = rects[from]; if (!a) return null;
  const { cx, cy } = c(a);
  let best = null; let bestScore = Infinity;
  rects.forEach((r, i) => {
    if (i === from) return;
    const p = c(r);
    const horizontal = dir === 'left' || dir === 'right';
    const ahead = { left: p.cx < cx - 1, right: p.cx > cx + 1, up: p.cy < cy - 1, down: p.cy > cy + 1 }[dir];
    if (!ahead) return;
    if (!horizontal && Math.abs(p.cx - cx) > a.w / 2) return; // same column only
    const along = horizontal ? Math.abs(p.cx - cx) : Math.abs(p.cy - cy);
    const across = horizontal ? Math.abs(p.cy - cy) : Math.abs(p.cx - cx);
    const score = along + across * 2;
    if (score < bestScore) { bestScore = score; best = i; }
  });
  return best;
}
```

```js
// client/src/pages/kitchen/unified/useBoardFocus.js
import { useEffect, useLayoutEffect, useRef } from 'react';
import { nextCardIndex } from './boardFocus.js';

const DIRS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
const navIn = (el) => [...el.querySelectorAll('[data-kds-nav]:not([disabled])')];

/**
 * D-pad on the unified board. Up/down walk the controls inside a card; left/right
 * (and up/down past a card's edge) jump cards by screen position. The highlight
 * is anchored to an IDENTITY (data-kds-nav), so a refetch, a new order, or the
 * focused order leaving never drops focus to <body> — which on a TV makes the
 * remote look dead. Pointer hover never moves it.
 */
export default function useBoardFocus(containerRef, cardIds) {
  const keyRef = useRef(null);      // last focused data-kds-nav
  const cardRef = useRef(null);     // its card id
  const orderRef = useRef(cardIds); // card order at the time of focus
  useEffect(() => { orderRef.current = cardIds; });

  useEffect(() => {
    const root = containerRef.current; if (!root) return undefined;
    const onFocus = (e) => {
      const nav = e.target.closest?.('[data-kds-nav]'); if (!nav) return;
      keyRef.current = nav.getAttribute('data-kds-nav');
      cardRef.current = nav.closest('[data-kds-card]')?.getAttribute('data-kds-card') ?? null;
    };
    const onKey = (e) => {
      const dir = DIRS[e.key]; if (!dir) return;
      const nav = e.target.closest?.('[data-kds-nav]'); if (!nav) return;
      const cardEl = nav.closest('[data-kds-card]');
      const inCard = navIn(cardEl); const i = inCard.indexOf(nav);
      e.preventDefault();
      if (dir === 'down' && i < inCard.length - 1) { inCard[i + 1].focus(); return; }
      if (dir === 'up' && i > 0) { inCard[i - 1].focus(); return; }
      const cards = [...root.querySelectorAll('[data-kds-card]')];
      const rects = cards.map((el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
      const j = nextCardIndex(rects, cards.indexOf(cardEl), dir);
      if (j == null) return;
      const target = navIn(cards[j]); if (!target.length) return;
      (dir === 'up' ? target[target.length - 1] : target[0]).focus();
      target[0].scrollIntoView?.({ block: 'nearest' });
    };
    root.addEventListener('focusin', onFocus);
    root.addEventListener('keydown', onKey);
    return () => { root.removeEventListener('focusin', onFocus); root.removeEventListener('keydown', onKey); };
  }, [containerRef]);

  // After every render: if focus fell to <body>, put it back by identity, else on
  // the nearest surviving card (by the order cards had when focus was taken).
  useLayoutEffect(() => {
    const root = containerRef.current; if (!root || !keyRef.current) return;
    if (document.activeElement && document.activeElement !== document.body && root.contains(document.activeElement)) return;
    if (document.activeElement && document.activeElement !== document.body) return; // focus is elsewhere on purpose
    // Attribute match by loop, not a selector: ids are Mongo ids today, but
    // CSS.escape is missing in jsdom and a selector built from data is fragile.
    const byAttr = (attr, v) => [...root.querySelectorAll(`[${attr}]`)].find((el) => el.getAttribute(attr) === v);
    const same = byAttr('data-kds-nav', keyRef.current);
    if (same && !same.disabled) { same.focus({ preventScroll: true }); return; }
    const sameCard = cardRef.current && byAttr('data-kds-card', cardRef.current);
    const pick = (el) => navIn(el)[0];
    if (sameCard && pick(sameCard)) { pick(sameCard).focus({ preventScroll: true }); return; }
    const old = orderRef.current; const at = old.indexOf(cardRef.current);
    const cards = [...root.querySelectorAll('[data-kds-card]')];
    const byId = new Map(cards.map((el) => [el.getAttribute('data-kds-card'), el]));
    for (let d = 1; d <= old.length; d += 1) {
      for (const k of [at - d, at + d]) { const el = byId.get(old[k]); if (el && pick(el)) { pick(el).focus({ preventScroll: true }); return; } }
    }
    if (cards[0] && pick(cards[0])) pick(cards[0]).focus({ preventScroll: true });
  });
}
```

Note: `orderRef` must hold the card order from *before* the removal; the `useEffect` that updates it runs after the layout effect, so on the render where the card disappears the layout effect still sees the previous order. Keep that ordering.

In `UnifiedBoard.jsx`: `const gridRef = useRef(null); useBoardFocus(gridRef, board.cards.map((c) => String(c.order._id)));` and `ref={gridRef}` on the grid `<div>`. Wrap the ReadyStrip area in the same container (move the `ref` to the outer `<div className="p-3">`) so Served is reachable by D-pad.

In `PressButton.jsx`: add `focus-visible:ring-[6px] focus-visible:ring-primary-500` via the passed className (TicketCard's `BTN` constant: change `focus-visible:ring-4` → `focus-visible:ring-[6px]`), and in `onPointerUp` when a tap fires call `e.currentTarget.focus({ preventScroll: true })` so a pointer tap moves the highlight to the tapped row. Do this in `usePressTap`: `onPointerUp: (e) => { if (tracker.up(...)) { e.currentTarget?.focus?.({ preventScroll: true }); fire(); } }`.

- [ ] **Step 4: Run tests**

Run: `cd client && npx vitest run src/pages/kitchen`
Expected: PASS (all kitchen tests including 9 new).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/kitchen/unified/boardFocus.js client/src/pages/kitchen/unified/useBoardFocus.js client/src/pages/kitchen/unified/UnifiedBoard.jsx client/src/pages/kitchen/unified/TicketCard.jsx client/src/pages/kitchen/unified/usePressTap.js client/src/pages/kitchen/unified/__tests__/boardFocus.test.js client/src/pages/kitchen/unified/__tests__/useBoardFocus.test.jsx
git commit -m "feat(kds): D-pad moves a highlight that stays on its item across refreshes"
```

---

### Task 4: Screen health — record it on the server

**Files:**
- Create: `server/src/utils/kdsScreenHealth.js`
- Modify: `server/src/models/Restaurant.js:1020-1040` (`kdsDevices[].health`)
- Modify: `server/src/controllers/kdsBootstrap.controller.js` (record health)
- Modify: `client/src/layouts/KdsDeviceLayout.jsx` (send `lost`)
- Test: `server/src/utils/kdsScreenHealth.test.js`, `server/src/controllers/kdsBootstrapHealth.test.js`

**Interfaces:**
- Consumes: `takeLostPresses()` (Task 2).
- Produces: `parseScreenAgent(ua)` → `{ appVersion: string|null, webView: string|null }` (app from `RestroBombKDS/<v>`, WebView from `Chrome/<major>`); `isStale(lastSeenAt, now, ms = 180000)`; `isOutdated(appVersion, latest)` (semver compare, `false` when either is missing or latest is `'0.0.0'`).
- Produces: `kdsDevices[].health = { appVersion, webView, lostTaps, lostTapsSince, reportedAt }`.

- [ ] **Step 1: Write the failing tests**

```js
// server/src/utils/kdsScreenHealth.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseScreenAgent, isStale, isOutdated } from './kdsScreenHealth.js';

describe('kdsScreenHealth', () => {
  it('reads the shell version and WebView major', () => {
    const ua = 'Mozilla/5.0 (Linux; Android 11; MiTV) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/118.0.5993.80 Mobile Safari/537.36 RestroBombKDS/1.1.0';
    assert.deepEqual(parseScreenAgent(ua), { appVersion: '1.1.0', webView: '118' });
  });
  it('a TWA/Chrome screen has no app version', () => {
    assert.deepEqual(parseScreenAgent('Mozilla/5.0 Chrome/120.0 Safari/537.36'), { appVersion: null, webView: '120' });
  });
  it('isStale is strictly older than 3 minutes; never-seen is stale', () => {
    const now = 1_000_000;
    assert.equal(isStale(new Date(now - 180_000), now), false);
    assert.equal(isStale(new Date(now - 180_001), now), true);
    assert.equal(isStale(null, now), true);
  });
  it('isOutdated compares semver and ignores unknowns', () => {
    assert.equal(isOutdated('1.0.0', '1.1.0'), true);
    assert.equal(isOutdated('1.1.0', '1.1.0'), false);
    assert.equal(isOutdated('1.10.0', '1.9.0'), false);
    assert.equal(isOutdated(null, '1.1.0'), false);
    assert.equal(isOutdated('1.0.0', '0.0.0'), false);
  });
});
```

```js
// server/src/controllers/kdsBootstrapHealth.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('getKdsBootstrap records screen health', () => {
  let mongo, Restaurant, getKdsBootstrap, rid;
  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ getKdsBootstrap } = await import('./kdsBootstrap.controller.js'));
    const r = await Restaurant.create({
      name: 'Screen Cafe',
      owner: { name: 'O', email: `s-${Date.now()}@t.com`, phone: '9000000002', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      kdsDevices: [{ token: 't1', deviceId: 'tv-1', platform: 'android_tv' }],
    });
    rid = String(r._id);
  });
  after(async () => { await mongoose.disconnect(); await mongo.stop(); });

  const call = async (query, ua) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await getKdsBootstrap({ device: { restaurantId: rid, deviceId: 'tv-1', screen: 'kitchen' }, query, headers: { 'user-agent': ua } }, res, (e) => { throw e; });
    return res;
  };

  it('stores app/webview and adds lost presses', async () => {
    const ua = 'Mozilla/5.0 Chrome/118.0 Safari/537.36 RestroBombKDS/1.1.0';
    assert.equal((await call({ lost: '3' }, ua)).statusCode, 200);
    await call({ lost: '2' }, ua);
    const d = (await Restaurant.findById(rid).lean()).kdsDevices[0];
    assert.equal(d.health.appVersion, '1.1.0');
    assert.equal(d.health.webView, '118');
    assert.equal(d.health.lostTaps, 5);
    assert.ok(d.health.reportedAt instanceof Date);
  });

  it('ignores a junk lost value', async () => {
    await call({ lost: '-9' }, 'x');
    await call({ lost: 'abc' }, 'x');
    await call({ lost: '100000' }, 'x');
    const d = (await Restaurant.findById(rid).lean()).kdsDevices[0];
    assert.equal(d.health.lostTaps, 5); // unchanged; >1000 per minute is not a real kitchen
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test --test-force-exit src/utils/kdsScreenHealth.test.js src/controllers/kdsBootstrapHealth.test.js`
Expected: FAIL — module not found / `d.health` undefined.

- [ ] **Step 3: Implement**

```js
// server/src/utils/kdsScreenHealth.js
/** Health rules for paired kitchen screens. Pure. */
export const STALE_MS = 3 * 60 * 1000;

export function parseScreenAgent(ua = '') {
  const app = /RestroBombKDS\/(\d+\.\d+\.\d+)/.exec(ua);
  const wv = /Chrome\/(\d+)/.exec(ua);
  return { appVersion: app ? app[1] : null, webView: wv ? wv[1] : null };
}

export function isStale(lastSeenAt, now = Date.now(), ms = STALE_MS) {
  if (!lastSeenAt) return true;
  return now - new Date(lastSeenAt).getTime() > ms;
}

const parts = (v) => String(v).split('.').map((n) => parseInt(n, 10) || 0);
export function isOutdated(appVersion, latest) {
  if (!appVersion || !latest || latest === '0.0.0') return false;
  const a = parts(appVersion); const b = parts(latest);
  for (let i = 0; i < 3; i += 1) { if (a[i] !== b[i]) return a[i] < b[i]; }
  return false;
}
```

Restaurant schema, inside the `kdsDevices` item after `lastSeenAt`:

```js
        /**
         * What the screen last reported about itself on /kds/bootstrap (once a
         * minute). appVersion is null on the 1.0.0 Chrome-hosted app, which does
         * not identify itself. lostTaps counts presses the board saw start but
         * never complete (see client pressTracker.js) since lostTapsSince.
         */
        health: {
          appVersion: { type: String, maxlength: 32 },
          webView: { type: String, maxlength: 16 },
          lostTaps: { type: Number, default: 0 },
          lostTapsSince: { type: Date },
          reportedAt: { type: Date },
        },
```

`kdsBootstrap.controller.js` — after the `findById` and before `res.json`:

```js
import { parseScreenAgent } from '../utils/kdsScreenHealth.js';
// …
    const lost = Number.parseInt(req.query?.lost, 10);
    const okLost = Number.isInteger(lost) && lost > 0 && lost <= 1000 ? lost : 0;
    const { appVersion, webView } = parseScreenAgent(req.headers?.['user-agent']);
    // Fire-and-forget like the lastSeenAt stamp: a health write must never cost the
    // screen its board. One write a minute per screen — the bootstrap cadence.
    Restaurant.updateOne(
      { _id: restaurant._id, 'kdsDevices.deviceId': req.device.deviceId },
      {
        $set: { 'kdsDevices.$.health.appVersion': appVersion, 'kdsDevices.$.health.webView': webView, 'kdsDevices.$.health.reportedAt': new Date() },
        $inc: { 'kdsDevices.$.health.lostTaps': okLost },
        $min: { 'kdsDevices.$.health.lostTapsSince': new Date() },
      },
    ).catch(() => {});
```

The test reads right after `call` resolves; make the test wait for the write by awaiting it in the controller instead — `await Restaurant.updateOne(...).catch(() => {})` (one indexed update; acceptable on a once-a-minute route). Use `await`.

`KdsDeviceLayout.jsx` `read()`:

```js
import { takeLostPresses } from '../pages/kitchen/unified/kdsHealth.js';
// …
      const lost = takeLostPresses();
      axios.get('/kds/bootstrap', { params: lost ? { lost } : undefined })
```

If the request fails, the count is lost for that minute — acceptable (health is a signal, not an audit). Say so in a comment.

- [ ] **Step 4: Run tests**

Run: `cd server && node --test --test-force-exit src/utils/kdsScreenHealth.test.js src/controllers/kdsBootstrapHealth.test.js src/routes/kdsRouteScope.test.js`
Expected: PASS. Then `cd client && npx vitest run src/__tests__/kdsDeviceSession.test.jsx src/pages/kitchen` — PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/utils/kdsScreenHealth.js server/src/utils/kdsScreenHealth.test.js server/src/models/Restaurant.js server/src/controllers/kdsBootstrap.controller.js server/src/controllers/kdsBootstrapHealth.test.js client/src/layouts/KdsDeviceLayout.jsx
git commit -m "feat(kds): screens report app version, WebView and lost presses on their minute poll"
```

---

### Task 5: Owner warning on the dashboard and in Settings

**Files:**
- Modify: `server/src/controllers/restaurant.controller.js:1254-1274` (`getKdsDevices`)
- Create: `client/src/components/owner/KitchenScreensBanner.jsx`
- Modify: `client/src/pages/owner/Dashboard.jsx` (render banner under `AdvisorCard`)
- Modify: `client/src/pages/owner/settings/sections/KdsScreensSection.jsx` (status line per screen)
- Test: `server/src/controllers/kdsDevicesList.test.js`, `client/src/components/owner/__tests__/KitchenScreensBanner.test.jsx`

**Interfaces:**
- Consumes: `isStale`, `isOutdated`, `parseScreenAgent` (Task 4); `isRestaurantOpen` (`server/src/utils/operatingHours.js`); `listKdsDevices()` (`client/src/api/printAgent.js`).
- Produces: each device in `GET /restaurants/me/kds-devices` gains `{ stale: boolean, outdated: boolean, health: { appVersion, webView, lostTaps, reportedAt } | null }` and the response gains `storeOpen: boolean`, `latestVersion: string`.

- [ ] **Step 1: Write the failing tests**

```js
// server/src/controllers/kdsDevicesList.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('getKdsDevices health', () => {
  let mongo, Restaurant, getKdsDevices;
  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.PRINT_AGENT_KDS_VERSION = '1.1.0';
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ getKdsDevices } = await import('./restaurant.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongo.stop(); });

  it('flags stale, never-seen and outdated screens and says whether the store is open', async () => {
    const r = await Restaurant.create({
      name: 'List Cafe',
      owner: { name: 'O', email: `l-${Date.now()}@t.com`, phone: '9000000003', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      kdsDevices: [
        { token: 'a', deviceId: 'fresh', platform: 'android_tv', lastSeenAt: new Date(), health: { appVersion: '1.1.0' } },
        { token: 'b', deviceId: 'old', platform: 'android_tv', lastSeenAt: new Date(Date.now() - 10 * 60 * 1000), health: { appVersion: '1.0.0' } },
        { token: 'c', deviceId: 'never', platform: 'android_tv' },
      ],
    });
    const res = { status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await getKdsDevices({ user: { restaurantId: String(r._id) } }, res, (e) => { throw e; });
    const by = Object.fromEntries(res.body.devices.map((d) => [d.deviceId, d]));
    assert.equal(by.fresh.stale, false);
    assert.equal(by.old.stale, true);
    assert.equal(by.never.stale, true);
    assert.equal(by.old.outdated, true);
    assert.equal(by.fresh.outdated, false);
    assert.equal(by.never.health, null);
    assert.equal(res.body.storeOpen, true); // no operating hours = always open
    assert.equal(res.body.latestVersion, '1.1.0');
    assert.equal(JSON.stringify(res.body).includes('"token"'), false);
  });
});
```

```jsx
// client/src/components/owner/__tests__/KitchenScreensBanner.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import KitchenScreensBanner from '../KitchenScreensBanner.jsx';

const load = (body) => vi.fn().mockResolvedValue(body);

describe('KitchenScreensBanner', () => {
  it('names an offline screen with the time it was last seen', async () => {
    const seen = new Date('2026-10-09T14:12:00Z').toISOString();
    render(<MemoryRouter><KitchenScreensBanner load={load({ storeOpen: true, devices: [{ deviceId: 'a', deviceLabel: 'Ahmedabad - KDS', stale: true, lastSeenAt: seen, outdated: false }] })} /></MemoryRouter>);
    expect(await screen.findByText(/Kitchen screen .Ahmedabad - KDS. offline since/)).toBeInTheDocument();
  });
  it('says never connected for a screen that never checked in', async () => {
    render(<MemoryRouter><KitchenScreensBanner load={load({ storeOpen: true, devices: [{ deviceId: 'm', deviceLabel: 'Malad', stale: true, lastSeenAt: null }] })} /></MemoryRouter>);
    expect(await screen.findByText(/Malad.*never connected/)).toBeInTheDocument();
  });
  it('stays quiet when the store is closed', async () => {
    const l = load({ storeOpen: false, devices: [{ deviceId: 'a', deviceLabel: 'X', stale: true, lastSeenAt: null }] });
    const { container } = render(<MemoryRouter><KitchenScreensBanner load={l} /></MemoryRouter>);
    await vi.waitFor(() => expect(l).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
  it('asks for an update on an old app', async () => {
    render(<MemoryRouter><KitchenScreensBanner load={load({ storeOpen: true, devices: [{ deviceId: 'a', deviceLabel: 'Pass', stale: false, outdated: true }] })} /></MemoryRouter>);
    expect(await screen.findByText(/Update the screen app on .Pass./)).toBeInTheDocument();
  });
  it('renders nothing when the load fails', async () => {
    const l = vi.fn().mockRejectedValue(new Error('x'));
    const { container } = render(<MemoryRouter><KitchenScreensBanner load={l} /></MemoryRouter>);
    await vi.waitFor(() => expect(l).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test --test-force-exit src/controllers/kdsDevicesList.test.js` → FAIL (`stale` undefined).
Run: `cd client && npx vitest run src/components/owner/__tests__/KitchenScreensBanner.test.jsx` → FAIL (module not found).

- [ ] **Step 3: Implement**

`getKdsDevices` — select `'kdsDevices settings.operatingHours settings.timezone'` and map:

```js
import { isStale, isOutdated } from '../utils/kdsScreenHealth.js';
import { isRestaurantOpen } from '../utils/operatingHours.js';
// …
    const latestVersion = process.env.PRINT_AGENT_KDS_VERSION || '0.0.0';
    const devices = (r.kdsDevices ?? []).map((d) => ({
      deviceId: d.deviceId,
      deviceLabel: d.deviceLabel || 'Kitchen screen',
      version: d.version || null,
      screen: d.screen === 'pickup' ? 'pickup' : 'kitchen',
      lastSeenAt: d.lastSeenAt || null,
      connected: !!d.lastSeenAt && now - new Date(d.lastSeenAt).getTime() < AGENT_STALE_MS,
      stale: isStale(d.lastSeenAt, now),
      // A 1.0.0 (Chrome-hosted) screen reports no appVersion; fall back to the
      // version it paired with so it is still asked to update.
      outdated: isOutdated(d.health?.appVersion || d.version, latestVersion),
      health: d.health ? {
        appVersion: d.health.appVersion || null, webView: d.health.webView || null,
        lostTaps: d.health.lostTaps || 0, reportedAt: d.health.reportedAt || null,
      } : null,
    }));
    res.json({ devices, total: devices.length, storeOpen: isRestaurantOpen(r), latestVersion });
```

```jsx
// client/src/components/owner/KitchenScreensBanner.jsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listKdsDevices } from '../../api/printAgent.js';

const POLL_MS = 60_000;
const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/**
 * Tells the owner a kitchen screen is down while the store is open. A screen that
 * silently stopped (asleep, frozen, off the wifi) is otherwise found out by a
 * cook who says "it won't click". Renders nothing on any failure — a broken
 * status read must never put a scary banner on the dashboard.
 */
export default function KitchenScreensBanner({ load = listKdsDevices }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    const tick = () => load().then((d) => { if (live) setData(d); }).catch(() => { if (live) setData(null); });
    tick();
    const id = setInterval(tick, POLL_MS);
    return () => { live = false; clearInterval(id); };
  }, [load]);
  if (!data?.storeOpen) return null;
  const down = (data.devices || []).filter((d) => d.stale);
  const old = (data.devices || []).filter((d) => !d.stale && d.outdated);
  if (!down.length && !old.length) return null;
  return (
    <div role="alert" className="mb-4 space-y-1 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      {down.map((d) => (
        <p key={d.deviceId}>
          {d.lastSeenAt
            ? `Kitchen screen '${d.deviceLabel}' offline since ${time(d.lastSeenAt)}`
            : `Kitchen screen '${d.deviceLabel}' has never connected`}
        </p>
      ))}
      {old.map((d) => <p key={d.deviceId}>{`Update the screen app on '${d.deviceLabel}'`}</p>)}
      <Link to="/settings" className="font-semibold underline">Kitchen screens</Link>
    </div>
  );
}
```

Check the Settings route path for the Kitchen screens section in `client/src/App.jsx` / the settings page before hard-coding `/settings`; use the exact path (with section hash/query if the page supports one).

`Dashboard.jsx` — `import KitchenScreensBanner from '../../components/owner/KitchenScreensBanner.jsx';` and render `{restaurantId && <KitchenScreensBanner />}` right after the `AdvisorCard` line (~149).

`KdsScreensSection.jsx` — in each screen row, add a line: `stale ? (lastSeenAt ? 'Offline since <time>' : 'Never connected') : 'Online'`, plus `App <health.appVersion || version>` and, when `outdated`, `Update available`. Extend `KdsScreensSection.test.jsx` with one case asserting "Never connected" shows for `{ stale: true, lastSeenAt: null }`.

- [ ] **Step 4: Run tests**

Run: `cd server && node --test --test-force-exit src/controllers/kdsDevicesList.test.js` → PASS.
Run: `cd client && npx vitest run src/components/owner src/pages/owner/settings/sections/__tests__/KdsScreensSection.test.jsx` → PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/restaurant.controller.js server/src/controllers/kdsDevicesList.test.js client/src/components/owner/KitchenScreensBanner.jsx client/src/components/owner/__tests__/KitchenScreensBanner.test.jsx client/src/pages/owner/Dashboard.jsx client/src/pages/owner/settings/sections/KdsScreensSection.jsx client/src/pages/owner/settings/sections/__tests__/KdsScreensSection.test.jsx
git commit -m "feat(kds): owner sees on the dashboard when a kitchen screen is down or out of date"
```

---

### Task 6: Board side of the shell — alive pings and an offline overlay

**Files:**
- Modify: `client/src/pages/kitchen/unified/kdsHealth.js` (add `startAlivePings`)
- Modify: `client/src/layouts/KdsDeviceLayout.jsx` (start pings; offline overlay)
- Test: `client/src/pages/kitchen/unified/__tests__/kdsHealth.test.js`, extend `client/src/__tests__/kdsDeviceSession.test.jsx`

**Interfaces:**
- Produces: `startAlivePings({ bridge = window.RbKds, everyMs = 5000, state = () => ({}) })` → stop function. Calls `bridge.alive(JSON.stringify({ t: Date.now(), ...state() }))` immediately and every `everyMs`; no-op when `bridge` is missing (plain browser / 1.0.0 app).
- Consumes (Task 7): the Android side exposes `window.RbKds.alive(String)`.

- [ ] **Step 1: Write the failing tests**

```js
// client/src/pages/kitchen/unified/__tests__/kdsHealth.test.js
import { describe, it, expect, vi, afterEach } from 'vitest';
import { startAlivePings } from '../kdsHealth.js';

afterEach(() => vi.useRealTimers());

describe('startAlivePings', () => {
  it('pings at once and every 5 s with state', () => {
    vi.useFakeTimers();
    const bridge = { alive: vi.fn() };
    const stop = startAlivePings({ bridge, state: () => ({ online: true }) });
    expect(bridge.alive).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    expect(bridge.alive).toHaveBeenCalledTimes(3);
    expect(JSON.parse(bridge.alive.mock.calls[0][0]).online).toBe(true);
    stop();
    vi.advanceTimersByTime(10_000);
    expect(bridge.alive).toHaveBeenCalledTimes(3);
  });
  it('is a no-op without a bridge', () => {
    expect(() => startAlivePings({ bridge: undefined })()).not.toThrow();
  });
  it('a throwing bridge never breaks the board', () => {
    vi.useFakeTimers();
    const stop = startAlivePings({ bridge: { alive: () => { throw new Error('gone'); } } });
    vi.advanceTimersByTime(6000);
    stop();
  });
});
```

Add to `client/src/__tests__/kdsDeviceSession.test.jsx` (follow its existing render helpers):

```jsx
it('shows the offline overlay when the browser goes offline and hides it when back', async () => {
  // render the device layout the way the file's other tests do, then:
  act(() => { window.dispatchEvent(new Event('offline')); });
  expect(await screen.findByText('Offline — reconnecting')).toBeInTheDocument();
  act(() => { window.dispatchEvent(new Event('online')); });
  await waitFor(() => expect(screen.queryByText('Offline — reconnecting')).toBeNull());
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd client && npx vitest run src/pages/kitchen/unified/__tests__/kdsHealth.test.js src/__tests__/kdsDeviceSession.test.jsx`
Expected: FAIL — `startAlivePings` not exported; overlay text not found.

- [ ] **Step 3: Implement**

Append to `kdsHealth.js`:

```js
/**
 * Tell the TV app (print-agent-android/tv-kds, 1.1+) the board is alive. The app
 * reloads the page after 30 s without a ping. Pings come from a timer, NOT from
 * successful fetches: a board with no network is alive (it shows the offline
 * overlay and recovers), and reloading it in a loop would only make it worse.
 */
export function startAlivePings({ bridge = typeof window !== 'undefined' ? window.RbKds : undefined, everyMs = 5000, state = () => ({}) } = {}) {
  if (!bridge?.alive) return () => {};
  const ping = () => { try { bridge.alive(JSON.stringify({ t: Date.now(), ...state() })); } catch { /* shell gone */ } };
  ping();
  const id = setInterval(ping, everyMs);
  return () => clearInterval(id);
}
```

In `KdsDeviceLayout.jsx`:

```jsx
import { startAlivePings } from '../pages/kitchen/unified/kdsHealth.js';
// inside the component:
  const [offline, setOffline] = useState(typeof navigator !== 'undefined' && navigator.onLine === false);
  useEffect(() => {
    const on = () => setOffline(false); const off = () => setOffline(true);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    const stop = startAlivePings({ state: () => ({ online: navigator.onLine !== false }) });
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); stop(); };
  }, []);
```

Render, inside the returned tree after the board container:

```jsx
        {offline && (
          <div role="status" className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-gray-900/90 text-center text-white">
            <p className="text-4xl font-semibold">Offline — reconnecting</p>
            <p className="text-lg text-gray-300">Taps will not save until the connection is back.</p>
          </div>
        )}
```

Also set `offline` true when the bootstrap read fails with no `err.response` (network), and false on the next success — inside `read()`'s `.then`/`.catch` (the `setState` calls are guarded by `stopped`).

- [ ] **Step 4: Run tests**

Run: `cd client && npx vitest run src/pages/kitchen src/__tests__/kdsDeviceSession.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/kitchen/unified/kdsHealth.js client/src/pages/kitchen/unified/__tests__/kdsHealth.test.js client/src/layouts/KdsDeviceLayout.jsx client/src/__tests__/kdsDeviceSession.test.jsx
git commit -m "feat(kds): board pings the TV app every 5 s and shows Offline — reconnecting"
```

---

### Task 7: TV app 1.1 — WebView shell with watchdog

**Files:**
- Create: `print-agent-android/tv-kds/src/main/kotlin/com/restrobomb/kds/Watchdog.kt`
- Create: `print-agent-android/tv-kds/src/main/kotlin/com/restrobomb/kds/UrlPolicy.kt`
- Rewrite: `print-agent-android/tv-kds/src/main/kotlin/com/restrobomb/kds/KdsActivity.kt`
- Modify: `print-agent-android/tv-kds/src/main/res/layout/activity_kds.xml` (WebView + offline overlay + host panel)
- Modify: `print-agent-android/tv-kds/src/main/res/values/strings.xml` (offline text)
- Modify: `print-agent-android/tv-kds/src/main/AndroidManifest.xml` (drop `asset_statements` meta + `<queries>`; add `ACCESS_NETWORK_STATE`)
- Modify: `print-agent-android/tv-kds/build.gradle.kts` (version 2 / 1.1.0; drop browser + androidbrowserhelper)
- Test: `print-agent-android/tv-kds/src/test/kotlin/com/restrobomb/kds/WatchdogTest.kt`, `UrlPolicyTest.kt`

**Interfaces:**
- Consumes: `window.RbKds.alive(String)` contract (Task 6); `boardUrl(serverUrl, token)` (`BoardUrl.kt`, unchanged); `DeviceStore.config()`; `UpdateChecker`.
- Produces: `class Watchdog(silenceMs: Long = 30_000, restartAfterReloadMs: Long = 30_000)` with `fun start(now: Long)`, `fun alive(now: Long)`, `fun tick(now: Long): Action` where `enum class Action { NONE, RELOAD, RESTART }`.
- Produces: `fun isBoardUrl(url: String, serverUrl: String): Boolean` — same scheme+host+port as `serverUrl`.

- [ ] **Step 1: Write the failing tests**

```kotlin
// print-agent-android/tv-kds/src/test/kotlin/com/restrobomb/kds/WatchdogTest.kt
package com.restrobomb.kds

import org.junit.Assert.assertEquals
import org.junit.Test

class WatchdogTest {
    @Test fun quietUntil30sOfSilence() {
        val w = Watchdog(); w.start(0)
        assertEquals(Watchdog.Action.NONE, w.tick(29_999))
        assertEquals(Watchdog.Action.RELOAD, w.tick(30_000))
    }
    @Test fun aliveResetsTheClock() {
        val w = Watchdog(); w.start(0)
        w.alive(25_000)
        assertEquals(Watchdog.Action.NONE, w.tick(50_000))
    }
    @Test fun reloadOnlyOnceThenRestart() {
        val w = Watchdog(); w.start(0)
        assertEquals(Watchdog.Action.RELOAD, w.tick(30_000))
        assertEquals(Watchdog.Action.NONE, w.tick(45_000))
        assertEquals(Watchdog.Action.RESTART, w.tick(60_000))
    }
    @Test fun aliveAfterReloadRecovers() {
        val w = Watchdog(); w.start(0)
        w.tick(30_000)
        w.alive(40_000)
        assertEquals(Watchdog.Action.NONE, w.tick(65_000))
        assertEquals(Watchdog.Action.RELOAD, w.tick(70_000))
    }
    @Test fun aliveWithoutNetworkKeepsTheWatchdogQuiet() {
        // The page pings from a timer even with no network (Task 6), so a TV that
        // boots before the wifi never reload-loops.
        val w = Watchdog(); w.start(0)
        for (t in 5_000L..300_000L step 5_000L) { w.alive(t); assertEquals(Watchdog.Action.NONE, w.tick(t)) }
    }
}
```

```kotlin
// print-agent-android/tv-kds/src/test/kotlin/com/restrobomb/kds/UrlPolicyTest.kt
package com.restrobomb.kds

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UrlPolicyTest {
    private val server = "https://app.restrobomb.com"
    @Test fun sameOriginIsTheBoard() = assertTrue(isBoardUrl("https://app.restrobomb.com/kitchen#kdsToken=x", server))
    @Test fun otherHostIsNot() = assertFalse(isBoardUrl("https://evil.example/kitchen", server))
    @Test fun lookalikeHostIsNot() = assertFalse(isBoardUrl("https://app.restrobomb.com.evil.example/", server))
    @Test fun httpDowngradeIsNot() = assertFalse(isBoardUrl("http://app.restrobomb.com/kitchen", server))
    @Test fun garbageIsNot() = assertFalse(isBoardUrl("not a url", server))
}
```

- [ ] **Step 2: Run to verify failure**

Run: `cd print-agent-android && ./gradlew :tv-kds:testDebugUnitTest --tests '*Watchdog*' --tests '*UrlPolicy*'`
Expected: FAIL — unresolved `Watchdog`, `isBoardUrl`.

- [ ] **Step 3: Implement the pure parts**

```kotlin
// print-agent-android/tv-kds/src/main/kotlin/com/restrobomb/kds/Watchdog.kt
package com.restrobomb.kds

/**
 * Decides when a silent board gets reloaded, then restarted. The page calls
 * RbKds.alive() every 5 s from a timer (client kdsHealth.js) — so silence means
 * the page's JavaScript has stopped, not that the network is down.
 * Pure (time is passed in) so the rules are unit-tested.
 */
class Watchdog(
    private val silenceMs: Long = 30_000,
    private val restartAfterReloadMs: Long = 30_000,
) {
    enum class Action { NONE, RELOAD, RESTART }

    private var lastAlive = 0L
    private var reloadedAt: Long? = null

    fun start(now: Long) { lastAlive = now; reloadedAt = null }

    fun alive(now: Long) { lastAlive = now; reloadedAt = null }

    fun tick(now: Long): Action {
        val r = reloadedAt
        if (r != null) {
            return if (now - r >= restartAfterReloadMs) { reloadedAt = null; lastAlive = now; Action.RESTART } else Action.NONE
        }
        if (now - lastAlive >= silenceMs) { reloadedAt = now; return Action.RELOAD }
        return Action.NONE
    }
}
```

```kotlin
// print-agent-android/tv-kds/src/main/kotlin/com/restrobomb/kds/UrlPolicy.kt
package com.restrobomb.kds

import java.net.URI

/**
 * Only the paired server's own origin may load in the board's WebView. The
 * RbKds bridge is exposed to whatever page is loaded, so a link elsewhere must
 * open nowhere rather than inside the shell.
 */
fun isBoardUrl(url: String, serverUrl: String): Boolean = try {
    val u = URI(url); val s = URI(serverUrl.trimEnd('/'))
    u.scheme == s.scheme && u.host != null && u.host.equals(s.host, ignoreCase = true) && u.port == s.port
} catch (e: Exception) { false }
```

- [ ] **Step 4: Run to verify pass**

Run: `cd print-agent-android && ./gradlew :tv-kds:testDebugUnitTest`
Expected: PASS (new tests plus existing BoardUrl/DeviceStore/PairingApi/PairingViewModel/UpdateChecker/HttpPoster tests).

- [ ] **Step 5: Rewrite `KdsActivity` on a WebView**

Read `print-agent-android/pos-shell/src/main/kotlin/com/restrobomb/posshell/PosActivity.kt` `configureWebView()` first and copy its settings block (JS, DOM storage, `mediaPlaybackRequiresUserGesture = false` — the board's new-order sound depends on it — no file/content access, no multiple windows, no zoom).

```kotlin
// print-agent-android/tv-kds/src/main/kotlin/com/restrobomb/kds/KdsActivity.kt (core; keep the existing unpair + update host-panel code)
class KdsActivity : AppCompatActivity() {
    private lateinit var binding: ActivityKdsBinding
    private val store by lazy { DeviceStore(applicationContext) }
    private val handler = Handler(Looper.getMainLooper())
    private val watchdog = Watchdog()
    private var serverUrl: String? = null
    private var retryMs = 5_000L

    private val tick = object : Runnable {
        override fun run() {
            when (watchdog.tick(SystemClock.elapsedRealtime())) {
                Watchdog.Action.RELOAD -> binding.webView.reload()
                Watchdog.Action.RESTART -> { recreate(); return }
                Watchdog.Action.NONE -> Unit
            }
            handler.postDelayed(this, 5_000)
        }
    }

    /** Called by the page (client kdsHealth.js) on a JS thread. */
    inner class Bridge {
        @JavascriptInterface fun alive(@Suppress("UNUSED_PARAMETER") state: String) {
            handler.post { watchdog.alive(SystemClock.elapsedRealtime()) }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityKdsBinding.inflate(layoutInflater)
        setContentView(binding.root)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        configureWebView()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            // BACK opens the host panel (back to board / unpair / update) — the only
            // way to reach maintenance from a wall screen. It never closes the app.
            override fun handleOnBackPressed() = showHostPanel(true)
        })
        binding.openBoardButton.setOnClickListener { showHostPanel(false) }
        // unpairButton + checkForUpdate: keep the existing implementations.
        lifecycleScope.launch {
            val config = store.config() ?: run {
                startActivity(Intent(this@KdsActivity, PairingActivity::class.java)); finish(); return@launch
            }
            serverUrl = config.serverUrl
            checkForUpdate(config.serverUrl)
            watchdog.start(SystemClock.elapsedRealtime())
            binding.webView.loadUrl(boardUrl(config.serverUrl, config.token))
            handler.postDelayed(tick, 5_000)
        }
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun configureWebView() {
        with(binding.webView.settings) {
            // copied from PosActivity.configureWebView — see there for why each is set
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            useWideViewPort = true
            loadWithOverviewMode = false
            builtInZoomControls = false
            displayZoomControls = false
            // The server reads this to show the app version on the dashboard (kdsScreenHealth.js).
            userAgentString = "$userAgentString RestroBombKDS/${BuildConfig.VERSION_NAME}"
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        binding.webView.addJavascriptInterface(Bridge(), "RbKds")
        binding.webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return true
                return !isBoardUrl(url, serverUrl ?: return true) // block anything off the board's origin
            }
            override fun onPageFinished(view: WebView?, url: String?) { showOffline(false); retryMs = 5_000 }
            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                if (request?.isForMainFrame != true) return
                showOffline(true)
                handler.postDelayed({ binding.webView.reload() }, retryMs)
                retryMs = (retryMs * 2).coerceAtMost(30_000)
            }
            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                // The renderer crashed or was killed for memory; this WebView is dead.
                recreate(); return true
            }
        }
        binding.webView.requestFocus() // D-pad keys must reach the page
    }

    private fun showOffline(show: Boolean) { binding.offlineOverlay.visibility = if (show) View.VISIBLE else View.GONE }
    private fun showHostPanel(show: Boolean) {
        binding.hostPanel.visibility = if (show) View.VISIBLE else View.GONE
        if (show) binding.openBoardButton.requestFocus() else binding.webView.requestFocus()
    }

    override fun onPause() { binding.webView.onPause(); super.onPause() }
    override fun onResume() { super.onResume(); binding.webView.onResume() }
    override fun onDestroy() { handler.removeCallbacksAndMessages(null); binding.webView.destroy(); super.onDestroy() }
}
```

`onRenderProcessGone` needs API 26; `minSdk` is 24 — guard nothing, the override is simply not called below 26. Add the imports (`android.annotation.SuppressLint`, `android.os.Handler`, `android.os.Looper`, `android.os.SystemClock`, `android.webkit.*`, `androidx.activity.OnBackPressedCallback`). Remove `TwaLauncher`/`CustomTabs` imports.

`activity_kds.xml`: a `FrameLayout` holding `WebView @+id/webView` (match_parent, focusable), `LinearLayout @+id/offlineOverlay` (gone; dark background; `TextView` `@string/offline_reconnecting` = "Offline — reconnecting", 40sp), and `LinearLayout @+id/hostPanel` (gone; contains the existing `hostMessage`, `openBoardButton`, `updateButton`, `unpairButton` with their ids unchanged). Keep 48dp overscan padding like `activity_pairing.xml`.

Manifest: remove the `asset_statements` `<meta-data>` and the `<queries>` block; add `<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />`. Delete the `asset_statements` string resource. `build.gradle.kts`: `versionCode = 2`, `versionName = "1.1.0"`; remove the two browser dependencies and the TWA paragraph of the signing comment (signing is still required — same fingerprint so 1.1 installs over 1.0).

- [ ] **Step 6: Build and verify the signature**

```bash
cd print-agent-android && ./gradlew :tv-kds:testDebugUnitTest :tv-kds:assembleRelease
APK=tv-kds/build/outputs/apk/release/tv-kds-release.apk
"$ANDROID_HOME"/build-tools/*/apksigner verify --print-certs "$APK" | grep -i 'SHA-256'
```

Expected: tests pass; the SHA-256 digest printed is `b23afb1d3214395945a827660142d7eeb93c8bf7c732cc0715938b9575f8a34a`. If it differs, STOP — do not ship; the APK would not install over the field 1.0.0.

- [ ] **Step 7: Commit**

```bash
git add print-agent-android/tv-kds/src/main/kotlin/com/restrobomb/kds/Watchdog.kt print-agent-android/tv-kds/src/main/kotlin/com/restrobomb/kds/UrlPolicy.kt print-agent-android/tv-kds/src/main/kotlin/com/restrobomb/kds/KdsActivity.kt print-agent-android/tv-kds/src/main/res/layout/activity_kds.xml print-agent-android/tv-kds/src/main/res/values/strings.xml print-agent-android/tv-kds/src/main/AndroidManifest.xml print-agent-android/tv-kds/build.gradle.kts print-agent-android/tv-kds/src/test/kotlin/com/restrobomb/kds/WatchdogTest.kt print-agent-android/tv-kds/src/test/kotlin/com/restrobomb/kds/UrlPolicyTest.kt
git commit -m "feat(tv-kds): 1.1 — WebView shell with watchdog, offline screen and app version in the UA"
```

---

### Task 8: Hardware pass (manual, needs a real Android TV box + air mouse)

**Files:**
- Modify: `print-agent-android/tv-kds/docs/RUNBOOK-android-tv-kds-pilot.md` (replace the TWA / assetlinks sections with the 1.1 install + checks below)

- [ ] **Step 1:** Run the client + server from this worktree against the test DB (`npm run dev` in `server/` — API on 8000, `client` on 5173; set `VITE_API_BASE_URL=http://<mac-lan-ip>:8000/api/v1` so the TV can reach it) and pair the debug build (`./gradlew :tv-kds:installDebug` over `adb connect <tv-ip>`) to Sip & Kush on `restrobomb_test`, unified flag on. Never pair it to a live store.
- [ ] **Step 2:** Punch 8 test orders with 2–4 items each on Sip & Kush. On the TV, with the air mouse, mark every item on orders 5–8 (below the fold). Pass = every tap ticks on the first press. Repeat with D-pad only (arrows + OK). Repeat with the air mouse while a new order is punched every ~10 s.
- [ ] **Step 3:** Watchdog: in Chrome DevTools (`chrome://inspect` → the TV WebView) run `while(true){}` in the console. Pass = page reloads within ~35 s. Pull the TV's network for 60 s → "Offline — reconnecting" appears and clears on reconnect, no reload loop.
- [ ] **Step 4:** Power: unplug the TV box, plug back in. Pass = board is back without touching the remote within 2 min. Leave it idle 30 min. Pass = screen still on.
- [ ] **Step 5:** Check the dashboard on another device: stop the TV app → "offline since" appears within ~4 min; start it → clears.
- [ ] **Step 6:** Install the release APK over a 1.0.0 install (if a 1.0.0 TV is at hand) → no re-pair needed.
- [ ] **Step 7:** Record results (pass/fail per step, TV model, Android version, WebView version from `chrome://inspect`) in the runbook under "1.1 hardware pass", then commit:

```bash
git add print-agent-android/tv-kds/docs/RUNBOOK-android-tv-kds-pilot.md
git commit -m "docs(tv-kds): 1.1 hardware pass results and install steps"
```

---

### Task 9: Docs

**Files:**
- Modify: `docs/superpowers/specs/2026-10-09-kds-proper-design.md` (Stage 1a: replace "Hypothesis to prove first" with the note at the top of this plan)
- Modify: `CLAUDE.md` (Unified KDS section)

- [ ] **Step 1:** In the spec, replace the "Hypothesis to prove first" paragraph with: "Candidate causes: element replaced mid-press, the browser taking a touch-type press for a scroll (`pointercancel`) on a board that scrolls past 4 orders, pointer drift. One mechanism handles all three (`pressTracker.js`); each screen reports lost presses so the field shows which one was real." Also note BACK opens the host panel (not "does nothing").
- [ ] **Step 2:** Add to the CLAUDE.md "Unified KDS" bullets: "Board presses go through `unified/pressTracker.js` (identity-keyed down/up, 30 px slop, trailing click de-duped, keyboard clicks always fire); rows get `touch-action: none` on a paired screen. D-pad: `useBoardFocus` anchors focus by `data-kds-nav`. Screens report `lost` presses + UA (`RestroBombKDS/<v>`) on `/kds/bootstrap` → `kdsDevices[].health`; `GET /me/kds-devices` adds `stale` (> 3 min) / `outdated` / `storeOpen`; `KitchenScreensBanner` on the dashboard. TV app 1.1 is a WebView shell (not a TWA) — page calls `RbKds.alive()` every 5 s; 30 s silence → reload, 30 s more → restart; no assetlinks.json needed. Release APK must be signed with `restrobomb-kds.keystore` (SHA-256 `B2:3A:…:A3:4A`)."
- [ ] **Step 3:** Commit:

```bash
git add docs/superpowers/specs/2026-10-09-kds-proper-design.md CLAUDE.md
git commit -m "docs(kds): stage 1 — press handling, screen health, WebView shell"
```

## Deploy notes (for the user, after merge)

1. Web + server deploy as usual (no migration — `health` is optional).
2. Upload `tv-kds-release.apk` to R2 as `downloads/restrobomb-kds-1.1.0.apk`; set `PRINT_AGENT_KDS_VERSION=1.1.0` and `PRINT_AGENT_KDS_URL=<that url>` on prod; restart the API.
3. Install 1.1.0 on Benne Podi Ahmedabad's TV (over 1.0.0, no re-pair). Then check Malad's screen, which has never connected.
