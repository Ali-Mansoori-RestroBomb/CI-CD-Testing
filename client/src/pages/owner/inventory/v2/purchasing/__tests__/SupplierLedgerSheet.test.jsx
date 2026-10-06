import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('../../../../../../api/axiosInstance.js', () => ({
  default: { get: (...a) => mockGet(...a), post: (...a) => mockPost(...a), patch: vi.fn(), delete: vi.fn() },
}));

import { MemoryRouter } from 'react-router-dom';
import SupplierLedgerSheet from '../SupplierLedgerSheet.jsx';

const mount = (props) => render(
  <MemoryRouter>
    <SupplierLedgerSheet rid="r1" supplierId="s1" supplierName="Anand" onClose={() => {}} onPay={() => {}} {...props} />
  </MemoryRouter>,
);

const view = {
  openingBalance: 200, closingBalance: 750, balance: 750, advance: 0, overdue: 400,
  ageing: { d0_30: 350, d31_60: 0, d61_90: 0, d90p: 400 }, totals: { debit: 1050, credit: 500 },
  entries: [
    { id: 'bill:b1', kind: 'bill', at: '2026-09-01T00:00:00Z', label: 'Bill A-1', ref: { billId: 'b1' }, debit: 1050, credit: 0, balance: 1250 },
    { id: 'exp:e1', kind: 'payment', at: '2026-09-10T06:00:00Z', label: 'Payment · UPI', ref: { expenseId: 'e1' }, debit: 0, credit: 500, balance: 750 },
  ],
  bills: [{ billId: 'b1', invoiceNumber: 'A-1', amount: 1050, paid: 500, outstanding: 550, status: 'partial', dueAt: null }],
  pending: [{ expenseId: 'e9', amount: 999, label: 'Awaiting' }],
  range: { from: null, to: null },
};

describe('SupplierLedgerSheet', () => {
  beforeEach(() => { vi.clearAllMocks(); mockGet.mockResolvedValue({ data: view }); });

  test('shows opening, entries with running balance, closing, overdue and awaiting approval', async () => {
    mount();
    expect(await screen.findByText('Bill A-1')).toBeTruthy();
    expect(mockGet).toHaveBeenCalledWith('/restaurants/r1/inventory/v2/suppliers/s1/ledger', { params: {} });
    expect(screen.getByText('Opening balance')).toBeTruthy();
    expect(screen.getByText('₹1,250')).toBeTruthy();
    expect(screen.getByText('Closing balance')).toBeTruthy();
    expect(screen.getByText(/Overdue ₹400/)).toBeTruthy();
    expect(screen.getByText(/1 payment awaiting approval/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Bill A-1' }).getAttribute('href')).toBe('/inventory/bills?bill=b1');
  });

  test('date range refetches; CSV downloads a blob with the same range', async () => {
    global.URL.createObjectURL = vi.fn(() => 'blob:x');
    global.URL.revokeObjectURL = vi.fn();
    mount();
    await screen.findByText('Bill A-1');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-09-01' } });
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith('/restaurants/r1/inventory/v2/suppliers/s1/ledger', { params: { from: '2026-09-01' } }));
    mockGet.mockResolvedValueOnce({ data: new Blob(['a,b']) });
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith('/restaurants/r1/inventory/v2/suppliers/s1/ledger',
      { params: { from: '2026-09-01', format: 'csv' }, responseType: 'blob' }));
  });

  test('voiding a payment asks for a reason, posts to the expense void, and reloads', async () => {
    mockPost.mockResolvedValue({ data: {} });
    mount();
    await screen.findByText('Payment · UPI');
    fireEvent.click(screen.getByRole('button', { name: 'Void payment' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'typo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm void' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/restaurants/r1/expenses/e1/void', { reason: 'typo' }));
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
  });

  test('Record payment calls onPay', async () => {
    const onPay = vi.fn();
    mount({ onPay });
    await screen.findByText('Bill A-1');
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(onPay).toHaveBeenCalled();
  });
});
