import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../../../../api/purchasingV2.js', () => ({ receiveOrder: vi.fn(), getOrder: vi.fn() }));
const mockUseRestaurant = vi.fn(() => null);
vi.mock('../../../../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => mockUseRestaurant() }));
import * as api from '../../../../../../api/purchasingV2.js';
import ReceiveSheet from '../ReceiveSheet.jsx';

const po = {
  _id: 'po1', poNumber: 'PO-0001', status: 'sent', receiveSeq: 4,
  lines: [{ _id: 'l1', name: 'Rice', unit: 'kg', purchaseUnit: 'bag', packSize: 25, orderedQty: 50, receivedQty: 0, unitCost: 40 }],
};

beforeEach(() => vi.clearAllMocks());

describe('ReceiveSheet', () => {
  it('(a) one tap receives everything outstanding, in stock units, quoting receiveSeq, with no price', async () => {
    api.receiveOrder.mockResolvedValue({ data: { ...po, status: 'received' } });
    const onDone = vi.fn();
    render(<ReceiveSheet rid="r1" po={po} onDone={onDone} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /receive/i }));
    await waitFor(() => expect(api.receiveOrder).toHaveBeenCalledWith('r1', 'po1', {
      receiveSeq: 4, lines: [{ lineId: 'l1', arrived: 50, damaged: 0 }],
    }));
    expect(onDone).toHaveBeenCalled();
  });

  it('(b) a price per bag is sent per kg', async () => {
    api.receiveOrder.mockResolvedValue({ data: po });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/price per bag/i), { target: { value: '1100' } });
    fireEvent.click(screen.getByRole('button', { name: /receive/i }));
    await waitFor(() => expect(api.receiveOrder.mock.calls[0][2].lines[0].unitCost).toBe(44));
  });

  it('(c) short delivery sends the short amount', async () => {
    api.receiveOrder.mockResolvedValue({ data: po });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /short/i }));
    fireEvent.change(screen.getByLabelText(/bags arrived/i), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: /receive/i }));
    await waitFor(() => expect(api.receiveOrder.mock.calls[0][2].lines[0].arrived).toBe(25));
  });

  it('(d) a 409 offers Reload and does not retry by itself', async () => {
    api.receiveOrder.mockRejectedValue({ response: { status: 409, data: { error: 'This order changed — reopen it' } } });
    api.getOrder.mockResolvedValue({ data: { ...po, receiveSeq: 5 } });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /receive/i }));
    expect(await screen.findByText(/changed on another screen/i)).toBeInTheDocument();
    expect(api.receiveOrder).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /reload/i }));
    await waitFor(() => expect(api.getOrder).toHaveBeenCalledWith('r1', 'po1'));
  });

  it('(e) damaged mode backs arrived out of outstanding, sending the damaged amount', async () => {
    api.receiveOrder.mockResolvedValue({ data: po });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /damaged/i }));
    fireEvent.change(screen.getByLabelText(/bags damaged/i), { target: { value: '1' } }); // 1 bag = 25 kg
    fireEvent.click(screen.getByRole('button', { name: /^receive$/i }));
    await waitFor(() => expect(api.receiveOrder.mock.calls[0][2].lines[0]).toEqual({
      lineId: 'l1', arrived: 25, damaged: 25,
    }));
  });

  it('(f) a same-tick double click on Receive calls receiveOrder exactly once (Review Focus #1)', async () => {
    let resolveReceive;
    api.receiveOrder.mockImplementation(() => new Promise((resolve) => { resolveReceive = resolve; }));
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    const btn = screen.getByRole('button', { name: /^receive$/i });
    fireEvent.click(btn);
    fireEvent.click(btn);
    resolveReceive({ data: po });
    await waitFor(() => expect(api.receiveOrder).toHaveBeenCalledTimes(1));
  });

  it('(g) a fully-received line is read-only and not sent on the receipt', async () => {
    const partiallyDone = {
      _id: 'po2', poNumber: 'PO-0002', status: 'partial', receiveSeq: 1,
      lines: [
        { _id: 'l1', name: 'Rice', unit: 'kg', purchaseUnit: 'bag', packSize: 25, orderedQty: 50, receivedQty: 50, unitCost: 40 },
        { _id: 'l2', name: 'Oil', unit: 'litre', orderedQty: 10, receivedQty: 4, unitCost: 100 },
      ],
    };
    api.receiveOrder.mockResolvedValue({ data: partiallyDone });
    render(<ReceiveSheet rid="r1" po={partiallyDone} onDone={() => {}} onClose={() => {}} />);
    expect(screen.getByText(/rice.*fully received/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^receive$/i }));
    await waitFor(() => expect(api.receiveOrder).toHaveBeenCalledWith('r1', 'po2', {
      receiveSeq: 1, lines: [{ lineId: 'l2', arrived: 6, damaged: 0 }],
    }));
  });

  it('(i) ticking "Paid in cash now" sends paymentMode: cash', async () => {
    api.receiveOrder.mockResolvedValue({ data: po });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByLabelText(/paid in cash now/i));
    fireEvent.click(screen.getByRole('button', { name: /^receive$/i }));
    await waitFor(() => expect(api.receiveOrder.mock.calls[0][2]).toMatchObject({ paymentMode: 'cash' }));
  });

  it('(j) leaving "Paid in cash now" unticked sends no paymentMode at all', async () => {
    api.receiveOrder.mockResolvedValue({ data: po });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /^receive$/i }));
    await waitFor(() => expect(api.receiveOrder).toHaveBeenCalled());
    expect(api.receiveOrder.mock.calls[0][2]).not.toHaveProperty('paymentMode');
  });

  it('(h) a non-integer-pack outstanding falls back to stock-unit entry', async () => {
    const migrated = {
      _id: 'po3', poNumber: 'PO-0003', status: 'sent', receiveSeq: 0,
      lines: [{ _id: 'l1', name: 'Flour', unit: 'kg', purchaseUnit: 'bag', packSize: 25, orderedQty: 77, receivedQty: 0, unitCost: 40 }],
    };
    api.receiveOrder.mockResolvedValue({ data: migrated });
    render(<ReceiveSheet rid="r1" po={migrated} onDone={() => {}} onClose={() => {}} />);
    expect(screen.getByLabelText(/price per kg/i)).toBeInTheDocument(); // not "price per bag"
    fireEvent.click(screen.getByRole('button', { name: /^receive$/i }));
    await waitFor(() => expect(api.receiveOrder.mock.calls[0][2].lines[0]).toEqual({
      lineId: 'l1', arrived: 77, damaged: 0,
    }));
  });
  const gramPack = {
    _id: 'po4', poNumber: 'PO-0004', status: 'sent', receiveSeq: 0,
    lines: [{ _id: 'l1', name: 'Saffron', unit: 'g', purchaseUnit: 'pack', packSize: 1000, orderedQty: 1000, receivedQty: 0, unitCost: 0.045 }],
  };

  it('(k) C1: an untouched pack price is never sent, so ₹0.045/g cannot become ₹0.05/g', async () => {
    api.receiveOrder.mockResolvedValue({ data: gramPack });
    render(<ReceiveSheet rid="r1" po={gramPack} onDone={() => {}} onClose={() => {}} />);
    expect(screen.getByLabelText(/price per pack/i)).toHaveValue(45);
    fireEvent.click(screen.getByRole('button', { name: /^receive$/i }));
    await waitFor(() => expect(api.receiveOrder).toHaveBeenCalled());
    expect(api.receiveOrder.mock.calls[0][2].lines[0]).toEqual({ lineId: 'l1', arrived: 1000, damaged: 0 });
  });

  it('(l) Review Focus #4: ₹480 typed for a 9.6 kg sack is sent as ₹50 per kg', async () => {
    const sack = {
      _id: 'po5', poNumber: 'PO-0005', status: 'sent', receiveSeq: 0,
      lines: [{ _id: 'l1', name: 'Rice', unit: 'kg', purchaseUnit: 'sack', packSize: 9.6, orderedQty: 9.6, receivedQty: 0, unitCost: 45 }],
    };
    api.receiveOrder.mockResolvedValue({ data: sack });
    render(<ReceiveSheet rid="r1" po={sack} onDone={() => {}} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/price per sack/i), { target: { value: '480' } });
    fireEvent.click(screen.getByRole('button', { name: /^receive$/i }));
    await waitFor(() => expect(api.receiveOrder.mock.calls[0][2].lines[0].unitCost).toBe(50));
  });

  it('(m) an edited price keeps its precision: ₹38.45 a 100 g pack is ₹0.3845/g, not ₹0.38', async () => {
    const pack = { ...gramPack, lines: [{ ...gramPack.lines[0], packSize: 100, orderedQty: 100, unitCost: 0.4 }] };
    api.receiveOrder.mockResolvedValue({ data: pack });
    render(<ReceiveSheet rid="r1" po={pack} onDone={() => {}} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/price per pack/i), { target: { value: '38.45' } });
    fireEvent.click(screen.getByRole('button', { name: /^receive$/i }));
    await waitFor(() => expect(api.receiveOrder.mock.calls[0][2].lines[0].unitCost).toBe(0.3845));
  });

  it('(n) I3: a cleared price field sends no price, never ₹0', async () => {
    api.receiveOrder.mockResolvedValue({ data: po });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/price per bag/i), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /^receive$/i }));
    await waitFor(() => expect(api.receiveOrder).toHaveBeenCalled());
    expect(api.receiveOrder.mock.calls[0][2].lines[0]).not.toHaveProperty('unitCost');
  });

  it('(o) a price edited then typed back to what it was is not sent', async () => {
    api.receiveOrder.mockResolvedValue({ data: po });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    const input = screen.getByLabelText(/price per bag/i);
    fireEvent.change(input, { target: { value: '1100' } });
    fireEvent.change(input, { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: /^receive$/i }));
    await waitFor(() => expect(api.receiveOrder).toHaveBeenCalled());
    expect(api.receiveOrder.mock.calls[0][2].lines[0]).not.toHaveProperty('unitCost');
  });
});

describe('ReceiveSheet — attach bill', () => {
  it('sends the bill number and date when bills are on', async () => {
    mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: { supplierBillsV2: true } });
    api.receiveOrder.mockResolvedValue({ data: { ...po, status: 'received' } });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Bill number (optional)'), { target: { value: 'AD-77' } });
    fireEvent.change(screen.getByLabelText('Bill date'), { target: { value: '2026-10-02' } });
    fireEvent.click(screen.getByRole('button', { name: /receive/i }));
    await waitFor(() => expect(api.receiveOrder).toHaveBeenCalledWith('r1', 'po1', expect.objectContaining({
      bill: { invoiceNumber: 'AD-77', invoiceDate: '2026-10-02' },
    })));
  });

  it('no bill fields and no bill key when bills are off or left blank', async () => {
    mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: {} });
    api.receiveOrder.mockResolvedValue({ data: { ...po, status: 'received' } });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    expect(screen.queryByLabelText('Bill number (optional)')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /receive/i }));
    await waitFor(() => expect(api.receiveOrder).toHaveBeenCalled());
    expect(api.receiveOrder.mock.calls[0][2].bill).toBeUndefined();
  });
});
