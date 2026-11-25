// customer-pwa/src/components/menu/__tests__/MenuItemCard.compact.test.jsx
// TDD: compact menu rows behind flags.compactMenuRows.
// A compact row is the Swiggy/Zomato geometry: text left, smaller image right, ADD
// overlaying the image, and every tall conditional block (size chips, upgrade nudge,
// note field, the See reviews/View footer) moved into ItemDetailSheet.
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import MenuItemCard from '../MenuItemCard.jsx';

const baseItem = {
  _id: 'i1',
  name: 'Masala Fries',
  price: 120,
  category: 'Sides',
  isVeg: true,
  isAvailable: true,
  description: 'Crispy fries tossed in house masala with a squeeze of lime',
};

const itemWithSizes = {
  ...baseItem,
  _id: 'i2',
  name: 'Paneer Tikka',
  price: 180,
  priceVariants: [
    { key: 'half', label: 'Half', price: 120 },
    { key: 'full', label: 'Full', price: 180 },
  ],
};

function renderCard(props) {
  const defaults = {
    item: baseItem,
    effectivePrice: 120,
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

describe('MenuItemCard — compact rows', () => {
  it('puts the ADD control inside the image so it costs no extra row', () => {
    const { container } = renderCard({ compact: true });
    const media = container.querySelector('[data-testid="item-media"]');
    expect(media).toBeTruthy();
    expect(media.querySelector('button[aria-label="Add to cart"]')).toBeTruthy();
  });

  it('keeps the ADD control out of the image when not compact', () => {
    const { container } = renderCard({ compact: false });
    const media = container.querySelector('[data-testid="item-media"]');
    expect(media.querySelector('button[aria-label="Add to cart"]')).toBeNull();
    expect(container.querySelector('button[aria-label="Add to cart"]')).toBeTruthy();
  });

  it('shrinks the image from 128px to 96px in a compact row', () => {
    const { container: compact } = renderCard({ compact: true });
    expect(compact.querySelector('[data-testid="item-media"]').className).toContain('h-24');

    const { container: roomy } = renderCard({ compact: false });
    expect(roomy.querySelector('[data-testid="item-media"]').className).toContain('h-32');
  });

  it('drops the See reviews / View / note footer row in a compact row', () => {
    renderCard({ compact: true, dishSummary: { reviewCount: 12, avgRating: 4.3 } });
    expect(screen.queryByText('View')).toBeNull();
    expect(screen.queryByText('See reviews')).toBeNull();
    expect(screen.queryByLabelText('Add note')).toBeNull();
  });

  it('still shows the footer row when not compact', () => {
    renderCard({ compact: false, dishSummary: { reviewCount: 12, avgRating: 4.3 } });
    // #309 renamed this from 'View' — a 4-character link did not read as
    // 'the rest of the description is in here'.
    expect(screen.getByText('View details')).toBeTruthy();
    expect(screen.getByLabelText('Add note')).toBeTruthy();
  });
});

describe('MenuItemCard — compact rows send size variants to the sheet', () => {
  it('does not render inline size chips in a compact row', () => {
    renderCard({ item: itemWithSizes, effectivePrice: 120, compact: true });
    expect(screen.queryByText(/Half ₹120/)).toBeNull();
    expect(screen.queryByText(/Full ₹180/)).toBeNull();
  });

  it('renders inline size chips when not compact', () => {
    renderCard({ item: itemWithSizes, effectivePrice: 120, compact: false });
    expect(screen.getByText(/Half ₹120/)).toBeTruthy();
  });

  it('opens the detail sheet instead of adding when the dish has sizes', () => {
    const onAddToCart = vi.fn();
    const onViewDetail = vi.fn();
    renderCard({ item: itemWithSizes, effectivePrice: 120, compact: true, onAddToCart, onViewDetail });

    fireEvent.click(screen.getByLabelText('Add to cart'));

    expect(onViewDetail).toHaveBeenCalledWith(itemWithSizes);
    expect(onAddToCart).not.toHaveBeenCalled();
  });

  it('adds straight to the cart when the dish has no sizes', () => {
    const onAddToCart = vi.fn();
    const onViewDetail = vi.fn();
    renderCard({ compact: true, onAddToCart, onViewDetail });

    fireEvent.click(screen.getByLabelText('Add to cart'));

    expect(onAddToCart).toHaveBeenCalled();
    expect(onViewDetail).not.toHaveBeenCalled();
  });

  it('shows "onwards" pricing for a dish whose sizes live in the sheet', () => {
    renderCard({ item: itemWithSizes, effectivePrice: 120, compact: true });
    expect(screen.getByText(/onwards/)).toBeTruthy();
  });

  it('leaves legacy AC/non-AC zone variants on their existing direct-add path', () => {
    // A legacy zone item carries its AC / non-AC prices AS variants; the table
    // picks between them, so a compact row adds straight to the cart.
    const legacyZoneItem = {
      ...baseItem,
      _id: 'i3',
      variantType: 'zone',
      priceVariants: [
        { key: 'non_ac', label: 'Non-AC', price: 150 },
        { key: 'ac', label: 'AC', price: 180 },
      ],
    };
    const onAddToCart = vi.fn();
    const onViewDetail = vi.fn();
    renderCard({
      item: legacyZoneItem,
      effectivePrice: 180,
      compact: true,
      tablePriceZone: 'ac',
      showVariantSelector: false,
      onAddToCart,
      onViewDetail,
    });

    fireEvent.click(screen.getByLabelText('Add to cart'));

    expect(onAddToCart).toHaveBeenCalled();
    expect(onViewDetail).not.toHaveBeenCalled();
  });

  it('sends real sizes to the sheet at an AC table too (9 Teas: pizza sizes were unpickable)', () => {
    const onAddToCart = vi.fn();
    const onViewDetail = vi.fn();
    renderCard({
      item: itemWithSizes,
      effectivePrice: 180,
      compact: true,
      tablePriceZone: 'ac',
      showVariantSelector: true,
      onAddToCart,
      onViewDetail,
    });

    fireEvent.click(screen.getByLabelText('Add to cart'));

    expect(onViewDetail).toHaveBeenCalled();
    expect(onAddToCart).not.toHaveBeenCalled();
  });
});
