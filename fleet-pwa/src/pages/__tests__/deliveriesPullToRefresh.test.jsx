// fleet-pwa/src/pages/__tests__/deliveriesPullToRefresh.test.jsx
//
// The spec's failure behaviour (400ms floor, 10s cap, silent settle) only works if
// onRefresh returns a promise. DeliveriesPage's fetchOrders kicked off
// getMyDeliveries() and returned undefined, so Promise.race resolved immediately and
// the arrow spun for exactly the 400ms floor while the request was still in flight.
// On a rider's connection — the worst any of our users have, which is precisely who
// this screen is for — that reads as "done, nothing new" almost instantly.
//
// The assertion is on the rendered indicator, not on a return value, because the
// indicator is what the rider sees.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { getMyDeliveries } = vi.hoisted(() => ({ getMyDeliveries: vi.fn() }));
vi.mock('../../api.js', () => ({
  getMyDeliveries,
  logout: vi.fn(() => Promise.resolve()),
  getPushConfig: vi.fn(() => Promise.resolve({})),
  savePushSubscription: vi.fn(() => Promise.resolve({})),
}));
vi.mock('../../useRiderSocket.js', () => ({ useRiderSocket: vi.fn() }));
vi.mock('../../push.js', () => ({
  enableRiderPush: vi.fn(() => Promise.resolve()),
  isPushSupported: () => false,
  pushPermission: () => 'default',
}));

import DeliveriesPage from '../DeliveriesPage.jsx';

function fire(target, type, x, y) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  e.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
  e.changedTouches = [{ clientX: x, clientY: y }];
  target.dispatchEvent(e);
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  getMyDeliveries.mockReset();
  window.matchMedia = vi.fn((q) => ({
    matches: q === '(display-mode: standalone)',
    media: q, addEventListener: () => {}, removeEventListener: () => {},
  }));
  Object.defineProperty(document.scrollingElement, 'scrollTop', { value: 0, writable: true, configurable: true });
});
afterEach(() => { delete window.matchMedia; vi.useRealTimers(); });

describe('DeliveriesPage — the indicator settles on the request, not on a timer', () => {
  it('keeps spinning past the 400ms floor while getMyDeliveries is still in flight', async () => {
    getMyDeliveries.mockResolvedValue({ orders: [], restaurantName: 'Test' });
    render(<MemoryRouter><DeliveriesPage /></MemoryRouter>);
    await waitFor(() => expect(getMyDeliveries).toHaveBeenCalled());

    // The pull's own request, held open — a rider on 2G.
    const inFlight = deferred();
    getMyDeliveries.mockReturnValueOnce(inFlight.promise);

    vi.useFakeTimers();
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); fire(document, 'touchend', 0, 300); });
    await act(async () => {}); // let the touchend handler reach 'refreshing'
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'refreshing');

    // Well past the 400ms floor. Before the fix the indicator was already gone here.
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.queryByRole('status')).toHaveAttribute('data-state', 'refreshing');

    // Only the response settles it.
    await act(async () => {
      inFlight.resolve({ orders: [], restaurantName: 'Test' });
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(screen.queryByRole('status')).toBeNull();
  });
});
