import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import OrdersFilterChips from './OrdersFilterChips.jsx';

describe('OrdersFilterChips', () => {
  it('renders nothing when there are no active filters', () => {
    const { container } = render(<OrdersFilterChips chips={[]} onClearAll={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders a chip per filter and each clears itself', () => {
    const clearA = vi.fn();
    render(<OrdersFilterChips chips={[{ key: 'a', label: 'Unpaid', clear: clearA }]} onClearAll={() => {}} />);
    expect(screen.getByText('Unpaid')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /remove unpaid filter/i }));
    expect(clearA).toHaveBeenCalled();
  });

  it('Clear all fires onClearAll', () => {
    const onClearAll = vi.fn();
    render(<OrdersFilterChips chips={[{ key: 'a', label: 'Swiggy', clear: () => {} }]} onClearAll={onClearAll} />);
    fireEvent.click(screen.getByRole('button', { name: /clear all/i }));
    expect(onClearAll).toHaveBeenCalled();
  });
});
