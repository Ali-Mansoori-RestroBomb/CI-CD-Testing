import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render as rtlRender, screen, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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

import { afterEach } from 'vitest';
import * as billsApi from '../../../../api/bills.js';
import BillsPage from '../BillsPage.jsx';

// BillsPage reads ?period= from the router; everything else renders as-is.
const render = (ui, { route = '/bills' } = {}) => rtlRender(<MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>);

// Fixed outlet date, deliberately NOT the browser date (system time is faked below).
const today = '2026-10-23';
const occ = (over = {}) => ({
  _id: 'O1', billId: 'B1', periodKey: today.slice(0, 7), dueDate: today, amount: 12000, status: 'open',
  state: 'overdue', billName: 'Shop rent', kind: 'rent', paidTo: 'Landlord', accountRef: 'AC-9', ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-20T12:00:00Z') });
  setUser({ id: 'U1', restaurantId: 'rest1', role: 'owner' });
  billsApi.listBills.mockResolvedValue({ occurrences: [occ()], bills: [{ _id: 'B1', name: 'Shop rent', kind: 'rent', cycle: 'monthly', dueDay: 1 }], todayYmd: today });
  occApi.payOccurrence.mockResolvedValue({});
});

afterEach(() => vi.useRealTimers());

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

describe('BillsPage — earlier months and ?period', () => {
  test('lists still-unpaid bills from earlier months above the calendar; a row opens the sheet', async () => {
    billsApi.listBills.mockResolvedValue({
      occurrences: [], bills: [], todayYmd: today,
      earlierOpen: [occ({ _id: 'O9', periodKey: '2026-08', dueDate: '2026-08-05', billName: 'Water', kind: 'water' })],
    });
    render(<BillsPage />);
    const section = await screen.findByRole('region', { name: 'Still unpaid from earlier months' });
    await userEvent.click(within(section).getByRole('button', { name: /Water/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Water' });
    expect(within(sheet).getByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
  });

  test('no earlier rows -> no section', async () => {
    render(<BillsPage />);
    await screen.findAllByText('Shop rent', { selector: 'p' });
    expect(screen.queryByRole('region', { name: 'Still unpaid from earlier months' })).toBeNull();
  });

  test('?period=<next month> opens next month', async () => {
    render(<BillsPage />, { route: '/bills?period=2026-11' });
    await waitFor(() => expect(billsApi.listBills).toHaveBeenLastCalledWith('rest1', { from: '2026-11', to: '2026-11' }));
  });

  test('?period outside this/next month is ignored', async () => {
    render(<BillsPage />, { route: '/bills?period=2027-05' });
    await screen.findAllByText('Shop rent', { selector: 'p' });
    expect(billsApi.listBills).toHaveBeenLastCalledWith('rest1', { from: '2026-10', to: '2026-10' });
    expect(billsApi.listBills).not.toHaveBeenCalledWith('rest1', { from: '2027-05', to: '2027-05' });
  });
});

describe('OccurrenceSheet', () => {
  test('chain mode: no Cash, no Drawer/Reserve, no cashSource in the body', async () => {
    const OccurrenceSheet = (await import('../OccurrenceSheet.jsx')).default;
    render(<OccurrenceSheet occurrence={occ()} role="owner" api={occApi} mode="chain" todayYmd={today} onDone={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Mark paid' }));
    expect(screen.queryByRole('button', { name: 'Cash' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Drawer' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm payment' }));
    expect(occApi.payOccurrence).toHaveBeenCalledWith('O1', { amount: 12000, paidOn: today, mode: 'upi' });
  });

  test('Edit this month sends only what changed', async () => {
    const OccurrenceSheet = (await import('../OccurrenceSheet.jsx')).default;
    occApi.editOccurrence.mockResolvedValue({});
    render(<OccurrenceSheet occurrence={occ()} role="owner" api={occApi} todayYmd={today} onDone={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit this month' }));
    const amt = screen.getByLabelText('Amount');
    await userEvent.clear(amt);
    await userEvent.type(amt, '12500');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(occApi.editOccurrence).toHaveBeenCalledWith('O1', { amount: 12500 });
  });

  test('Edit this month: a blank amount sends null; a date-only edit sends only the date', async () => {
    const OccurrenceSheet = (await import('../OccurrenceSheet.jsx')).default;
    occApi.editOccurrence.mockResolvedValue({});
    const { unmount } = render(<OccurrenceSheet occurrence={occ()} role="owner" api={occApi} todayYmd={today} onDone={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit this month' }));
    await userEvent.clear(screen.getByLabelText('Amount'));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(occApi.editOccurrence).toHaveBeenLastCalledWith('O1', { amount: null });
    unmount();

    render(<OccurrenceSheet occurrence={occ()} role="owner" api={occApi} todayYmd={today} onDone={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit this month' }));
    const due = screen.getByLabelText('Due date');
    await userEvent.clear(due);
    await userEvent.type(due, '2026-10-28');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(occApi.editOccurrence).toHaveBeenLastCalledWith('O1', { dueDate: '2026-10-28' });
  });

  test('a paid row with a pending expense shows Awaiting approval', async () => {
    billsApi.listBills.mockResolvedValue({ occurrences: [occ({ state: 'paid', expenseApproval: 'pending' })], bills: [], todayYmd: today });
    render(<BillsPage />);
    expect(await screen.findByText('Awaiting approval')).toBeInTheDocument();
  });
});
