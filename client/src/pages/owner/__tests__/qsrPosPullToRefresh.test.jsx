// client/src/pages/owner/__tests__/qsrPosPullToRefresh.test.jsx
//
// spotMapPullToRefresh.test.jsx (the harness test, colocated under spotmap/) proves
// the hook+indicator PAIR works in isolation — it never imports QsrPosPage.jsx, so
// deleting the wiring from this page would leave that file green. This test renders
// the REAL page and asserts the wiring is actually present: usePullToRefresh is
// called with a scrollRef, and PullIndicator is rendered into the tree. Mocking
// style (axios / authStore / socket) follows qsrPosModeBar.test.jsx, the existing
// render-the-real-page test for this component.
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const RESTAURANT = {
  _id: 'r1',
  segment: 'cafe',
  plan: { tier: 'enterprise', isActive: true, featureOverrides: { fastPos: true } },
  settings: { fastPos: { captureCustomer: false }, deliveryEnabled: false },
  flags: {},
};

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn((url) => {
      if (url === '/restaurants/me') return Promise.resolve({ data: RESTAURANT });
      if (String(url).includes('/menu/order-items')) {
        return Promise.resolve({ data: [{ _id: 'm1', name: 'Pav Bhaji', category: 'Mains', price: 120, isVeg: true }] });
      }
      if (String(url).includes('/tables/for-order')) {
        return Promise.resolve({ data: [{ _id: 't1', tableNumber: 1 }] });
      }
      return Promise.resolve({ data: [] });
    }),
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

beforeEach(() => vi.clearAllMocks());
afterEach(() => { delete window.matchMedia; });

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
});
