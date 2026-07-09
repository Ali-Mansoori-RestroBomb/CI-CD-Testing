import { describe, it, expect } from 'vitest';
import { SETTINGS_CATEGORIES, getVisibleCategories } from '../settingsCategories.jsx';

const base = { _id: 'r1', segment: 'restro', settings: {}, plan: { tier: 'growth', isActive: true } };

describe('settings registry', () => {
  it('has stable category ids', () => {
    expect(SETTINGS_CATEGORIES.map((c) => c.id)).toEqual(
      ['general', 'ordering', 'upsell', 'fast-pos', 'kitchen', 'billing', 'delivery', 'notifications', 'account', 'whatsapp', 'offline', 'kiosk']
    );
  });

  it('exposes Upsell as its own category (gated on the upsell plan feature)', () => {
    const upsell = getVisibleCategories(base).find((c) => c.id === 'upsell');
    expect(upsell).toBeTruthy();
    expect(upsell.sections.map((s) => s.id)).toContain('upsell');
    // not buried under ordering anymore
    const ordering = getVisibleCategories(base).find((c) => c.id === 'ordering');
    expect(ordering.sections.find((s) => s.id === 'upsell')).toBeUndefined();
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

  it('hides table-sessions and pwa-approval for cloud_kitchen', () => {
    const ck = { ...base, segment: 'cloud_kitchen' };
    const ordering = getVisibleCategories(ck).find((c) => c.id === 'ordering');
    const ids = (ordering?.sections ?? []).map((s) => s.id);
    expect(ids).not.toContain('table-sessions');
    expect(ids).not.toContain('pwa-approval');
  });

  it('shows table-sessions and pwa-approval for restro segment', () => {
    const ordering = getVisibleCategories(base).find((c) => c.id === 'ordering');
    const ids = ordering.sections.map((s) => s.id);
    expect(ids).toContain('table-sessions');
    expect(ids).toContain('pwa-approval');
  });
});
