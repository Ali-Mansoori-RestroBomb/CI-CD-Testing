// Final review #5: the Envelope card must render whether or not a drawer is open
// (staff deposit the envelope to the bank the morning after a close, before the
// drawer is opened again) — gated on BOTH flags in either state.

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
let flags = {};
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', plan: { tier: 'growth', isActive: true }, flags }),
}));
vi.mock('../../../config/plans.js', () => ({ hasPlanFeature: () => true }));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('./EnvelopeCard.jsx', () => ({ default: () => <div>ENVELOPE CARD</div> }));
// Keep the open-drawer children trivial — this test is only about the envelope.
vi.mock('./DrawerSummary.jsx', () => ({ default: () => null }));
vi.mock('./OnlineDrawer.jsx', () => ({ default: () => null }));
vi.mock('./QuickAdd.jsx', () => ({ default: () => null }));
vi.mock('./EntriesList.jsx', () => ({ default: () => null }));

import CashRegisterPage from './CashRegisterPage.jsx';

const closed = { data: { open: false, lastClose: null } };
const open = { data: { open: true, openedAt: new Date().toISOString(), openedByName: 'O', openingFloat: 0, cash: {}, digital: {}, entries: [] } };

beforeEach(() => { getCurrentShiftMock.mockReset(); flags = {}; });

describe('CashRegisterPage — envelope card', () => {
  it('renders in the drawer-closed state when both flags are on', async () => {
    flags = { cashEnvelope: true, dailyReportBankOut: true };
    getCurrentShiftMock.mockResolvedValue(closed);
    render(<CashRegisterPage />);
    await screen.findByText(/drawer is closed/i);
    expect(screen.getByText('ENVELOPE CARD')).toBeTruthy();
  });

  it('renders in the drawer-open state when both flags are on', async () => {
    flags = { cashEnvelope: true, dailyReportBankOut: true };
    getCurrentShiftMock.mockResolvedValue(open);
    render(<CashRegisterPage />);
    await screen.findByText(/drawer open since/i);
    expect(screen.getByText('ENVELOPE CARD')).toBeTruthy();
  });

  it('is absent in the drawer-closed state with only one flag on', async () => {
    flags = { cashEnvelope: true, dailyReportBankOut: false };
    getCurrentShiftMock.mockResolvedValue(closed);
    render(<CashRegisterPage />);
    await screen.findByText(/drawer is closed/i);
    await waitFor(() => expect(screen.queryByText('ENVELOPE CARD')).toBeNull());
  });
});
