import { describe, it, expect } from 'vitest';
import { SETTINGS_CATEGORIES, getVisibleCategories } from '../settingsCategories.jsx';

const base = { _id: 'r1', segment: 'restro', settings: {}, plan: { tier: 'growth', isActive: true } };

describe('settings registry', () => {
  it('has 8 categories with stable ids', () => {
    expect(SETTINGS_CATEGORIES.map((c) => c.id)).toEqual(
      ['general', 'ordering', 'fast-pos', 'kitchen', 'billing', 'delivery', 'notifications', 'account']
    );
  });
  it('hides Delivery unless delivery is enabled', () => {
    const ids = getVisibleCategories(base).map((c) => c.id);
    expect(ids).not.toContain('delivery');
    const withDelivery = { ...base, settings: { deliveryEnabled: true } };
    expect(getVisibleCategories(withDelivery).map((c) => c.id)).toContain('delivery');
  });
  it('shows QSR/counter section only for qsr segment', () => {
    const general = getVisibleCategories(base).find((c) => c.id === 'general');
    expect(general.sections.find((s) => s.id === 'qsr-counter')).toBeUndefined();
    const qsr = getVisibleCategories({ ...base, segment: 'qsr' }).find((c) => c.id === 'general');
    expect(qsr.sections.find((s) => s.id === 'qsr-counter')).toBeTruthy();
  });
});
