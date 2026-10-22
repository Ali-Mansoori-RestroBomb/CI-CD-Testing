// customer-pwa/src/pages/customer/__tests__/zonePricePwa.test.js
// TDD Task 5: PWA computes zone-correct effective price via resolveZonePrice.
// Imports computeEffectivePrice from effectivePrice.js — which does NOT exist yet.
// These tests FAIL before implementation (module-not-found), then PASS after.
// Run: (from customer-pwa/) npx vitest run src/pages/customer/__tests__/zonePricePwa.test.js

import { describe, it, expect } from 'vitest';
import { computeEffectivePrice } from '../../../utils/effectivePrice.js';

// ── fixtures ─────────────────────────────────────────────────────────────────

const EXPLICIT_NOSIZE = {
  _id: 'i1',
  name: 'Latte',
  price: 100,
  zonePricingMode: 'explicit',
  zonePrices: [{ zone: 'ac', price: 130 }],
};

const EXPLICIT_SIZE = {
  _id: 'i2',
  name: 'Cappuccino',
  price: 100,
  zonePricingMode: 'explicit',
  priceVariants: [
    { key: 'sm', label: 'Small', price: 100, zonePrices: [{ zone: 'ac', price: 130 }] },
    { key: 'lg', label: 'Large', price: 150, zonePrices: [{ zone: 'ac', price: 190 }] },
  ],
};

const INHERIT = {
  _id: 'i3',
  name: 'Tea',
  price: 50,
  zonePricingMode: 'inherit',
};

const LEGACY_ZONE = {
  _id: 'i4',
  name: 'Masala Chai',
  price: 60,
  // No zonePricingMode — legacy path
  priceVariants: [
    { key: 'ac', label: 'AC', price: 80 },
    { key: 'non_ac', label: 'Non-AC', price: 60 },
  ],
};

const GLOBAL_CFG = { ac: { type: 'percent', value: 10 } };

describe('PWA computeEffectivePrice — zone×size (Task 5 TDD)', () => {
  // ── AC dine-in: explicit no-size ──────────────────────────────────────────

  it('AC table: explicit no-size item → AC price', () => {
    expect(computeEffectivePrice(EXPLICIT_NOSIZE, 'ac', undefined, null, 'ac')).toBe(130);
  });

  it('delivery (zone=null): explicit no-size item → base price', () => {
    expect(computeEffectivePrice(EXPLICIT_NOSIZE, null, undefined, null, null)).toBe(100);
  });

  // ── AC dine-in: explicit size ─────────────────────────────────────────────

  it('AC table: explicit size item (first variant default) → first-variant AC price', () => {
    expect(computeEffectivePrice(EXPLICIT_SIZE, 'ac', undefined, null, 'ac')).toBe(130);
  });

  it('AC table: explicit size item with selected Large → large AC price', () => {
    const lg = EXPLICIT_SIZE.priceVariants[1];
    expect(computeEffectivePrice(EXPLICIT_SIZE, 'ac', undefined, lg, 'ac')).toBe(190);
  });

  it('delivery: explicit size item (first variant default) → base price', () => {
    expect(computeEffectivePrice(EXPLICIT_SIZE, null, undefined, null, null)).toBe(100);
  });

  // ── Inherit with global markup ─────────────────────────────────────────────

  it('AC table: inherit item with global +10% → ₹55', () => {
    expect(computeEffectivePrice(INHERIT, 'ac', GLOBAL_CFG, null, 'ac')).toBe(55);
  });

  it('no global markup: inherit item at AC table → base price', () => {
    expect(computeEffectivePrice(INHERIT, 'ac', undefined, null, 'ac')).toBe(50);
  });

  // ── offerPrice overlay ─────────────────────────────────────────────────────

  it('offerPrice wins when strictly lower than zone-resolved price', () => {
    const item = { ...EXPLICIT_NOSIZE, offerPrice: 90 };
    expect(computeEffectivePrice(item, 'ac', undefined, null, 'ac')).toBe(90);
  });

  it('offerPrice does NOT win when not strictly lower', () => {
    const item = { ...EXPLICIT_NOSIZE, offerPrice: 140 };
    expect(computeEffectivePrice(item, 'ac', undefined, null, 'ac')).toBe(130);
  });

  // ── Legacy backward-compat ────────────────────────────────────────────────

  it('legacy ac/non_ac item at AC table → AC variant price (backward compat)', () => {
    expect(computeEffectivePrice(LEGACY_ZONE, 'ac', undefined, null, 'ac')).toBe(80);
  });

  it('legacy ac/non_ac item at non-AC table (tablePriceZone=non_ac) → non-AC price', () => {
    expect(computeEffectivePrice(LEGACY_ZONE, null, undefined, null, 'non_ac')).toBe(60);
  });
});

// ── 9 Teas 2026-10-22: a size chosen in the app is stored as {key,label,price} —
// WITHOUT that size's zonePrices. Resolving against that bare object fell back to
// the size's non-AC price on an AC table (cart ₹99, bill ₹110).
describe('a selected size is resolved by its key against the real variant row', () => {
  const bareLarge = { key: 'lg', label: 'Large', price: 150 };

  it('charges the AC price of the chosen size on an AC table', () => {
    expect(computeEffectivePrice(EXPLICIT_SIZE, 'ac', undefined, bareLarge, 'ac')).toBe(190);
  });

  it('charges the plain size price on a non-AC table', () => {
    expect(computeEffectivePrice(EXPLICIT_SIZE, null, undefined, bareLarge, 'non_ac')).toBe(150);
  });

  it('falls back to the passed object when the key matches no size', () => {
    expect(computeEffectivePrice(EXPLICIT_SIZE, 'ac', undefined, { key: 'xl', price: 170 }, 'ac')).toBe(170);
  });
});

// 9 Teas 2026-10-22: every dine-in table there is AC or non-AC, and the size
// picker was hidden whenever the table had a zone — so a pizza could only ever be
// ordered at its first size. Hide the picker only for LEGACY zone items, whose
// "variants" are the AC / non-AC prices themselves.
import { canChooseSize } from '../../../utils/effectivePrice.js';

describe('canChooseSize — when the customer gets a size picker', () => {
  const pizza = { variantType: 'portion', priceVariants: [{ key: '6in', price: 99 }, { key: '8in', price: 130 }] };
  const legacyZone = { variantType: 'zone', priceVariants: [{ key: 'ac', price: 80 }, { key: 'non_ac', price: 70 }] };
  const legacyKeysNoType = { priceVariants: [{ key: 'ac', price: 80 }, { key: 'non_ac', price: 70 }] };

  it('lets a customer pick a pizza size at an AC table', () => {
    expect(canChooseSize(pizza, 'ac')).toBe(true);
  });
  it('lets a customer pick a pizza size at a non-AC table', () => {
    expect(canChooseSize(pizza, 'non_ac')).toBe(true);
  });
  it('still hides AC / non-AC "variants" at a zoned table — the table picks those', () => {
    expect(canChooseSize(legacyZone, 'ac')).toBe(false);
    expect(canChooseSize(legacyKeysNoType, 'non_ac')).toBe(false);
  });
  it('keeps the old delivery rule: zone items get no picker, sizes do', () => {
    expect(canChooseSize(legacyZone, null, { deliveryOnly: true })).toBe(false);
    expect(canChooseSize(pizza, null, { deliveryOnly: true })).toBe(true);
  });
  it('shows a picker with no zone at all (counter / takeaway), as before', () => {
    expect(canChooseSize(legacyZone, null)).toBe(true);
  });
});
