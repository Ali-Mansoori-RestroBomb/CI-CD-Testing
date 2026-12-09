import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../../../../api/billsV2.js', () => ({
  getBill: vi.fn(), createBill: vi.fn(), updateBill: vi.fn(), postBill: vi.fn(), voidBill: vi.fn(),
  uploadBillFile: vi.fn(), removeBillFile: vi.fn(), MAX_BILL_UPLOAD_BYTES: 1_000_000,
  shrinkBillFile: vi.fn(async (f) => f),
}));
vi.mock('../../../../../../api/suppliersV2.js', () => ({
  listSuppliersV2: vi.fn().mockResolvedValue({ data: { suppliers: [{ _id: 's1', name: 'Anand Dairy' }] } }),
  prefillLine: vi.fn().mockResolvedValue({ data: { purchaseUnit: 'crate', packSize: 12, lastPrice: 600, mrp: 720, gstRatePercent: 5, hsnCode: '0401' } }),
}));
vi.mock('../../purchasing/AddItemPicker.jsx', () => ({
  default: ({ onPick }) => <button type="button" onClick={() => onPick({ ingredientId: 'i1', name: 'Milk', unit: 'litre', unitCost: 50 })}>Add item</button>,
}));

import * as api from '../../../../../../api/billsV2.js';
import BillSheet from '../BillSheet.jsx';

const saved = (over = {}) => ({
  _id: 'b1', status: 'draft', supplierId: 's1', invoiceNumber: 'AD-1', taxMode: 'intra', files: [], checks: [],
  lines: [{ _id: 'l1', ingredientId: 'i1', description: 'Milk', billedQty: 2, billedUnit: 'crate', packSize: 12, stockQty: 24, unitPrice: 600, gstRatePercent: 5, mrp: 720, lineTotal: 1260, match: { status: 'matched' } }],
  totals: { taxable: 1200, cgst: 30, sgst: 30, igst: 0, cess: 0, roundOff: 0, grandTotal: 1260 },
  ...over,
});

beforeEach(() => vi.clearAllMocks());

describe('BillSheet', () => {
  it('(a) new bill: pick supplier, add an item prefilled from memory, see the live total, save', async () => {
    api.createBill.mockResolvedValue({ data: { bill: saved(), warnings: [] } });
    render(<BillSheet rid="r1" billId={null} onClose={() => {}} onChanged={() => {}} />);
    await screen.findByRole('option', { name: 'Anand Dairy' }); // options load async; changing before they exist reads ''
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 's1' } });
    fireEvent.change(screen.getByLabelText('Bill number'), { target: { value: 'AD-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    expect(await screen.findByDisplayValue('600')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Quantity for Milk'), { target: { value: '2' } });
    expect(screen.getAllByText('₹1,260.00').length).toBeGreaterThan(0); // 2 × 600 + 5%, on the line and the total
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.createBill).toHaveBeenCalledWith('r1', expect.objectContaining({
      supplierId: 's1', invoiceNumber: 'AD-1',
      lines: [expect.objectContaining({ ingredientId: 'i1', billedQty: 2, packSize: 12, unitPrice: 600, gstRatePercent: 5, mrp: 720, billedUnit: 'crate' })],
    })));
  });

  it('(b) post asks first, then posts the saved bill and reports it', async () => {
    api.getBill.mockResolvedValue({ data: { bill: saved(), supplierName: 'Anand Dairy', ingredients: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] } });
    api.updateBill.mockResolvedValue({ data: { bill: saved(), warnings: [] } });
    api.postBill.mockResolvedValue({ data: { bill: saved({ status: 'posted' }), warnings: [] } });
    const onChanged = vi.fn();
    render(<BillSheet rid="r1" billId="b1" onClose={() => {}} onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post bill' }));
    // Post saves first, then asks — the summary comes from the saved bill.
    expect(await screen.findByText(/adds 24 litre of Milk to stock/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, post' }));
    await waitFor(() => expect(api.postBill).toHaveBeenCalledWith('r1', 'b1'));
    expect(await screen.findByText('Posted')).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  it('(c) a server refusal shows its message; a duplicate links nowhere it should not', async () => {
    api.getBill.mockResolvedValue({ data: { bill: saved(), supplierName: 'Anand Dairy', ingredients: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] } });
    api.updateBill.mockResolvedValue({ data: { bill: saved(), warnings: ['Bill AD-1 from this supplier is already posted'] } });
    api.postBill.mockRejectedValue({ response: { status: 409, data: { error: 'Bill AD-1 from this supplier is already posted', existingId: 'b0' } } });
    render(<BillSheet rid="r1" billId="b1" onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post bill' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, post' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Bill AD-1 from this supplier is already posted');
    expect(screen.getByRole('link', { name: 'Open the posted bill' })).toHaveAttribute('href', '/inventory/bills?bill=b0');
  });

  it('(c2) an error without existingId shows no posted-bill link', async () => {
    api.getBill.mockResolvedValue({ data: { bill: saved(), supplierName: 'Anand Dairy', ingredients: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] } });
    api.updateBill.mockResolvedValue({ data: { bill: saved(), warnings: [] } });
    api.postBill.mockRejectedValue({ response: { status: 409, data: { error: 'This bill changed — reopen it' } } });
    render(<BillSheet rid="r1" billId="b1" onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post bill' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, post' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This bill changed — reopen it');
    expect(screen.queryByRole('link', { name: 'Open the posted bill' })).toBeNull();
  });

  it('(d2) a PO bill that moved no stock voids without promising to remove stock', async () => {
    api.getBill.mockResolvedValue({ data: { bill: saved({ status: 'posted', stockPosted: false, source: 'po_receive' }), supplierName: 'Anand Dairy', ingredients: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] } });
    render(<BillSheet rid="r1" billId="b1" onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Void bill' }));
    expect(screen.getByRole('button', { name: 'Void bill' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Void and remove stock' })).toBeNull();
  });

  it('(d) posted bill is read-only and can be voided with a reason', async () => {
    api.getBill.mockResolvedValue({ data: { bill: saved({ status: 'posted' }), supplierName: 'Anand Dairy', ingredients: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] } });
    api.voidBill.mockResolvedValue({ data: { bill: saved({ status: 'voided', voidReason: 'Wrong outlet' }) } });
    render(<BillSheet rid="r1" billId="b1" onClose={() => {}} onChanged={() => {}} />);
    expect(await screen.findByText('Posted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Void bill' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Wrong outlet' } });
    fireEvent.click(screen.getByRole('button', { name: 'Void and remove stock' }));
    await waitFor(() => expect(api.voidBill).toHaveBeenCalledWith('r1', 'b1', 'Wrong outlet'));
    expect(await screen.findByText('Voided')).toBeInTheDocument();
  });

  it('(f) an existing bill shows Loading until it arrives — no editable form that could create a second bill', async () => {
    let release;
    api.getBill.mockReturnValue(new Promise((r) => { release = r; }));
    render(<BillSheet rid="r1" billId="b1" onClose={() => {}} onChanged={() => {}} />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    release({ data: { bill: saved(), supplierName: 'Anand Dairy', ingredients: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] } });
    expect(await screen.findByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  it('(e) attaching a file to a new bill saves the draft first; an over-size file is refused locally', async () => {
    api.createBill.mockResolvedValue({ data: { bill: saved({ lines: [] }), warnings: [] } });
    api.uploadBillFile.mockResolvedValue({ data: { bill: saved({ lines: [], files: [{ url: 'https://cdn/x.jpg', name: 'x.jpg', contentType: 'image/jpeg' }] }), duplicateOf: { id: 'b9', invoiceNumber: 'Z-1', status: 'posted' } } });
    render(<BillSheet rid="r1" billId={null} onClose={() => {}} onChanged={() => {}} />);
    const input = await screen.findByLabelText('Bill photo: choose file');
    fireEvent.change(input, { target: { files: [new File(['x'], 'x.jpg', { type: 'image/jpeg' })] } });
    await waitFor(() => expect(api.createBill).toHaveBeenCalled());
    await waitFor(() => expect(api.uploadBillFile).toHaveBeenCalledWith('r1', 'b1', expect.any(File)));
    expect(await screen.findByText(/already on bill Z-1/)).toBeInTheDocument();
    const big = new File([new Uint8Array(1_000_001)], 'big.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [big] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('This PDF is over 1 MB — photograph the pages instead');
    expect(api.uploadBillFile).toHaveBeenCalledTimes(1);
    // A photo still over the limit after every shrink step gets photo advice.
    api.shrinkBillFile.mockResolvedValueOnce(new File([new Uint8Array(1_000_001)], 'big.jpg', { type: 'image/jpeg' }));
    fireEvent.change(input, { target: { files: [new File(['y'], 'big.jpg', { type: 'image/jpeg' })] } });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('This photo is too large — retake it closer to the bill'));
    expect(api.uploadBillFile).toHaveBeenCalledTimes(1);
  });
});
