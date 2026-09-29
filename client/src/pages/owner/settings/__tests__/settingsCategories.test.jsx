import { describe, it, expect } from 'vitest';
import { SETTINGS_CATEGORIES, getVisibleCategories } from '../settingsCategories.jsx';

const base = { _id: 'r1', segment: 'restro', settings: {}, plan: { tier: 'growth', isActive: true } };

describe('settings registry', () => {
  it('has stable category ids', () => {
    expect(SETTINGS_CATEGORIES.map((c) => c.id)).toEqual(
      ['general', 'ordering', 'upsell', 'fast-pos', 'kitchen', 'billing', 'delivery', 'notifications', 'account', 'whatsapp', 'offline', 'kiosk', 'hr']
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

describe('Smart features is per-store opt-in', () => {
  // Same house rule as the two sections below: OFF everywhere, Sip & Kush first.
  // The section itself grants nothing — its checkboxes can only switch a feature
  // off — but a store that has not been piloted must not see it at all.
  const kitchenSections = (r) =>
    (getVisibleCategories(r).find((c) => c.id === 'kitchen')?.sections ?? []).map((s) => s.id);

  it('is hidden for a store without the flag', () => {
    expect(kitchenSections(base)).not.toContain('smart-features');
  });

  it('is hidden when the flag is explicitly off', () => {
    expect(kitchenSections({ ...base, flags: { smartFeatures: false } })).not.toContain('smart-features');
  });

  it('appears for a store that has opted in', () => {
    expect(kitchenSections({ ...base, flags: { smartFeatures: true } })).toContain('smart-features');
  });

  it('does not drag in the other flag-gated sections', () => {
    const ids = kitchenSections({ ...base, flags: { smartFeatures: true } });
    expect(ids).not.toContain('kot-routing');
    expect(ids).not.toContain('kitchen-screens');
  });
});

describe('KOT printer routing is per-store opt-in', () => {
  // Most kitchens run one printer and one ticket. Routing is only shown to a store
  // that has flags.kotStationRouting on; the server ignores it for everyone else.
  const kitchenSections = (r) =>
    (getVisibleCategories(r).find((c) => c.id === 'kitchen')?.sections ?? []).map((s) => s.id);

  it('is hidden for a store without the flag', () => {
    expect(kitchenSections(base)).not.toContain('kot-routing');
  });

  it('is hidden when the flag is explicitly off', () => {
    expect(kitchenSections({ ...base, flags: { kotStationRouting: false } })).not.toContain('kot-routing');
  });

  it('appears for a store that has opted in', () => {
    expect(kitchenSections({ ...base, flags: { kotStationRouting: true } })).toContain('kot-routing');
  });

  it('leaves the normal KOT settings visible either way', () => {
    expect(kitchenSections(base)).toContain('kot');
    expect(kitchenSections({ ...base, flags: { kotStationRouting: true } })).toContain('kot');
  });
});

describe('Kitchen screens (Android TV) is per-store opt-in', () => {
  // House rule: new features ship flag-gated, off everywhere, Sip & Kush first.
  // An outlet without flags.tvKds must not see the section at all — not a
  // disabled one, not an empty one — same shape as the kot-routing opt-in above.
  const kitchenSections = (r) =>
    (getVisibleCategories(r).find((c) => c.id === 'kitchen')?.sections ?? []).map((s) => s.id);

  it('is absent for a store without the flag', () => {
    expect(kitchenSections(base)).not.toContain('kitchen-screens');
  });

  it('is absent when the flag is explicitly off', () => {
    expect(kitchenSections({ ...base, flags: { tvKds: false } })).not.toContain('kitchen-screens');
  });

  it('is present for a store that has opted in', () => {
    expect(kitchenSections({ ...base, flags: { tvKds: true } })).toContain('kitchen-screens');
  });

  it('leaves printer-mode and the normal kitchen sections visible either way', () => {
    expect(kitchenSections(base)).toContain('printer-mode');
    expect(kitchenSections({ ...base, flags: { tvKds: true } })).toContain('printer-mode');
  });
});

describe('UPI payment QR lives under Billing & charges', () => {
  // It used to sit under Fast POS. That category is gated on the fastPos plan
  // feature — so a store without Fast POS could not open its own UPI settings,
  // even though `upiId` is what every printed bill turns into a scannable QR.
  const noFastPos = { ...base, plan: { tier: 'starter', isActive: true } };

  it('is registered under billing, not fast-pos', () => {
    const cat = SETTINGS_CATEGORIES.find((c) => c.sections.some((s) => s.id === 'upi-pos'));
    expect(cat.id).toBe('billing');
  });

  it('sits beside the payment gateways, where an owner looks for it', () => {
    const billing = SETTINGS_CATEGORIES.find((c) => c.id === 'billing');
    const ids = billing.sections.map((s) => s.id);
    expect(ids.indexOf('upi-pos')).toBe(ids.indexOf('payment-gateway') - 1);
  });

  it('is reachable by a store that does NOT have Fast POS — the actual bug', () => {
    const visible = getVisibleCategories(noFastPos);
    expect(visible.map((c) => c.id)).not.toContain('fast-pos');
    const billing = visible.find((c) => c.id === 'billing');
    expect(billing.sections.map((s) => s.id)).toContain('upi-pos');
  });

  it('is gone from Fast POS for a store that DOES have it — no duplicate', () => {
    const withFastPos = { ...base, plan: { ...base.plan, featureOverrides: { fastPos: true } } };
    const fastPos = getVisibleCategories(withFastPos).find((c) => c.id === 'fast-pos');
    expect(fastPos, 'fast-pos category should be visible with the feature on').toBeTruthy();
    expect(fastPos.sections.map((s) => s.id)).not.toContain('upi-pos');
  });
});

describe('HR self-marking is two-gated — the hr plan feature AND the hrms per-outlet flag', () => {
  // `base` is on the growth tier, which carries `hr: true` (config/plans.js) —
  // so the plan feature alone is not enough to show this category; the outlet
  // flag must ALSO be on, matching requireHrFlag's own two-gate shape on the
  // server (hr.routes.js).
  const categoryIds = (r) => getVisibleCategories(r).map((c) => c.id);

  it('is hidden with the plan feature on but the flag unset', () => {
    expect(categoryIds(base)).not.toContain('hr');
  });

  it('is hidden with the flag on but no plan feature', () => {
    const noHr = { ...base, plan: { tier: 'starter', isActive: true }, flags: { hrms: true } };
    expect(categoryIds(noHr)).not.toContain('hr');
  });

  it('is visible only once both gates are open', () => {
    const eligible = { ...base, flags: { hrms: true } };
    const hr = getVisibleCategories(eligible).find((c) => c.id === 'hr');
    expect(hr).toBeTruthy();
    expect(hr.sections.map((s) => s.id)).toContain('hr-self-marking');
  });
});
