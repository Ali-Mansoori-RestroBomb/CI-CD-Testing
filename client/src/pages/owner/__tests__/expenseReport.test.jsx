// client/src/pages/owner/__tests__/expenseReport.test.jsx
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// --- mocks ---
vi.mock('../../../api/expenses.js', () => ({
  expensesSummary: vi.fn(),
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

// Capture the generated CSV text instead of triggering a real download
let capturedCsv = '';
vi.mock('../../../utils/downloadCsv.js', () => ({
  downloadCsv: vi.fn((filename, text) => { capturedCsv = text; }),
}));

import { expensesSummary } from '../../../api/expenses.js';
import ExpenseReportPage from '../ExpenseReportPage.jsx';

const SUMMARY = {
  total: 500,
  count: 3,
  byCategory: [
    { categoryId: 'cat1', name: 'Rent', total: 300, count: 1 },
    { categoryId: 'cat2', name: 'Gas', total: 200, count: 2 },
  ],
  byMode: { cash: { total: 500, count: 3 } },
  byType: { expense: { total: 500, count: 3 } },
  bySpentBy: [{ staffId: null, name: 'Ravi', total: 500, count: 3 }],
};

describe('ExpenseReportPage', () => {
  beforeEach(() => {
    capturedCsv = '';
    expensesSummary.mockResolvedValue({ data: SUMMARY });
  });

  it('shows grand total ₹500 after data loads', async () => {
    render(<ExpenseReportPage />);
    await waitFor(() => expect(screen.getAllByText(/₹500/).length).toBeGreaterThan(0));
  });

  it('renders category breakdown rows Rent and Gas', async () => {
    render(<ExpenseReportPage />);
    await waitFor(() => {
      expect(screen.getByText('Rent')).toBeInTheDocument();
      expect(screen.getByText('Gas')).toBeInTheDocument();
    });
  });

  it('Export CSV produces text containing the category rows', async () => {
    render(<ExpenseReportPage />);
    await waitFor(() => expect(screen.getByText('Rent')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));

    expect(capturedCsv).toContain('Rent');
    expect(capturedCsv).toContain('Gas');
    expect(capturedCsv).toContain('300');
    expect(capturedCsv).toContain('200');
  });

  it('zero-data period: shows empty-state message and hides breakdown cards', async () => {
    const EMPTY_SUMMARY = {
      total: 0,
      count: 0,
      byCategory: [],
      byMode: {},
      byType: {},
      bySpentBy: [],
    };
    expensesSummary.mockResolvedValue({ data: EMPTY_SUMMARY });

    render(<ExpenseReportPage />);
    await waitFor(() =>
      expect(screen.getByText(/no approved expenses found for this period/i)).toBeInTheDocument()
    );

    expect(screen.queryByText(/by category/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/by payment mode/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/by type/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/top spenders/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/total expenses/i)).not.toBeInTheDocument();
  });
});
