// customer-pwa/src/layouts/__tests__/orderStatusPullToRefresh.test.jsx
//
// The spec's headline example is "a diner wants to know whether their order is ready".
// That diner is on the live order-tracking screen — the `orderResult && !isOnOrdersRoute`
// early return, which sits ABOVE the only <PullIndicator> in the layout. So the gesture
// fired with nothing drawn, and nothing it called refreshed the order status: that value
// came only from the socket subscription and a 12s poll.
//
// Two claims here, both about that screen: the indicator is rendered, and a pull
// refetches the status through the same path the poll already uses.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate } from 'react-router-dom';

const { getMock, postMock } = vi.hoisted(() => ({ getMock: vi.fn(), postMock: vi.fn() }));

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

vi.mock('../../orderSocket.js', () => ({
  subscribeOrderStatus: vi.fn(() => () => {}),
  subscribeTableSession: vi.fn(() => () => {}),
  subscribeGroupCart: vi.fn(() => () => {}),
  subscribeTableOrderReady: vi.fn(() => () => {}),
  subscribeMenuAvailability: vi.fn(() => () => {}),
  subscribeWaitlistEntry: vi.fn(() => () => {}),
}));

// Vibrate + chime + Notification have nothing to do with the gesture and are noisy
// under happy-dom.
vi.mock('../../utils/readyNotify.js', () => ({
  notifyOrderReady: vi.fn(),
  isPermissionDenied: () => false,
}));

// Always-visible marker: the real indicator renders null while idle, and what is under
// test here is whether it is rendered into this branch at all.
vi.mock('../../components/PullIndicator.jsx', () => ({
  default: (props) => <div data-testid="pull-indicator" data-state={props.state} />,
}));

import CustomerSessionLayout from '../CustomerSessionLayout.jsx';

function fire(target, type, x, y) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  e.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
  target.dispatchEvent(e);
}

function orderStatusCalls() {
  return getMock.mock.calls.filter(([url]) => typeof url === 'string' && url.includes('/public/orders/status'));
}

const RID = 'REST1';

function seedLiveOrder(status = 'preparing') {
  // What loadCurrentOrder() reads. In delivery mode effectiveTableToken is 'delivery'.
  localStorage.setItem(
    `tableos_order_${RID}_delivery`,
    JSON.stringify({
      _id: 'o1',
      orderNumber: 'ORD-0001',
      restaurantId: RID,
      tableToken: 'delivery',
      restaurantName: 'Test Restaurant',
      items: [{ name: 'Test Dish', quantity: 1, price: 100 }],
      status,
      createdAt: new Date().toISOString(),
    })
  );
}

beforeEach(() => {
  localStorage.clear();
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
          segment: 'restro',
          settings: {},
        },
      });
    }
    if (url.includes('/bestsellers')) return Promise.resolve({ data: { bestsellers: [] } });
    if (url.includes('/public/orders/status')) return Promise.resolve({ data: { status: 'preparing' } });
    if (url.includes('/session-status')) {
      return Promise.resolve({ data: { billRequestedAt: null, sessionPaymentStatus: null, customerBill: null } });
    }
    return Promise.resolve({ data: {} });
  });
  postMock.mockResolvedValue({ data: {} });

  window.matchMedia = vi.fn((q) => ({
    matches: q === '(display-mode: standalone)',
    media: q, addEventListener: () => {}, removeEventListener: () => {},
  }));
  Object.defineProperty(document.scrollingElement, 'scrollTop', { value: 0, writable: true, configurable: true });
});

// The delivery loader navigates to .../menu once the menu lands, so an initialEntries
// of .../orders does not survive mount. This handle lets a test move the router AFTER
// that, which is the only way to reach the tabbed layout with a live order in hand.
let navigateTo;
function NavHandle() { navigateTo = useNavigate(); return null; }

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <NavHandle />
      <Routes>
        <Route path="/r/:restaurantId/delivery/*" element={<CustomerSessionLayout deliveryOnly />} />
      </Routes>
    </MemoryRouter>
  );
}
const renderTracking = () => renderAt(`/r/${RID}/delivery/menu`);

describe('CustomerSessionLayout — the live order-tracking screen', () => {
  it('renders the pull indicator on the order-tracking branch', async () => {
    seedLiveOrder();
    await act(async () => { renderTracking(); });

    // Proof we are on the early-return branch and not the tabbed layout: the order
    // confirmation screen is up, the bottom nav is not.
    await waitFor(() => expect(orderStatusCalls().length).toBeGreaterThan(0));
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();

    expect(screen.getByTestId('pull-indicator')).toBeInTheDocument();
  });

  it('a pull refetches the order status', async () => {
    seedLiveOrder();
    await act(async () => { renderTracking(); });
    await waitFor(() => expect(orderStatusCalls().length).toBeGreaterThan(0)); // the poll's first tick
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); }); // let mount settle
    const before = orderStatusCalls().length;

    act(() => {
      fire(document, 'touchstart', 0, 0);
      fire(document, 'touchmove', 0, 300);
      fire(document, 'touchend', 0, 300);
    });

    // Exactly one more: the pull refetches the status, and does not double-fetch it.
    await waitFor(() => expect(orderStatusCalls().length).toBe(before + 1), { timeout: 3000 });
  });
});

describe('CustomerSessionLayout — the indicator vs the order-ready banner', () => {
  // The indicator and the ready/served banners are all `fixed ... top-0 z-50`. At equal
  // z-index the later sibling paints on top, and the indicator was first — so the arrow
  // slid under the banner exactly when a diner is most likely to be pulling.
  function readyOrderResponses() {
    getMock.mockImplementation((url) => {
      if (/\/menu$/.test(url)) {
        return Promise.resolve({
          data: { items: [], categories: [], deliveryEnabled: true, restaurantName: 'Test Restaurant', segment: 'restro', settings: {} },
        });
      }
      if (url.includes('/bestsellers')) return Promise.resolve({ data: { bestsellers: [] } });
      if (url.includes('/public/orders/status')) return Promise.resolve({ data: { status: 'ready' } });
      if (url.includes('/session-status')) {
        return Promise.resolve({ data: { billRequestedAt: null, sessionPaymentStatus: null, customerBill: null } });
      }
      return Promise.resolve({ data: {} });
    });
  }

  function expectIndicatorAfterBanner() {
    const banner = screen.getByRole('alert');
    const indicator = screen.getByTestId('pull-indicator');
    // eslint-disable-next-line no-bitwise
    expect(banner.compareDocumentPosition(indicator) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }

  it('on the order-tracking branch', async () => {
    seedLiveOrder('ready');
    readyOrderResponses();
    await act(async () => { renderTracking(); });
    await screen.findByRole('alert');
    expectIndicatorAfterBanner();
  });

  it('on the tabbed layout', async () => {
    seedLiveOrder('ready');
    readyOrderResponses();
    await act(async () => { renderTracking(); });
    await screen.findByRole('alert');

    // Move to /orders — the same live order now renders through the tabbed layout
    // instead of the tracking branch, which is the other copy of this ordering.
    await act(async () => { navigateTo(`/r/${RID}/delivery/orders`); });
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument());
    expectIndicatorAfterBanner();
  });
});
