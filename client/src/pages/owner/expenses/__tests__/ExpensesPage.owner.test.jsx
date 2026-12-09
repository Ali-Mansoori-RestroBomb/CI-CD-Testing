import { render, screen, fireEvent } from '@testing-library/react';
import { vi, describe, it, expect } from 'vitest';

vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', name: 'Owner', role: 'owner' } }) }));
vi.mock('../../../../api/expenses.js', () => ({
  listExpenseCategories: vi.fn(() => Promise.resolve({ data: { categories: [] } })),
  listExpenses: vi.fn(() => Promise.resolve({ data: { expenses: [], total: 0, page: 1, pages: 0 } })),
  expensesSummary: vi.fn(() => Promise.resolve({ data: { total: 0, count: 0, byType: {}, byMode: {}, byCategory: [], bySpentBy: [] } })),
  createExpense: vi.fn(), uploadReceipt: vi.fn(), voidExpense: vi.fn(),
  listPending: vi.fn(() => Promise.resolve({ data: { expenses: [] } })),
  getExpenseSettings: vi.fn(() => Promise.resolve({ data: { approvalThreshold: 2000 } })),
  approveExpense: vi.fn(), rejectExpense: vi.fn(), updateExpenseSettings: vi.fn(),
}));
vi.mock('../../../../api/staff.js', () => ({ listStaff: vi.fn(() => Promise.resolve({ data: [] })) }));
import ExpensesPage from '../ExpensesPage.jsx';

describe('ExpensesPage (owner)', () => {
  it('shows the Approvals tab for owners and opens it', async () => {
    render(<ExpensesPage />);
    const approvalsTab = await screen.findByRole('button', { name: /approvals/i });
    fireEvent.click(approvalsTab);
    expect(await screen.findByText(/approval threshold/i)).toBeInTheDocument();
    expect(screen.getByText(/nothing waiting for approval/i)).toBeInTheDocument();
  });
});
