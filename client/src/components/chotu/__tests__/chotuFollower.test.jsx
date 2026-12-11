/**
 * B6.2 (#213) — the follower's rules, which are mostly about staying quiet.
 */
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  useChotuFollower, isQuietScreen, isTypingInto, readPos, writePos,
  PEEK_MS, TUCK_SETTLE_MS, POS_KEY, QUIET_SCREENS,
} from '../useChotuFollower.js';

/** A localStorage that cannot throw surprises at us. */
const fakeStore = (seed = {}) => {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
};

const draw = (props) => renderHook((p) => useChotuFollower(p), {
  initialProps: { enabled: true, pathname: '/dashboard', storage: fakeStore(), ...props },
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('isQuietScreen', () => {
  it('POS and the KDS, and anything under them', () => {
    for (const p of QUIET_SCREENS) {
      expect(isQuietScreen(p), p).toBe(true);
      expect(isQuietScreen(`${p}/anything`), p).toBe(true);
    }
  });

  it('ordinary screens are not quiet', () => {
    for (const p of ['/dashboard', '/chotu', '/inventory', '/reports/sales', '/menu']) {
      expect(isQuietScreen(p), p).toBe(false);
    }
  });

  it('a prefix that merely starts the same is not a POS screen', () => {
    expect(isQuietScreen('/position')).toBe(false);
    expect(isQuietScreen('/kitchenware')).toBe(false);
  });

  it('nonsense is not a quiet screen, and does not throw', () => {
    for (const p of [null, undefined, 7, {}]) expect(isQuietScreen(p)).toBe(false);
  });
});

describe('isTypingInto', () => {
  it('knows a field when it sees one', () => {
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
      expect(isTypingInto({ tagName }), tagName).toBe(true);
    }
    expect(isTypingInto({ tagName: 'DIV', isContentEditable: true })).toBe(true);
  });

  it('and a non-field', () => {
    expect(isTypingInto({ tagName: 'DIV' })).toBe(false);
    expect(isTypingInto(null)).toBe(false);
  });
});

describe('peeking', () => {
  it('peeks on arrival, for eight seconds, then stops', () => {
    const { result } = draw();
    expect(result.current.peeking).toBe(true);
    act(() => { vi.advanceTimersByTime(PEEK_MS - 1); });
    expect(result.current.peeking).toBe(true);
    act(() => { vi.advanceTimersByTime(2); });
    expect(result.current.peeking).toBe(false);
  });

  it('once per screen visit — sitting there does not make it peek again', () => {
    const { result, rerender } = draw();
    act(() => { vi.advanceTimersByTime(PEEK_MS + 1); });
    expect(result.current.peeking).toBe(false);
    rerender({ enabled: true, pathname: '/dashboard', storage: fakeStore() });
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.peeking).toBe(false);
  });

  it('a new screen is a new visit', () => {
    const store = fakeStore();
    const { result, rerender } = draw({ storage: store });
    act(() => { vi.advanceTimersByTime(PEEK_MS + 1); });
    rerender({ enabled: true, pathname: '/inventory', storage: store });
    expect(result.current.peeking).toBe(true);
  });

  it('coming BACK to a screen peeks again', () => {
    const store = fakeStore();
    const { result, rerender } = draw({ storage: store });
    act(() => { vi.advanceTimersByTime(PEEK_MS + 1); });
    rerender({ enabled: true, pathname: '/inventory', storage: store });
    act(() => { vi.advanceTimersByTime(PEEK_MS + 1); });
    rerender({ enabled: true, pathname: '/dashboard', storage: store });
    expect(result.current.peeking).toBe(true);
  });

  it('can be dismissed by hand before its eight seconds are up', () => {
    const { result } = draw();
    act(() => { result.current.dismissPeek(); });
    expect(result.current.peeking).toBe(false);
  });
});

describe('never on POS, never mid-punch', () => {
  it('NEVER peeks on a POS screen', () => {
    for (const pathname of QUIET_SCREENS) {
      const { result } = draw({ pathname });
      expect(result.current.peeking, pathname).toBe(false);
      expect(result.current.quiet, pathname).toBe(true);
    }
  });

  it('NEVER peeks while a cart is open, wherever that is', () => {
    const { result } = draw({ cartOpen: true });
    expect(result.current.peeking).toBe(false);
    expect(result.current.quiet).toBe(true);
  });

  it('a peek suppressed by a cart does not pop out when the cart closes', () => {
    // The moment it was for has passed. Popping out the instant an order is
    // settled is exactly the jump-scare this rule exists to prevent.
    const store = fakeStore();
    const { result, rerender } = draw({ cartOpen: true, storage: store });
    expect(result.current.peeking).toBe(false);
    rerender({ enabled: true, pathname: '/dashboard', cartOpen: false, storage: store });
    act(() => { vi.advanceTimersByTime(50); });
    expect(result.current.peeking).toBe(false);
  });

  it('a cart opening mid-peek takes the peek away at once', () => {
    const store = fakeStore();
    const { result, rerender } = draw({ storage: store });
    expect(result.current.peeking).toBe(true);
    rerender({ enabled: true, pathname: '/dashboard', cartOpen: true, storage: store });
    expect(result.current.peeking).toBe(false);
  });

  it('disabled entirely: no peek, nothing', () => {
    const { result } = draw({ enabled: false });
    expect(result.current.peeking).toBe(false);
    expect(result.current.quiet).toBe(true);
    expect(result.current.tucked).toBe(false);
  });
});

describe('tucking', () => {
  it('tucks while the page is being scrolled, and comes back when it settles', () => {
    const { result } = draw();
    act(() => { window.dispatchEvent(new Event('scroll')); });
    expect(result.current.tucked).toBe(true);
    expect(result.current.peeking).toBe(false);
    act(() => { vi.advanceTimersByTime(TUCK_SETTLE_MS + 10); });
    expect(result.current.tucked).toBe(false);
  });

  it('tucks while somebody is typing in a field', () => {
    const { result } = draw();
    const input = document.createElement('input');
    document.body.appendChild(input);
    act(() => { input.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
    expect(result.current.tucked).toBe(true);
    input.remove();
  });

  it('a click on something that is not a field does not tuck it', () => {
    const { result } = draw();
    act(() => { vi.advanceTimersByTime(PEEK_MS + 1); });
    const div = document.createElement('div');
    document.body.appendChild(div);
    act(() => { div.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
    expect(result.current.tucked).toBe(false);
    div.remove();
  });

  it('never tucks on a quiet screen — there is nothing there to tuck', () => {
    const { result } = draw({ pathname: '/qsr-pos' });
    act(() => { window.dispatchEvent(new Event('scroll')); });
    expect(result.current.tucked).toBe(false);
  });
});

describe('the dragged position persists', () => {
  it('saving writes it, and a fresh mount reads it back', () => {
    const store = fakeStore();
    const { result } = draw({ storage: store });
    act(() => { result.current.savePos({ left: 120, top: 300 }); });
    expect(result.current.pos).toEqual({ left: 120, top: 300 });

    const again = draw({ storage: store });
    expect(again.result.current.pos).toEqual({ left: 120, top: 300 });
  });

  it('rounds, so the store does not fill with sub-pixel noise', () => {
    const store = fakeStore();
    writePos(store, { left: 120.4, top: 300.6 });
    expect(JSON.parse(store.getItem(POS_KEY))).toEqual({ left: 120, top: 301 });
  });

  it('clearing it goes back to the default corner', () => {
    const store = fakeStore();
    writePos(store, { left: 10, top: 10 });
    writePos(store, null);
    expect(store.getItem(POS_KEY)).toBe(null);
  });

  it('a position off the edge of THIS window is ignored, not restored', () => {
    // A phone after a desktop, or a window that shrank. Restoring it would
    // put the character somewhere you cannot reach to move it back.
    const store = fakeStore({ [POS_KEY]: JSON.stringify({ left: 3000, top: 40 }) });
    expect(readPos(store, { width: 390, height: 844 })).toBe(null);
  });

  it('corrupt or missing storage is simply no position', () => {
    expect(readPos(fakeStore({ [POS_KEY]: 'not json' }))).toBe(null);
    expect(readPos(fakeStore({ [POS_KEY]: JSON.stringify({ left: 'x' }) }))).toBe(null);
    expect(readPos(fakeStore())).toBe(null);
    expect(readPos(null)).toBe(null);
  });

  it('a storage that throws on write does not break the drag', () => {
    const angry = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => {} };
    expect(() => writePos(angry, { left: 1, top: 1 })).not.toThrow();
  });
});
