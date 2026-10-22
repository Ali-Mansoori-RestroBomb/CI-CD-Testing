// 9 Teas 2026-10-22: on an AC table a pizza went into the cart at its NON-AC size
// price (₹99) while the server billed the AC price (₹110). The card hid the size
// chips whenever the table had a zone and added the first size at its raw price.
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import MenuItemCard from '../MenuItemCard.jsx';
import { computeEffectivePrice } from '../../../utils/effectivePrice.js';

const retroQueen = {
  _id: 'rq',
  name: 'Retro Queen (Margherita)',
  price: 99,
  category: 'Pizza',
  isVeg: true,
  isAvailable: true,
  variantType: 'portion',
  zonePricingMode: 'explicit',
  priceVariants: [
    { key: '6in', label: '6"', price: 99, zonePrices: [{ zone: 'ac', price: 110 }] },
    { key: '8in', label: '8"', price: 130, zonePrices: [{ zone: 'ac', price: 140 }] },
  ],
};

function renderCard({ zone, selectedVariant = null, onAddToCart = vi.fn(), compact = false }) {
  const tableZone = zone === 'ac' ? 'ac' : null;
  render(
    <MenuItemCard
      item={retroQueen}
      effectivePrice={computeEffectivePrice(retroQueen, tableZone, undefined, selectedVariant, zone)}
      cartQty={0}
      instructions=""
      showVariantSelector={false}
      selectedVariant={selectedVariant}
      dishSummary={null}
      isSuggested={false}
      isBestseller={false}
      orderCount={null}
      tablePriceZone={zone}
      priceForVariant={(v) => computeEffectivePrice(retroQueen, tableZone, undefined, v, zone)}
      onAddToCart={onAddToCart}
      onSetInstruction={vi.fn()}
      onVariantSelect={vi.fn()}
      onSeeReviews={vi.fn()}
      onViewDetail={vi.fn()}
      compact={compact}
    />
  );
  return onAddToCart;
}

describe('MenuItemCard — sizes on an AC / non-AC table', () => {
  it('shows the size chips on an AC table, priced at the AC size price', () => {
    renderCard({ zone: 'ac' });
    expect(screen.getByRole('button', { name: /6" ₹110/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /8" ₹140/ })).toBeInTheDocument();
  });

  it('adds the first size at its AC price on an AC table — the price the server bills', () => {
    const onAdd = renderCard({ zone: 'ac' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add to cart' })[0]);
    expect(onAdd).toHaveBeenCalledWith(expect.anything(), 1, 110, '6in', '6"');
  });

  it('adds a chosen size at its AC price', () => {
    const onAdd = renderCard({ zone: 'ac', selectedVariant: { key: '8in', label: '8"', price: 130 } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add to cart' })[0]);
    expect(onAdd).toHaveBeenCalledWith(expect.anything(), 1, 140, '8in', '8"');
  });

  it('keeps the plain size prices on a non-AC table', () => {
    const onAdd = renderCard({ zone: 'non_ac' });
    expect(screen.getByRole('button', { name: /6" ₹99/ })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Add to cart' })[0]);
    expect(onAdd).toHaveBeenCalledWith(expect.anything(), 1, 99, '6in', '6"');
  });

  it('quotes the cheapest size at its AC price in a compact row ("from" price)', () => {
    renderCard({ zone: 'ac', compact: true });
    expect(screen.getByText((_, el) => el?.tagName === 'SPAN' && /^₹110 onwards/.test(el.textContent))).toBeInTheDocument();
  });
});
