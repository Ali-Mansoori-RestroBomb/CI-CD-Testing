// client/src/pages/owner/__tests__/qsrPosPullToRefresh.test.jsx
//
// spotMapPullToRefresh.test.jsx (the harness test, colocated under spotmap/) proves
// the hook+indicator PAIR works in isolation — it never imports QsrPosPage.jsx, so
// deleting the wiring from this page would leave that file green. This test renders
// the REAL page and asserts the wiring is actually present: usePullToRefresh is
// called with a scrollRef, and PullIndicator is rendered into the tree. Mocking
// style (axios / authStore / socket) follows qsrPosModeBar.test.jsx, the existing
// render-the-real-page test for this component.
import { render, screen, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { axiosGet } = vi.hoisted(() => ({ axiosGet: vi.fn() }));

const RESTAURANT = {
  _id: 'r1',
  segment: 'cafe',
  plan: { tier: 'enterprise', isActive: true, featureOverrides: { fastPos: true } },
  settings: { fastPos: { captureCustomer: false }, deliveryEnabled: false },
  flags: {},
};

function defaultGet(url) {
  if (url === '/restaurants/me') return Promise.resolve({ data: RESTAURANT });
  if (String(url).includes('/menu/order-items')) {
    return Promise.resolve({ data: [{ _id: 'm1', name: 'Pav Bhaji', category: 'Mains', price: 120, isVeg: true }] });
  }
  if (String(url).includes('/tables/for-order')) {
    return Promise.resolve({ data: [{ _id: 't1', tableNumber: 1 }] });
  }
  return Promise.resolve({ data: [] });
}

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: axiosGet,
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));

// vi.hoisted: vi.mock factories run before this file's own top-level statements, so
// a plain `const usePullToRefreshMock = vi.fn(...)` referenced inside the factory
// below would be a TDZ read at call time. vi.hoisted lifts the declaration itself.
const { usePullToRefreshMock } = vi.hoisted(() => ({
  usePullToRefreshMock: vi.fn(() => ({ state: 'idle', distance: 0 })),
}));
vi.mock('../../../hooks/usePullToRefresh.js', () => ({
  default: (...args) => usePullToRefreshMock(...args),
}));
vi.mock('../../../components/ui/PullIndicator.jsx', () => ({
  default: (props) => <div data-testid="pull-indicator-mock" data-state={props.state} data-distance={props.distance} />,
}));

import QsrPosPage from '../QsrPosPage.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  axiosGet.mockImplementation(defaultGet);
});
afterEach(() => { delete window.matchMedia; });

function deferred() {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('QsrPosPage — pull-to-refresh wiring', () => {
  it('calls usePullToRefresh with a scrollRef and renders PullIndicator', async () => {
    render(<QsrPosPage />);

    // The item grid (and its indicator) only mounts once gateLoading resolves — the
    // GET /restaurants/me round trip — so wait for it rather than assuming sync mount.
    await waitFor(() => expect(screen.getByTestId('pull-indicator-mock')).toBeInTheDocument());

    expect(usePullToRefreshMock).toHaveBeenCalled();
    const calls = usePullToRefreshMock.mock.calls;
    const [, opts] = calls[calls.length - 1];
    expect(opts).toBeTruthy();
    expect(opts).toHaveProperty('scrollRef');
    expect(opts.scrollRef).toHaveProperty('current');
    // The item-grid container mounts once gateLoading resolves and activeTab is at
    // its default ('pos'), so by the time the indicator marker is in the DOM the ref
    // should have resolved to a real node, not be stuck null.
    expect(opts.scrollRef.current).not.toBeNull();
  });

  it('the pull callback stays pending until BOTH fetches land', async () => {
    // fetchTables and fetchIncoming each fired a request and returned undefined, so
    // Promise.all over them resolved on the same tick and the arrow settled on the
    // 400ms floor while the till was still waiting on the counter.
    render(<QsrPosPage />);
    await waitFor(() => expect(screen.getByTestId('pull-indicator-mock')).toBeInTheDocument());
    const onRefresh = usePullToRefreshMock.mock.calls.at(-1)[0];

    const tables = deferred();
    const incoming = deferred();
    axiosGet.mockImplementation((url) => {
      if (String(url).includes('/tables/for-order')) return tables.promise;
      if (String(url).includes('/orders')) return incoming.promise;
      return defaultGet(url);
    });

    let settled = false;
    const returned = onRefresh();
    expect(typeof returned?.then).toBe('function');
    returned.then(() => { settled = true; });

    await Promise.resolve();
    expect(settled).toBe(false);

    await act(async () => { tables.resolve({ data: [] }); });
    expect(settled).toBe(false); // one landed, one still out

    await act(async () => { incoming.resolve({ data: { orders: [] } }); });
    await waitFor(() => expect(settled).toBe(true));
  });

  it('a rejected fetch does not truncate the other one — allSettled, not all', async () => {
    // Now that both fetchers return real promises, Promise.all would short-circuit on
    // the first rejection and settle the indicator while the second request was still
    // running. customer-pwa made the same call deliberately; this keeps the two apps
    // behaving the same way on a flaky counter link.
    render(<QsrPosPage />);
    await waitFor(() => expect(screen.getByTestId('pull-indicator-mock')).toBeInTheDocument());
    const onRefresh = usePullToRefreshMock.mock.calls.at(-1)[0];

    const tables = deferred();
    const incoming = deferred();
    axiosGet.mockImplementation((url) => {
      if (String(url).includes('/tables/for-order')) return tables.promise;
      if (String(url).includes('/orders')) return incoming.promise;
      return defaultGet(url);
    });

    let settled = false;
    onRefresh().then(() => { settled = true; });

    await act(async () => { tables.reject(new Error('network')); });
    expect(settled).toBe(false); // the other fetch is still in flight

    await act(async () => { incoming.resolve({ data: { orders: [] } }); });
    await waitFor(() => expect(settled).toBe(true));
  });
});
