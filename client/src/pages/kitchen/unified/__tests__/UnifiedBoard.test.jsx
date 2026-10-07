import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
vi.mock('../../../../api/kds.js', () => ({
  kdsDone: vi.fn(() => Promise.resolve({})),
  kdsDoneMany: vi.fn(() => Promise.resolve({ orders: [], failed: [] })),
  kdsUndo: vi.fn(() => Promise.resolve({})),
}));
import { kdsDone, kdsDoneMany, kdsUndo } from '../../../../api/kds.js';
import UnifiedBoard from '../UnifiedBoard.jsx';

const S = { readyClearMinutes: 3, batchSameItems: false, stationSplit: true, serveStep: false };
const order = (id, items, extra = {}) => ({ _id: id, orderNumber: `ORD-${id}`, tokenNumber: Number(id.replace(/\D/g, '')) || 1, status: 'received',
  createdAt: new Date().toISOString(), orderType: 'counter', items, ...extra });
const line = (name, extra = {}) => ({ name, quantity: 1, preparedQty: 0, menuItemId: name, kdsStation: null, ...extra });
const renderBoard = (props) => render(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} {...props} />);

describe('UnifiedBoard', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.useRealTimers());

  it('tapping anywhere on an item row marks that line done', async () => {
    renderBoard({ orders: [order('o1', [line('Dosa'), line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    await waitFor(() => expect(kdsDone).toHaveBeenCalledWith('r1', 'o1', { itemIndexes: [0], station: null }));
  });

  it('All done sends all', async () => {
    renderBoard({ orders: [order('o1', [line('Dosa')])] });
    fireEvent.click(screen.getByRole('button', { name: /all done/i }));
    await waitFor(() => expect(kdsDone).toHaveBeenCalledWith('r1', 'o1', { itemIndexes: 'all', station: null }));
  });

  it('a refused tap shows the error on that card', async () => {
    kdsDone.mockRejectedValueOnce({ response: { data: { error: 'This order has already left the kitchen' } } });
    renderBoard({ orders: [order('o1', [line('Dosa')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    const card = await screen.findByTestId('kds-card-o1');
    await waitFor(() => expect(card).toHaveTextContent('already left the kitchen'));
  });

  it('Undo is offered for 10 seconds after a tap and calls undo', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderBoard({ orders: [order('o1', [line('Dosa'), line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    const undo = await screen.findByRole('button', { name: /undo/i });
    fireEvent.click(undo);
    await waitFor(() => expect(kdsUndo).toHaveBeenCalledWith('r1', 'o1', [0]));
  });

  it('Undo disappears after 10 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderBoard({ orders: [order('o1', [line('Dosa'), line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    await screen.findByRole('button', { name: /undo/i });
    await act(async () => { vi.advanceTimersByTime(10500); });
    expect(screen.queryByRole('button', { name: /undo/i })).toBeNull();
  });

  it('ready orders sit in the Ready strip; Served only with serveStep', () => {
    const ready = order('o9', [line('Dosa', { preparedQty: 1 })], { status: 'ready', readyAt: new Date().toISOString() });
    const { rerender } = renderBoard({ orders: [ready] });
    expect(screen.getByTestId('kds-ready-strip')).toHaveTextContent('#9');
    expect(screen.queryByRole('button', { name: /served/i })).toBeNull();
    rerender(<UnifiedBoard restaurantId="r1" settings={{ ...S, serveStep: true }} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} orders={[ready]} />);
    expect(screen.getByRole('button', { name: /served/i })).toBeInTheDocument();
  });

  it('batch strip ticks each order\'s own line in one request', async () => {
    renderBoard({ settings: { ...S, batchSameItems: true }, orders: [order('o1', [line('Chai')]), order('o2', [line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /make together.*chai/i }));
    await waitFor(() => expect(kdsDoneMany).toHaveBeenCalledWith('r1', [{ orderId: 'o1', itemIndex: 0 }, { orderId: 'o2', itemIndex: 0 }], null));
  });

  it('read-only (offline hub) taps call onReadOnlyTap and never the API', () => {
    const onReadOnlyTap = vi.fn();
    renderBoard({ orders: [order('o1', [line('Dosa')])], readOnly: true, onReadOnlyTap });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    expect(onReadOnlyTap).toHaveBeenCalled();
    expect(kdsDone).not.toHaveBeenCalled();
  });

  it('every control is at least 56px tall (pointer / remote friendly)', () => {
    renderBoard({ orders: [order('o1', [line('Dosa')])] });
    for (const b of screen.getAllByRole('button')) expect(b.className).toMatch(/min-h-\[56px\]/);
  });
});
