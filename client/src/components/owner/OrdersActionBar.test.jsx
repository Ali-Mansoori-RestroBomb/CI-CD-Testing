import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import OrdersActionBar from './OrdersActionBar.jsx';

const counts = { needs_approval: 3, in_kitchen: 5, ready: 2, out_for_delivery: 1, to_settle: 4, cancelled: 0 };

describe('OrdersActionBar', () => {
  it('renders each bucket with its live count', () => {
    render(<OrdersActionBar counts={counts} active={null} onSelect={() => {}} />);
    expect(screen.getByText('Needs approval')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('To settle')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
  });

  it('fires onSelect with the preset key', () => {
    const onSelect = vi.fn();
    render(<OrdersActionBar counts={counts} active={null} onSelect={onSelect} />);
    fireEvent.click(screen.getByText('Ready'));
    expect(onSelect).toHaveBeenCalledWith('ready');
  });

  it('marks the active preset as pressed', () => {
    render(<OrdersActionBar counts={counts} active="to_settle" onSelect={() => {}} />);
    const btn = screen.getByText('To settle').closest('button');
    expect(btn).toHaveAttribute('aria-pressed', 'true');
  });
});
