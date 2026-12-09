import { describe, it, expect } from 'vitest';
import { kitchenDisplayEnabled } from '../kitchenDisplay.js';

describe('kitchenDisplayEnabled', () => {
  it('is on for an outlet that uses a screen', () => {
    expect(kitchenDisplayEnabled({ settings: { kitchen: { mode: 'kds' } } })).toBe(true);
  });

  it('is off only for the explicit printed-tickets mode', () => {
    expect(kitchenDisplayEnabled({ settings: { kitchen: { mode: 'kot_only' } } })).toBe(false);
  });

  it('defaults to ON when the setting has never been touched', () => {
    // Every existing outlet is in this state. Defaulting to off here would blank
    // every kitchen screen in the estate on deploy.
    expect(kitchenDisplayEnabled({ settings: { kitchen: {} } })).toBe(true);
    expect(kitchenDisplayEnabled({ settings: {} })).toBe(true);
    expect(kitchenDisplayEnabled({})).toBe(true);
  });

  it('defaults to ON while the restaurant is still loading', () => {
    expect(kitchenDisplayEnabled(null)).toBe(true);
    expect(kitchenDisplayEnabled(undefined)).toBe(true);
  });

  it('defaults to ON for a value it does not recognise', () => {
    expect(kitchenDisplayEnabled({ settings: { kitchen: { mode: 'something_new' } } })).toBe(true);
  });
});
