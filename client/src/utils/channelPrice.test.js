import { describe, it, expect } from 'vitest';
import { isChannelItem, channelVariant, channelPrice, CHANNEL_KEYS } from './channelPrice.js';

const pavBhaji = {
  _id: 'p1', name: 'Classic Red Pav Bhaji', price: 230,
  priceVariants: [
    { key: 'dinein', label: 'Dine-in', price: 230 },
    { key: 'takeaway', label: 'Takeaway', price: 210 },
  ],
};
const sizzler = {
  _id: 's1', name: 'KYC Special Sizzler', price: 580, takeawayOnly: true,
  priceVariants: [
    { key: 'dinein', label: 'Dine-in', price: 580 },
    { key: 'takeaway', label: 'Takeaway', price: 580 },
  ],
};
const sizeItem = {
  _id: 'z1', name: 'Pizza', price: 190,
  priceVariants: [
    { key: '7in', label: '7 inch', price: 190 },
    { key: '10in', label: '10 inch', price: 270 },
  ],
};
const zoneItem = {
  _id: 'a1', name: 'Chai', price: 60,
  priceVariants: [{ key: 'ac', label: 'AC', price: 70 }, { key: 'non_ac', label: 'Non-AC', price: 60 }],
};
const flat = { _id: 'f1', name: 'Lassi', price: 90 };

describe('isChannelItem', () => {
  it('recognises dine-in/takeaway variants', () => {
    expect(isChannelItem(pavBhaji)).toBe(true);
    expect(isChannelItem(sizzler)).toBe(true);
  });

  it('does not mistake size or zone variants for channel ones', () => {
    expect(isChannelItem(sizeItem)).toBe(false);
    expect(isChannelItem(zoneItem)).toBe(false);
    expect(isChannelItem(flat)).toBe(false);
  });

  it('is safe on junk input', () => {
    expect(isChannelItem(null)).toBe(false);
    expect(isChannelItem({})).toBe(false);
    expect(isChannelItem({ priceVariants: 'nope' })).toBe(false);
  });

  it('exposes the two keys it keys off', () => {
    expect(CHANNEL_KEYS).toEqual(['dinein', 'takeaway']);
  });
});

describe('channelVariant', () => {
  it('picks the variant matching the order channel', () => {
    expect(channelVariant(pavBhaji, 'takeaway')).toMatchObject({ key: 'takeaway', price: 210 });
    expect(channelVariant(pavBhaji, 'dinein')).toMatchObject({ key: 'dinein', price: 230 });
  });

  it('falls back to dine-in for an unknown channel rather than returning nothing', () => {
    expect(channelVariant(pavBhaji, 'delivery')).toMatchObject({ key: 'dinein', price: 230 });
  });

  it('returns null for non-channel items so callers keep their existing path', () => {
    expect(channelVariant(sizeItem, 'takeaway')).toBeNull();
    expect(channelVariant(flat, 'takeaway')).toBeNull();
  });
});

describe('channelPrice', () => {
  it('prices by channel', () => {
    expect(channelPrice(pavBhaji, 'takeaway')).toBe(210);
    expect(channelPrice(pavBhaji, 'dinein')).toBe(230);
  });

  it('gives the same number both ways when the card prints one price', () => {
    expect(channelPrice(sizzler, 'dinein')).toBe(580);
    expect(channelPrice(sizzler, 'takeaway')).toBe(580);
  });

  it('returns null for non-channel items', () => {
    expect(channelPrice(sizeItem, 'takeaway')).toBeNull();
    expect(channelPrice(flat, 'dinein')).toBeNull();
  });

  it('falls back to the item price when the matching variant has no price', () => {
    const broken = { _id: 'b1', price: 100, priceVariants: [{ key: 'dinein', label: 'Dine-in' }, { key: 'takeaway', label: 'Takeaway', price: 90 }] };
    expect(channelPrice(broken, 'dinein')).toBe(100);
    expect(channelPrice(broken, 'takeaway')).toBe(90);
  });
});
