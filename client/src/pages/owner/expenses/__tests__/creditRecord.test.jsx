import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import ApprovalsPanel from '../ApprovalsPanel.jsx';
import { creditPill } from '../ExpenseLedger.jsx';
import { getExpenseSettings } from '../../../../api/expenses.js';

vi.mock('../../../../api/expenses.js', () => ({
  listPending: vi.fn(async () => ({ data: { expenses: [{ _id: 'e1', type: 'expense', amount: 300, paymentMode: 'credit', paidTo: 'Vasundhra', occurredAt: '2026-09-20T06:00:00Z', category: { name: 'Dairy' }, recordedBy: { name: 'Mgr' } }] } })),
  approveExpense: vi.fn(), rejectExpense: vi.fn(),
  getExpenseSettings: vi.fn(async () => ({ data: { approvalThreshold: 2000 } })), updateExpenseSettings: vi.fn(),
}));

describe('credit in expenses screens', () => {
  it('approvals tag credit rows and hide the threshold for managers', async () => {
    render(<ApprovalsPanel restaurantId="r1" canEditThreshold={false} />);
    expect(await screen.findByText('Credit')).toBeInTheDocument();
    expect(screen.queryByText(/approval threshold|need your approval/i)).toBeNull();
    expect(getExpenseSettings).not.toHaveBeenCalled();
  });

  it('creditPill labels each state', () => {
    expect(creditPill({ paymentMode: 'credit', credit: { status: 'part_paid' } }).label).toBe('Part paid');
    expect(creditPill({ paymentMode: 'credit' }).label).toBe('Unpaid');
    expect(creditPill({ paymentMode: 'cash' })).toBeNull();
  });
});
