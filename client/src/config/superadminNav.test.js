import { describe, it, expect } from 'vitest';
import { SUPERADMIN_NAV, navGroupsForUser, mobileTabsForUser, canAccess, homePathForUser } from './superadminNav.js';

const root = { role: 'root', permissions: [] };
const support = { role: 'support', permissions: ['dashboard', 'restaurants', 'complaints', 'alerts', 'support_queue'] };
const sales = { role: 'sales', permissions: ['dashboard', 'leads', 'restaurants'] };

describe('superadmin nav registry', () => {
  it('gives every visible destination an icon', () => {
    // navHidden entries (create pages with no sidebar link) carry no label/icon
    // by design — they exist only so canAccess and the router know about them.
    const missing = SUPERADMIN_NAV.filter((e) => !e.navHidden && !e.icon).map((e) => e.to);
    expect(missing).toEqual([]);
  });

  it('gives every destination a permission, and every visible one a group', () => {
    const badPermission = SUPERADMIN_NAV.filter((e) => !e.permission).map((e) => e.to);
    expect(badPermission).toEqual([]);
    const badGroup = SUPERADMIN_NAV.filter((e) => !e.navHidden && !e.group).map((e) => e.to);
    expect(badGroup).toEqual([]);
  });

  it('has no duplicate paths', () => {
    const paths = SUPERADMIN_NAV.map((e) => e.to);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('includes the destination that was orphaned from the sidebar, and deliberately omits /superadmin/leads', () => {
    const paths = SUPERADMIN_NAV.map((e) => e.to);
    expect(paths).toContain('/superadmin/complaints');
    // /superadmin/leads is NOT in the registry on purpose: LeadsPage.jsx is a
    // 5-line <Navigate to="/superadmin/pipeline" replace /> stub (kept as a
    // standalone route in App.jsx, outside SuperadminLayout, only so old
    // links/bookmarks keep resolving). Its real destination, /superadmin/pipeline,
    // already has its own registry entry — re-adding /superadmin/leads would
    // resurrect the duplicate-nav-entry bug this registry exists to prevent.
    expect(paths).not.toContain('/superadmin/leads');
  });

  it('shows root everything visible (navHidden entries are excluded from the sidebar)', () => {
    const count = navGroupsForUser(root).reduce((n, g) => n + g.links.length, 0);
    expect(count).toBe(SUPERADMIN_NAV.filter((e) => !e.navHidden).length);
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

  it('gives sales exactly three mobile tabs now that Leads (rank 60) is gone', () => {
    // Before the fix, sales' ranked candidates were Command Center (10),
    // Restaurants (40), Pipeline (50), Leads (60) — four tabs, with the last
    // being a duplicate of Pipeline that could never render as active. With
    // /superadmin/leads removed from the registry, no other entry the sales
    // permission set (dashboard, leads, restaurants) can reach carries a
    // mobileRank, so the honest result is three tabs, not a padded four.
    const salesTabs = mobileTabsForUser(sales);
    expect(salesTabs.map((t) => t.to)).toEqual([
      '/superadmin',
      '/superadmin/restaurants',
      '/superadmin/pipeline',
    ]);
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

  it('reaches navHidden create routes via their own registry entries', () => {
    // marketing-kits/new prefix-matches nothing else in the registry
    // (marketing-kits/leads is a sibling, not an ancestor) and the bare
    // /superadmin entry is exact-match-only by design — without its own
    // entry this path is unreachable for everyone, including root.
    expect(canAccess(root, '/superadmin/marketing-kits/new')).toBe(true);
    expect(canAccess(support, '/superadmin/marketing-kits/new')).toBe(true); // support holds 'restaurants'
    expect(canAccess(sales, '/superadmin/payments/anything')).toBe(false); // unrelated permission stays denied
  });

  it('never surfaces navHidden entries in a sidebar group or a mobile tab, for any role', () => {
    for (const user of [root, support, sales]) {
      const groupPaths = navGroupsForUser(user).flatMap((g) => g.links.map((l) => l.to));
      const tabPaths = mobileTabsForUser(user).map((t) => t.to);
      expect(groupPaths).not.toContain('/superadmin/restaurants/new');
      expect(groupPaths).not.toContain('/superadmin/marketing-kits/new');
      expect(tabPaths).not.toContain('/superadmin/restaurants/new');
      expect(tabPaths).not.toContain('/superadmin/marketing-kits/new');
    }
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

describe('any-of permission (Quick create)', () => {
  const onboardingOnly = { role: 'sales', permissions: ['onboarding'] };
  const restaurantsOnly = { role: 'support', permissions: ['restaurants'] };
  const neither = { role: 'support', permissions: ['dashboard'] };

  it('is reachable and visible with onboarding alone', () => {
    expect(canAccess(onboardingOnly, '/superadmin/restaurants/quick')).toBe(true);
    expect(canAccess(onboardingOnly, '/superadmin/restaurants/quick/abc/menu')).toBe(true);
    const links = navGroupsForUser(onboardingOnly).flatMap((g) => g.links.map((l) => l.to));
    expect(links).toContain('/superadmin/restaurants/quick');
    expect(canAccess(onboardingOnly, '/superadmin/restaurants')).toBe(false);
  });

  it('is reachable and visible with restaurants alone', () => {
    expect(canAccess(restaurantsOnly, '/superadmin/restaurants/quick')).toBe(true);
    const links = navGroupsForUser(restaurantsOnly).flatMap((g) => g.links.map((l) => l.to));
    expect(links).toContain('/superadmin/restaurants/quick');
  });

  it('is denied with neither', () => {
    expect(canAccess(neither, '/superadmin/restaurants/quick')).toBe(false);
  });
});

describe('homePathForUser (route guard fallback)', () => {
  it('is the Command Center for anyone holding dashboard', () => {
    expect(homePathForUser(root)).toBe('/superadmin');
    expect(homePathForUser(support)).toBe('/superadmin');
  });

  it('is the first visible destination when dashboard is not held', () => {
    expect(homePathForUser({ role: 'sales', permissions: ['onboarding'] })).toBe('/superadmin/restaurants/quick');
    expect(homePathForUser({ role: 'sales', permissions: ['support_chat', 'leads'] })).toBe('/superadmin/support-chat');
  });

  it('is null when nothing is reachable, so the guard cannot loop', () => {
    expect(homePathForUser({ role: 'support', permissions: [] })).toBeNull();
    expect(homePathForUser(null)).toBeNull();
  });
});
