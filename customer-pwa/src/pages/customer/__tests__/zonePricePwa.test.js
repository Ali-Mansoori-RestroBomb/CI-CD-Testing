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
