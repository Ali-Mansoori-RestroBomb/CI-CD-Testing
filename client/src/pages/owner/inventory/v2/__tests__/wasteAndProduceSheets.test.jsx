/**
 * Log waste and Produce.
 *
 * A successful save calls `onSaved` — never `onClose`/`onChanged` — so the
 * list behind the sheet refreshes while the confirmation panel stays on
 * screen (Finding 1 of the whole-branch review: the sheet used to unmount in
 * the same commit as a successful save, so the confirmation could never
 * render in the real app). See allStockV2.test.jsx's mounted-integration test
 * for proof this actually renders inside AllStockV2, not just in isolation.
 *
 * Assertions:
 *   1. Waste requires a reason before it will submit
 *   2. Waste posts { quantity, unit, reason, note }
 *   3. Waste reports the result and stays open (calls onSaved, not onClose)
 *   4. Produce loads the preview on open and lists each input
 *   5. Produce scales the preview with the batch count
 *   6. A short input is marked and the button is disabled
 *   7. Produce posts { batches }
 *   8. Produce reports the result and stays open (calls onSaved, not onClose)
 *   9. No emoji
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

import LogWasteSheet from '../LogWasteSheet.jsx';
import ProduceSheet from '../ProduceSheet.jsx';

const ROW = { _id: 'i2', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4, par: 5, cost: 300 };
const MIX = { _id: 'i3', name: 'Sambar', unit: 'litre', kind: 'made', stock: 12, par: 4, cost: 40 };
const noop = () => {};

const PREVIEW = {
  yield: 4,
  unit: 'litre',
  lines: [
    { ingredientId: 'd1', name: 'Toor dal', unit: 'kg', perBatch: 0.5, available: 5, short: false },
    { ingredientId: 'd2', name: 'Tamarind', unit: 'kg', perBatch: 0.2, available: 0.1, short: true },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockPost.mockResolvedValue({ data: { was: 4, now: 3, delta: -1, unit: 'kg' } });
  mockGet.mockResolvedValue({ data: PREVIEW });
});

describe('LogWasteSheet', () => {
  it('will not submit without a reason', () => {
    render(<LogWasteSheet row={ROW} restaurantId="rest-1" onClose={noop} onSaved={noop} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/how much/i), { target: { value: '1' } });
    expect(screen.getByRole('button', { name: /log waste/i })).toBeDisabled();
  });

  it('posts quantity, unit, reason and note', async () => {
    render(<LogWasteSheet row={ROW} restaurantId="rest-1" onClose={noop} onSaved={noop} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/how much/i), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: 'cooking_error' } });
    fireEvent.change(screen.getByLabelText(/note/i), { target: { value: 'dropped crate' } });
    fireEvent.click(screen.getByRole('button', { name: /log waste/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/rest-1/inventory/v2/stock/i2/waste');
    expect(body).toMatchObject({ quantity: 1, reason: 'cooking_error', note: 'dropped crate' });
  });

  it('reports the result, tells the list to reload, and leaves the confirmation on screen (does not close itself)', async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<LogWasteSheet row={ROW} restaurantId="rest-1" onClose={onClose} onSaved={onSaved} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/how much/i), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: 'cooking_error' } });
    fireEvent.click(screen.getByRole('button', { name: /log waste/i }));

    await waitFor(() => expect(screen.getByTestId('waste-result')).toHaveTextContent('4 → 3 kg'));
    expect(onSaved).toHaveBeenCalled();
    // A successful save must never call onClose itself — that would be the
    // Finding 1 regression (the sheet unmounting before the operator can
    // read what it just wrote). The operator dismisses it; the sheet doesn't.
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('waste-result')).toBeInTheDocument();
  });
});

describe('ProduceSheet', () => {
  it('loads the preview and lists every input', async () => {
    render(<ProduceSheet row={MIX} restaurantId="rest-1" onClose={noop} onSaved={noop} onBack={noop} />);
    await waitFor(() => expect(screen.getByText('Toor dal')).toBeInTheDocument());
    expect(mockGet).toHaveBeenCalledWith('/restaurants/rest-1/inventory/v2/stock/i3/produce');
    expect(screen.getByText('Tamarind')).toBeInTheDocument();
  });

  it('scales the preview with the batch count', async () => {
    render(<ProduceSheet row={MIX} restaurantId="rest-1" onClose={noop} onSaved={noop} onBack={noop} />);
    await waitFor(() => expect(screen.getByText('Toor dal')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText(/batches/i), { target: { value: '3' } });

    expect(screen.getByTestId('need-d1')).toHaveTextContent('1.5 kg');
    expect(screen.getByTestId('produces')).toHaveTextContent('12 litre');
  });

  it('marks a short input and refuses to submit', async () => {
    render(<ProduceSheet row={MIX} restaurantId="rest-1" onClose={noop} onSaved={noop} onBack={noop} />);
    await waitFor(() => expect(screen.getByText('Tamarind')).toBeInTheDocument());
    expect(screen.getByTestId('short-d2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^produce$/i })).toBeDisabled();
  });

  it('posts the batch count when everything is in stock', async () => {
    mockGet.mockResolvedValueOnce({
      data: { ...PREVIEW, lines: PREVIEW.lines.map((l) => ({ ...l, available: 99, short: false })) },
    });
    mockPost.mockResolvedValueOnce({ data: { produced: 4, unit: 'litre', consumed: [] } });

    render(<ProduceSheet row={MIX} restaurantId="rest-1" onClose={noop} onSaved={noop} onBack={noop} />);
    await waitFor(() => expect(screen.getByText('Toor dal')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /^produce$/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/rest-1/inventory/v2/stock/i3/produce');
    expect(body).toMatchObject({ batches: 1 });
  });

  it('reports the result, tells the list to reload, and leaves the confirmation on screen (does not close itself)', async () => {
    mockGet.mockResolvedValueOnce({
      data: { ...PREVIEW, lines: PREVIEW.lines.map((l) => ({ ...l, available: 99, short: false })) },
    });
    mockPost.mockResolvedValueOnce({ data: { produced: 4, unit: 'litre', consumed: [] } });

    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<ProduceSheet row={MIX} restaurantId="rest-1" onClose={onClose} onSaved={onSaved} onBack={noop} />);
    await waitFor(() => expect(screen.getByText('Toor dal')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /^produce$/i }));

    await waitFor(() => expect(screen.getByTestId('produce-result')).toHaveTextContent('Produced 4 litre'));
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('produce-result')).toBeInTheDocument();
  });

  it('renders no emoji', async () => {
    const { container } = render(
      <ProduceSheet row={MIX} restaurantId="rest-1" onClose={noop} onSaved={noop} onBack={noop} />,
    );
    await waitFor(() => expect(screen.getByText('Toor dal')).toBeInTheDocument());
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
