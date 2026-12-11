import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../../api/expenses.js', () => ({
  listExpenses: vi.fn(),
  expensesSummary: vi.fn(),
  voidExpense: vi.fn(() => Promise.resolve({ data: {} })),
}));
import { listExpenses, expensesSummary, voidExpense } from '../../../../api/expenses.js';
import ExpenseLedger from '../ExpenseLedger.jsx';
import { RestaurantProvider } from '../../../../context/RestaurantContext.jsx';

const LIST = {
  data: {
    expenses: [
      { _id: 'e1', type: 'expense', amount: 800, occurredAt: '2026-06-08T05:00:00.000Z', category: { name: 'Rent' }, paymentMode: 'cash', paidTo: 'Landlord', spentBy: { name: 'Mary' }, approval: { status: 'approved' }, voided: { isVoided: false } },
    ],
    total: 1, page: 1, pages: 1,
  },
};
const SUMMARY = { data: { total: 800, count: 1, byType: { expense: { total: 800, count: 1 } }, byMode: { cash: { total: 800, count: 1 } }, byCategory: [{ name: 'Rent', total: 800, count: 1 }], bySpentBy: [{ name: 'Mary', total: 800, count: 1 }] } };

describe('ExpenseLedger', () => {
  beforeEach(() => {
    listExpenses.mockReset().mockResolvedValue(LIST);
    expensesSummary.mockReset().mockResolvedValue(SUMMARY);
    voidExpense.mockClear();
  });

  it('renders the summary total and a ledger row', async () => {
    render(<ExpenseLedger restaurantId="r1" refreshKey={0} />);
    // SUMMARY has total=800 AND byType.expense.total=800, so two tiles show ₹800;
    // use findAllByText and assert at least one is present (plan intent: total tile visible)
    const tiles = await screen.findAllByText(/₹800/);
    expect(tiles.length).toBeGreaterThan(0); // total tile
    expect(screen.getByText('Rent')).toBeInTheDocument();
    expect(screen.getByText('Mary')).toBeInTheDocument();
  });

  it('refetches when a filter changes', async () => {
    render(<ExpenseLedger restaurantId="r1" refreshKey={0} />);
    await screen.findByText('Rent');
    const before = listExpenses.mock.calls.length;
    fireEvent.change(screen.getByLabelText(/type/i), { target: { value: 'withdrawal' } });
    await waitFor(() => expect(listExpenses.mock.calls.length).toBeGreaterThan(before));
    expect(listExpenses.mock.calls.at(-1)[1]).toMatchObject({ type: 'withdrawal' });
  });

  it('voids a row after confirm', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ExpenseLedger restaurantId="r1" refreshKey={0} canManage />);
    await screen.findByText('Rent');
    fireEvent.click(screen.getByRole('button', { name: /void/i }));
    await waitFor(() => expect(voidExpense).toHaveBeenCalledWith('r1', 'e1', expect.any(String)));
    window.confirm.mockRestore();
  });

  it('hides the Void button for non-managers', async () => {
    render(<ExpenseLedger restaurantId="r1" refreshKey={0} canManage={false} />);
    await screen.findByText('Rent');
    expect(screen.queryByRole('button', { name: /void/i })).not.toBeInTheDocument();
  });

  it('badges a pending row', async () => {
    listExpenses.mockResolvedValue({ data: { expenses: [
      { _id: 'e2', type: 'expense', amount: 700, occurredAt: '2026-06-08T05:00:00.000Z', category: { name: 'Gas' }, paymentMode: 'cash', paidTo: 'X', spentBy: { name: 'Sam' }, approval: { status: 'pending' }, voided: { isVoided: false } },
    ], total: 1, page: 1, pages: 1 } });
    render(<ExpenseLedger restaurantId="r1" refreshKey={0} />);
    expect(await screen.findByText('Gas')).toBeInTheDocument();
    expect(screen.getByText(/pending/i)).toBeInTheDocument();
  });
  const CREDIT_ROW = { data: { expenses: [
    { _id: 'e3', type: 'expense', amount: 300, occurredAt: '2026-06-08T05:00:00.000Z', category: { name: 'Dairy' }, paymentMode: 'credit', paidTo: 'Vasundhra', spentBy: { name: 'Sam' }, approval: { status: 'approved' }, voided: { isVoided: false } },
  ], total: 1, page: 1, pages: 1 } };

  it('flag off: a credit row shows no Unpaid pill', async () => {
    listExpenses.mockResolvedValue(CREDIT_ROW);
    render(<RestaurantProvider restaurant={{ flags: {} }}><ExpenseLedger restaurantId="r1" refreshKey={0} /></RestaurantProvider>);
    expect(await screen.findByText('Dairy')).toBeInTheDocument();
    expect(screen.queryByText('Unpaid')).not.toBeInTheDocument();
  });

  it('flag on: a credit row shows its Unpaid pill', async () => {
    listExpenses.mockResolvedValue(CREDIT_ROW);
    render(<RestaurantProvider restaurant={{ flags: { supplierCredit: true } }}><ExpenseLedger restaurantId="r1" refreshKey={0} /></RestaurantProvider>);
    expect(await screen.findByText('Dairy')).toBeInTheDocument();
    expect(screen.getByText('Unpaid')).toBeInTheDocument();
  });
});
