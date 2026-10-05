import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

vi.mock('../../../../../../api/billsV2.js', () => ({
  getBill: vi.fn(), createBill: vi.fn(), updateBill: vi.fn(), postBill: vi.fn(), voidBill: vi.fn(), extractBill: vi.fn(),
  uploadBillFile: vi.fn(), removeBillFile: vi.fn(), MAX_BILL_UPLOAD_BYTES: 1_000_000, shrinkBillFile: vi.fn(async (f) => f),
}));
vi.mock('../../../../../../api/suppliersV2.js', () => ({
  listSuppliersV2: vi.fn().mockResolvedValue({ data: { suppliers: [{ _id: 's1', name: 'Hyperpure' }] } }),
  prefillLine: vi.fn().mockResolvedValue({ data: {} }),
  createSupplierV2: vi.fn(),
}));
vi.mock('../../../../../../api/stockV2.js', () => ({ createIngredient: vi.fn() }));
import * as suppliersApi from '../../../../../../api/suppliersV2.js';
vi.mock('../../purchasing/AddItemPicker.jsx', () => ({
  default: ({ onPick }) => <button type="button" onClick={() => onPick({ ingredientId: 'i9', name: 'Cheese', unit: 'kg' })}>Pick from list</button>,
}));

import * as api from '../../../../../../api/billsV2.js';
import * as stock from '../../../../../../api/stockV2.js';
import BillSheet from '../BillSheet.jsx';

const base = { _id: 'b1', source: 'upload', supplierId: 's1', taxMode: 'intra', checks: [], totals: { grandTotal: 0 }, extraction: { attempts: 1, warnings: [] },
  files: [{ url: 'https://cdn/x.jpg', name: 'x.jpg', contentType: 'image/jpeg' }] };
const line = (o) => ({ _id: o.description, billedQty: 1, unitPrice: 10, gstRatePercent: 0, packSize: 1, ...o });
const sheet = (props = {}) => render(<BillSheet rid="r1" billId="b1" extractionEnabled onClose={() => {}} onChanged={() => {}} {...props} />);

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.useRealTimers(); });

describe('bill review', () => {
  it('(a) an uploaded draft with a photo offers Read bill, then polls until it is ready', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.getBill
      .mockResolvedValueOnce({ data: { bill: { ...base, status: 'draft', lines: [] }, ingredients: [] } })
      .mockResolvedValueOnce({ data: { bill: { ...base, status: 'extracting', lines: [] }, ingredients: [] } })
      .mockResolvedValue({ data: { bill: { ...base, status: 'review', invoiceNumber: 'HP-1', lines: [line({ description: 'Onion 5 kg', ingredientId: 'i1', match: { status: 'matched', by: 'name' } })] }, ingredients: [{ _id: 'i1', name: 'Onion', unit: 'kg' }] } });
    api.extractBill.mockResolvedValue({ data: { id: 'b1' } });
    sheet();
    fireEvent.click(await screen.findByRole('button', { name: 'Read bill' }));
    await waitFor(() => expect(api.extractBill).toHaveBeenCalledWith('r1', 'b1'));
    expect(await screen.findByText(/Reading the bill/)).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(3100); });
    expect(await screen.findByText('Onion')).toBeInTheDocument();
    expect(screen.getByText('Matched')).toBeInTheDocument();
  });

  it('(b) suggested and unmatched lines block posting until resolved; confirming and ignoring work', async () => {
    api.getBill.mockResolvedValue({ data: { bill: { ...base, status: 'review', extraction: { attempts: 1, warnings: ['Line 2: check how much stock one sack is'] }, lines: [
      line({ description: 'Amul Gold Milk', ingredientId: 'i1', match: { status: 'suggested', confidence: 0.9, by: 'name' } }),
      line({ description: 'Delivery fee', match: { status: 'unmatched' } }),
      line({ description: 'Cheddar block', match: { status: 'unmatched' } }),
    ] }, ingredients: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] } });
    sheet();
    expect(await screen.findByText('Line 2: check how much stock one sack is')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post bill' })).toBeDisabled();
    expect(screen.getByText('3 lines need an item')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, it is Milk' }));
    // Line 1 is matched now and has its own Not stock button, so Delivery fee's is [1].
    fireEvent.click(screen.getAllByRole('button', { name: 'Not stock' })[1]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Pick item' })[0]);
    // BillLines' own bottom picker uses the same mock, so MatchChip's (first in the DOM) is [0].
    fireEvent.click(screen.getAllByRole('button', { name: 'Pick from list' })[0]);
    expect(screen.getByRole('button', { name: 'Post bill' })).not.toBeDisabled();
    api.updateBill.mockResolvedValue({ data: { bill: { ...base, status: 'review', lines: [] }, warnings: [] } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.updateBill).toHaveBeenCalled());
    const sent = api.updateBill.mock.calls[0][2].lines;
    expect(sent.map((l) => [l.ingredientId, l.match.status, l.match.by])).toEqual([
      ['i1', 'matched', 'user'], [null, 'ignored', 'user'], ['i9', 'matched', 'user'],
    ]);
  });

  it('(h) a wrong auto-match can be changed or marked not stock', async () => {
    api.getBill.mockResolvedValue({ data: { bill: { ...base, status: 'review', lines: [
      line({ description: 'Paneer 1kg', ingredientId: 'i1', packSize: 1, match: { status: 'matched', confidence: 1, by: 'alias' } }),
      line({ description: 'Carry bag', ingredientId: 'i2', match: { status: 'matched', confidence: 1, by: 'name' } }),
    ] }, ingredients: [{ _id: 'i1', name: 'Milk', unit: 'litre' }, { _id: 'i2', name: 'Bags', unit: 'pc' }] } });
    api.updateBill.mockResolvedValue({ data: { bill: { ...base, status: 'review', lines: [] }, warnings: [] } });
    sheet();
    fireEvent.click((await screen.findAllByRole('button', { name: 'Change' }))[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Pick from list' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Not stock' })[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.updateBill).toHaveBeenCalled());
    const sent = api.updateBill.mock.calls[0][2].lines;
    expect([sent[0].ingredientId, sent[0].packSize, sent[0].match.status, sent[0].match.by]).toEqual(['i9', null, 'matched', 'user']);
    expect(sent[1].match.status).toBe('ignored');
  });

  it('(i) repeated reader warnings each render, without duplicate-key errors', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      api.getBill.mockResolvedValue({ data: { bill: { ...base, status: 'review', extraction: { attempts: 1, warnings: ['Check the total', 'Check the total'] }, lines: [] }, ingredients: [] } });
      sheet();
      await waitFor(() => expect(screen.getAllByText('Check the total')).toHaveLength(2));
      expect(spy.mock.calls.some((c) => String(c[0]).includes('same key'))).toBe(false);
    } finally { spy.mockRestore(); }
  });

  it('(c) a new ingredient can be created from an unmatched line', async () => {
    api.getBill.mockResolvedValue({ data: { bill: { ...base, status: 'review', lines: [line({ description: 'Mozzarella 1kg', match: { status: 'unmatched' } })] }, ingredients: [] } });
    stock.createIngredient.mockResolvedValue({ data: { _id: 'i7', name: 'Mozzarella', unit: 'kg' } });
    sheet();
    fireEvent.click(await screen.findByRole('button', { name: 'New item' }));
    expect(screen.getByLabelText('New item name')).toHaveValue('Mozzarella');
    fireEvent.change(screen.getByLabelText('New item unit'), { target: { value: 'kg' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create and use' }));
    await waitFor(() => expect(stock.createIngredient).toHaveBeenCalledWith('r1', { name: 'Mozzarella', unit: 'kg', gstRatePercent: 0 }));
    expect(await screen.findByText('Matched')).toBeInTheDocument();
  });

  it('(e) a supplier the reader found but you do not have can be added in one tap', async () => {
    api.getBill.mockResolvedValue({ data: { bill: { ...base, supplierId: null, supplierNameRaw: 'Fresh Farms', supplierGstinRaw: '27AAACF1234A1Z5', status: 'review', lines: [] }, ingredients: [] } });
    suppliersApi.createSupplierV2.mockResolvedValue({ data: { _id: 's7', name: 'Fresh Farms' } });
    sheet();
    fireEvent.click(await screen.findByRole('button', { name: 'Add Fresh Farms as a supplier' }));
    await waitFor(() => expect(suppliersApi.createSupplierV2).toHaveBeenCalledWith('r1', { name: 'Fresh Farms', gstin: '27AAACF1234A1Z5' }));
    await waitFor(() => expect(screen.getByLabelText('Supplier')).toHaveValue('s7'));
  });

  it('(d) a failed read shows why, and offers Try again and Enter by hand', async () => {
    api.getBill.mockResolvedValue({ data: { bill: { ...base, status: 'failed', lines: [], extraction: { attempts: 1, error: 'The photo is too blurry to read — retake it in good light.' } }, ingredients: [] } });
    api.updateBill.mockResolvedValue({ data: { bill: { ...base, status: 'review', lines: [] }, warnings: [] } });
    sheet();
    expect(await screen.findByText('The photo is too blurry to read — retake it in good light.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enter by hand' }));
    await waitFor(() => expect(api.updateBill).toHaveBeenCalledWith('r1', 'b1', expect.any(Object)));
  });

  it('(f) a new item keeps the HSN and GST rate printed on the bill', async () => {
    api.getBill.mockResolvedValue({ data: { bill: { ...base, status: 'review', lines: [line({ description: 'Cheese 1kg', hsnCode: '0406', gstRatePercent: 5, match: { status: 'unmatched' } })] }, ingredients: [] } });
    stock.createIngredient.mockResolvedValue({ data: { _id: 'i8', name: 'Cheese', unit: 'kg' } });
    sheet();
    fireEvent.click(await screen.findByRole('button', { name: 'New item' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create and use' }));
    await waitFor(() => expect(stock.createIngredient).toHaveBeenCalledWith('r1', { name: 'Cheese', unit: 'kg', hsnCode: '0406', gstRatePercent: 5 }));
  });

  it('(g) polling stops after 100 polls and says it is still reading', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.getBill.mockResolvedValue({ data: { bill: { ...base, status: 'extracting', lines: [] }, ingredients: [] } });
    sheet();
    await screen.findByText(/Reading the bill/);
    for (let i = 0; i < 101; i += 1) { await act(async () => { vi.advanceTimersByTime(3100); }); }
    expect(await screen.findByText('Still reading — check back in a minute.')).toBeInTheDocument();
    const calls = api.getBill.mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(6200); });
    expect(api.getBill.mock.calls.length).toBe(calls);
  });
});
