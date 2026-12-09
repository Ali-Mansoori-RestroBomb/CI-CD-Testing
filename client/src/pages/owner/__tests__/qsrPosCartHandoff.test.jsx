// Fast POS is the other real punch surface, and the one most likely to be
// mid-order when the line drops — a counter till with a queue in front of it.
// See spotmap/__tests__/cartHandoff.test.jsx for why the cart has to travel with
// the navigation rather than through storage (origin-scoped: the hub origin's
// stores are a different, empty set).
//
// Mocking style follows qsrPosModeBar.test.jsx, the existing render-the-real-page
// test for this component: axios / authStore / socket are stood in for, the page
// itself is not.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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
      if (String(url).includes('/tables/for-order')) return Promise.resolve({ data: [{ _id: 't1', tableNumber: 1 }] });
      // connectionStore's own /health ping lands here too; a plain empty body is
      // not a healthy answer, which is the honest result in a test with no server.
      return Promise.resolve({ data: [] });
    }),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));

import QsrPosPage from '../QsrPosPage.jsx';
import { useConnectionStore } from '../../../store/connectionStore.js';
import { buildHandoffUrl } from '../../../services/hubSwitch.js';

function setViewport(narrow) {
  const listeners = new Set();
  window.matchMedia = vi.fn(() => ({
    matches: narrow,
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn),
  }));
}

describe('Fast POS — handing the cart to the hub', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.location.hash = '';
    useConnectionStore.setState({ pendingCart: null });
    setViewport(false);
  });
  afterEach(() => { delete window.matchMedia; });

  it('publishes the live cart so switchToHub has something to carry', async () => {
    render(<QsrPosPage />);
    const item = await screen.findByText('Pav Bhaji');
    expect(useConnectionStore.getState().pendingCart).toBeFalsy();

    fireEvent.click(item);

    await waitFor(() => {
      const pending = useConnectionStore.getState().pendingCart;
      expect(pending).toBeTruthy();
      expect(pending.surface).toBe('qsr-pos');
      expect(pending.items).toHaveLength(1);
      expect(pending.items[0]).toMatchObject({ menuItemId: 'm1', quantity: 1 });
    });
  });

  it('restores a cart handed over by the previous origin, and clears the fragment', async () => {
    const handed = {
      surface: 'qsr-pos',
      items: [{ menuItemId: 'm1', name: 'Pav Bhaji', price: 120, quantity: 3 }],
      isTakeaway: true,
      customerName: 'Ravi',
      customerPhone: '',
    };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/qsr-pos', handed);
    window.location.hash = url.slice(url.indexOf('#'));

    render(<QsrPosPage />);

    // The cart line carries the restored quantity.
    await waitFor(() => expect(screen.getAllByText('Pav Bhaji').length).toBeGreaterThan(1));
    await waitFor(() => expect(screen.getByText('3')).toBeInTheDocument());
    // And the fragment is gone, so a reload cannot resurrect a stale cart.
    await waitFor(() => expect(window.location.hash).not.toContain('rbhandoff'));
  });

  it('ignores a handoff addressed to a different punch surface', async () => {
    const handed = { surface: 'spotmap-cart', items: [{ menuItemId: 'm1', name: 'Pav Bhaji', price: 120, quantity: 3 }] };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));

    render(<QsrPosPage />);
    await screen.findByText('Pav Bhaji');
    // Grid tile only — no cart line, so exactly one occurrence.
    await waitFor(() => expect(screen.getAllByText('Pav Bhaji')).toHaveLength(1));
  });
});
