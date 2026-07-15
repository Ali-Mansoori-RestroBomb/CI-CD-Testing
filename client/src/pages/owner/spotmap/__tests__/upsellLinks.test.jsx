// Owner-curated upsell links ("Goes well with") in the POS add-on sheet:
// picks come back as SEPARATE items alongside the main line — never as
// modifiers, never multiplying with the item quantity.
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import ItemPickerSheet from '../ItemPickerSheet.jsx';

const BURGER = {
  _id: 'burger',
  name: 'Keto Burger',
  price: 100,
  modifierGroups: [
    { id: 'g1', name: 'Add-ons', min: 0, max: 2, options: [{ id: 'cheese', label: 'Extra Cheese', priceAdjust: 20 }] },
  ],
};
const UPSELLS = [
  { _id: 'coke', name: 'Coca-Cola', price: 40 },
  { _id: 'fries', name: 'Fries', price: 60 },
];

function renderSheet(onAdd = vi.fn()) {
  render(
    <ItemPickerSheet
      item={BURGER}
      effectivePrice={100}
      zoneVariant={null}
      spotZone={null}
      globalZoneCfg={null}
      upsellItems={UPSELLS}
      onAdd={onAdd}
      onClose={() => {}}
    />
  );
  return onAdd;
}

describe('ItemPickerSheet — Goes well with', () => {
  it('renders the section with the linked items and their prices', () => {
    renderSheet();
    expect(screen.getByText(/goes well with/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /coca-cola/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /fries/i })).toBeInTheDocument();
  });

  it('selected picks are returned separately from the main line (not as modifiers)', () => {
    const onAdd = renderSheet();
    fireEvent.click(screen.getByRole('button', { name: /coca-cola/i }));
    fireEvent.click(screen.getByRole('button', { name: /add/i }));

    expect(onAdd).toHaveBeenCalledTimes(1);
    const [line, picks] = onAdd.mock.calls[0];
    expect(line.menuItemId).toBe('burger');
    expect(line.selectedModifiers).toBeUndefined(); // Coke is NOT a modifier
    expect(picks).toHaveLength(1);
    expect(picks[0]._id).toBe('coke');
    expect(picks[0].price).toBe(40);
  });

  it('toggling a pick off removes it', () => {
    const onAdd = renderSheet();
    const coke = screen.getByRole('button', { name: /coca-cola/i });
    fireEvent.click(coke);
    fireEvent.click(coke);
    fireEvent.click(screen.getByRole('button', { name: /add/i }));
    expect(onAdd.mock.calls[0][1]).toHaveLength(0);
  });

  it('no upsell items → no section', () => {
    render(
      <ItemPickerSheet item={BURGER} effectivePrice={100} zoneVariant={null} spotZone={null} globalZoneCfg={null} onAdd={vi.fn()} onClose={() => {}} />
    );
    expect(screen.queryByText(/goes well with/i)).not.toBeInTheDocument();
  });
});
