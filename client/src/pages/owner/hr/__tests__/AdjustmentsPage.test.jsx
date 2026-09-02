import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../api/hr.js', () => ({
  listAdjustments: vi.fn(),
  recordAdjustment: vi.fn(),
  approveAdjustment: vi.fn(),
  rejectAdjustment: vi.fn(),
  voidAdjustment: vi.fn(),
  markIncentivePaid: vi.fn(),
  listPeople: vi.fn(),
}));

const { getMockUser, setMockUser } = vi.hoisted(() => {
  let user = { restaurantId: 'rest1', role: 'owner' };
  return { getMockUser: () => user, setMockUser: (u) => { user = u; } };
});
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: getMockUser() }),
}));

import * as hrApi from '../../../../api/hr.js';
import AdjustmentsPage from '../AdjustmentsPage.jsx';

const renderPage = () => render(<MemoryRouter><AdjustmentsPage /></MemoryRouter>);

const payload = (over = {}) => ({
  rows: [
    { _id: 'A1', staffId: 'S1', kind: 'advance', amount: 5000, paymentMode: 'cash', occurredAt: '2026-09-01T00:00:00.000Z', approval: { status: 'approved' }, voided: { isVoided: false }, paidAt: null },
    { _id: 'A2', staffId: 'S2', kind: 'advance', amount: 2000, paymentMode: 'cash', occurredAt: '2026-09-02T00:00:00.000Z', approval: { status: 'pending' }, voided: { isVoided: false }, paidAt: null },
  ],
  balances: [{ staffId: 'S1', name: 'Ramesh', advanceOutstanding: 5000, incentiveOwed: 0 }],
  ...over,
});

// resetAllMocks, not clearAllMocks: `clear` leaves an unconsumed
// mockResolvedValueOnce queued, which leaks into the next test and makes
// failures order-dependent.
beforeEach(() => {
  vi.resetAllMocks();
  setMockUser({ restaurantId: 'rest1', role: 'owner' });
  hrApi.listPeople.mockResolvedValue([
    { staffId: 'S1', name: 'Ramesh', role: 'kitchen', employment: {} },
    { staffId: 'S2', name: 'Sunita', role: 'cashier', employment: {} },
  ]);
});

describe('AdjustmentsPage', () => {
  test('shows who owes what', async () => {
    hrApi.listAdjustments.mockResolvedValue(payload());
    renderPage();
    expect(await screen.findByText('Ramesh')).toBeInTheDocument();
    expect(screen.getByText(/5,?000/)).toBeInTheDocument();
  });

  test('shows an owner the pending queue', async () => {
    hrApi.listAdjustments.mockResolvedValue(payload());
    renderPage();
    expect(await screen.findByText(/pending approval/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /approve/i })).toBeInTheDocument();
  });

  test('does not offer approval to a manager', async () => {
    setMockUser({ restaurantId: 'rest1', role: 'manager' });
    hrApi.listAdjustments.mockResolvedValue(payload());
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
  });

  test('approving refreshes the list so the balance is not stale', async () => {
    hrApi.listAdjustments.mockResolvedValue(payload());
    hrApi.approveAdjustment.mockResolvedValue({});
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /approve/i }));
    await waitFor(() => expect(hrApi.approveAdjustment).toHaveBeenCalledWith(expect.anything(), 'A2'));
    await waitFor(() => expect(hrApi.listAdjustments).toHaveBeenCalledTimes(2));
  });

  test('surfaces a failed load instead of an empty page', async () => {
    hrApi.listAdjustments.mockRejectedValue({ response: { data: { error: 'ledger blew up' } } });
    renderPage();
    expect(await screen.findByText(/ledger blew up/i)).toBeInTheDocument();
  });

  test('says so plainly when nobody owes anything', async () => {
    hrApi.listAdjustments.mockResolvedValue({ rows: [], balances: [] });
    renderPage();
    expect(await screen.findByText(/no outstanding/i)).toBeInTheDocument();
  });
});
