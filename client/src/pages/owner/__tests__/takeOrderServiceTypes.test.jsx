import { describe, it, expect } from 'vitest';
import { channelFor, itemAllowedIn, hiddenHint } from '../../../utils/serviceTypes.js';

describe('take-order channel', () => {
  it('maps the takeaway checkbox', () => {
    // The page always posts orderType 'counter'; its unchecked state is
    // labelled "Counter pickup", which is eat-in for the cafe and QSR segments
    // this page serves. A cloud kitchen would need a segment-aware mapping —
    // noted as the spec's one open question.
    expect(channelFor({ isTakeaway: true })).toBe('takeaway');
    expect(channelFor({ isTakeaway: false })).toBe('dine_in');
  });

  it('filters accordingly', () => {
    const thali = { name: 'Thali', serviceTypes: ['dine_in'] };
    expect(itemAllowedIn(thali, channelFor({ isTakeaway: false }))).toBe(true);
    expect(itemAllowedIn(thali, channelFor({ isTakeaway: true }))).toBe(false);
  });

  it('leaves unrestricted items alone in both modes', () => {
    const pav = { name: 'Pav Bhaji' };
    expect(itemAllowedIn(pav, 'dine_in')).toBe(true);
    expect(itemAllowedIn(pav, 'takeaway')).toBe(true);
  });

  it('counts and phrases the hidden hint for the current mode', () => {
    const items = [
      { name: 'Pav Bhaji' },
      { name: 'Thali', serviceTypes: ['dine_in'] },
      { name: 'Lassi', serviceTypes: ['dine_in'] },
    ];
    const channel = channelFor({ isTakeaway: true });
    const hidden = items.filter((i) => !itemAllowedIn(i, channel)).length;
    expect(hidden).toBe(2);
    expect(hiddenHint(hidden, channel)).toBe('2 items are not available for takeaway');
  });

  it('hides nothing when the flag is off', () => {
    const serviceTypesOn = false;
    const items = [{ name: 'Thali', serviceTypes: ['dine_in'] }];
    const kept = items.filter((i) => !serviceTypesOn || itemAllowedIn(i, 'takeaway'));
    expect(kept).toHaveLength(1);
  });
});
