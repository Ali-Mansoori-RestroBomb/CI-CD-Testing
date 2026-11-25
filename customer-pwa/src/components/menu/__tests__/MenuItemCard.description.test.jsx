// customer-pwa/src/components/menu/__tests__/MenuItemCard.description.test.jsx
// #309 — a dish's full description must be reachable from the menu.
// The card clamps the description to two lines (one on a compact row). La Tinns
// writes real copy: 144 of their 197 dishes carry a description and 37 of those
// run past what two lines fit, so the text was being cut mid-sentence with the
// only way through a 4-character link labelled "View". The name and a "Read more"
// button now open ItemDetailSheet, which renders the description un-clamped.
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import MenuItemCard from '../MenuItemCard.jsx';

const LONG =
  'A warm, fudgy chocolate brownie served on a sizzling plate, topped with a scoop '
  + 'of vanilla ice cream and drizzled with rich chocolate sauce';

const item = {
  _id: 'i1',
  name: 'Sizzling Brownie',
  price: 240,
  category: 'Desserts',
  isVeg: true,
  isAvailable: true,
  description: LONG,
};

function setup(props = {}) {
  const onViewDetail = vi.fn();
  const onAddToCart = vi.fn();
  render(
    <MenuItemCard
      item={item}
      cartQty={0}
      onAddToCart={onAddToCart}
      onViewDetail={onViewDetail}
      onSeeReviews={() => {}}
      {...props}
    />
  );
  return { onViewDetail, onAddToCart };
}

describe('#309 full item description', () => {
  it('opens the detail sheet when the dish name is tapped', () => {
    const { onViewDetail } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Sizzling Brownie/ }));
    expect(onViewDetail).toHaveBeenCalledWith(item);
  });

  it('tapping the name does not add to the cart', () => {
    const { onAddToCart } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Sizzling Brownie/ }));
    expect(onAddToCart).not.toHaveBeenCalled();
  });

  // The affordance is measured, not guessed from length: the same string clips or
  // does not depending on card width and the diner's font size. jsdom reports
  // every box as 0x0, so `clipped` is forced here — the measurement itself is
  // exercised by hand in a browser.
  it('offers Read more when the clamp is hiding text', () => {
    const { onViewDetail } = setup({ descriptionClippedForTest: true });
    fireEvent.click(screen.getByRole('button', { name: /read more/i }));
    expect(onViewDetail).toHaveBeenCalledWith(item);
  });

  it('shows no Read more when the description fits', () => {
    setup();
    expect(screen.queryByRole('button', { name: /read more/i })).toBeNull();
  });

  it('a compact row still reaches the sheet through the name', () => {
    const { onViewDetail } = setup({ compact: true });
    fireEvent.click(screen.getByRole('button', { name: /Sizzling Brownie/ }));
    expect(onViewDetail).toHaveBeenCalledWith(item);
  });

  it('renames the footer link to View details', () => {
    setup();
    expect(screen.getByRole('button', { name: 'View details' })).toBeTruthy();
  });

  it('a card with no onViewDetail renders the name as plain text', () => {
    render(<MenuItemCard item={item} cartQty={0} onAddToCart={() => {}} onSeeReviews={() => {}} />);
    expect(screen.queryByRole('button', { name: /Sizzling Brownie/ })).toBeNull();
    expect(screen.getByText('Sizzling Brownie')).toBeTruthy();
  });
});
