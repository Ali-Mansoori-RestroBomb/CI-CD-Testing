import { describe, it, expect } from 'vitest';
import { isChannelItem, channelVariant, channelPrice } from '../../../utils/channelPrice.js';
import { channelFor } from '../../../utils/serviceTypes.js';

/**
 * Dine-in / takeaway prices are not a size choice.
 *
 * SpotMap already resolved them from the order's own mode. Fast POS and
 * take-order did not — they saw two `priceVariants` and rendered a picker, so
 * every one of Kill your cravings' 40 items asked staff to choose "Dine-in" or
 * "Takeaway" on every line, and the mode toggle above did nothing to the price.
 */
const KYC = [
  { _id: '1', name: 'Classic Red Pav Bhaji', price: 230, priceVariants: [
    { key: 'dinein', label: 'Dine-in', price: 230 },
    { key: 'takeaway', label: 'Takeaway', price: 210 },
  ] },
  { _id: '2', name: 'Butter Naan', price: 90, priceVariants: [
    { key: 'dinein', label: 'Dine-in', price: 90 },
    { key: 'takeaway', label: 'Takeaway', price: 90 },
  ] },
];

const SIZED = { _id: '3', name: 'Cold Coffee', price: 120, priceVariants: [
  { key: 'small', label: 'Small', price: 120 },
  { key: 'large', label: 'Large', price: 160 },
] };

const PLAIN = { _id: '4', name: 'Chaas', price: 60 };

// The exact expression both pages now use.
const pricingChannelFor = (serviceChannel) => (serviceChannel === 'dine_in' ? 'dinein' : 'takeaway');

describe('what opens a picker', () => {
  it('a channel-priced item does NOT', () => {
    expect(isChannelItem(KYC[0])).toBe(true);
  });

  it('a genuinely sized item still does', () => {
    expect(isChannelItem(SIZED)).toBe(false);
    expect(SIZED.priceVariants.length > 0 && !isChannelItem(SIZED)).toBe(true);
  });

  it('a plain item does not', () => {
    expect(isChannelItem(PLAIN)).toBe(false);
    expect((PLAIN.priceVariants?.length ?? 0) > 0).toBe(false);
  });
});

describe('price follows the order mode', () => {
  it('dine-in takes the dine-in price', () => {
    const c = pricingChannelFor(channelFor({ isTakeaway: false }));
    expect(c).toBe('dinein');
    expect(channelPrice(KYC[0], c)).toBe(230);
    expect(channelVariant(KYC[0], c).label).toBe('Dine-in');
  });

  it('takeaway takes the takeaway price', () => {
    const c = pricingChannelFor(channelFor({ isTakeaway: true }));
    expect(c).toBe('takeaway');
    expect(channelPrice(KYC[0], c)).toBe(210);
  });

  it('delivery is priced as takeaway — a delivered dish is packed too', () => {
    const c = pricingChannelFor(channelFor({ isDelivery: true }));
    expect(c).toBe('takeaway');
    expect(channelPrice(KYC[0], c)).toBe(210);
  });

  it('an item with no gap prices the same either way', () => {
    expect(channelPrice(KYC[1], 'dinein')).toBe(90);
    expect(channelPrice(KYC[1], 'takeaway')).toBe(90);
  });

  it('returns null for a non-channel item, so the caller falls back to item.price', () => {
    expect(channelPrice(SIZED, 'takeaway')).toBeNull();
    expect(channelPrice(PLAIN, 'takeaway')).toBeNull();
    expect(channelPrice(PLAIN, 'takeaway') ?? PLAIN.price).toBe(60);
  });
});

describe('the grid price, which used to show the base price in every mode', () => {
  it('shows the takeaway price in takeaway mode', () => {
    // item.price is the DINE-IN price on these rows, so displaying it raw
    // showed ₹230 while the order would bill ₹210.
    const c = 'takeaway';
    expect(KYC[0].price).toBe(230);
    expect(channelPrice(KYC[0], c) ?? KYC[0].price).toBe(210);
  });
});

describe('re-pricing the cart when the mode flips', () => {
  it('moves a channel line and leaves a sized line alone', () => {
    const menuById = new Map([...KYC, SIZED].map((m) => [m._id, m]));
    const cart = [
      { menuItemId: '1', price: 230, variantKey: 'dinein' },
      { menuItemId: '3', price: 160, variantKey: 'large' },
    ];
    const next = cart.map((line) => {
      const m = menuById.get(line.menuItemId);
      if (!m || !isChannelItem(m)) return line;
      const v = channelVariant(m, 'takeaway');
      return { ...line, price: channelPrice(m, 'takeaway'), variantKey: v.key, variantLabel: v.label };
    });
    expect(next[0]).toMatchObject({ price: 210, variantKey: 'takeaway' });
    expect(next[1]).toEqual(cart[1]); // untouched
  });
});
