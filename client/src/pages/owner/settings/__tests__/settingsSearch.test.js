import { describe, it, expect } from 'vitest';
import { filterSettings } from '../settingsSearch.js';

// ---------------------------------------------------------------------------
// Representative fixture — mirrors real SETTINGS_CATEGORIES shape but avoids
// importing the heavy component tree.
// ---------------------------------------------------------------------------

const FIXTURE = [
  {
    id: 'general',
    label: 'General',
    sections: [
      { id: 'business-type', label: 'Business type' },
      { id: 'operating-hours', label: 'Operating hours' },
    ],
  },
  {
    id: 'billing',
    label: 'Billing & charges',
    sections: [
      { id: 'charges', label: 'Charges & bill layout' },
      { id: 'zone-pricing', label: 'Zone pricing' },
      { id: 'payment-gateway', label: 'Payment & online gateways' },
    ],
  },
  {
    id: 'delivery',
    label: 'Delivery',
    sections: [
      { id: 'delivery-area', label: 'Delivery area, charges & ETA' },
    ],
  },
  {
    id: 'notifications',
    label: 'Notifications',
    sections: [
      { id: 'alert-sounds', label: 'Alert types & sounds' },
    ],
  },
];

// ---------------------------------------------------------------------------
// filterSettings — pure function tests
// ---------------------------------------------------------------------------

describe('filterSettings', () => {
  it('returns all categories when query is empty', () => {
    const result = filterSettings(FIXTURE, '');
    expect(result).toHaveLength(FIXTURE.length);
    // All sections included for first category
    expect(result[0].matchedSections).toHaveLength(FIXTURE[0].sections.length);
  });

  it('returns all categories when query is blank/whitespace', () => {
    const result = filterSettings(FIXTURE, '   ');
    expect(result).toHaveLength(FIXTURE.length);
  });

  it('returns empty array when no category or section matches', () => {
    const result = filterSettings(FIXTURE, 'xxxxxxxxxxx');
    expect(result).toHaveLength(0);
  });

  it('matches by category label (case-insensitive) — delivery', () => {
    const result = filterSettings(FIXTURE, 'delivery');
    // "Delivery" category label matches → returned
    const deliveryResult = result.find((r) => r.category.id === 'delivery');
    expect(deliveryResult).toBeDefined();
    // Category label matched → all sections included
    expect(deliveryResult.matchedSections).toHaveLength(1);
  });

  it('includes all sections when the category label itself matches', () => {
    const result = filterSettings(FIXTURE, 'notifications');
    expect(result).toHaveLength(1);
    expect(result[0].category.id).toBe('notifications');
    expect(result[0].matchedSections).toHaveLength(1);
  });

  it('matches by section label and returns only those sections — zone', () => {
    // "zone" does NOT appear in "Billing & charges" label, but does in "Zone pricing" section
    const result = filterSettings(FIXTURE, 'zone');
    expect(result).toHaveLength(1);
    expect(result[0].category.id).toBe('billing');
    expect(result[0].matchedSections).toHaveLength(1);
    expect(result[0].matchedSections[0].label).toBe('Zone pricing');
  });

  it('matches charges/billing section by category label — charge', () => {
    // "charge" appears in "Billing & charges" (category label) → all billing sections included
    // "charge" also appears in "Delivery area, charges & ETA" (section in delivery)
    const result = filterSettings(FIXTURE, 'charge');
    const billingResult = result.find((r) => r.category.id === 'billing');
    expect(billingResult).toBeDefined();
    // Category label matched → all billing sections
    expect(billingResult.matchedSections).toHaveLength(3);

    const deliveryResult = result.find((r) => r.category.id === 'delivery');
    expect(deliveryResult).toBeDefined();
    expect(deliveryResult.matchedSections[0].label).toBe('Delivery area, charges & ETA');
  });

  it('is case-insensitive', () => {
    const lower = filterSettings(FIXTURE, 'delivery');
    const upper = filterSettings(FIXTURE, 'DELIVERY');
    const mixed = filterSettings(FIXTURE, 'Delivery');
    expect(lower.map((r) => r.category.id)).toEqual(upper.map((r) => r.category.id));
    expect(lower.map((r) => r.category.id)).toEqual(mixed.map((r) => r.category.id));
  });

  it('every result entry has a non-empty matchedSections array', () => {
    const result = filterSettings(FIXTURE, 'delivery');
    result.forEach((r) => {
      expect(Array.isArray(r.matchedSections)).toBe(true);
      expect(r.matchedSections.length).toBeGreaterThan(0);
    });
  });
});
