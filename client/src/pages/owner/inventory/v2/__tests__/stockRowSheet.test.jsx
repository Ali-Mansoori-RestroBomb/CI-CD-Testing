/**
 * The row action sheet — the collapsing move (spec §5.1).
 *
 * Assertions:
 *   1. It names the ingredient and its current figure
 *   2. Four actions for a bought ingredient; five for a mix
 *   3. Produce is absent for a bought ingredient
 *   4. Esc and the backdrop both close it
 *   5. Choosing an action swaps the menu for that action's sheet
 *   6. No emoji
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: { yield: 1, unit: 'litre', lines: [] } })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

import StockRowSheet from '../StockRowSheet.jsx';

const BOUGHT = { _id: 'i2', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4, par: 5, cost: 300 };
const MIX = { _id: 'i3', name: 'Sambar', unit: 'litre', kind: 'made', stock: 12, par: 4, cost: 40 };

const noop = () => {};

beforeEach(() => vi.clearAllMocks());

describe('StockRowSheet', () => {
  it('names the ingredient and its current figure', () => {
    render(<StockRowSheet row={BOUGHT} restaurantId="rest-1" onClose={noop} onChanged={noop} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Paneer');
    expect(dialog).toHaveTextContent('4 kg');
  });

  it('offers four actions for a bought ingredient', () => {
    render(<StockRowSheet row={BOUGHT} restaurantId="rest-1" onClose={noop} onChanged={noop} />);
    expect(screen.getByRole('button', { name: /count it/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add stock/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /log waste/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /edit details/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /produce/i })).not.toBeInTheDocument();
  });

  it('offers Produce as well for a mix', () => {
    render(<StockRowSheet row={MIX} restaurantId="rest-1" onClose={noop} onChanged={noop} />);
    expect(screen.getByRole('button', { name: /produce/i })).toBeInTheDocument();
  });

  it('closes on Escape', () => {
    const onClose = vi.fn();
    render(<StockRowSheet row={BOUGHT} restaurantId="rest-1" onClose={onClose} onChanged={noop} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('closes on a backdrop click', () => {
    const onClose = vi.fn();
    render(<StockRowSheet row={BOUGHT} restaurantId="rest-1" onClose={onClose} onChanged={noop} />);
    fireEvent.click(screen.getByTestId('sheet-backdrop'));
    expect(onClose).toHaveBeenCalled();
  });

  it('swaps the menu for the Count it sheet', () => {
    render(<StockRowSheet row={BOUGHT} restaurantId="rest-1" onClose={noop} onChanged={noop} />);
    fireEvent.click(screen.getByRole('button', { name: /count it/i }));
    expect(screen.getByText(/should be/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /log waste/i })).not.toBeInTheDocument();
  });

  it('renders no emoji', () => {
    const { container } = render(
      <StockRowSheet row={MIX} restaurantId="rest-1" onClose={noop} onChanged={noop} />,
    );
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
