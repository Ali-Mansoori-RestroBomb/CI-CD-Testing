/**
 * Count it and Add stock.
 *
 * A successful save calls `onSaved` — never `onClose`/`onSaved` — so the
 * list behind the sheet refreshes while the confirmation panel stays on
 * screen (Finding 1 of the whole-branch review: the sheet used to unmount in
 * the same commit as a successful save, so the confirmation could never
 * render in the real app). See allStockV2.test.jsx's mounted-integration test
 * for proof this actually renders inside AllStockV2, not just in isolation.
 *
 * Assertions:
 *   1. Count says "should be" with the current figure (spec §5.5)
 *   2. Count posts { counted } — never a delta the client worked out
 *   3. Count shows the resulting difference and calls onSaved, not onClose
 *   4. A count that confirms the existing figure is success, not failure
 *   5. Add posts { quantity, unit } and offers the sub-unit
 *   6. Add sends cost only when the operator entered one
 *   7. A server error is shown, and onSaved is NOT called
 *   8. Add surfaces the server's 400 on a negative cost, and does not reload
 *   9. No emoji
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockPost = vi.fn();
vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: {} })),
    post: (...args) => mockPost(...args),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

import CountItSheet from '../CountItSheet.jsx';
import AddStockSheet from '../AddStockSheet.jsx';

const ROW = { _id: 'i2', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4.2, par: 5, cost: 300 };
const noop = () => {};

beforeEach(() => {
  vi.clearAllMocks();
  mockPost.mockResolvedValue({ data: { was: 4.2, now: 3.8, delta: -0.4, unit: 'kg' } });
});

describe('CountItSheet', () => {
  it('says "should be" with the current figure', () => {
    render(<CountItSheet row={ROW} restaurantId="rest-1" onClose={noop} onSaved={noop} onBack={noop} />);
    expect(screen.getByTestId('should-be')).toHaveTextContent('should be 4.2 kg');
    expect(screen.queryByText(/expected/i)).not.toBeInTheDocument();
  });

  it('posts the counted figure, not a delta', async () => {
    const onSaved = vi.fn();
    render(<CountItSheet row={ROW} restaurantId="rest-1" onClose={noop} onSaved={onSaved} onBack={noop} />);

    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '3.8' } });
    fireEvent.click(screen.getByRole('button', { name: /save count/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/rest-1/inventory/v2/stock/i2/count');
    expect(body).toEqual({ counted: 3.8, note: undefined });
    expect(body.delta).toBeUndefined();
  });

  it('reports the difference, tells the list to reload, and leaves the confirmation on screen (does not close itself)', async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<CountItSheet row={ROW} restaurantId="rest-1" onClose={onClose} onSaved={onSaved} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '3.8' } });
    fireEvent.click(screen.getByRole('button', { name: /save count/i }));

    await waitFor(() => expect(screen.getByTestId('count-result')).toHaveTextContent('-0.4'));
    expect(onSaved).toHaveBeenCalled();
    // A successful save must never call onClose itself — that would be the
    // Finding 1 regression (the sheet unmounting before the operator can
    // read what it just wrote). The operator dismisses it; the sheet doesn't.
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('count-result')).toBeInTheDocument();
  });

  it('shows a server error and does not reload the list', async () => {
    mockPost.mockRejectedValueOnce({ response: { data: { error: 'A count cannot be negative' } } });
    const onSaved = vi.fn();
    render(<CountItSheet row={ROW} restaurantId="rest-1" onClose={noop} onSaved={onSaved} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '-1' } });
    fireEvent.click(screen.getByRole('button', { name: /save count/i }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('A count cannot be negative'));
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('treats a count that confirms the existing figure as success, not failure', async () => {
    // countStock declines a zero delta (nothing to write), but the HTTP call
    // still succeeds with a 200 — the counted figure simply matched. The sheet
    // must render this as its normal success result, not as an error.
    mockPost.mockResolvedValueOnce({ data: { was: 4.2, now: 4.2, delta: 0, unit: 'kg' } });
    const onSaved = vi.fn();
    render(<CountItSheet row={ROW} restaurantId="rest-1" onClose={noop} onSaved={onSaved} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '4.2' } });
    fireEvent.click(screen.getByRole('button', { name: /save count/i }));

    await waitFor(() => expect(screen.getByTestId('count-result')).toHaveTextContent('4.2 → 4.2 kg'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onSaved).toHaveBeenCalled();
  });
});

describe('AddStockSheet', () => {
  it('posts quantity with the chosen unit', async () => {
    render(<AddStockSheet row={ROW} restaurantId="rest-1" onClose={noop} onSaved={noop} onBack={noop} />);

    fireEvent.change(screen.getByLabelText(/how much arrived/i), { target: { value: '500' } });
    fireEvent.change(screen.getByLabelText(/unit/i), { target: { value: 'g' } });
    fireEvent.click(screen.getByRole('button', { name: /add stock/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/rest-1/inventory/v2/stock/i2/add');
    expect(body.quantity).toBe(500);
    expect(body.unit).toBe('g');
  });

  it('omits cost when the operator did not enter one', async () => {
    render(<AddStockSheet row={ROW} restaurantId="rest-1" onClose={noop} onSaved={noop} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/how much arrived/i), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /add stock/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][1].cost).toBeUndefined();
  });

  it('sends cost when entered', async () => {
    render(<AddStockSheet row={ROW} restaurantId="rest-1" onClose={noop} onSaved={noop} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/how much arrived/i), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/cost/i), { target: { value: '340' } });
    fireEvent.click(screen.getByRole('button', { name: /add stock/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][1].cost).toBe(340);
  });

  it('reports the result, tells the list to reload, and leaves the confirmation on screen (does not close itself)', async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<AddStockSheet row={ROW} restaurantId="rest-1" onClose={onClose} onSaved={onSaved} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/how much arrived/i), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /add stock/i }));

    await waitFor(() => expect(screen.getByTestId('add-result')).toHaveTextContent('4.2 → 3.8 kg'));
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('add-result')).toBeInTheDocument();
  });

  it('renders no emoji', () => {
    const { container } = render(
      <AddStockSheet row={ROW} restaurantId="rest-1" onClose={noop} onSaved={noop} onBack={noop} />,
    );
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });

  it("surfaces the server's 400 on a negative cost, and does not reload the list", async () => {
    mockPost.mockRejectedValueOnce({ response: { data: { error: 'Cost cannot be negative' } } });
    const onSaved = vi.fn();
    render(<AddStockSheet row={ROW} restaurantId="rest-1" onClose={noop} onSaved={onSaved} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/how much arrived/i), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/cost/i), { target: { value: '-10' } });
    fireEvent.click(screen.getByRole('button', { name: /add stock/i }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Cost cannot be negative'));
    expect(onSaved).not.toHaveBeenCalled();
  });
});
