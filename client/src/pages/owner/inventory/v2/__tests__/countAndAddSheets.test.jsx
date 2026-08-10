/**
 * Count it and Add stock.
 *
 * Assertions:
 *   1. Count says "should be" with the current figure (spec §5.5)
 *   2. Count posts { counted } — never a delta the client worked out
 *   3. Count shows the resulting difference and calls onChanged
 *   4. Add posts { quantity, unit } and offers the sub-unit
 *   5. Add sends cost only when the operator entered one
 *   6. A server error is shown, and onChanged is NOT called
 *   7. No emoji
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
    render(<CountItSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    expect(screen.getByTestId('should-be')).toHaveTextContent('should be 4.2 kg');
    expect(screen.queryByText(/expected/i)).not.toBeInTheDocument();
  });

  it('posts the counted figure, not a delta', async () => {
    const onChanged = vi.fn();
    render(<CountItSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={onChanged} onBack={noop} />);

    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '3.8' } });
    fireEvent.click(screen.getByRole('button', { name: /save count/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/rest-1/inventory/v2/stock/i2/count');
    expect(body).toEqual({ counted: 3.8, note: undefined });
    expect(body.delta).toBeUndefined();
  });

  it('reports the difference and tells the list to reload', async () => {
    const onChanged = vi.fn();
    render(<CountItSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={onChanged} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '3.8' } });
    fireEvent.click(screen.getByRole('button', { name: /save count/i }));

    await waitFor(() => expect(screen.getByTestId('count-result')).toHaveTextContent('-0.4'));
    expect(onChanged).toHaveBeenCalled();
  });

  it('shows a server error and does not reload the list', async () => {
    mockPost.mockRejectedValueOnce({ response: { data: { error: 'A count cannot be negative' } } });
    const onChanged = vi.fn();
    render(<CountItSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={onChanged} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '-1' } });
    fireEvent.click(screen.getByRole('button', { name: /save count/i }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('A count cannot be negative'));
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe('AddStockSheet', () => {
  it('posts quantity with the chosen unit', async () => {
    render(<AddStockSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);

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
    render(<AddStockSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/how much arrived/i), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /add stock/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][1].cost).toBeUndefined();
  });

  it('sends cost when entered', async () => {
    render(<AddStockSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/how much arrived/i), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/cost/i), { target: { value: '340' } });
    fireEvent.click(screen.getByRole('button', { name: /add stock/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][1].cost).toBe(340);
  });

  it('renders no emoji', () => {
    const { container } = render(
      <AddStockSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />,
    );
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
