import { describe, it, expect } from 'vitest';
import { buildBottomTabs } from '../OwnerLayout.jsx';

// featureOverrides.shiftReports guarantees /cash-register resolves regardless of how the
// tier bundle defines it, so these assertions don't depend on plan-tier naming.
const restro = { segment: 'restro', plan: { tier: 'growth', isActive: true, featureOverrides: { shiftReports: true } }, settings: {} };
const cafe   = { segment: 'cafe',   plan: { tier: 'growth', isActive: true, featureOverrides: { shiftReports: true } }, settings: {} };

describe('buildBottomTabs', () => {
  it('owner (restro) → Dashboard, Orders, Take order, Cash Register', () => {
    const tabs = buildBottomTabs(restro, 'owner').map((t) => t.to);
    expect(tabs).toEqual(['/dashboard', '/orders', '/take-order', '/cash-register']);
  });

  it('owner (cafe) → Fast POS route is /qsr-pos (cafeTo rewrite inherited)', () => {
    const tabs = buildBottomTabs(cafe, 'owner').map((t) => t.to);
    expect(tabs).toContain('/qsr-pos');
    expect(tabs).not.toContain('/take-order');
  });

  it('supervisor (restro) → Take order, Orders, Kitchen, Table map', () => {
    const tabs = buildBottomTabs(restro, 'supervisor').map((t) => t.to);
    expect(tabs).toEqual(['/take-order', '/orders', '/kitchen', '/table-map']);
  });

  // A counter cashier takes the order and settles it, so the POS leads. Still
  // no /orders — the order LIST stays with owner/manager/supervisor.
  it('cashier (restro) → Take order, Spot map, Tables, Cash Register', () => {
    const tabs = buildBottomTabs(restro, 'cashier').map((t) => t.to);
    expect(tabs).toEqual(['/take-order', '/table-map', '/tables', '/cash-register']);
  });

  it('cashier at a cafe gets Fast POS rather than Take order', () => {
    const cafe = { segment: 'cafe', plan: { tier: 'growth', isActive: true }, settings: {} };
    expect(buildBottomTabs(cafe, 'cashier').map((t) => t.to)[0]).toBe('/qsr-pos');
  });

  it('kitchen and captain get NO bottom tabs (single-screen roles)', () => {
    expect(buildBottomTabs(restro, 'kitchen')).toEqual([]);
    expect(buildBottomTabs(restro, 'captain')).toEqual([]);
  });

  it('drops a tab whose route is gated off instead of crashing (never exceeds 4)', () => {
    const noShift = { segment: 'restro', plan: { tier: 'basic', isActive: true }, settings: {} };
    const tabs = buildBottomTabs(noShift, 'cashier');
    expect(tabs.length).toBeLessThanOrEqual(4);
    expect(tabs.some((t) => t.to === '/cash-register')).toBe(false); // shiftReports off → dropped
    expect(tabs.every((t) => typeof t.to === 'string' && typeof t.label === 'string')).toBe(true);
  });

  it('labels come from the gated sidebar (segment-rewritten), with short overrides', () => {
    const owner = buildBottomTabs(restro, 'owner');
    expect(owner.find((t) => t.to === '/dashboard').label).toBe('Home');       // short override
    expect(owner.find((t) => t.to === '/cash-register').label).toBe('Cash');   // short override
    const cafeSup = buildBottomTabs(cafe, 'supervisor');
    expect(cafeSup.find((t) => t.to === '/qsr-pos').label).toBe('Fast POS');   // inherited cafeLabel
  });
});
