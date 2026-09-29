// /take-order is the fourth punch surface, and the one it would have been most
// expensive to keep missing: OwnerLayout pins it as the LANDING screen for
// cashier and supervisor on every non-cafe segment, so at a dine-in restaurant
// it is the first screen those roles see and the one they punch from all shift.
//
// It also carries more state than the other surfaces — the table the order is
// for, the counter customer row, the takeaway channel, and per-item course
// overrides. Handing back the items alone would be worse than handing back
// nothing: they would reappear pointed at no table, ready to be rung up against
// the wrong one.
//
// Mocking follows qsrPosCartHandoff.test.jsx: axios and the auth store are stood
// in for, the page itself is rendered for real.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const MENU = [{ _id: 'm1', name: 'Undhiyu', category: 'Mains', price: 260, isVeg: true }];
const TABLES = [{ _id: 't7', tableNumber: 7, label: 'T7' }];

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn((url) => {
      const u = String(url);
      if (u === '/restaurants/me') {
        return Promise.resolve({ data: { _id: 'r1', segment: 'restro', plan: { tier: 'enterprise', isActive: true }, settings: {}, flags: {} } });
      }
      if (u.includes('/menu/order-items')) return Promise.resolve({ data: MENU });
      if (u.includes('/menu/order-categories')) return Promise.resolve({ data: ['Mains'] });
      if (u.includes('/tables/for-order')) return Promise.resolve({ data: TABLES });
      return Promise.resolve({ data: [] });
    }),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'cashier' } }),
}));

import TakeOrderPage from '../TakeOrderPage.jsx';
import { useConnectionStore } from '../../../store/connectionStore.js';
import { buildHandoffUrl } from '../../../services/hubSwitch.js';

const renderPage = () => render(<MemoryRouter><TakeOrderPage /></MemoryRouter>);

describe('/take-order — handing the cart to the hub', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.location.hash = '';
    useConnectionStore.setState({ pendingCart: null });
  });

  it('publishes the live cart so switchToHub has something to carry', async () => {
    renderPage();
    const tile = await screen.findByText('Undhiyu');
    expect(useConnectionStore.getState().pendingCart).toBeFalsy();

    fireEvent.click(tile);

    await waitFor(() => {
      const pending = useConnectionStore.getState().pendingCart;
      expect(pending).toBeTruthy();
      expect(pending.surface).toBe('take-order');
      expect(pending.items).toHaveLength(1);
      expect(pending.items[0]).toMatchObject({ menuItemId: 'm1', quantity: 1 });
    });
  });

  it('restores the table the order was for, not just the items', async () => {
    // The property that matters most on this screen. Items without their table
    // are a bill waiting to land on the wrong one.
    const handed = {
      surface: 'take-order',
      items: [{ menuItemId: 'm1', name: 'Undhiyu', price: 260, quantity: 2 }],
      mode: 'table',
      selectedTableId: 't7',
      counterName: '',
      counterPhone: '',
      isTakeaway: false,
      courseOverrides: {},
    };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/take-order', handed);
    window.location.hash = url.slice(url.indexOf('#'));

    renderPage();

    await waitFor(() => expect(screen.getAllByText('Undhiyu').length).toBeGreaterThan(1));
    await waitFor(() => {
      const picked = document.querySelector('select');
      expect(picked && picked.value).toBe('t7');
    });
    await waitFor(() => expect(window.location.hash).not.toContain('rbhandoff'));
  });

  it('ignores a handoff addressed to a different punch surface', async () => {
    const handed = { surface: 'qsr-pos', items: [{ menuItemId: 'm1', name: 'Undhiyu', price: 260, quantity: 2 }] };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/qsr-pos', handed);
    window.location.hash = url.slice(url.indexOf('#'));

    renderPage();
    await screen.findByText('Undhiyu');
    await waitFor(() => expect(screen.getAllByText('Undhiyu')).toHaveLength(1));
  });
});
