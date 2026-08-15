import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import ItemPickerSheet from '../ItemPickerSheet.jsx';

/**
 * Dine-in / takeaway is not a size choice.
 *
 * Kill your cravings prices every one of its 40 items by channel, and 34 of them
 * ALSO carry a modifier group. The callers correctly skip this sheet for a
 * channel-only item — but an item with an add-on still opened it, and the sheet
 * then rendered "Dine-in / Takeaway" as selectable pills beside the add-on. Staff
 * chose a channel per line and the order's own mode toggle did nothing to price.
 */
const KYC_ITEM = {
  _id: 'i1',
  name: 'Cheese Masala Pav',
  price: 250,
  priceVariants: [
    { key: 'dinein', label: 'Dine-in', price: 250 },
    { key: 'takeaway', label: 'Takeaway', price: 220 },
  ],
  modifierGroups: [
    { id: 'jain-type', name: 'Type', required: false, min: 0, max: 1, options: [{ id: 'jain', label: 'JAIN', priceAdjust: 0 }] },
  ],
};

const SIZED_ITEM = {
  _id: 'i2',
  name: 'Cold Coffee',
  price: 120,
  priceVariants: [
    { key: 'small', label: 'Small', price: 120 },
    { key: 'large', label: 'Large', price: 160 },
  ],
};

describe('ItemPickerSheet — channel variants are never a picker', () => {
  it('hides Dine-in/Takeaway pills but still shows the add-on group', () => {
    render(
      <ItemPickerSheet item={KYC_ITEM} effectivePrice={250} zoneVariant={null}
        channel="dinein" onAdd={vi.fn()} onClose={vi.fn()} />
    );
    expect(screen.queryByText('Dine-in')).not.toBeInTheDocument();
    expect(screen.queryByText('Takeaway')).not.toBeInTheDocument();
    // the reason the sheet opened at all
    expect(screen.getByText('JAIN')).toBeInTheDocument();
  });

  it('tags the line with the order’s channel, so the server prices it right', () => {
    const onAdd = vi.fn();
    render(
      <ItemPickerSheet item={KYC_ITEM} effectivePrice={220} zoneVariant={null}
        channel="takeaway" onAdd={onAdd} onClose={vi.fn()} />
    );
    screen.getByRole('button', { name: /add/i }).click();
    expect(onAdd).toHaveBeenCalled();
    const line = onAdd.mock.calls[0][0];
    expect(line.variantKey).toBe('takeaway');
    expect(line.variantLabel).toBe('Takeaway');
    expect(line.price).toBe(220);
  });

  it('still shows a REAL size choice', () => {
    render(
      <ItemPickerSheet item={SIZED_ITEM} effectivePrice={120} zoneVariant={null}
        channel="dinein" onAdd={vi.fn()} onClose={vi.fn()} />
    );
    expect(screen.getByText('Small')).toBeInTheDocument();
    expect(screen.getByText('Large')).toBeInTheDocument();
  });
});
