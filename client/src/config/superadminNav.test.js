import { describe, it, expect } from 'vitest';
import { SUPERADMIN_NAV, navGroupsForUser, mobileTabsForUser, canAccess } from './superadminNav.js';

const root = { role: 'root', permissions: [] };
const support = { role: 'support', permissions: ['dashboard', 'restaurants', 'complaints', 'alerts', 'support_queue'] };
const sales = { role: 'sales', permissions: ['dashboard', 'leads', 'restaurants'] };

describe('superadmin nav registry', () => {
  it('gives every destination an icon', () => {
    const missing = SUPERADMIN_NAV.filter((e) => !e.icon).map((e) => e.to);
    expect(missing).toEqual([]);
  });

  it('gives every destination a permission and a group', () => {
    const bad = SUPERADMIN_NAV.filter((e) => !e.permission || !e.group).map((e) => e.to);
    expect(bad).toEqual([]);
  });

  it('has no duplicate paths', () => {
    const paths = SUPERADMIN_NAV.map((e) => e.to);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('includes the two destinations that were orphaned from the sidebar', () => {
    const paths = SUPERADMIN_NAV.map((e) => e.to);
    expect(paths).toContain('/superadmin/complaints');
    expect(paths).toContain('/superadmin/leads');
  });

  it('shows root everything', () => {
    const count = navGroupsForUser(root).reduce((n, g) => n + g.links.length, 0);
    expect(count).toBe(SUPERADMIN_NAV.length);
  });

  it('hides payments and pipeline from support', () => {
    const paths = navGroupsForUser(support).flatMap((g) => g.links.map((l) => l.to));
    expect(paths).not.toContain('/superadmin/payments');
    expect(paths).not.toContain('/superadmin/pipeline');
    expect(paths).toContain('/superadmin/support');
  });

  it('hides support and alerts from sales', () => {
    const paths = navGroupsForUser(sales).flatMap((g) => g.links.map((l) => l.to));
    expect(paths).not.toContain('/superadmin/support');
    expect(paths).not.toContain('/superadmin/alerts');
    expect(paths).toContain('/superadmin/pipeline');
  });

  it('emits no empty groups', () => {
    for (const g of navGroupsForUser(sales)) expect(g.links.length).toBeGreaterThan(0);
  });

  it('derives at most four mobile tabs, ranked, per role', () => {
    const supportTabs = mobileTabsForUser(support);
    expect(supportTabs.length).toBeLessThanOrEqual(4);
    expect(supportTabs.map((t) => t.to)).toContain('/superadmin/support');
    const salesTabs = mobileTabsForUser(sales);
    expect(salesTabs.map((t) => t.to)).not.toContain('/superadmin/support');
  });

  it('answers access questions for route guarding', () => {
    expect(canAccess(support, '/superadmin/payments')).toBe(false);
    expect(canAccess(root, '/superadmin/payments')).toBe(true);
    expect(canAccess(support, '/superadmin/alerts')).toBe(true);
  });

  it('supports longest-prefix matching for child routes', () => {
    // Child routes inherit their parent entry's permission
    expect(canAccess(root, '/superadmin/restaurants/abc123')).toBe(true);
    expect(canAccess(support, '/superadmin/restaurants/new')).toBe(true);
    expect(canAccess(sales, '/superadmin/payments/anything')).toBe(false);
  });

  it('denies unmapped paths; registry omission fails loudly', () => {
    // `/superadmin/nonsense` has no registry entry and the root entry `/superadmin`
    // matches only exactly, not as ancestor. Unmapped paths are denied to prevent
    // silent registry drift (accidental omission would silently grant access instead
    // of blocking). A new route must be added to the registry to become reachable.
    expect(canAccess(root, '/superadmin/nonsense')).toBe(false);
    expect(canAccess(support, '/superadmin/nonsense')).toBe(false);
    expect(canAccess(sales, '/superadmin/nonsense')).toBe(false);
  });

  it('shows root four mobile tabs including the dashboard', () => {
    const rootTabs = mobileTabsForUser(root);
    expect(rootTabs.length).toBe(4);
    expect(rootTabs.map((t) => t.to)).toContain('/superadmin');
  });

  it('ensures all mobileRank values are unique', () => {
    const ranks = SUPERADMIN_NAV
      .filter((e) => e.mobileRank != null)
      .map((e) => e.mobileRank);
    expect(new Set(ranks).size).toBe(ranks.length);
  });
});
