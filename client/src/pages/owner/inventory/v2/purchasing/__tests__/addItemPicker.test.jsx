import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPatch = vi.fn();
vi.mock('../../../../../../api/axiosInstance.js', () => ({
  default: { get: (...a) => mockGet(...a), post: vi.fn(), patch: (...a) => mockPatch(...a), delete: vi.fn() },
}));

import AddItemPicker from '../AddItemPicker.jsx';
import PoSheet from '../PoSheet.jsx';

const STOCK = { rows: [
  { _id: 'i1', name: 'Onion', unit: 'kg', kind: 'bought', cost: 30, packSize: 10, purchaseUnit: 'bag' },
  { _id: 'i2', name: 'Tomato', unit: 'kg', kind: 'bought', cost: 40 },
  { _id: 'i3', name: 'Gravy', unit: 'kg', kind: 'made', cost: 90 },
  { _id: 'i4', name: 'Paneer', unit: 'kg', kind: 'bought', cost: 300, packSize: 2, purchaseUnit: 'block' },
] };
const ITEMS = { items: [
  { ingredientId: 'i4', ingredientName: 'Paneer', ingredientUnit: 'kg', lastPricePerStockUnit: 280, packSize: 5, purchaseUnit: 'tin' },
] };

function routeGet(url) {
  if (url.endsWith('/stock')) return Promise.resolve({ data: STOCK });
  if (url.includes('/suppliers/s1/items')) return Promise.resolve({ data: ITEMS });
  return Promise.reject(new Error(`unexpected ${url}`));
}

describe('AddItemPicker', () => {
  beforeEach(() => { mockGet.mockReset(); mockGet.mockImplementation(routeGet); });

  test('always shows a search box, lists the supplier\'s items first, hides mixes and items already on the order', async () => {
    render(<AddItemPicker rid="r1" supplierId="s1" excludeIds={['i2']} onPick={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /add item/i }));
    expect(screen.getByPlaceholderText(/search/i)).toBeTruthy();
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options[0]).toMatch(/Paneer/);
    expect(options.join('|')).toMatch(/Onion/);
    expect(options.join('|')).not.toMatch(/Tomato/);
    expect(options.join('|')).not.toMatch(/Gravy/);
  });

  test('typing filters the list', async () => {
    render(<AddItemPicker rid="r1" supplierId="s1" excludeIds={[]} onPick={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /add item/i }));
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'oni' } });
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toHaveLength(1);
    expect(options[0]).toMatch(/Onion/);
  });

  // The pack is the ingredient's own (what the server's buildLines snapshots on
  // save), never the SupplierItem's — else the line's pack count changes after
  // save. The supplier's last price still wins as the unit cost.
  test('picking reports the supplier\'s last price (else the ingredient cost) and the ingredient\'s own pack', async () => {
    const onPick = vi.fn();
    render(<AddItemPicker rid="r1" supplierId="s1" excludeIds={[]} onPick={onPick} />);
    fireEvent.click(await screen.findByRole('button', { name: /add item/i }));
    fireEvent.click(screen.getByRole('option', { name: /Paneer/ }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ ingredientId: 'i4', unitCost: 280, packSize: 2, purchaseUnit: 'block' })));
    fireEvent.click(await screen.findByRole('button', { name: /add item/i }));
    fireEvent.click(screen.getByRole('option', { name: /Onion/ }));
    await waitFor(() => expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ ingredientId: 'i1', unitCost: 30, packSize: 10, purchaseUnit: 'bag' })));
  });

  test('works with no supplier (all bought items)', async () => {
    render(<AddItemPicker rid="r1" supplierId={null} excludeIds={[]} onPick={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /add item/i }));
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });
});

describe('PoSheet — Add item on a draft', () => {
  beforeEach(() => { mockGet.mockReset(); mockPatch.mockReset(); mockGet.mockImplementation(routeGet); });

  test('shows + Add item and saves existing lines plus the new one (orderedQty = packSize)', async () => {
    mockPatch.mockResolvedValue({ data: { _id: 'po1', poNumber: 'PO-1', status: 'draft', supplierId: 's1', lines: [] } });
    const po = { _id: 'po1', poNumber: 'PO-1', status: 'draft', supplierId: 's1', lines: [
      { ingredientId: 'i4', name: 'Paneer', unit: 'kg', packSize: null, purchaseUnit: null, orderedQty: 2, unitCost: 280, suggestedQty: null },
    ] };
    render(<PoSheet po={po} rid="r1" onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /add item/i }));
    fireEvent.click(await screen.findByRole('option', { name: /Onion/ }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled(), { timeout: 3000 });
    const [url, body] = mockPatch.mock.calls[0];
    expect(url).toMatch(/orders\/po1$/);
    expect(body.lines).toEqual([
      { ingredientId: 'i4', orderedQty: 2, unitCost: 280, suggestedQty: null },
      { ingredientId: 'i1', orderedQty: 10, unitCost: 30, suggestedQty: null },
    ]);
  });

  test('an item added while a save is in flight is kept and sent by the next save', async () => {
    let resolveA;
    mockPatch.mockImplementationOnce(() => new Promise((res) => { resolveA = res; }));
    mockPatch.mockResolvedValue({ data: { _id: 'po1', poNumber: 'PO-1', status: 'draft', supplierId: 's1', lines: [] } });
    const paneer = { ingredientId: 'i4', name: 'Paneer', unit: 'kg', packSize: null, purchaseUnit: null, orderedQty: 2, unitCost: 280, suggestedQty: null };
    const po = { _id: 'po1', poNumber: 'PO-1', status: 'draft', supplierId: 's1', lines: [paneer] };
    render(<PoSheet po={po} rid="r1" onClose={() => {}} onChanged={() => {}} />);
    fireEvent.change(await screen.findByLabelText(/Quantity for Paneer/), { target: { value: '3' } });
    await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1), { timeout: 3000 }); // save A is out
    fireEvent.click(await screen.findByRole('button', { name: /add item/i }));
    fireEvent.click(await screen.findByRole('option', { name: /Onion/ }));
    // A answers with the server copy that predates the add.
    resolveA({ data: { _id: 'po1', poNumber: 'PO-1', status: 'draft', supplierId: 's1', lines: [{ ...paneer, orderedQty: 3 }] } });
    expect(await screen.findByText('Onion')).toBeTruthy();
    await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(mockPatch.mock.calls[1][1].lines.map((l) => l.ingredientId)).toEqual(['i4', 'i1']);
  });
});
