// A member on a from-scratch role preset (#28) used to log into an empty app.
//
// `custom` appears in none of the NAV_GROUPS `roles` lists — by design, since
// there is no built-in role underneath it — so the ordinary role filter removed
// every link. That left the sidebar empty, landingPathFor null (so the #25
// bounce had nowhere to send them), and OwnerLogin dropped them on /dashboard,
// which the server 403s. Blank screen, no nav, no way out.
//
// "Nothing — build from scratch" is the DEFAULT choice in CustomRoleManager, so
// this was the likeliest path through the feature, not a corner of it.

import { describe, it, expect } from 'vitest';
import { buildSidebarGroups, landingPathFor, canSeePath } from '../OwnerLayout.jsx';

const RESTAURANT = {
  _id: 'r1',
  segment: 'restro',
  plan: { tier: 'growth', isActive: true, features: [] },
  settings: {},
};

const linksOf = (groups) => groups.flatMap((g) => g.links.map((l) => l.to));

describe('a member on a from-scratch custom role', () => {
  it('gets the areas their preset ticked', () => {
    const groups = buildSidebarGroups(RESTAURANT, 'custom', ['orders', 'menu']);
    const paths = linksOf(groups);
    expect(paths).toContain('/orders');
    expect(paths).toContain('/menu');
  });

  it('lands somewhere it can actually open', () => {
    const landing = landingPathFor(RESTAURANT, 'custom', ['orders']);
    expect(landing).toBeTruthy();
    expect(canSeePath(RESTAURANT, 'custom', landing, ['orders'])).toBe(true);
  });

  it('is bounced off a page outside its ticks', () => {
    expect(canSeePath(RESTAURANT, 'custom', '/inventory', ['orders'])).toBe(false);
  });

  it('never sees an owner-only page, however wide the ticks', () => {
    // /analytics and /menu-doctor are roles: ['owner'] — requireRestaurantRole
    // refuses them for a custom role no matter what is ticked, so a link would
    // only ever 403.
    const paths = linksOf(buildSidebarGroups(RESTAURANT, 'custom', ['reports', 'menu']));
    expect(paths).not.toContain('/analytics');
    expect(paths).not.toContain('/menu-doctor');
  });

  it('does not fall open on a page no module maps', () => {
    // The server runs a from-scratch role as a strict allow-list where an
    // unmapped path is denied. A sidebar that failed open here would show links
    // that error on click.
    const paths = linksOf(buildSidebarGroups(RESTAURANT, 'custom', ['orders']));
    expect(paths).not.toContain('/dashboard');
    expect(paths).not.toContain('/settings');
  });

  it('shows nothing at all when the preset grants nothing', () => {
    expect(buildSidebarGroups(RESTAURANT, 'custom', [])).toEqual([]);
    expect(landingPathFor(RESTAURANT, 'custom', [])).toBeNull();
  });
});

describe('built-in roles are untouched', () => {
  it('still fails open on an unmapped path', () => {
    const paths = linksOf(buildSidebarGroups(RESTAURANT, 'manager', ['orders']));
    expect(paths).toContain('/dashboard');   // unmapped by MODULE_NAV_PATHS
    expect(paths).toContain('/orders');
    expect(paths).not.toContain('/inventory');
  });

  it('still sees everything when no ticks are set', () => {
    const paths = linksOf(buildSidebarGroups(RESTAURANT, 'owner', undefined));
    expect(paths).toContain('/dashboard');
    expect(paths).toContain('/analytics');
  });
});
