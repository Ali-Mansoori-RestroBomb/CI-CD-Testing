// The automatic day-close can close a drawer behind the page's back:
//  - openShift reports autoClosedPrevious -> tell the cashier, once.
//  - closeShift answers 409 (already auto-closed) -> the stale "open" view must refresh.
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getCurrentShiftMock = vi.fn();
const openShiftMock = vi.fn();
const closeShiftMock = vi.fn();
vi.mock('../../../api/cashRegister.js', () => ({
  getCurrentShift: (...a) => getCurrentShiftMock(...a),
  openShift: (...a) => openShiftMock(...a),
  closeShift: (...a) => closeShiftMock(...a),
  editCurrentShift: vi.fn(),
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', plan: { tier: 'growth', isActive: true }, flags: {}, settings: {} }),
}));
vi.mock('../../../config/plans.js', () => ({ hasPlanFeature: () => true }));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('./DrawerSummary.jsx', () => ({ default: () => <div>DRAWER SUMMARY</div> }));
vi.mock('./OnlineDrawer.jsx', () => ({ default: () => null }));
vi.mock('./QuickAdd.jsx', () => ({ default: () => null }));
vi.mock('./EntriesList.jsx', () => ({ default: () => null }));

import CashRegisterPage from './CashRegisterPage.jsx';

const closed = { data: { open: false } };
const open = { data: { open: true, openedAt: new Date().toISOString(), openedByName: 'O', openingFloat: 0, cash: { expected: 0 }, digital: {}, entries: [] } };

beforeEach(() => { getCurrentShiftMock.mockReset(); openShiftMock.mockReset(); closeShiftMock.mockReset(); });

describe('CashRegisterPage — automatic day-close', () => {
  it('tells the cashier when opening auto-closed yesterday\'s drawer', async () => {
    getCurrentShiftMock.mockResolvedValue(closed);
    openShiftMock.mockResolvedValue({ data: { shift: {}, autoClosedPrevious: { id: 's0', closedAt: new Date().toISOString() } } });
    render(<CashRegisterPage />);
    fireEvent.click(await screen.findByText('Open drawer'));
    expect(await screen.findByText(/Yesterday's drawer was left open — it was closed automatically at the end of its business day, uncounted\./)).toBeTruthy();
  });

  it('shows no notice when nothing was auto-closed', async () => {
    getCurrentShiftMock.mockResolvedValue(closed);
    openShiftMock.mockResolvedValue({ data: { shift: {} } });
    render(<CashRegisterPage />);
    fireEvent.click(await screen.findByText('Open drawer'));
    await waitFor(() => expect(openShiftMock).toHaveBeenCalled());
    expect(screen.queryByText(/left open/)).toBeNull();
  });

  it('a 409 on close refreshes the drawer state and keeps the message visible', async () => {
    getCurrentShiftMock.mockResolvedValueOnce(open).mockResolvedValue(closed);
    const msg = 'This drawer was already closed by the automatic day-close. Refresh to see it.';
    closeShiftMock.mockRejectedValue({ response: { status: 409, data: { error: msg } } });
    render(<CashRegisterPage />);
    await screen.findByText('DRAWER SUMMARY');
    fireEvent.click(screen.getByRole('button', { name: /count & close/i }));
    fireEvent.click(await screen.findByText('Close day'));
    await screen.findByText('Drawer is closed');
    expect(screen.getByText(msg)).toBeTruthy();
    expect(getCurrentShiftMock).toHaveBeenCalledTimes(2);
  });
});
