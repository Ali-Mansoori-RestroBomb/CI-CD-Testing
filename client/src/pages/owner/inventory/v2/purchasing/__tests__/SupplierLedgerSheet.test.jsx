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
    { id: 'exp:e1', kind: 'payment', at: '2026-09-10T06:00:00Z', label: 'Payment · UPI', ref: { expenseId: 'e1' }, debit: 0, credit: 500, balance: 750, voidable: true },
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
    const clicked = [];
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() { clicked.push(this.isConnected); });
    mount();
    await screen.findByText('Bill A-1');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-09-01' } });
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith('/restaurants/r1/inventory/v2/suppliers/s1/ledger', { params: { from: '2026-09-01' } }));
    mockGet.mockResolvedValueOnce({ data: new Blob(['a,b']) });
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith('/restaurants/r1/inventory/v2/suppliers/s1/ledger',
      { params: { from: '2026-09-01', format: 'csv' }, responseType: 'blob' }));
    await waitFor(() => expect(global.URL.revokeObjectURL).toHaveBeenCalledWith('blob:x'));
    expect(clicked).toEqual([true]); // the anchor was in the document when clicked (Firefox needs it)
    expect(document.querySelectorAll('a[download]').length).toBe(0); // and removed after
    clickSpy.mockRestore();
    expect(global.URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(global.URL.createObjectURL.mock.calls[0][0]).toBeInstanceOf(Blob);
  });

  test('voiding a payment asks for a reason, posts to the expense void, and reloads', async () => {
    mockPost.mockResolvedValue({ data: {} });
    mount();
    await screen.findByText('Payment · UPI');
    fireEvent.click(screen.getByRole('button', { name: /^Void payment of ₹500 on/ }));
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

  test('a late response for an earlier range never overwrites the latest range', async () => {
    let resolveFirst;
    mockGet.mockReset();
    mockGet.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }));
    mockGet.mockResolvedValueOnce({ data: { ...view, entries: [{ ...view.entries[0], id: 'bill:b2', label: 'Bill NEW' }] } });
    mount();
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-09-01' } });
    expect(await screen.findByText('Bill NEW')).toBeTruthy();
    resolveFirst({ data: { ...view, entries: [{ ...view.entries[0], id: 'bill:b0', label: 'Bill STALE' }] } });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Bill STALE')).toBeNull();
    expect(screen.getByText('Bill NEW')).toBeTruthy();
  });

  test('a failed refetch shows the error and drops the previous entries', async () => {
    mount();
    await screen.findByText('Bill A-1');
    mockGet.mockRejectedValueOnce({ response: { data: { error: 'Ledger exploded' } } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-09-30' } });
    expect(await screen.findByText('Ledger exploded')).toBeTruthy();
    expect(screen.queryByText('Bill A-1')).toBeNull();
  });

  test('a failed void shows the server error', async () => {
    mockPost.mockRejectedValue({ response: { data: { error: 'Payment already voided' } } });
    mount();
    await screen.findByText('Payment · UPI');
    fireEvent.click(screen.getByRole('button', { name: /^Void payment of ₹500 on/ }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'typo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm void' }));
    expect(await screen.findByText('Payment already voided')).toBeTruthy();
  });

  test('F1: a payment the ledger marks not voidable has no Void button, and says to void it from Expenses', async () => {
    mockGet.mockResolvedValue({ data: { ...view, entries: [
      view.entries[0],
      { id: 'exp:e2', kind: 'payment', at: '2026-09-12T06:00:00Z', label: 'Payment · Cash', ref: { expenseId: 'e2' }, debit: 0, credit: 250, balance: 1000, voidable: false },
    ] } });
    mount();
    await screen.findByText('Payment · Cash');
    expect(screen.queryByRole('button', { name: /^Void payment/ })).toBeNull();
    expect(screen.getByText('Void from Expenses')).toBeTruthy();
  });

  test('M4: the void reason panel opens right under the payment being voided', async () => {
    mount();
    await screen.findByText('Payment · UPI');
    fireEvent.click(screen.getByRole('button', { name: /^Void payment of ₹500 on/ }));
    const paymentRow = screen.getByText('Payment · UPI').closest('tr');
    expect(paymentRow.nextElementSibling.contains(screen.getByLabelText('Reason'))).toBe(true);
  });
});
