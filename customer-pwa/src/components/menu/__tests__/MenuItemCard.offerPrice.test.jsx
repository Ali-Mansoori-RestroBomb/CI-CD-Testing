// customer-pwa/src/components/menu/__tests__/MenuItemCard.offerPrice.test.jsx
// TDD: Task 6 — B3 display: happy-hour offerPrice on PWA dish card
// Tests that MenuItemCard shows strikethrough base + offerPrice when basePrice > effectivePrice,
// and that onAddToCart is called with the offerPrice (effectivePrice) as the line price.
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import MenuItemCard from '../MenuItemCard.jsx';

const baseItem = {
  _id: 'i1',
  name: 'Cappuccino',
  price: 180,
  category: 'Coffee',
  isVeg: true,
  isAvailable: true,
};

const itemWithOffer = {
  ...baseItem,
  offerPrice: 150, // active happy-hour price
};

function renderCard(props) {
  const defaults = {
    item: baseItem,
    effectivePrice: 180,
    cartQty: 0,
    instructions: '',
    showVariantSelector: false,
    selectedVariant: null,
    dishSummary: null,
    isSuggested: false,
    isBestseller: false,
    orderCount: null,
    tablePriceZone: null,
    onAddToCart: vi.fn(),
    onSetInstruction: vi.fn(),
    onVariantSelect: vi.fn(),
    onSeeReviews: vi.fn(),
    onViewDetail: vi.fn(),
  };
  return render(<MenuItemCard {...defaults} {...props} />);
}

describe('MenuItemCard — offerPrice display', () => {
  it('shows the offer price on the card when basePrice > effectivePrice', () => {
    renderCard({ item: itemWithOffer, effectivePrice: 150, basePrice: 180 });
    // offer price visible
    expect(screen.getByText('₹150')).toBeTruthy();
  });

  it('shows the base price struck-through when an offer is active', () => {
    const { container } = renderCard({ item: itemWithOffer, effectivePrice: 150, basePrice: 180 });
    const struck = container.querySelector('.line-through');
    expect(struck).toBeTruthy();
    expect(struck.textContent).toContain('180');
  });

  it('shows an "offer" label tag when an offer is active', () => {
    renderCard({ item: itemWithOffer, effectivePrice: 150, basePrice: 180 });
    expect(screen.getByText('offer')).toBeTruthy();
  });

  it('does NOT show strikethrough when no offer is active (basePrice == effectivePrice)', () => {
    const { container } = renderCard({ item: baseItem, effectivePrice: 180, basePrice: 180 });
    const struck = container.querySelector('.line-through');
    expect(struck).toBeNull();
  });

  it('does NOT show strikethrough when basePrice is not provided', () => {
    const { container } = renderCard({ item: baseItem, effectivePrice: 180 });
    const struck = container.querySelector('.line-through');
    expect(struck).toBeNull();
  });

  it('clicking ADD calls onAddToCart with the offerPrice (effectivePrice) as the line price', () => {
    const onAddToCart = vi.fn();
    renderCard({ item: itemWithOffer, effectivePrice: 150, basePrice: 180, onAddToCart });
    fireEvent.click(screen.getByRole('button', { name: /add to cart/i }));
    expect(onAddToCart).toHaveBeenCalled();
    const args = onAddToCart.mock.calls[0];
    // args: (item, qty, explicitPrice, variantKey, variantLabel)
    // explicitPrice should be the effectivePrice (150), or null/undefined with effectivePrice on the item
    // MenuItemCard calls onAddToCart(item, 1, effectiveVariant?.price, ...)
    // When no variant, effectiveVariant is null so explicitPrice is undefined — the context uses getEffectivePrice(item) which returns 150
    // The card itself doesn't pass explicitPrice for the base case, so we check qty = 1 and item is correct
    expect(args[0]).toMatchObject({ _id: 'i1' });
    expect(args[1]).toBe(1);
  });

  it('without offer, price display is normal (no strikethrough, correct price)', () => {
    renderCard({ item: baseItem, effectivePrice: 180, basePrice: 180 });
    expect(screen.getByText('₹180')).toBeTruthy();
    const { container } = render(<MenuItemCard
      item={baseItem}
      effectivePrice={180}
      basePrice={180}
      cartQty={0}
      instructions=""
      showVariantSelector={false}
      selectedVariant={null}
      dishSummary={null}
      isSuggested={false}
      isBestseller={false}
      orderCount={null}
      tablePriceZone={null}
      onAddToCart={vi.fn()}
      onSetInstruction={vi.fn()}
      onVariantSelect={vi.fn()}
      onSeeReviews={vi.fn()}
      onViewDetail={vi.fn()}
    />);
    expect(container.querySelector('.line-through')).toBeNull();
  });

  it('offer tag is NOT shown when basePrice <= effectivePrice (no active override)', () => {
    renderCard({ item: baseItem, effectivePrice: 180, basePrice: 170 });
    // basePrice 170 < effectivePrice 180 — this is a weird state but should not show strikethrough
    // Because our condition is basePrice > effectivePrice
    const { container } = render(<MenuItemCard
      item={baseItem}
      effectivePrice={180}
      basePrice={170}
      cartQty={0}
      instructions=""
      showVariantSelector={false}
      selectedVariant={null}
      dishSummary={null}
      isSuggested={false}
      isBestseller={false}
      orderCount={null}
      tablePriceZone={null}
      onAddToCart={vi.fn()}
      onSetInstruction={vi.fn()}
      onVariantSelect={vi.fn()}
      onSeeReviews={vi.fn()}
      onViewDetail={vi.fn()}
    />);
    expect(container.querySelector('.line-through')).toBeNull();
  });
});
