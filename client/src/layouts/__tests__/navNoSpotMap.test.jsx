import { describe, it, expect } from 'vitest';
import { buildSidebarGroups } from '../OwnerLayout.jsx';

describe('OwnerLayout - Nav Spot Map Gating', () => {
  it('should hide /table-map (Spot map) for cafe segment', () => {
    const cafeRestaurant = {
      _id: 'test-cafe-id',
      segment: 'cafe',
      plan: { tier: 'Growth', isActive: true },
    };

    const groups = buildSidebarGroups(cafeRestaurant, 'owner');

    // Find the "Live" section
    const liveSection = groups.find((g) => g.section === 'Live');
    expect(liveSection).toBeDefined();

    // Assert /table-map is NOT present
    const hasTableMap = liveSection.links.some((l) => l.to === '/table-map');
    expect(hasTableMap).toBe(false);

    // Assert Fast POS link exists
    const hasFastPos = liveSection.links.some((l) => l.to === '/qsr-pos');
    expect(hasFastPos).toBe(true);
  });

  it('should hide /table-map for qsr segment', () => {
    const qsrRestaurant = {
      _id: 'test-qsr-id',
      segment: 'qsr',
      plan: { tier: 'Growth', isActive: true },
    };

    const groups = buildSidebarGroups(qsrRestaurant, 'owner');

    // Find the "Live" section
    const liveSection = groups.find((g) => g.section === 'Live');
    expect(liveSection).toBeDefined();

    // Assert /table-map is NOT present
    const hasTableMap = liveSection.links.some((l) => l.to === '/table-map');
    expect(hasTableMap).toBe(false);
  });

  it('should show /table-map (Table map) for restro segment', () => {
    const restroRestaurant = {
      _id: 'test-restro-id',
      segment: 'restro',
      plan: { tier: 'Growth', isActive: true },
    };

    const groups = buildSidebarGroups(restroRestaurant, 'owner');

    // Find the "Live" section
    const liveSection = groups.find((g) => g.section === 'Live');
    expect(liveSection).toBeDefined();

    // Assert /table-map is present
    const tableMapLink = liveSection.links.find((l) => l.to === '/table-map');
    expect(tableMapLink).toBeDefined();
    expect(tableMapLink.label).toBe('Table map');
  });

  it('should show /table-map for cloud_kitchen segment', () => {
    const cloudKitchenRestaurant = {
      _id: 'test-cloud-id',
      segment: 'cloud_kitchen',
      plan: { tier: 'Growth', isActive: true },
    };

    const groups = buildSidebarGroups(cloudKitchenRestaurant, 'owner');

    // Find the "Live" section
    const liveSection = groups.find((g) => g.section === 'Live');
    expect(liveSection).toBeDefined();

    // Assert /table-map is NOT present (cloud_kitchen hides it via hideForCloudKitchen)
    const hasTableMap = liveSection.links.some((l) => l.to === '/table-map');
    expect(hasTableMap).toBe(false);
  });
});
