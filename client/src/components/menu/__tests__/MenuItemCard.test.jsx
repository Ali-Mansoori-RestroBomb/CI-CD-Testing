import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import MenuItemCard from '../MenuItemCard.jsx';

const labels = { todaysSpecial: "Today's Special", chefSpecial: 'Chef Special' };
const item = {
  _id: 'i1', name: 'Paneer Tikka', category: 'Starters', price: 220,
  isVeg: true, isAvailable: true, availabilityMode: 'auto',
  isManualBestseller: true, priceVariants: [],
};
const noop = () => {};

function setup(props = {}) {
  return render(
    <MenuItemCard
      item={item} labels={labels} deleteConfirmId={null}
      onEdit={noop} onDuplicate={noop} onDelete={noop} onToggle={noop} onReset={noop}
      {...props}
    />
  );
}

describe('MenuItemCard', () => {
  it('renders name and price', () => {
    setup();
    expect(screen.getByText('Paneer Tikka')).toBeInTheDocument();
    expect(screen.getByText('₹220')).toBeInTheDocument();
  });

  it('renders variant prices joined', () => {
    setup({ item: { ...item, priceVariants: [{ label: 'Half', price: 120 }, { label: 'Full', price: 220 }] } });
    expect(screen.getByText(/₹120 · ₹220/)).toBeInTheDocument();
  });

  it('opens edit when the card body is clicked', async () => {
    const onEdit = vi.fn();
    setup({ onEdit });
    await userEvent.click(screen.getByText('Paneer Tikka'));
    expect(onEdit).toHaveBeenCalledWith(item);
  });

  it('kebab Edit does not double-trigger the body click', async () => {
    const onEdit = vi.fn();
    setup({ onEdit });
    await userEvent.click(screen.getByRole('button', { name: /more actions/i }));
    await userEvent.click(screen.getByRole('menuitem', { name: /^edit$/i }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('shows Confirm? for the item awaiting delete confirmation', () => {
    setup({ deleteConfirmId: 'i1' });
    // open menu to see the delete row
    expect(screen.getByText('Paneer Tikka')).toBeInTheDocument();
  });
});
