// customer-pwa/src/layouts/__tests__/pullToRefreshWiring.test.jsx
//
// Fix round 1: pull-to-refresh was wired only to refreshCustomerBill, so on the Menu
// tab (which renders from `menu`/`cart`, not `customerBill`) the gesture spun and
// refetched nothing the screen actually displays. This test proves the pull handler
// refetches the menu — not only the session/bill — by rendering the real
// CustomerSessionLayout (not a mock of it, unlike sessionRoutesCounter.test.jsx) and
// counting requests to the menu endpoint before and after a full pull gesture.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const { getMock, postMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  postMock: vi.fn(),
}));

// Mock the HTTP client, not api.js itself — api.js's real wrapper functions
// (getPublicMenu, getBestsellers, getSessionStatus, ...) run for real against this
// fake axios instance, so nothing about the layout's own dispatch logic is stubbed out.
vi.mock('axios', () => ({
  default: {
    create: () => ({
      get: getMock,
      post: postMock,
      interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
    }),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  },
}));

// Real orderSocket.js opens actual socket.io-client connections; stub every subscribe
// export as an inert no-op so mount doesn't try to reach a server.
vi.mock('../../orderSocket.js', () => ({
  subscribeOrderStatus: vi.fn(() => () => {}),
  subscribeTableSession: vi.fn(() => () => {}),
  subscribeGroupCart: vi.fn(() => () => {}),
  subscribeTableOrderReady: vi.fn(() => () => {}),
  subscribeMenuAvailability: vi.fn(() => () => {}),
  subscribeWaitlistEntry: vi.fn(() => () => {}),
}));

import CustomerSessionLayout from '../CustomerSessionLayout.jsx';

// Same synthetic-touch helper as usePullToRefresh.test.jsx — jsdom/happy-dom has no
// TouchEvent constructor, so a plain Event with `touches` attached is what the hook
// actually reads.
function fire(target, type, x, y) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  e.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
  target.dispatchEvent(e);
  return e;
}

function menuUrlCalls() {
  return getMock.mock.calls.filter(([url]) => typeof url === 'string' && /\/menu$/.test(url));
}
function sessionStatusUrlCalls() {
  return getMock.mock.calls.filter(([url]) => typeof url === 'string' && url.includes('/session-status'));
}

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  getMock.mockImplementation((url) => {
    if (/\/menu$/.test(url)) {
      return Promise.resolve({
        data: {
          items: [{ _id: 'i1', name: 'Test Dish', isAvailable: true, price: 100 }],
          categories: [],
          deliveryEnabled: true,
          restaurantName: 'Test Restaurant',
          segment: 'qsr',
          settings: {},
        },
      });
    }
    if (url.includes('/bestsellers')) return Promise.resolve({ data: { bestsellers: [] } });
    if (url.includes('/session-status')) {
      return Promise.resolve({ data: { billRequestedAt: null, sessionPaymentStatus: null, customerBill: null } });
    }
    return Promise.resolve({ data: {} });
  });
  postMock.mockResolvedValue({ data: {} });

  // Report as an installed/standalone window — usePullToRefresh's gesture listeners
  // are a no-op entirely unless isStandalone() reads true (see device.js / the hook).
  window.matchMedia = vi.fn((q) => ({
    matches: q === '(display-mode: standalone)',
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  Object.defineProperty(document.scrollingElement, 'scrollTop', {
    value: 0, writable: true, configurable: true,
  });
});

function renderDeliveryLayout() {
  return render(
    <MemoryRouter initialEntries={['/r/REST1/delivery/menu']}>
      <Routes>
        <Route path="/r/:restaurantId/delivery/*" element={<CustomerSessionLayout deliveryOnly />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('CustomerSessionLayout — pull-to-refresh wiring', () => {
  it('refetches the menu (not only the session/bill) on a pull gesture', async () => {
    await act(async () => { renderDeliveryLayout(); });

    // BottomNav (role="navigation", aria-label="Main") only mounts once the layout has
    // left its loading/error/goodbye branches and reached the Tabbed layout return —
    // i.e. the Provider + PullIndicator are on the page.
    await screen.findByRole('navigation', { name: 'Main' });

    expect(menuUrlCalls()).toHaveLength(1); // the initial getPublicMenu() on mount
    expect(sessionStatusUrlCalls()).toHaveLength(0); // menu tab never calls session-status on its own

    // A full pull-past-threshold-and-release gesture, page-scroll mode (no scrollRef),
    // identical shape to the hook's own passing unit tests.
    act(() => {
      fire(document, 'touchstart', 0, 0);
      fire(document, 'touchmove', 0, 300);
      fire(document, 'touchend', 0, 300);
    });

    await waitFor(() => expect(menuUrlCalls().length).toBeGreaterThan(1), { timeout: 3000 });

    // The concrete regression: the Menu tab renders from `menu`, not `customerBill` —
    // a handler wired only to refreshCustomerBill would leave this at 1 forever.
    expect(menuUrlCalls()).toHaveLength(2);
    // And the bill/session refresh still happens too — this is additive, not a swap.
    expect(sessionStatusUrlCalls()).toHaveLength(1);
  });
});
