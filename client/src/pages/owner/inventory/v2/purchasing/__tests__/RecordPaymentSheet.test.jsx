import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('../../../../../../api/axiosInstance.js', () => ({
  default: { get: (...a) => mockGet(...a), post: (...a) => mockPost(...a), patch: vi.fn(), delete: vi.fn() },
}));

import RecordPaymentSheet from '../RecordPaymentSheet.jsx';

const ledger = {
  bills: [
    { billId: 'b1', invoiceNumber: 'A-1', invoiceDate: '2026-09-01', dueAt: null, amount: 300, paid: 0, outstanding: 300, status: 'unpaid' },
    { billId: 'b2', invoiceNumber: 'A-2', invoiceDate: '2026-09-02', dueAt: null, amount: 300, paid: 100, outstanding: 200, status: 'partial' },
    { billId: 'b3', invoiceNumber: 'A-3', invoiceDate: '2026-08-02', dueAt: null, amount: 50, paid: 50, outstanding: 0, status: 'paid' },
  ],
};
const cats = { categories: [{ _id: 'c0', name: 'Rent' }, { _id: 'c1', name: 'Raw Material / Purchase' }] };

describe('RecordPaymentSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockImplementation((url) => Promise.resolve({ data: url.includes('/expenses/categories') ? cats : ledger }));
  });

  test('lists only unpaid bills; typing an amount fills oldest first; submit posts the allocations', async () => {
    mockPost.mockResolvedValue({ data: { balance: 0 } });
    const onSaved = vi.fn();
    render(<RecordPaymentSheet rid="r1" supplierId="s1" supplierName="Anand" onClose={() => {}} onSaved={onSaved} />);
    expect(await screen.findByText(/A-1/)).toBeTruthy();
    expect(screen.queryByText(/A-3/)).toBeNull();
    expect(screen.getByLabelText('Expense category').value).toBe('c1');
    fireEvent.change(screen.getByLabelText('Amount paid'), { target: { value: '350' } });
    expect(screen.getByLabelText('Pay towards A-1').value).toBe('300');
    expect(screen.getByLabelText('Pay towards A-2').value).toBe('50');
    fireEvent.change(screen.getByLabelText('Paid by'), { target: { value: 'bank' } });
    fireEvent.change(screen.getByLabelText('Reference'), { target: { value: 'NEFT 9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/r1/inventory/v2/suppliers/s1/payments');
    expect(body).toMatchObject({ amount: 350, paymentMode: 'bank', reference: 'NEFT 9', expenseCategoryId: 'c1',
      allocations: [{ invoiceId: 'b1', amount: 300 }, { invoiceId: 'b2', amount: 50 }] });
    expect(onSaved).toHaveBeenCalled();
  });

  test('edited allocations are sent as typed; more than the amount is refused before sending; server error shows', async () => {
    mockPost.mockRejectedValue({ response: { data: { error: 'Bill A-1 has only ₹300 left to pay' } } });
    render(<RecordPaymentSheet rid="r1" supplierId="s1" supplierName="Anand" onClose={() => {}} onSaved={() => {}} />);
    await screen.findByText(/A-1/);
    fireEvent.change(screen.getByLabelText('Amount paid'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('Pay towards A-2'), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    expect(await screen.findByText('Allocated more than the amount paid')).toBeTruthy();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Pay towards A-1'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    expect(await screen.findByText('Bill A-1 has only ₹300 left to pay')).toBeTruthy();
    expect(mockPost.mock.calls[0][1].allocations).toEqual([{ invoiceId: 'b1', amount: 20 }, { invoiceId: 'b2', amount: 80 }]);
  });

  test('cash shows the drawer/reserve choice', async () => {
    render(<RecordPaymentSheet rid="r1" supplierId="s1" supplierName="Anand" onClose={() => {}} onSaved={() => {}} />);
    await screen.findByText(/A-1/);
    expect(screen.queryByLabelText('Cash from')).toBeNull();
    fireEvent.change(screen.getByLabelText('Paid by'), { target: { value: 'cash' } });
    expect(screen.getByLabelText('Cash from').value).toBe('drawer');
  });
  test('amount and Save stay disabled until the bills have loaded', async () => {
    let resolveLedger;
    mockGet.mockImplementation((url) => (url.includes('/expenses/categories')
      ? Promise.resolve({ data: cats })
      : new Promise((res) => { resolveLedger = res; })));
    render(<RecordPaymentSheet rid="r1" supplierId="s1" supplierName="Anand" onClose={() => {}} onSaved={() => {}} />);
    expect(screen.getByText('Loading bills…')).toBeTruthy();
    expect(screen.getByLabelText('Amount paid').disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Save payment' }).disabled).toBe(true);
    resolveLedger({ data: ledger });
    await screen.findByText(/A-1/);
    expect(screen.getByLabelText('Amount paid').disabled).toBe(false);
    expect(screen.getByRole('button', { name: 'Save payment' }).disabled).toBe(false);
    expect(screen.queryByText('Loading bills…')).toBeNull();
  });

  test('when the bills fail to load the error shows and Save stays disabled', async () => {
    mockGet.mockImplementation((url) => (url.includes('/expenses/categories')
      ? Promise.resolve({ data: cats })
      : Promise.reject({ response: { data: { error: 'Supplier not found' } } })));
    render(<RecordPaymentSheet rid="r1" supplierId="s1" supplierName="Anand" onClose={() => {}} onSaved={() => {}} />);
    expect(await screen.findByText('Supplier not found')).toBeTruthy();
    expect(screen.getByLabelText('Amount paid').disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Save payment' }).disabled).toBe(true);
  });

  test('F4: a payment that waits for owner approval still saves and tells the caller it is pending', async () => {
    mockPost.mockResolvedValue({ data: { balance: 300, pending: true } });
    const onSaved = vi.fn();
    render(<RecordPaymentSheet rid="r1" supplierId="s1" supplierName="Anand" onClose={() => {}} onSaved={onSaved} />);
    await screen.findByText(/A-1/);
    fireEvent.change(screen.getByLabelText('Amount paid'), { target: { value: '2500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ pending: true }));
  });
});
