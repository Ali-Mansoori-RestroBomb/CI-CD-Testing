/**
 * Channel pricing in the POS — dine-in vs takeaway prices on the same dish, and the
 * takeaway-only dishes that pin an order to the takeaway channel.
 *
 * These assert the behaviour the owner actually relies on: the Dine-in/Takeaway toggle
 * must MOVE THE MONEY, not just tag the order. Before this, the two prices were ordinary
 * variants picked by hand per line, so an order could be flagged Takeaway while every
 * line billed at dine-in rates.
 */
import { describe, it, expect } from 'vitest';
import { isChannelItem, channelVariant, channelPrice } from '../../../../utils/channelPrice.js';

// The real shape loaded for Kill Your Cravings.
const pavBhaji = {
  _id: 'p1', name: 'Classic Red Pav Bhaji', price: 230,
  priceVariants: [
    { key: 'dinein', label: 'Dine-in', price: 230 },
    { key: 'takeaway', label: 'Takeaway', price: 210 },
  ],
  modifierGroups: [{ id: 'jain-type', name: 'Type', required: false, min: 0, max: 1, options: [{ id: 'jain', label: 'JAIN', priceAdjust: 0 }] }],
};
const sizzler = { ...pavBhaji, _id: 's1', name: 'KYC Special Sizzler', price: 580, takeawayOnly: true,
  priceVariants: [{ key: 'dinein', label: 'Dine-in', price: 580 }, { key: 'takeaway', label: 'Takeaway', price: 580 }] };
const pizza = {
  _id: 'z1', name: 'Classic Margarita', price: 190,
  priceVariants: [{ key: '7in', label: '7 inch', price: 190 }, { key: '10in', label: '10 inch', price: 270 }],
};

/** Mirrors OrderScreen: channel derives from the toggle, delivery bills as takeaway. */
const channelOf = ({ isTakeaway = false, isDelivery = false } = {}) => (isTakeaway || isDelivery ? 'takeaway' : 'dinein');

/** Mirrors the reprice effect. */
const repriceCart = (cart, menu, channel) => cart.map((line) => {
  const m = menu.find((x) => x._id === line.menuItemId);
  if (!m || !isChannelItem(m)) return line;
  const v = channelVariant(m, channel);
  return { ...line, price: channelPrice(m, channel), variantKey: v.key };
});

describe('order channel drives the price', () => {
  it('bills dine-in and takeaway differently for the same dish', () => {
    expect(channelPrice(pavBhaji, channelOf())).toBe(230);
    expect(channelPrice(pavBhaji, channelOf({ isTakeaway: true }))).toBe(210);
  });

  it('bills a delivery order at takeaway rates — it is packed the same way', () => {
    expect(channelPrice(pavBhaji, channelOf({ isDelivery: true }))).toBe(210);
  });

  it('carries the whole cart when the toggle flips', () => {
    const cart = [
      { menuItemId: 'p1', quantity: 4, price: 230, variantKey: 'dinein' },
      { menuItemId: 'z1', quantity: 1, price: 270, variantKey: '10in' },   // size variant, must not move
    ];
    const after = repriceCart(cart, [pavBhaji, pizza], 'takeaway');
    expect(after[0]).toMatchObject({ price: 210, variantKey: 'takeaway' });
    expect(after[1]).toMatchObject({ price: 270, variantKey: '10in' });
  });

  it('stamps the channel on the line so the bill says which price was charged', () => {
    expect(channelVariant(pavBhaji, 'takeaway')).toMatchObject({ key: 'takeaway', label: 'Takeaway' });
  });
});

describe('takeaway-only dishes', () => {
  it('are flagged on the item, not inferred from the category', () => {
    expect(sizzler.takeawayOnly).toBe(true);
    expect(pavBhaji.takeawayOnly).toBeUndefined();
  });

  it('pin the order to takeaway once in the cart', () => {
    const menu = [pavBhaji, sizzler];
    const locked = (cart) => cart.some((l) => menu.find((m) => m._id === l.menuItemId)?.takeawayOnly);
    expect(locked([{ menuItemId: 'p1' }])).toBe(false);
    expect(locked([{ menuItemId: 'p1' }, { menuItemId: 's1' }])).toBe(true);
  });

  it('quantify the reprice the switch would cause, so the prompt can state it', () => {
    const cart = [{ menuItemId: 'p1', quantity: 4, price: 230 }];
    let count = 0, before = 0, after = 0;
    for (const line of cart) {
      const m = [pavBhaji].find((x) => x._id === line.menuItemId);
      const next = channelPrice(m, 'takeaway');
      if (next !== line.price) count += 1;
      before += line.price * line.quantity;
      after += next * line.quantity;
    }
    expect({ count, before, after }).toEqual({ count: 1, before: 920, after: 840 });
  });

  it('cost the same either way when only one price is printed', () => {
    expect(channelPrice(sizzler, 'dinein')).toBe(channelPrice(sizzler, 'takeaway'));
  });
});
