import { describe, it, expect } from 'vitest';
import { evaluateOffers } from '../offerEligibility.js';

// Fixed reference time: 2026-01-15 12:00:00 UTC in ms
const NOW = new Date('2026-01-15T12:00:00Z').getTime();

const PAST = new Date('2025-01-01T00:00:00Z').getTime();
const FUTURE = new Date('2027-01-01T00:00:00Z').getTime();

function makeOffer(overrides = {}) {
  return {
    _id: 'offer-1',
    label: 'Test Offer',
    code: 'TEST10',
    type: 'percentage',
    value: 20,
    isActive: true,
    startAt: PAST,
    endAt: FUTURE,
    minOrderAmount: 0,
    maxUses: null,
    usageCount: 0,
    itemIds: [],
    comboItems: [],
    comboPrice: 0,
    ...overrides,
  };
}

// items: [{ menuItemId, price, quantity }]
const ITEMS = [
  { menuItemId: 'item-1', price: 200, quantity: 1 },
  { menuItemId: 'item-2', price: 150, quantity: 2 },
];
const SUBTOTAL = 500; // 200*1 + 150*2

describe('evaluateOffers', () => {
  describe('percentage offer — eligible', () => {
    it('returns eligible:true with correct discountPreview', () => {
      const offers = [makeOffer({ type: 'percentage', value: 20 })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      expect(results).toHaveLength(1);
      const r = results[0];
      expect(r.eligible).toBe(true);
      // Math.round(500 * clamp(20,0,100) / 100) = Math.round(100) = 100
      expect(r.discountPreview).toBe(100);
      expect(r.reason).toBeFalsy();
    });

    it('clamps percentage > 100 to 100', () => {
      const offers = [makeOffer({ type: 'percentage', value: 150 })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      // Math.round(500 * 100/100) = 500; cap to subtotal 500 => 500
      expect(results[0].discountPreview).toBe(500);
      expect(results[0].eligible).toBe(true);
    });
  });

  describe('fixed offer — min order not met', () => {
    it('returns eligible:false with Add X more reason', () => {
      const offers = [makeOffer({ type: 'fixed', value: 100, minOrderAmount: 800 })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      const r = results[0];
      expect(r.eligible).toBe(false);
      expect(r.discountPreview).toBe(0);
      // min - applicable = 800 - 500 = 300
      expect(r.reason).toBe('Add ₹300 more');
    });
  });

  describe('fixed offer — eligible', () => {
    it('applies min(value, applicableSubtotal) capped to subtotal', () => {
      const offers = [makeOffer({ type: 'fixed', value: 100, minOrderAmount: 0 })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      const r = results[0];
      expect(r.eligible).toBe(true);
      // min(100, 500) = 100, cap to 500 => 100
      expect(r.discountPreview).toBe(100);
    });

    it('caps fixed discount to subtotal when value > subtotal', () => {
      const offers = [makeOffer({ type: 'fixed', value: 1000, minOrderAmount: 0 })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      // min(1000, 500) = 500, cap to 500 => 500
      expect(results[0].discountPreview).toBe(500);
    });
  });

  describe('expired offer', () => {
    it('returns eligible:false with "Not active now" when endAt is past', () => {
      const offers = [makeOffer({ endAt: PAST - 1 })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      const r = results[0];
      expect(r.eligible).toBe(false);
      expect(r.discountPreview).toBe(0);
      expect(r.reason).toMatch(/active/i);
    });

    it('returns eligible:false when isActive is false', () => {
      const offers = [makeOffer({ isActive: false })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      expect(results[0].eligible).toBe(false);
      expect(results[0].reason).toMatch(/active/i);
    });

    it('returns eligible:false when startAt is in the future', () => {
      const offers = [makeOffer({ startAt: FUTURE })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      expect(results[0].eligible).toBe(false);
      expect(results[0].reason).toMatch(/active/i);
    });
  });

  describe('usage limit reached', () => {
    it('returns eligible:false with "Usage limit reached"', () => {
      const offers = [makeOffer({ maxUses: 10, usageCount: 10 })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      const r = results[0];
      expect(r.eligible).toBe(false);
      expect(r.reason).toBe('Usage limit reached');
    });

    it('is eligible when usageCount < maxUses', () => {
      const offers = [makeOffer({ maxUses: 10, usageCount: 9 })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      expect(results[0].eligible).toBe(true);
    });

    it('is eligible when maxUses is null (unlimited)', () => {
      const offers = [makeOffer({ maxUses: null, usageCount: 9999 })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      expect(results[0].eligible).toBe(true);
    });
  });

  describe('combo offer', () => {
    it('returns eligible:false with "Combo items missing" when items absent', () => {
      const offers = [
        makeOffer({
          type: 'combo',
          comboItems: [
            { itemId: 'item-99', qty: 1 },
            { itemId: 'item-88', qty: 1 },
          ],
          comboPrice: 300,
        }),
      ];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      const r = results[0];
      expect(r.eligible).toBe(false);
      expect(r.reason).toBe('Combo items missing');
      expect(r.discountPreview).toBe(0);
    });

    it('returns eligible:false when combo item qty insufficient', () => {
      const offers = [
        makeOffer({
          type: 'combo',
          comboItems: [
            { itemId: 'item-1', qty: 5 }, // only 1 in cart
          ],
          comboPrice: 100,
        }),
      ];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      expect(results[0].eligible).toBe(false);
      expect(results[0].reason).toBe('Combo items missing');
    });

    it('returns eligible:true with comboItemTotal - comboPrice preview when items present', () => {
      // item-1 price=200 qty=1, item-2 price=150 qty=2
      const offers = [
        makeOffer({
          type: 'combo',
          comboItems: [
            { itemId: 'item-1', qty: 1 },
            { itemId: 'item-2', qty: 2 },
          ],
          comboPrice: 300,
        }),
      ];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      const r = results[0];
      expect(r.eligible).toBe(true);
      // comboItemTotal = 200*1 + 150*2 = 500; discount = max(0, 500-300) = 200; cap to subtotal 500 => 200
      expect(r.discountPreview).toBe(200);
    });

    it('caps combo discount to subtotal', () => {
      const offers = [
        makeOffer({
          type: 'combo',
          comboItems: [{ itemId: 'item-1', qty: 1 }],
          comboPrice: 0, // free => discount = 200, but subtotal=500 so still 200
        }),
      ];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      // comboItemTotal=200*1=200, discount=max(0,200-0)=200, cap to 500 => 200
      expect(results[0].discountPreview).toBe(200);
    });
  });

  describe('itemIds scoping', () => {
    it('scopes applicableSubtotal to matching items only', () => {
      // Only item-1 is in scope (price=200, qty=1 => applicable=200)
      const offers = [
        makeOffer({ type: 'percentage', value: 10, itemIds: ['item-1'] }),
      ];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      const r = results[0];
      expect(r.eligible).toBe(true);
      // Math.round(200 * 10/100) = 20; cap to subtotal 500 => 20
      expect(r.discountPreview).toBe(20);
    });

    it('fails minOrderAmount check against scoped subtotal', () => {
      // Only item-1 scoped => 200; minOrderAmount=300 => 300-200=100 short
      const offers = [
        makeOffer({
          type: 'percentage',
          value: 10,
          itemIds: ['item-1'],
          minOrderAmount: 300,
        }),
      ];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      const r = results[0];
      expect(r.eligible).toBe(false);
      expect(r.reason).toBe('Add ₹100 more');
    });
  });

  describe('output shape', () => {
    it('returns correct keys for each offer', () => {
      const offers = [makeOffer()];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      const r = results[0];
      expect(r).toHaveProperty('offerId');
      expect(r).toHaveProperty('label');
      expect(r).toHaveProperty('code');
      expect(r).toHaveProperty('type');
      expect(r).toHaveProperty('eligible');
      expect(r).toHaveProperty('discountPreview');
      expect(r).toHaveProperty('reason');
    });

    it('maps offer._id to offerId', () => {
      const offers = [makeOffer({ _id: 'abc-123' })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      expect(results[0].offerId).toBe('abc-123');
    });
  });

  describe('ISO date string parsing', () => {
    it('expired offer with endAt as ISO string in the past returns active:false', () => {
      // endAt is an ISO string representing a past date
      const offers = [makeOffer({ endAt: '2025-01-01T00:00:00Z' })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      const r = results[0];
      expect(r.active).toBe(false);
      expect(r.eligible).toBe(false);
      expect(r.discountPreview).toBe(0);
      expect(r.reason).toMatch(/Not active/i);
    });

    it('active offer with ISO string startAt in past and endAt in future is eligible', () => {
      const offers = [makeOffer({
        startAt: '2025-06-01T00:00:00Z',
        endAt: '2027-06-01T00:00:00Z',
      })];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      const r = results[0];
      expect(r.active).toBe(true);
      expect(r.eligible).toBe(true);
    });
  });

  describe('multiple offers', () => {
    it('returns one row per offer in same order', () => {
      const offers = [
        makeOffer({ _id: 'a', type: 'percentage', value: 10 }),
        makeOffer({ _id: 'b', type: 'fixed', value: 50, minOrderAmount: 600 }),
      ];
      const results = evaluateOffers(offers, ITEMS, SUBTOTAL, NOW);
      expect(results).toHaveLength(2);
      expect(results[0].offerId).toBe('a');
      expect(results[0].eligible).toBe(true);
      expect(results[1].offerId).toBe('b');
      expect(results[1].eligible).toBe(false);
    });
  });
});
