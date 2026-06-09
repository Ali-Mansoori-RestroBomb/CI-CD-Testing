import { render, screen, fireEvent } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', name: 'Mary', role: 'manager' } }) }));
vi.mock('../../../../api/expenses.js', () => ({
  listExpenseCategories: vi.fn(() => Promise.resolve({ data: { categories: [{ _id: 'c1', name: 'Rent', kind: 'expense' }] } })),
  listExpenses: vi.fn(() => Promise.resolve({ data: { expenses: [], total: 0, page: 1, pages: 0 } })),
  expensesSummary: vi.fn(() => Promise.resolve({ data: { total: 0, count: 0, byType: {}, byMode: {}, byCategory: [], bySpentBy: [] } })),
  createExpense: vi.fn(() => Promise.resolve({ data: {} })),
  uploadReceipt: vi.fn(), voidExpense: vi.fn(),
}));
vi.mock('../../../../api/staff.js', () => ({ listStaff: vi.fn(() => Promise.resolve({ data: [] })) }));
import ExpensesPage from '../ExpensesPage.jsx';

describe('ExpensesPage', () => {
  it('renders the header and both tabs, switches between them', async () => {
    render(<ExpensesPage />);
    expect(await screen.findByText(/Expenses & Withdrawal/i)).toBeInTheDocument();
    // default = Record view shows the form's Save button
    expect(screen.getByRole('button', { name: /save entry/i })).toBeInTheDocument();
    // switch to Ledger
    fireEvent.click(screen.getByRole('button', { name: /ledger/i }));
    expect(await screen.findByText(/Total out/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /approvals/i })).toBeNull();
  });
});
