// With flags.tableBillStates the server never returns status 'pending_bill', so the
// settle / "Bill done" button, which used to be gated on it, must also render for
// bill_due and bill_printed. Nothing else pins it: the failure mode is the button
// vanishing from every tile at a flag-on store.
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useNavigate: () => vi.fn(), useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', flags: {}, settings: {}, paymentConfig: {} }),
}));
vi.mock('../../../hooks/useSocket.js', () => ({
  useSocket: () => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn() }),
}));
const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }));
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: (...a) => getMock(...a), post: vi.fn(), patch: vi.fn() },
}));

import TableMapPage from '../TableMapPage.jsx';

function tablesPayload(status) {
  return {
    tables: [{
      tableId: 't1', tableNumber: 1, label: 'T1', status, hasOpenSession: true,
      sessionPaymentStatus: 'unpaid', billRequested: false, orderingEnabled: true,
    }],
  };
}

describe('TableMapPage - Bill done button under tableBillStates', () => {
  beforeEach(() => { getMock.mockReset(); });

  for (const [status, shows] of [['bill_due', true], ['bill_printed', true], ['seated', false]]) {
    it(`${status}: Bill done button ${shows ? 'renders' : 'is absent'}`, async () => {
      getMock.mockImplementation((url) => {
        if (url.includes('/orders/active-by-table')) return Promise.resolve({ data: tablesPayload(status) });
        return Promise.resolve({ data: [] });
      });
      render(<TableMapPage />);
      await screen.findByText('Take order');
      if (shows) {
        expect(await screen.findByRole('button', { name: 'Bill done' })).toBeTruthy();
      } else {
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Bill done' })).toBeNull());
      }
    });
  }
});
