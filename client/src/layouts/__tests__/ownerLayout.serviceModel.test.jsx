import { describe, it, expect } from 'vitest';
import { buildSidebarGroups } from '../OwnerLayout.jsx';

describe('buildSidebarGroups service model', () => {
  it('hides Table map when serviceModel.mode is counter_token', () => {
    const restaurant = { segment: 'restro', settings: { serviceModel: { mode: 'counter_token' } } };
    const groups = buildSidebarGroups(restaurant, 'owner');
    const labels = groups.flatMap((g) => g.links.map((l) => l.to));
    expect(labels).not.toContain('/table-map');
  });

  it('keeps Table map for table_service', () => {
    const restaurant = { segment: 'restro', settings: { serviceModel: { mode: 'table_service' } } };
    const groups = buildSidebarGroups(restaurant, 'owner');
    const labels = groups.flatMap((g) => g.links.map((l) => l.to));
    expect(labels).toContain('/table-map');
  });
});
