import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../../../api/supplierCredit.js', () => ({
  getSupplierStatement: vi.fn(),
  previewSupplierPayment: vi.fn(),
  createSupplierPayment: vi.fn(),
  voidSupplierPayment: vi.fn(),
  applySupplierAdvance: vi.fn(async () => ({})),
}));
vi.mock('../../../../../api/expenses.js', () => ({ uploadReceipt: vi.fn() }));
vi.mock('../../purchases/purchaseExport.js', () => ({ downloadStatementPdf: vi.fn(), downloadStatementXlsx: vi.fn() }));

import { getSupplierStatement, applySupplierAdvance } from '../../../../../api/supplierCredit.js';
import SupplierAccount from '../SupplierAccount.jsx';

const SUP = { supplierId: 's1', name: 'Vasundhra', due: 120, advance: 0 };
const row = (kind, id, amount, balance, extra = {}) => ({ kind, id, at: '2026-09-01T06:00:00Z', amount, balance, ...extra });

describe('SupplierAccount', () => {
  beforeEach(() => { getSupplierStatement.mockReset(); applySupplierAdvance.mockClear(); });

  it('offers "Use advance" when there is advance and open dues, and applies each payment', async () => {
    const user = userEvent.setup();
    getSupplierStatement
      .mockResolvedValueOnce({ opening: 0, closing: 70, advance: 30, advancePayments: [{ id: 'p1', unallocated: 20 }, { id: 'p2', unallocated: 10 }],
        rows: [row('bill', 'b1', 100, 100, { status: 'unpaid' })] })
      .mockResolvedValue({ opening: 0, closing: 70, advance: 0, advancePayments: [], rows: [] });
    render(<SupplierAccount restaurantId="r1" supplier={SUP} canVoid onBack={() => {}} />);
    await user.click(await screen.findByRole('button', { name: 'Use advance ₹30' }));
    await waitFor(() => expect(applySupplierAdvance).toHaveBeenCalledTimes(2));
    expect(applySupplierAdvance).toHaveBeenNthCalledWith(1, 'r1', 'p1');
    expect(applySupplierAdvance).toHaveBeenNthCalledWith(2, 'r1', 'p2');
    await waitFor(() => expect(screen.queryByRole('button', { name: /Use advance/ })).toBeNull());
  });

  it('no "Use advance" when the advance has no open bill to go to', async () => {
    getSupplierStatement.mockResolvedValue({ opening: 0, closing: -30, advance: 30, advancePayments: [{ id: 'p1', unallocated: 30 }], rows: [] });
    render(<SupplierAccount restaurantId="r1" supplier={SUP} canVoid onBack={() => {}} />);
    await waitFor(() => expect(getSupplierStatement).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('button', { name: /Use advance/ })).toBeNull();
  });
});
