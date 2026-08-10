// client/src/pages/owner/spotmap/__tests__/spotMapPagePullToRefresh.test.jsx
//
// spotMapPullToRefresh.test.jsx (the harness test) proves the hook+indicator PAIR
// works in isolation — it never imports SpotMapPage.jsx, so deleting the wiring from
// the page leaves that file green. This test renders the REAL page and asserts the
// wiring is actually present: usePullToRefresh is called with a scrollRef, and
// PullIndicator is rendered into the tree. Mocking style (data hooks / axios /
// authStore) follows SpotMapPage.test.jsx, the existing render-the-real-page test
// for this component.
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSearchParams: () => [new URLSearchParams(), vi.fn()],
  };
});

vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }) }));
vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    settings: { fastPos: {}, categoryColors: {}, discounts: [], charges: [], fastOrderMode: 'dine_in' },
    paymentConfig: { upiId: null },
  }),
}));
vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSpotMapData: () => ({
      tables: [{ tableId: 't1', tableNumber: 1, status: 'free' }],
      menu: [],
      favorites: [],
      offers: [],
      loading: false,
      refresh: vi.fn(),
      refreshTables: vi.fn(),
    }),
  };
});
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })), post: vi.fn() },
}));

// vi.hoisted: vi.mock factories run before this file's own top-level statements, so
// a plain `const usePullToRefreshMock = vi.fn(...)` referenced inside the factory
// below would be a TDZ read at call time. vi.hoisted lifts the declaration itself.
const { usePullToRefreshMock } = vi.hoisted(() => ({
  usePullToRefreshMock: vi.fn(() => ({ state: 'idle', distance: 0 })),
}));
vi.mock('../../../../hooks/usePullToRefresh.js', () => ({
  default: (...args) => usePullToRefreshMock(...args),
}));
vi.mock('../../../../components/ui/PullIndicator.jsx', () => ({
  default: (props) => <div data-testid="pull-indicator-mock" data-state={props.state} data-distance={props.distance} />,
}));

import SpotMapPage from '../SpotMapPage.jsx';

describe('SpotMapPage — pull-to-refresh wiring', () => {
  it('calls usePullToRefresh with a scrollRef and renders PullIndicator', async () => {
    render(<SpotMapPage />);

    // Waiting on the mocked indicator (rather than a menu/table label) sidesteps a
    // pre-existing, unrelated failure in this suite: the spot grid renders both a
    // mobile and a desktop tile simultaneously in jsdom (no viewport-based
    // conditional rendering), so `getByText('1')` throws "Found multiple elements."
    // The indicator lives inside the same always-mounted grid container, so waiting
    // for it proves the page settled without hitting that ambiguity.
    await waitFor(() => expect(screen.getByTestId('pull-indicator-mock')).toBeInTheDocument());

    expect(usePullToRefreshMock).toHaveBeenCalled();
    const calls = usePullToRefreshMock.mock.calls;
    const [, opts] = calls[calls.length - 1];
    expect(opts).toBeTruthy();
    expect(opts).toHaveProperty('scrollRef');
    expect(opts.scrollRef).toHaveProperty('current');
    // The grid container mounts unconditionally on the default (non-ordering,
    // non-takeaway) render, so by the time the indicator marker is in the DOM the
    // ref should have resolved to a real node, not be stuck null.
    expect(opts.scrollRef.current).not.toBeNull();
  });
});
