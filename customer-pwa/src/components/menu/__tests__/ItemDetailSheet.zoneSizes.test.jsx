// 9 Teas 2026-10-22: the detail sheet labelled pizza sizes with their non-AC price
// ("6\" — ₹99") on an AC table while its Add button said ₹110.
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../api.js', () => ({ trackUpsell: vi.fn(() => Promise.resolve()) }));
import ItemDetailSheet from '../ItemDetailSheet.jsx';
import { computeEffectivePrice } from '../../../utils/effectivePrice.js';

const retroQueen = {
  _id: 'rq', name: 'Retro Queen (Margherita)', price: 99, isVeg: true, isAvailable: true,
  variantType: 'portion', zonePricingMode: 'explicit',
  priceVariants: [
    { key: '6in', label: '6"', price: 99, zonePrices: [{ zone: 'ac', price: 110 }] },
    { key: '8in', label: '8"', price: 130, zonePrices: [{ zone: 'ac', price: 140 }] },
  ],
};
const acPrice = (v) => computeEffectivePrice(retroQueen, 'ac', undefined, v, 'ac');

function renderSheet(onVariantSelect = vi.fn()) {
  render(
    <ItemDetailSheet
      item={retroQueen}
      effectivePrice={acPrice(null)}
      quantity={1}
      instructionValue=""
      selectedVariant={null}
      showVariantSelector
      priceForVariant={acPrice}
      onQuantityChange={vi.fn()}
      onInstructionChange={vi.fn()}
      onVariantSelect={onVariantSelect}
      onAddToCart={vi.fn()}
      onClose={vi.fn()}
    />
  );
  return onVariantSelect;
}

describe('ItemDetailSheet — size prices on an AC table', () => {
  it('labels each size with its AC price', () => {
    renderSheet();
    expect(screen.getByRole('button', { name: /6" — ₹110/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /8" — ₹140/ })).toBeInTheDocument();
  });

  it('hands the chosen size up with its AC price', () => {
    const onVariantSelect = renderSheet();
    fireEvent.click(screen.getByRole('button', { name: /8" — ₹140/ }));
    expect(onVariantSelect).toHaveBeenCalledWith('rq', { key: '8in', label: '8"', price: 140 });
  });
});
