import { describe, it, expect } from 'vitest';
import { ACTION_PRESETS, activePreset, presetLabel } from './ordersFilters.js';

describe('ordersFilters', () => {
  it('activePreset matches a preset from (status, payment) and clears otherwise', () => {
    expect(activePreset('pending_approval', '')).toBe('needs_approval');
    expect(activePreset('received,preparing', '')).toBe('in_kitchen');
    expect(activePreset('served,delivered', 'unpaid')).toBe('to_settle');
    expect(activePreset('served,delivered', '')).toBeNull(); // needs the unpaid payment
    expect(activePreset('', '')).toBeNull();
    expect(activePreset('received', '')).toBeNull(); // a single status from the dropdown isn't a preset
  });

  it('every preset round-trips through activePreset', () => {
    for (const p of ACTION_PRESETS) {
      expect(activePreset(p.status, p.payment)).toBe(p.key);
    }
  });

  it('presetLabel returns the human label', () => {
    expect(presetLabel('to_settle')).toBe('To settle');
    expect(presetLabel('needs_approval')).toBe('Needs approval');
  });
});
