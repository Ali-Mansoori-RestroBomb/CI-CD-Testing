// CategoryJumpSheet — the thumb-reachable way to jump to a menu category.
// The top chip rail forces a horizontal scroll through a dozen categories at the
// far edge of the screen; this shows every category at once, within thumb reach.
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import CategoryJumpSheet from '../CategoryJumpSheet.jsx';

const CATEGORIES = [
  { key: 'Coffee', label: 'Coffee', count: 12 },
  { key: 'Cold', label: 'Cold', count: 8 },
  { key: 'Tea', label: 'Tea', count: 6 },
];

const renderSheet = (props) =>
  render(
    <CategoryJumpSheet
      open
      categories={CATEGORIES}
      activeCategory="Cold"
      onJump={vi.fn()}
      onClose={vi.fn()}
      {...props}
    />
  );

describe('CategoryJumpSheet', () => {
  it('renders nothing when closed', () => {
    const { container } = renderSheet({ open: false });
    expect(container.firstChild).toBeNull();
  });

  it('lists every category at once, so nothing needs a horizontal scroll', () => {
    renderSheet();
    expect(screen.getByText('Coffee')).toBeTruthy();
    expect(screen.getByText('Cold')).toBeTruthy();
    expect(screen.getByText('Tea')).toBeTruthy();
  });

  it('shows how many dishes are in each category', () => {
    renderSheet();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('8')).toBeTruthy();
  });

  it('jumps to the tapped category and closes', () => {
    const onJump = vi.fn();
    const onClose = vi.fn();
    renderSheet({ onJump, onClose });

    fireEvent.click(screen.getByRole('button', { name: /Coffee/ }));

    expect(onJump).toHaveBeenCalledWith('Coffee');
    expect(onClose).toHaveBeenCalled();
  });

  it('marks the section the diner is currently in', () => {
    renderSheet();
    const current = screen.getByRole('button', { name: /Cold/ });
    expect(current.getAttribute('aria-current')).toBe('true');
  });

  it('closes when the backdrop is tapped', () => {
    const onClose = vi.fn();
    const { container } = renderSheet({ onClose });

    fireEvent.click(container.firstChild);

    expect(onClose).toHaveBeenCalled();
  });

  it('does not close when the sheet body itself is tapped', () => {
    const onClose = vi.fn();
    renderSheet({ onClose });

    fireEvent.click(screen.getByText('Jump to'));

    expect(onClose).not.toHaveBeenCalled();
  });

  it('renders nothing when there are no categories', () => {
    const { container } = renderSheet({ categories: [] });
    expect(container.firstChild).toBeNull();
  });
});
