import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../../../api/purchasingV2.js', () => ({
  listSuggestions: vi.fn(), listOrders: vi.fn(), createOrder: vi.fn(), getOrder: vi.fn(),
  updateOrder: vi.fn(), cancelOrder: vi.fn(), closeOrder: vi.fn(), sendOrder: vi.fn(), markSent: vi.fn(), confirmOrder: vi.fn(), receiveOrder: vi.fn(),
  getOrderTimeline: vi.fn().mockResolvedValue({ data: { events: [], invoiceStatus: 'none', bills: [] } }),
}));
// A plain function, not a fixed return value, so test (h) can override what the
// hook reports (the flag off) without a second vi.mock for the same module.
const mockUseRestaurant = vi.fn();
vi.mock('../../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockUseRestaurant(),
}));
vi.mock('../../../../../../api/axiosInstance.js', () => ({ default: { get: vi.fn().mockResolvedValue({ data: [] }), post: vi.fn(), patch: vi.fn() } }));

import * as api from '../../../../../../api/purchasingV2.js';
import axiosInstance from '../../../../../../api/axiosInstance.js';
import OrderSuppliesV2 from '../OrderSuppliesV2.jsx';
import PurchasingGate from '../PurchasingGate.jsx';

const wrap = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  axiosInstance.get.mockReset();
  axiosInstance.get.mockResolvedValue({ data: [] });
  mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: { inventoryV2: true, purchasingV2: true } });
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

  it('the no-supplier group shows the suggested quantity, not an editable field', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [
      { supplierId: null, supplierName: null, sendable: false, lines: [
        { ingredientId: 'i2', name: 'Onion', unit: 'kg', stock: 0, par: 5, qty: 6, packs: null, unitCost: 0 }] },
    ] } });
    wrap(<OrderSuppliesV2 />);
    expect(await screen.findByText('Onion')).toBeInTheDocument();
    expect(screen.getByText('6 kg')).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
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

  it('(d) autosave re-keys by ingredientId, surviving a fresh _id from the server', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po1', poNumber: 'PO-0001', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'l1', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 },
      ] } ] } });
    api.updateOrder.mockResolvedValueOnce({ data: {
      _id: 'po1', poNumber: 'PO-0001', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'lNEW1', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 12, unitCost: 60 },
      ],
    } });

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0001'));
    const qtyInput = await screen.findByDisplayValue('10');
    fireEvent.change(qtyInput, { target: { value: '12' } });

    // Real time: the debounce is 600ms, so give waitFor comfortable headroom
    // past it rather than faking timers (which deadlocks React's own scheduler).
    await waitFor(() => expect(api.updateOrder).toHaveBeenCalledWith('r1', 'po1', {
      lines: [{ ingredientId: 'i1', orderedQty: 12, unitCost: 60, suggestedQty: null }],
    }), { timeout: 2000 });
    // The server minted a brand new line _id ('lNEW1') — the field must still
    // show what was just saved, not go blank.
    expect(await screen.findByDisplayValue('12')).toBeInTheDocument();

    api.updateOrder.mockResolvedValueOnce({ data: {
      _id: 'po1', poNumber: 'PO-0001', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'lNEW2', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 15, unitCost: 60 },
      ],
    } });
    fireEvent.change(screen.getByDisplayValue('12'), { target: { value: '15' } });

    await waitFor(() => expect(api.updateOrder).toHaveBeenLastCalledWith('r1', 'po1', {
      lines: [{ ingredientId: 'i1', orderedQty: 15, unitCost: 60, suggestedQty: null }],
    }), { timeout: 2000 });
    expect(await screen.findByDisplayValue('15')).toBeInTheDocument();
  }, 10000);

  it('(e) Copy order always copies, even when the supplier has a phone and a waLink comes back', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po2', poNumber: 'PO-0002', status: 'draft', receiveSeq: 0, supplierId: 's9', lines: [
        { _id: 'l1', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 },
      ] } ] } });
    axiosInstance.get.mockResolvedValueOnce({ data: [{ _id: 's9', name: 'Acme', phone: '9999999999', email: null, leadTimeDays: 2 }] });
    api.sendOrder.mockResolvedValue({ data: { delivered: false, text: 'Order PO-0002', waLink: 'https://wa.me/91y?text=z', mailto: null } });
    api.markSent.mockResolvedValue({ data: { _id: 'po2', status: 'sent', sentVia: 'manual' } });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0002'));
    fireEvent.click(await screen.findByRole('button', { name: /^copy order$/i }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Order PO-0002'));
    expect(open).not.toHaveBeenCalled();
    expect(await screen.findByText('Did it go?')).toBeInTheDocument();
    expect(api.markSent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /yes, it went/i }));
    await waitFor(() => expect(api.markSent).toHaveBeenCalledWith('r1', 'po2', 'manual'));
  });

  it('(f) Send flushes a pending edit before the vendor message goes out', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po3', poNumber: 'PO-0003', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'l1', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 },
      ] } ] } });
    const callOrder = [];
    api.updateOrder.mockImplementation(async () => {
      callOrder.push('updateOrder');
      return { data: { _id: 'po3', poNumber: 'PO-0003', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'lX', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 14, unitCost: 60 },
      ] } };
    });
    api.sendOrder.mockImplementation(async () => {
      callOrder.push('sendOrder');
      return { data: { delivered: false, text: 'Order PO-0003', waLink: null, mailto: null } };
    });

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0003'));
    const qtyInput = await screen.findByDisplayValue('10');
    fireEvent.change(qtyInput, { target: { value: '14' } });
    fireEvent.click(await screen.findByRole('button', { name: /^copy order$/i }));

    await waitFor(() => expect(api.sendOrder).toHaveBeenCalled());
    expect(callOrder).toEqual(['updateOrder', 'sendOrder']);
    expect(api.updateOrder).toHaveBeenCalledWith('r1', 'po3', {
      lines: [{ ingredientId: 'i1', orderedQty: 14, unitCost: 60, suggestedQty: null }],
    });
  });

  it('(i) a failed template send (502) still offers the copy/share fallback, with the error shown', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po5', poNumber: 'PO-0005', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'l1', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 },
      ] } ] } });
    const sendErr = Object.assign(new Error('WhatsApp rejected the template'), {
      response: { status: 502, data: {
        error: 'WhatsApp did not accept the message. The order is still a draft. Send it from your phone instead.',
        text: 'Order PO-0005', waLink: 'https://wa.me/91z?text=q', mailto: null,
      } },
    });
    api.sendOrder.mockRejectedValue(sendErr);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0005'));
    fireEvent.click(await screen.findByRole('button', { name: /send on whatsapp/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/whatsapp did not accept the message/i);
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://wa.me/91z?text=q', '_blank', 'noopener'));
    expect(await screen.findByText('Did it go?')).toBeInTheDocument();
  });

  it('a line whose packs are not a whole number renders and saves in stock units, never blank or 0', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po6', poNumber: 'PO-0006', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'l1', ingredientId: 'i1', name: 'Flour', unit: 'kg', purchaseUnit: 'bag', packSize: 25, orderedQty: 77, unitCost: 40 },
      ] } ] } });
    api.updateOrder.mockResolvedValue({ data: { _id: 'po6', poNumber: 'PO-0006', status: 'draft', receiveSeq: 0, lines: [
      { _id: 'l2', ingredientId: 'i1', name: 'Flour', unit: 'kg', purchaseUnit: 'bag', packSize: 25, orderedQty: 80, unitCost: 40 },
    ] } });

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0006'));
    const qtyInput = await screen.findByDisplayValue('77'); // raw stock qty — 77/25 is not a whole number of bags
    expect(screen.getByText('kg')).toBeInTheDocument(); // stock-unit label, not "bag"

    fireEvent.change(qtyInput, { target: { value: '80' } });
    fireEvent.click(await screen.findByRole('button', { name: /^copy order$/i }));

    await waitFor(() => expect(api.updateOrder).toHaveBeenCalledWith('r1', 'po6', {
      lines: [{ ingredientId: 'i1', orderedQty: 80, unitCost: 40, suggestedQty: null }],
    }));
  });
});

describe('PoSheet — share link (I7)', () => {
  it('after a WhatsApp send, "Did it go?" carries a real Open WhatsApp link to tap', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'poW', poNumber: 'PO-WA', status: 'draft', receiveSeq: 0, lines: [] } ] } });
    api.sendOrder.mockResolvedValue({ data: { delivered: false, text: 'Order PO-WA', waLink: 'https://wa.me/91x?text=y', mailto: null } });
    vi.spyOn(window, 'open').mockImplementation(() => null); // blocked, as iOS Safari does after an await
    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-WA'));
    fireEvent.click(await screen.findByRole('button', { name: /send on whatsapp/i }));
    const link = await screen.findByRole('link', { name: /open whatsapp/i });
    expect(link).toHaveAttribute('href', 'https://wa.me/91x?text=y');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('after an email send, it carries an Open email link with the mailto', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'poM', poNumber: 'PO-EM', status: 'draft', receiveSeq: 0, supplierId: 's1', lines: [] } ] } });
    // Route by URL: the draft sheet's Add-item picker also GETs (stock), so "first call wins" no longer holds.
    axiosInstance.get.mockImplementation((url) => Promise.resolve({
      data: url.endsWith('/inventory/suppliers') ? [{ _id: 's1', name: 'Acme', phone: null, email: 'a@b.c' }] : [],
    }));
    api.sendOrder.mockResolvedValue({ data: { delivered: false, text: 'Order PO-EM', waLink: null, mailto: 'mailto:a@b.c?subject=x' } });
    vi.spyOn(window, 'open').mockImplementation(() => null);
    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-EM'));
    fireEvent.click(await screen.findByRole('button', { name: /send by email/i }));
    const link = await screen.findByRole('link', { name: /open email/i });
    expect(link).toHaveAttribute('href', 'mailto:a@b.c?subject=x');
    expect(screen.queryByRole('link', { name: /open whatsapp/i })).not.toBeInTheDocument();
  });

  it('Copy order offers no link', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'poC', poNumber: 'PO-CP', status: 'draft', receiveSeq: 0, lines: [] } ] } });
    api.sendOrder.mockResolvedValue({ data: { delivered: false, text: 'Order PO-CP', waLink: 'https://wa.me/91x?text=y', mailto: null } });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-CP'));
    fireEvent.click(await screen.findByRole('button', { name: /^copy order$/i }));
    expect(await screen.findByText('Did it go?')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('PoSheet — slow saves (I2)', () => {
  const draft = { _id: 'poS', poNumber: 'PO-SLOW', status: 'draft', receiveSeq: 0, lines: [
    { _id: 'l1', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 },
  ] };
  const saved = (qty, seq) => ({ data: { ...draft, receiveSeq: seq, lines: [{ ...draft.lines[0], _id: `l-${qty}`, orderedQty: qty }] } });

  it('an edit typed while a save is in flight survives that save, and Send carries it', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [draft] } });
    const pending = [];
    api.updateOrder.mockImplementation((rid, id, body) => new Promise((resolve) => {
      pending.push(() => resolve(saved(body.lines[0].orderedQty, pending.length)));
    }));
    api.sendOrder.mockResolvedValue({ data: { delivered: false, text: 'Order PO-SLOW', waLink: null, mailto: null } });

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-SLOW'));
    fireEvent.change(await screen.findByDisplayValue('10'), { target: { value: '12' } });
    await waitFor(() => expect(api.updateOrder).toHaveBeenCalledTimes(1), { timeout: 2000 }); // save A in flight
    fireEvent.change(screen.getByDisplayValue('12'), { target: { value: '15' } }); // typed during A
    pending[0](); // A returns with 12
    await waitFor(() => expect(screen.getByRole('spinbutton')).toHaveValue(15));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole('spinbutton')).toHaveValue(15); // A's response did not overwrite the keystrokes

    fireEvent.click(screen.getByRole('button', { name: /^copy order$/i }));
    await waitFor(() => expect(api.updateOrder).toHaveBeenCalledTimes(2));
    expect(api.updateOrder.mock.calls[1][2].lines[0].orderedQty).toBe(15);
    expect(api.sendOrder).not.toHaveBeenCalled(); // Send waits for the flush
    pending[1]();
    await waitFor(() => expect(api.sendOrder).toHaveBeenCalled());
    expect(screen.getByRole('spinbutton')).toHaveValue(15);
  }, 10000);

  it('two saves never run at once: the second waits for the first to return', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [draft] } });
    let running = 0;
    let maxRunning = 0;
    const pending = [];
    api.updateOrder.mockImplementation((rid, id, body) => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      return new Promise((resolve) => {
        pending.push(() => { running -= 1; resolve(saved(body.lines[0].orderedQty, pending.length)); });
      });
    });

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-SLOW'));
    fireEvent.change(await screen.findByDisplayValue('10'), { target: { value: '12' } });
    await waitFor(() => expect(api.updateOrder).toHaveBeenCalledTimes(1), { timeout: 2000 });
    fireEvent.change(screen.getByDisplayValue('12'), { target: { value: '15' } });
    await new Promise((r) => setTimeout(r, 900)); // B's debounce has fired while A is still out
    expect(api.updateOrder).toHaveBeenCalledTimes(1);
    pending[0]();
    await waitFor(() => expect(api.updateOrder).toHaveBeenCalledTimes(2));
    expect(api.updateOrder.mock.calls[1][2].lines[0].orderedQty).toBe(15);
    pending[1]();
    await waitFor(() => expect(screen.getByRole('spinbutton')).toHaveValue(15));
    expect(maxRunning).toBe(1);
  }, 10000);
});

describe('PoSheet — receiveSeq', () => {
  it('I1: the receiveSeq a draft save returns is the one the next receive quotes', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po8', poNumber: 'PO-0008', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'l1', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 10, receivedQty: 0, unitCost: 60 },
      ] } ] } });
    api.updateOrder.mockResolvedValue({ data: { _id: 'po8', poNumber: 'PO-0008', status: 'draft', receiveSeq: 1, lines: [
      { _id: 'l2', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 14, receivedQty: 0, unitCost: 60 },
    ] } });
    // A delivered template send that (defensively) carries no PO back.
    api.sendOrder.mockResolvedValue({ data: { delivered: true, text: 'Order PO-0008', waLink: null, mailto: null } });
    api.receiveOrder.mockResolvedValue({ data: { _id: 'po8', poNumber: 'PO-0008', status: 'received', receiveSeq: 2, lines: [] } });

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0008'));
    fireEvent.change(await screen.findByDisplayValue('10'), { target: { value: '14' } });
    fireEvent.click(await screen.findByRole('button', { name: /send on whatsapp/i }));
    fireEvent.click(await screen.findByRole('button', { name: /receive delivery/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^receive$/i }));
    await waitFor(() => expect(api.receiveOrder).toHaveBeenCalled());
    expect(api.receiveOrder.mock.calls[0][2].receiveSeq).toBe(1);
    expect(api.receiveOrder.mock.calls[0][2].lines).toEqual([{ lineId: 'l2', arrived: 14, damaged: 0 }]);
  });
});

describe('PoSheet — confirm delivery', () => {
  it('(g) picking a date for a sent order calls confirmOrder', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po4', poNumber: 'PO-0004', status: 'sent', receiveSeq: 0, lines: [] } ] } });
    api.confirmOrder.mockResolvedValue({ data: {
      _id: 'po4', poNumber: 'PO-0004', status: 'sent', expectedDeliveryAt: '2026-10-01', lines: [],
    } });

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0004'));
    const dateInput = await screen.findByLabelText(/vendor confirmed/i);
    fireEvent.change(dateInput, { target: { value: '2026-10-01' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(api.confirmOrder).toHaveBeenCalledWith('r1', 'po4', '2026-10-01'));
  });
});

describe('PoSheet — cancel', () => {
  it('(j) Cancel order calls cancelOrder and reports the change', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po7', poNumber: 'PO-0007', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'l1', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 },
      ] } ] } });
    api.cancelOrder.mockResolvedValue({ data: {} });

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0007'));
    fireEvent.click(await screen.findByRole('button', { name: /cancel order/i }));

    await waitFor(() => expect(api.cancelOrder).toHaveBeenCalledWith('r1', 'po7'));
    // onChanged bumps refreshKey, which remounts the Orders tab and reloads it —
    // the observable signal that a change was reported.
    await waitFor(() => expect(api.listOrders).toHaveBeenCalledTimes(2));
    // onClose also fires on a successful cancel — the sheet is gone.
    expect(screen.queryByRole('button', { name: /cancel order/i })).not.toBeInTheDocument();
  });

  it('(k) an edit made just before Cancel is flushed (awaited) before cancelOrder is called', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po8', poNumber: 'PO-0008', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'l1', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 },
      ] } ] } });
    const callOrder = [];
    api.updateOrder.mockImplementation(async () => {
      callOrder.push('updateOrder');
      return { data: { _id: 'po8', poNumber: 'PO-0008', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'lX', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 14, unitCost: 60 },
      ] } };
    });
    api.cancelOrder.mockImplementation(async () => {
      callOrder.push('cancelOrder');
      return { data: {} };
    });

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0008'));
    const qtyInput = await screen.findByDisplayValue('10');
    fireEvent.change(qtyInput, { target: { value: '14' } });
    // Click Cancel immediately — before the 600ms debounce would have fired
    // on its own — so the flush must clear the timer and run the save itself.
    fireEvent.click(await screen.findByRole('button', { name: /cancel order/i }));

    await waitFor(() => expect(api.cancelOrder).toHaveBeenCalled());
    expect(callOrder).toEqual(['updateOrder', 'cancelOrder']);
    expect(api.updateOrder).toHaveBeenCalledWith('r1', 'po8', {
      lines: [{ ingredientId: 'i1', orderedQty: 14, unitCost: 60, suggestedQty: null }],
    });
  });

  it('(l) a save already in flight (timer fired, updateOrder pending) is awaited before Cancel proceeds', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po9', poNumber: 'PO-0009', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'l1', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 },
      ] } ] } });
    let resolveUpdate;
    api.updateOrder.mockImplementation(() => new Promise((resolve) => { resolveUpdate = resolve; }));
    api.cancelOrder.mockResolvedValue({ data: {} });

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0009'));
    const qtyInput = await screen.findByDisplayValue('10');
    fireEvent.change(qtyInput, { target: { value: '14' } });

    // Let the real 600ms debounce fire on its own, so `updateOrder` is already
    // in flight (not merely scheduled) by the time Cancel is clicked.
    await screen.findByText('Saving…', {}, { timeout: 2000 });
    expect(api.updateOrder).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /cancel order/i }));
    // The in-flight save hasn't resolved yet — cancel must wait for it, not race it.
    await new Promise((r) => setTimeout(r, 50));
    expect(api.cancelOrder).not.toHaveBeenCalled();

    resolveUpdate({ data: { _id: 'po9', poNumber: 'PO-0009', status: 'draft', receiveSeq: 0, lines: [
      { _id: 'lY', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 14, unitCost: 60 },
    ] } });
    await waitFor(() => expect(api.cancelOrder).toHaveBeenCalledWith('r1', 'po9'));
  }, 10000);

  it('(m) a flush that fails to save blocks Cancel — cancelOrder is never called', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po10', poNumber: 'PO-0010', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'l1', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 },
      ] } ] } });
    api.updateOrder.mockRejectedValue({ response: { data: { error: 'Could not save that change' } } });

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0010'));
    const qtyInput = await screen.findByDisplayValue('10');
    fireEvent.change(qtyInput, { target: { value: '14' } });
    fireEvent.click(await screen.findByRole('button', { name: /cancel order/i }));

    await waitFor(() => expect(api.updateOrder).toHaveBeenCalled());
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not save that change/i);
    expect(api.cancelOrder).not.toHaveBeenCalled();
  });

  it('(n) clicking Cancel twice fast calls cancelOrder exactly once', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po11', poNumber: 'PO-0011', status: 'draft', receiveSeq: 0, lines: [
        { _id: 'l1', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 },
      ] } ] } });
    api.updateOrder.mockResolvedValue({ data: { _id: 'po11', poNumber: 'PO-0011', status: 'draft', receiveSeq: 0, lines: [
      { _id: 'lZ', ingredientId: 'i1', name: 'Milk', unit: 'litre', orderedQty: 14, unitCost: 60 },
    ] } });
    api.cancelOrder.mockResolvedValue({ data: {} });

    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0011'));
    const qtyInput = await screen.findByDisplayValue('10');
    fireEvent.change(qtyInput, { target: { value: '14' } });
    // The debounce timer is still armed here (edit just happened, no real
    // wait), so `savingLines` is false and the button hasn't re-rendered as
    // disabled yet — exactly the window the synchronous ref guard covers.
    const cancelBtn = await screen.findByRole('button', { name: /cancel order/i });
    fireEvent.click(cancelBtn);
    fireEvent.click(cancelBtn);

    await waitFor(() => expect(api.cancelOrder).toHaveBeenCalled());
    expect(api.cancelOrder).toHaveBeenCalledTimes(1);
  });
});

describe('PoSheet — receive', () => {
  it('(o) Receive delivery shows for sent/partial, not draft/received/cancelled', async () => {
    for (const status of ['sent', 'partial']) {
      api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
      api.listOrders.mockResolvedValue({ data: { orders: [
        { _id: `po-${status}`, poNumber: `PO-${status}`, status, receiveSeq: 0, lines: [] } ] } });
      const { unmount } = wrap(<OrderSuppliesV2 initialTab="orders" />);
      fireEvent.click(await screen.findByText(`PO-${status}`));
      expect(await screen.findByRole('button', { name: /receive delivery/i })).toBeInTheDocument();
      unmount();
    }

    for (const status of ['draft', 'received', 'cancelled']) {
      api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
      api.listOrders.mockResolvedValue({ data: { orders: [
        { _id: `po-${status}`, poNumber: `PO-${status}`, status, receiveSeq: 0, lines: [] } ] } });
      const { unmount } = wrap(<OrderSuppliesV2 initialTab="orders" />);
      fireEvent.click(await screen.findByText(`PO-${status}`));
      // Give the sheet a render tick, then assert the button never appeared.
      await screen.findByRole('dialog');
      expect(screen.queryByRole('button', { name: /receive delivery/i })).not.toBeInTheDocument();
      unmount();
    }
  });

  it('(p) Escape while receiving closes only ReceiveSheet, not the PO sheet (I1 fix)', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'poE', poNumber: 'PO-ESC', status: 'sent', receiveSeq: 0, lines: [] } ] } });
    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-ESC'));
    fireEvent.click(await screen.findByRole('button', { name: /receive delivery/i }));

    // ReceiveSheet REPLACED PoSheet's own SheetShell — only one dialog is
    // mounted at a time, and it's ReceiveSheet's.
    expect(await screen.findByRole('dialog', { name: /receive po-esc/i })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'PO-ESC' })).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    // Escape closed only ReceiveSheet — back to the PO sheet's own dialog,
    // Receive delivery still offered. If the pre-fix bug were back (two
    // independently-mounted SheetShells both reacting to one Escape), the
    // PO sheet's own onClose would ALSO have fired, and OrderSuppliesV2
    // would have unmounted this dialog entirely via setOpenPo(null).
    expect(await screen.findByRole('dialog', { name: 'PO-ESC' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /receive delivery/i })).toBeInTheDocument();
  });
});

describe('PoSheet — close a partial order (I4)', () => {
  it('"Close — nothing more coming" shows only on a partial order', async () => {
    for (const status of ['draft', 'sent', 'received', 'cancelled', 'partial']) {
      api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
      api.listOrders.mockResolvedValue({ data: { orders: [
        { _id: `po-${status}`, poNumber: `PO-${status}`, status, receiveSeq: 0, lines: [] } ] } });
      const { unmount } = wrap(<OrderSuppliesV2 initialTab="orders" />);
      fireEvent.click(await screen.findByText(`PO-${status}`));
      await screen.findByRole('dialog');
      const btn = screen.queryByRole('button', { name: /close — nothing more coming/i });
      if (status === 'partial') expect(btn).toBeInTheDocument();
      else expect(btn).not.toBeInTheDocument();
      unmount();
    }
  });

  it('asks first, then calls closeOrder and shows the order as received', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'poP', poNumber: 'PO-PART', status: 'partial', receiveSeq: 1, lines: [] } ] } });
    api.closeOrder.mockResolvedValue({ data: { _id: 'poP', poNumber: 'PO-PART', status: 'received', receiveSeq: 2, lines: [] } });
    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-PART'));
    fireEvent.click(await screen.findByRole('button', { name: /close — nothing more coming/i }));
    expect(api.closeOrder).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: /keep it open/i }));
    expect(screen.queryByRole('button', { name: /yes, close it/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /close — nothing more coming/i }));
    fireEvent.click(await screen.findByRole('button', { name: /yes, close it/i }));
    await waitFor(() => expect(api.closeOrder).toHaveBeenCalledWith('r1', 'poP'));
    expect(await screen.findByRole('dialog', { name: 'PO-PART' })).toHaveTextContent('Received');
    expect(screen.queryByRole('button', { name: /receive delivery/i })).not.toBeInTheDocument();
    await waitFor(() => expect(api.listOrders.mock.calls.length).toBeGreaterThan(1)); // onChanged refreshed the list
  });
});

describe('Suppliers — lead time (M3)', () => {
  it('a 0-day lead time is saved as 0; a blank one as 1', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    axiosInstance.post.mockResolvedValue({ data: {} });
    wrap(<OrderSuppliesV2 initialTab="suppliers" />);
    fireEvent.click(await screen.findByRole('button', { name: /add supplier/i }));
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Same-day veg' } });
    fireEvent.change(screen.getByLabelText(/lead time/i), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(axiosInstance.post).toHaveBeenCalledTimes(1));
    expect(axiosInstance.post.mock.calls[0][1].leadTimeDays).toBe(0);

    fireEvent.click(await screen.findByRole('button', { name: /add supplier/i }));
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Market' } });
    fireEvent.change(screen.getByLabelText(/lead time/i), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(axiosInstance.post).toHaveBeenCalledTimes(2));
    expect(axiosInstance.post.mock.calls[1][1].leadTimeDays).toBe(1);
  });

  it('a 0-day supplier is listed as 0d lead, not 1d', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    axiosInstance.get.mockResolvedValueOnce({ data: { suppliers: [{ _id: 's0', name: 'Same-day veg', leadTimeDays: 0 }] } });
    wrap(<OrderSuppliesV2 initialTab="suppliers" />);
    expect(await screen.findByText('0d lead')).toBeInTheDocument();
  });
});

describe('Suppliers — ledger (#13)', () => {
  it('suppliers tab shows balance and overdue from the summary when supplier bills are on, and opens the ledger', async () => {
    mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: { inventoryV2: true, purchasingV2: true, supplierBillsV2: true } });
    axiosInstance.get.mockImplementation((url) => {
      if (url.endsWith('/suppliers/summary')) return Promise.resolve({ data: { suppliers: [{ supplierId: 's1', name: 'Anand', balance: 750, overdue: 400, purchases: 1050, paid: 500 }] } });
      if (url.endsWith('/suppliers')) return Promise.resolve({ data: { suppliers: [{ _id: 's1', name: 'Anand', leadTimeDays: 1 }] } });
      if (url.endsWith('/suppliers/s1/ledger')) return Promise.resolve({ data: { entries: [], bills: [], pending: [], openingBalance: 0, closingBalance: 0, balance: 0, overdue: 0, ageing: {}, totals: { debit: 0, credit: 0 } } });
      return Promise.resolve({ data: {} });
    });
    wrap(<OrderSuppliesV2 initialTab="suppliers" />);
    expect(await screen.findByText('Owe ₹750')).toBeTruthy();
    expect(screen.getByText('₹400 overdue')).toBeTruthy();
    expect(screen.getByText('Bought ₹1,050 this month')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ledger for Anand' }));
    expect(await screen.findByText('Closing balance')).toBeTruthy();
  });

  it('an archived supplier still owed money is listed apart with its balance and a ledger button, but no edit', async () => {
    mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: { inventoryV2: true, purchasingV2: true, supplierBillsV2: true } });
    axiosInstance.get.mockImplementation((url) => {
      if (url.endsWith('/suppliers/summary')) {
        return Promise.resolve({ data: { suppliers: [
          { supplierId: 's1', name: 'Anand', balance: 0, overdue: 0, purchases: 0, paid: 0, isActive: true },
          { supplierId: 's9', name: 'Old Dairy', balance: 320, overdue: 120, purchases: 0, paid: 0, isActive: false },
        ] } });
      }
      if (url.endsWith('/suppliers')) return Promise.resolve({ data: { suppliers: [{ _id: 's1', name: 'Anand', leadTimeDays: 1 }] } });
      if (url.endsWith('/suppliers/s9/ledger')) return Promise.resolve({ data: { entries: [], bills: [], pending: [], openingBalance: 0, closingBalance: 0, balance: 320, overdue: 0, ageing: {}, totals: { debit: 0, credit: 0 } } });
      return Promise.resolve({ data: {} });
    });
    wrap(<OrderSuppliesV2 initialTab="suppliers" />);
    expect(await screen.findByText('Archived with a balance')).toBeTruthy();
    expect(screen.getByText('Old Dairy')).toBeTruthy();
    expect(screen.getByText('Owe ₹320')).toBeTruthy();
    expect(screen.getByText('₹120 overdue')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Old Dairy.*Owe/ })).toBeNull(); // no edit button for it
    fireEvent.click(screen.getByRole('button', { name: 'Ledger for Old Dairy' }));
    expect(await screen.findByText('Old Dairy — ledger')).toBeTruthy();
  });
});

describe('Suppliers — paying from the ledger', () => {
  it('the ledger sheet steps aside while the payment sheet is open, and Esc returns to the ledger', async () => {
    mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: { inventoryV2: true, purchasingV2: true, supplierBillsV2: true } });
    axiosInstance.get.mockImplementation((url) => {
      if (url.endsWith('/suppliers/summary')) return Promise.resolve({ data: { suppliers: [{ supplierId: 's1', name: 'Anand', balance: 750, overdue: 0, purchases: 750, paid: 0 }] } });
      if (url.endsWith('/suppliers')) return Promise.resolve({ data: { suppliers: [{ _id: 's1', name: 'Anand', leadTimeDays: 1 }] } });
      if (url.includes('/expenses/categories')) return Promise.resolve({ data: { categories: [] } });
      if (url.endsWith('/suppliers/s1/ledger')) return Promise.resolve({ data: { entries: [], bills: [], pending: [], openingBalance: 0, closingBalance: 0, balance: 0, overdue: 0, ageing: {}, totals: { debit: 0, credit: 0 } } });
      return Promise.resolve({ data: {} });
    });
    wrap(<OrderSuppliesV2 initialTab="suppliers" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ledger for Anand' }));
    expect(await screen.findByText('Closing balance')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(await screen.findByRole('button', { name: 'Save payment' })).toBeTruthy();
    expect(screen.queryByText('Closing balance')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(await screen.findByText('Closing balance')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save payment' })).toBeNull();
  });
});

describe('Suppliers — ledger off', () => {
  it('without supplierBillsV2 no summary request is made and no Ledger button renders', async () => {
    mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: { inventoryV2: true, purchasingV2: true } });
    axiosInstance.get.mockImplementation((url) => Promise.resolve({
      data: url.endsWith('/suppliers') ? { suppliers: [{ _id: 's1', name: 'Anand', leadTimeDays: 1 }] } : {},
    }));
    wrap(<OrderSuppliesV2 initialTab="suppliers" />);
    expect(await screen.findByText('Anand')).toBeTruthy();
    expect(axiosInstance.get.mock.calls.some(([u]) => String(u).endsWith('/suppliers/summary'))).toBe(false);
    expect(screen.queryByRole('button', { name: /^Ledger for/ })).toBeNull();
  });
});

describe('PurchasingGate', () => {
  it('(h) shows the off-message and a link to All stock when purchasingV2 is off', async () => {
    mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: { inventoryV2: true, purchasingV2: false } });
    wrap(<PurchasingGate />);
    expect(await screen.findByText(/Purchase orders are off for this outlet/)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /all stock/i });
    expect(link).toHaveAttribute('href', '/inventory/stock');
    expect(api.listSuggestions).not.toHaveBeenCalled();
  });
});
