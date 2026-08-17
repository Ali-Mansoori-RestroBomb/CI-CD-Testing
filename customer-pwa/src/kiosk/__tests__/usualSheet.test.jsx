import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import UsualSheet from '../screens/UsualSheet.jsx';

describe('UsualSheet', () => {
  it('lists items, fires per-item add (with its usual qty) and add-all', () => {
    const onAddItem = vi.fn();
    const onAddAll = vi.fn();
    render(
      <UsualSheet
        items={[
          { menuItemId: 'm1', name: 'Masala Chai', quantity: 2, price: 80, available: true },
          { menuItemId: 'm2', name: 'Samosa', quantity: 1, price: 20, available: true },
        ]}
        onAddItem={onAddItem}
        onAddAll={onAddAll}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText('Masala Chai')).toBeInTheDocument();
    expect(screen.getByText('Samosa')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('usual-add-m1'));
    expect(onAddItem).toHaveBeenCalledWith('m1', 2);
    fireEvent.click(screen.getByTestId('usual-add-all'));
    expect(onAddAll).toHaveBeenCalled();
  });

  it('marks unavailable items and shows a note, and disables them', () => {
    const onAddItem = vi.fn();
    render(
      <UsualSheet
        items={[{ menuItemId: 'm1', name: 'Tea', quantity: 1, available: false }]}
        onAddItem={onAddItem}
        onAddAll={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText('Unavailable')).toBeInTheDocument(); // per-item pill (exact)
    expect(screen.getByText(/unavailable today/i)).toBeInTheDocument(); // footer note
    expect(screen.queryByTestId('usual-add-m1')).toBeNull();
  });
});
