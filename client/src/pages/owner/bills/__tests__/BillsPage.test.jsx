import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { occApi } = vi.hoisted(() => ({
  occApi: {
    editOccurrence: vi.fn(), payOccurrence: vi.fn(), unpayOccurrence: vi.fn(), skipOccurrence: vi.fn(), uploadReceipt: vi.fn(),
  },
}));
vi.mock('../../../../api/bills.js', () => ({
  listBills: vi.fn(), createBillTemplate: vi.fn(), updateBillTemplate: vi.fn(), archiveBillTemplate: vi.fn(),
  billsApiFor: () => occApi,
}));
vi.mock('../../../../api/expenses.js', () => ({ listExpenseCategories: vi.fn().mockResolvedValue({ data: [] }) }));

const { getUser, setUser } = vi.hoisted(() => {
  let u = { id: 'U1', restaurantId: 'rest1', role: 'owner' };
  return { getUser: () => u, setUser: (x) => { u = x; } };
});
vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: getUser() }) }));

import * as billsApi from '../../../../api/bills.js';
import BillsPage from '../BillsPage.jsx';

const today = new Date().toLocaleDateString('en-CA');
const occ = (over = {}) => ({
  _id: 'O1', billId: 'B1', periodKey: today.slice(0, 7), dueDate: today, amount: 12000, status: 'open',
  state: 'overdue', billName: 'Shop rent', kind: 'rent', paidTo: 'Landlord', accountRef: 'AC-9', ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  setUser({ id: 'U1', restaurantId: 'rest1', role: 'owner' });
  billsApi.listBills.mockResolvedValue({ occurrences: [occ()], bills: [{ _id: 'B1', name: 'Shop rent', kind: 'rent', cycle: 'monthly', dueDay: 1 }], todayYmd: today });
  occApi.payOccurrence.mockResolvedValue({});
});

describe('BillsPage', () => {
  test('renders an overdue row with its state label', async () => {
    render(<BillsPage />);
    expect((await screen.findAllByText('Shop rent', { selector: 'p' }))[0]).toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();
  });

  test('manager sees neither Add bill nor Skip', async () => {
    setUser({ id: 'U2', restaurantId: 'rest1', role: 'manager' });
    render(<BillsPage />);
    await userEvent.click((await screen.findAllByText('Shop rent', { selector: 'p' }))[0]);
    expect(screen.getByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add bill' })).toBeNull();
  });

  test('owner sees Add bill and Skip', async () => {
    render(<BillsPage />);
    await userEvent.click((await screen.findAllByText('Shop rent', { selector: 'p' }))[0]);
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add bill' })).toBeInTheDocument();
  });

  test('mark paid posts amount, date, cash and drawer', async () => {
    render(<BillsPage />);
    await userEvent.click((await screen.findAllByText('Shop rent', { selector: 'p' }))[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Mark paid' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm payment' }));
    expect(occApi.payOccurrence).toHaveBeenCalledWith('O1', { amount: 12000, paidOn: today, mode: 'cash', cashSource: 'drawer' });
  });

  test('switching to UPI hides Drawer/Reserve, and there is no Credit option', async () => {
    render(<BillsPage />);
    await userEvent.click((await screen.findAllByText('Shop rent', { selector: 'p' }))[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Mark paid' }));
    expect(screen.getByRole('button', { name: 'Drawer' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'UPI' }));
    expect(screen.queryByRole('button', { name: 'Drawer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reserve' })).toBeNull();
    expect(screen.queryByText(/credit/i)).toBeNull();
  });

  test('a 409 from the server is shown', async () => {
    occApi.payOccurrence.mockRejectedValue({ response: { data: { error: 'Already paid' } } });
    render(<BillsPage />);
    await userEvent.click((await screen.findAllByText('Shop rent', { selector: 'p' }))[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Mark paid' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm payment' }));
    expect(await screen.findByText('Already paid')).toBeInTheDocument();
  });
});
