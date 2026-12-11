// 9 Teas 2026-10-22 (#13): the Quick Add card can be hidden per store with
// settings.cashRegister.quickAdd.enabled = false. On by default everywhere else.
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getCurrentShiftMock = vi.fn();
vi.mock('../../../api/cashRegister.js', () => ({
  getCurrentShift: (...a) => getCurrentShiftMock(...a),
  openShift: vi.fn(),
  editCurrentShift: vi.fn(),
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
let settings = {};
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', plan: { tier: 'growth', isActive: true }, flags: {}, settings }),
}));
vi.mock('../../../config/plans.js', () => ({ hasPlanFeature: () => true }));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('./DrawerSummary.jsx', () => ({ default: () => <div>DRAWER SUMMARY</div> }));
vi.mock('./OnlineDrawer.jsx', () => ({ default: () => null }));
vi.mock('./QuickAdd.jsx', () => ({ default: () => <div>QUICK ADD CARD</div> }));
vi.mock('./EntriesList.jsx', () => ({ default: () => null }));

import CashRegisterPage from './CashRegisterPage.jsx';

const open = { data: { open: true, openedAt: new Date().toISOString(), openedByName: 'O', openingFloat: 0, cash: {}, digital: {}, entries: [] } };

beforeEach(() => { getCurrentShiftMock.mockReset(); getCurrentShiftMock.mockResolvedValue(open); settings = {}; });

describe('CashRegisterPage — Quick Add card', () => {
  it('shows the card by default', async () => {
    render(<CashRegisterPage />);
    await screen.findByText('DRAWER SUMMARY');
    expect(screen.getByText('QUICK ADD CARD')).toBeTruthy();
  });

  it('hides the card when the store turns Quick Add off', async () => {
    settings = { cashRegister: { quickAdd: { enabled: false } } };
    render(<CashRegisterPage />);
    await screen.findByText('DRAWER SUMMARY');
    await waitFor(() => expect(screen.queryByText('QUICK ADD CARD')).toBeNull());
  });

  it('keeps the card when only the petty-cash button is turned off', async () => {
    settings = { cashRegister: { quickAdd: { pettyCash: false } } };
    render(<CashRegisterPage />);
    await screen.findByText('DRAWER SUMMARY');
    expect(screen.getByText('QUICK ADD CARD')).toBeTruthy();
  });
});
