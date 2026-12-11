import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';

const fetchOrders = vi.fn();
vi.mock('../hooks/useKitchenOrders.js', () => ({
  default: () => ({ orders: [], cafeMakeNext: null, loading: false, error: '', setError: vi.fn(), tick: 0, stockMap: {}, fetchOrders }),
}));
vi.mock('../hooks/useKitchenActions.js', () => ({
  default: () => ({ updateStatus: vi.fn(), markWaveDone: vi.fn(), markBatchDone: vi.fn(), markCafeItemsDone: vi.fn(), assignRider: vi.fn(), kitchenReject: vi.fn(), bulkStart: vi.fn() }),
}));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('../../../hooks/useAggregatorRing.js', () => ({ default: () => ({ pendingOrder: null, secondsRemaining: 0, dismiss: vi.fn() }) }));
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => ({ segment: 'restro', settings: {} }) }));
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }) }));

import KitchenDisplay from '../KitchenDisplay.jsx';

function fire(target, type, x, y) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  e.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
  e.changedTouches = [{ clientX: x, clientY: y }];
  target.dispatchEvent(e);
}

beforeEach(() => {
  fetchOrders.mockClear();
  window.matchMedia = vi.fn((q) => ({ matches: q === '(display-mode: standalone)', media: q, addEventListener: () => {}, removeEventListener: () => {} }));
});

describe('KDS pull to refresh', () => {
  it('a pull past the threshold refetches the board exactly once', async () => {
    render(<KitchenDisplay />);
    fetchOrders.mockClear(); // ignore the mount fetch
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); fire(document, 'touchend', 0, 300); });
    await waitFor(() => expect(fetchOrders).toHaveBeenCalledTimes(1));
  });
});
