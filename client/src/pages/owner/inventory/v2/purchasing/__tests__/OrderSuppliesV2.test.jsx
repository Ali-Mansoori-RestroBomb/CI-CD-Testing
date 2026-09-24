import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../../../api/purchasingV2.js', () => ({
  listSuggestions: vi.fn(), listOrders: vi.fn(), createOrder: vi.fn(), getOrder: vi.fn(),
  updateOrder: vi.fn(), cancelOrder: vi.fn(), sendOrder: vi.fn(), markSent: vi.fn(), confirmOrder: vi.fn(), receiveOrder: vi.fn(),
}));
vi.mock('../../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', flags: { inventoryV2: true, purchasingV2: true } }),
}));
vi.mock('../../../../../../api/axiosInstance.js', () => ({ default: { get: vi.fn().mockResolvedValue({ data: [] }) } }));

import * as api from '../../../../../../api/purchasingV2.js';
import OrderSuppliesV2 from '../OrderSuppliesV2.jsx';

const wrap = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  api.listOrders.mockResolvedValue({ data: { orders: [] } });
});

describe('OrderSuppliesV2 — To order', () => {
  it('(a) shows suggested packs, and the no-supplier group cannot be drafted', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [
      { supplierId: 's1', supplierName: 'Anand Dairy', sendable: true, lines: [
        { ingredientId: 'i1', name: 'Rice', unit: 'kg', purchaseUnit: 'bag', packSize: 25, stock: 3, par: 20, qty: 50, packs: 2, unitCost: 40 }] },
      { supplierId: null, supplierName: null, sendable: false, lines: [
        { ingredientId: 'i2', name: 'Onion', unit: 'kg', stock: 0, par: 5, qty: 6, packs: null, unitCost: 0 }] },
    ] } });
    wrap(<OrderSuppliesV2 />);
    expect(await screen.findByText('Anand Dairy')).toBeInTheDocument();
    expect(screen.getByDisplayValue('2')).toBeInTheDocument(); // 2 bags, not 50
    expect(screen.getByText(/Set a supplier on these items to order them/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /make draft/i })).toHaveLength(1);
  });

  it('(b) Make draft sends stock units and the suggested quantity for edit-rate tracking', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [
      { supplierId: 's1', supplierName: 'Anand Dairy', sendable: true, lines: [
        { ingredientId: 'i1', name: 'Rice', unit: 'kg', purchaseUnit: 'bag', packSize: 25, stock: 3, par: 20, qty: 50, packs: 2, unitCost: 40 }] },
    ] } });
    api.createOrder.mockResolvedValue({ data: { _id: 'po1', poNumber: 'PO-0001', status: 'draft', lines: [], receiveSeq: 0 } });
    wrap(<OrderSuppliesV2 />);
    const packs = await screen.findByDisplayValue('2');
    fireEvent.change(packs, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /make draft/i }));
    await waitFor(() => expect(api.createOrder).toHaveBeenCalledWith('r1', {
      supplierId: 's1', source: 'suggested',
      lines: [{ ingredientId: 'i1', orderedQty: 75, unitCost: 40, suggestedQty: 50 }],
    }));
  });
});

describe('PoSheet — send', () => {
  it('(c) an undelivered send never marks sent until the owner says it went', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po1', poNumber: 'PO-0001', status: 'draft', receiveSeq: 0, lines: [{ _id: 'l1', name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 }] }] } });
    api.sendOrder.mockResolvedValue({ data: { delivered: false, text: 'Order PO-0001', waLink: 'https://wa.me/91x?text=y', mailto: null } });
    api.markSent.mockResolvedValue({ data: { _id: 'po1', status: 'sent', sentVia: 'whatsapp' } });
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0001'));
    fireEvent.click(await screen.findByRole('button', { name: /send on whatsapp/i }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://wa.me/91x?text=y', '_blank', 'noopener'));
    expect(api.markSent).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: /yes, it went/i }));
    await waitFor(() => expect(api.markSent).toHaveBeenCalledWith('r1', 'po1', 'whatsapp'));
  });
});
