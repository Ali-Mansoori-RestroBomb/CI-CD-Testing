// client/src/pages/owner/spotmap/__tests__/fullScreenPosSiren.test.jsx
//
// The customer-order siren never sounded on the full-screen POS (/pos).
//
// `/pos` is deliberately rendered OUTSIDE OwnerLayout (App.jsx) — a chrome-free
// counter screen with its own auth guard and RestaurantProvider. The only thing
// that listens for `notification:new` and starts the ring is `useNotifications`,
// and its only caller was OwnerLayout. So on /pos nothing heard the order at all:
// La Tinns (pwa_order ring on, siren, full volume) heard the siren on every
// dashboard page and silence the moment the counter went full screen.
//
// Misleading on the device: SpotMapPage brings the yellow "Enable sound" prompt
// with it, so /pos offered to unlock a sound that nothing would ever play.
import { render, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});

vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { id: 'u-counter', restaurantId: 'r1', role: 'cashier' } }),
}));

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: { _id: 'r1', name: 'Test Cafe', settings: {}, flags: {} } })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

// A socket we can drive: records handlers, lets the test fire events.
const handlers = {};
const fakeSocket = {
  on: vi.fn((evt, fn) => { (handlers[evt] ||= new Set()).add(fn); }),
  off: vi.fn((evt, fn) => { handlers[evt]?.delete(fn); }),
  emit: vi.fn(),
};
function fire(evt, payload) { for (const fn of handlers[evt] || []) fn(payload); }
vi.mock('../../../../hooks/useSocket.js', () => ({ useSocket: () => fakeSocket }));

// La Tinns' real pwa_order config: ring on, siren tone, full volume.
vi.mock('../../../../api/notifications.js', () => ({
  fetchNotifications: vi.fn(() => Promise.resolve([])),
  fetchSettings: vi.fn(() => Promise.resolve({
    muteAll: false,
    types: { pwa_order: { enabled: true, sound: true, ring: true, tone: 'siren', volume: 1 } },
  })),
  markRead: vi.fn(() => Promise.resolve()),
  markAllRead: vi.fn(() => Promise.resolve()),
}));

const startRing = vi.fn();
const stopRing = vi.fn();
vi.mock('../../../../services/ringAlert.js', () => ({
  startRing: (...a) => startRing(...a),
  stopRing: (...a) => stopRing(...a),
  stopRingForRef: vi.fn(),
  unlockRing: vi.fn(() => Promise.resolve(true)),
  isRingBlocked: () => false,
  subscribeRingBlocked: () => () => {},
}));

// The counter screen's heavy children are not under test.
vi.mock('../SpotMapPage.jsx', () => ({ default: () => <div data-testid="spotmap" /> }));
vi.mock('../../../../components/CashDrawerReminderModal.jsx', () => ({ default: () => null }));
vi.mock('../../../../components/PrintFailureBanner.jsx', () => ({ default: () => null }));

import FullScreenPos from '../FullScreenPos.jsx';

const pwaOrder = {
  _id: 'n1', type: 'pwa_order', refType: 'order', refId: 'o1',
  title: 'New order — Table 4', status: 'unread', createdAt: new Date().toISOString(),
  meta: {}, // a customer's order: no placedByUserId, so the tone must not be suppressed
};

function renderPos() {
  return render(<MemoryRouter initialEntries={['/pos']}><FullScreenPos /></MemoryRouter>);
}

beforeEach(() => {
  for (const k of Object.keys(handlers)) delete handlers[k];
  startRing.mockReset();
  stopRing.mockReset();
  try { localStorage.clear(); } catch { /* jsdom */ }
});

describe('full-screen POS rings for customer orders', () => {
  it('subscribes to notification:new once the restaurant has loaded', async () => {
    renderPos();
    await waitFor(() => expect(handlers['notification:new']?.size).toBe(1));
  });

  it('starts the siren for a customer app order', async () => {
    renderPos();
    await waitFor(() => expect(handlers['notification:new']?.size).toBe(1));
    // settings arrive asynchronously; the handler re-binds when they do
    await waitFor(() => expect(fakeSocket.on).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    act(() => fire('notification:new', pwaOrder));
    await waitFor(() => expect(startRing).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'n1', ref: 'o1' }),
    ));
  });

  it('subscribes exactly once — two listeners would double-ring and stop each other', async () => {
    renderPos();
    await waitFor(() => expect(handlers['notification:new']?.size).toBe(1));
    // give any second instance a chance to mount
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(handlers['notification:new'].size).toBe(1);
  });

  it('stops the siren when the counter screen goes away', async () => {
    const { unmount } = renderPos();
    await waitFor(() => expect(handlers['notification:new']?.size).toBe(1));
    stopRing.mockReset();
    unmount();
    expect(stopRing).toHaveBeenCalled();
    expect(handlers['notification:new']?.size ?? 0).toBe(0);
  });
});
