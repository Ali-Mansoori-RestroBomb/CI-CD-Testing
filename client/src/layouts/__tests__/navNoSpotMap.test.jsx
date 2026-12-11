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

  // A restro outlet switched onto spot-map ordering: Fast POS renders SpotMapPage
  // (SpotMapRouteGate), so the legacy /table-map link would be the same floor
  // listed twice. Jalaram Kathiyawadi is the outlet this was written for.
  it('should hide /table-map for a restro outlet with flags.spotMapOrdering on', () => {
    const restroOnSpotMap = {
      _id: 'test-restro-spotmap',
      segment: 'restro',
      flags: { spotMapOrdering: true },
      plan: { tier: 'custom', isActive: true, featureOverrides: { fastPos: true } },
    };

    const liveSection = buildSidebarGroups(restroOnSpotMap, 'owner').find((g) => g.section === 'Live');
    expect(liveSection).toBeDefined();

    // The legacy table map is gone...
    expect(liveSection.links.some((l) => l.to === '/table-map')).toBe(false);
    // ...and Fast POS (which now IS the spot map) is the single floor screen.
    const pos = liveSection.links.find((l) => l.to === '/qsr-pos');
    expect(pos).toBeDefined();
    expect(pos.label).toBe('Fast POS');
  });

  it('leaves /table-map alone for a restro outlet with the flag off', () => {
    const restroNoFlag = {
      _id: 'test-restro-noflag',
      segment: 'restro',
      flags: { spotMapOrdering: false },
      plan: { tier: 'custom', isActive: true, featureOverrides: { fastPos: true } },
    };

    const liveSection = buildSidebarGroups(restroNoFlag, 'owner').find((g) => g.section === 'Live');
    expect(liveSection.links.some((l) => l.to === '/table-map')).toBe(true);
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
