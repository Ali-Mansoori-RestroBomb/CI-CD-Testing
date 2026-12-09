import { describe, it, expect } from 'vitest';
import { activeSlots, slotTotal, sheetTotal, busiestSlot, topDish, maxQty } from './prepSheet.js';

const predictions = {
  Breakfast: [{ id: 'a', name: 'Americano', predicted_qty: 2, avg_qty: 2, confidence: 'low' }],
  Lunch: [
    { id: 'b', name: 'Omelette', predicted_qty: 5, avg_qty: 4, confidence: 'high' },
    { id: 'c', name: 'Pancakes', predicted_qty: 3, avg_qty: 2.5, confidence: 'medium' },
  ],
  Evening: [], // empty → not an active slot
};

describe('prepSheet helpers', () => {
  it('activeSlots keeps only non-empty slots, in canonical order', () => {
    expect(activeSlots(predictions)).toEqual(['Breakfast', 'Lunch']);
    expect(activeSlots(null)).toEqual([]);
  });

  it('slotTotal and sheetTotal sum predicted_qty', () => {
    expect(slotTotal(predictions.Lunch)).toBe(8);
    expect(sheetTotal(predictions)).toBe(10); // 2 + 8
  });

  it('busiestSlot is the slot with the largest total', () => {
    expect(busiestSlot(predictions)).toBe('Lunch');
    expect(busiestSlot({ A: [] })).toBeNull();
  });

  it('topDish is the single highest-quantity item', () => {
    expect(topDish(predictions)).toEqual({ name: 'Omelette', qty: 5, slot: 'Lunch' });
  });

  it('maxQty is the largest single quantity (never 0)', () => {
    expect(maxQty(predictions)).toBe(5);
    expect(maxQty({})).toBe(1);
  });
});
