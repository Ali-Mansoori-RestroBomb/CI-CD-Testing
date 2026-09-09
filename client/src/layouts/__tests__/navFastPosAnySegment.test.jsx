import { describe, it, expect } from 'vitest';
import { buildSidebarGroups, buildBottomTabs } from '../OwnerLayout.jsx';

/**
 * Fast POS used to be reachable only from cafe and qsr outlets: the Live-section
 * entry swapped to /qsr-pos only when isCafe, and the feature-gated link lived in
 * a section behind `segment: 'qsr'`. That made the `fastPos` plan feature inert
 * everywhere else — a restro could be granted it and still have no way in.
 */
const restro = (features) => ({
  _id: 'r1',
  segment: 'restro',
  plan: { tier: 'custom', isActive: true, featureOverrides: features },
});

const liveLinks = (r, role = 'owner') =>
  buildSidebarGroups(r, role).find((g) => g.section === 'Live')?.links ?? [];

describe('OwnerLayout — Fast POS outside cafe/qsr', () => {
  it('shows Fast POS on a restro outlet that has the fastPos feature', () => {
    const links = liveLinks(restro({ fastPos: true }));
    const fastPos = links.find((l) => l.to === '/qsr-pos');
    expect(fastPos).toBeDefined();
    expect(fastPos.label).toBe('Fast POS');
  });

  it('does not show Fast POS on a restro without the feature', () => {
    const links = liveLinks(restro({ fastPos: false }));
    expect(links.some((l) => l.to === '/qsr-pos')).toBe(false);
  });

  it('REPLACES Take order rather than sitting beside it', () => {
    const links = liveLinks(restro({ fastPos: true }));
    expect(links.some((l) => l.to === '/take-order')).toBe(false);
  });

  it('leaves Take order alone on a restro without the feature', () => {
    const links = liveLinks(restro({ fastPos: false }));
    const takeOrder = links.find((l) => l.to === '/take-order');
    expect(takeOrder).toBeDefined();
    expect(takeOrder.label).toBe('Take order');
  });

  it('keeps Table map by default — hiding it is a per-store serviceModel choice', () => {
    const links = liveLinks(restro({ fastPos: true }));
    expect(links.some((l) => l.to === '/table-map')).toBe(true);
  });

  it('hides Table map when the outlet runs counter_token', () => {
    const r = restro({ fastPos: true });
    r.settings = { serviceModel: { mode: 'counter_token' } };
    const links = liveLinks(r);
    expect(links.some((l) => l.to === '/table-map')).toBe(false);
    expect(links.some((l) => l.to === '/qsr-pos')).toBe(true);
    expect(links.some((l) => l.to === '/take-order')).toBe(false);
  });

  it('does not strip New order from a cloud kitchen that lacks the feature', () => {
    const ck = { _id: 'ck', segment: 'cloud_kitchen', plan: { tier: 'custom', isActive: true, featureOverrides: {} } };
    const links = liveLinks(ck);
    const entry = links.find((l) => l.to === '/take-order');
    expect(entry).toBeDefined();
    expect(entry.label).toBe('New order');
  });

  it('does not double up on cafe, which already reaches Fast POS via cafeTo', () => {
    const cafe = { _id: 'c1', segment: 'cafe', plan: { tier: 'custom', isActive: true, featureOverrides: { fastPos: true } } };
    const links = liveLinks(cafe);
    expect(links.filter((l) => l.to === '/qsr-pos')).toHaveLength(1);
  });

  it('does not double up on qsr, which reaches it via the QSR section', () => {
    const qsr = { _id: 'q1', segment: 'qsr', plan: { tier: 'custom', isActive: true, featureOverrides: { fastPos: true } } };
    const groups = buildSidebarGroups(qsr, 'owner');
    const all = groups.flatMap((g) => g.links).filter((l) => l.to === '/qsr-pos');
    expect(all).toHaveLength(1);
  });

  it('is available to a captain, who is the one punching orders', () => {
    const links = liveLinks(restro({ fastPos: true }), 'captain');
    expect(links.some((l) => l.to === '/qsr-pos')).toBe(true);
  });
});

/**
 * Super Flash POS only actually renders at /qsr-pos when BOTH settings agree
 * (spotMapOrdering flag routes /qsr-pos onto SpotMapPage — SpotMapRouteGate.jsx
 * — and fastOrderMode 'takeaway' + fastPos.punchScreen 'super' is what makes
 * SpotMapPage mount SuperFlashScreen). Before this fix an owner who switched it
 * on for their store saw the exact same generic "Fast POS" label as every other
 * store, with nothing on screen confirming anything had changed.
 */
describe('OwnerLayout — Super Flash POS nav label', () => {
  const superFlashCafe = () => ({
    _id: 'sf1',
    segment: 'cafe',
    plan: { tier: 'custom', isActive: true, featureOverrides: { fastPos: true } },
    settings: { fastOrderMode: 'takeaway', fastPos: { punchScreen: 'super' } },
    flags: { spotMapOrdering: true },
  });

  it('labels it "Super Flash POS" when spotMapOrdering + takeaway + punchScreen super all agree', () => {
    const links = liveLinks(superFlashCafe());
    const entry = links.find((l) => l.to === '/qsr-pos');
    expect(entry?.label).toBe('Super Flash POS');
  });

  it('stays "Fast POS" without the spotMapOrdering flag — /qsr-pos would still be the legacy screen', () => {
    const r = superFlashCafe();
    r.flags.spotMapOrdering = false;
    const links = liveLinks(r);
    expect(links.find((l) => l.to === '/qsr-pos')?.label).toBe('Fast POS');
  });

  it('stays "Fast POS" when fastOrderMode is not takeaway — punchScreen is never read outside that mode', () => {
    const r = superFlashCafe();
    r.settings.fastOrderMode = 'both';
    const links = liveLinks(r);
    expect(links.find((l) => l.to === '/qsr-pos')?.label).toBe('Fast POS');
  });

  it('stays "Fast POS" when punchScreen is standard', () => {
    const r = superFlashCafe();
    r.settings.fastPos.punchScreen = 'standard';
    const links = liveLinks(r);
    expect(links.find((l) => l.to === '/qsr-pos')?.label).toBe('Fast POS');
  });

  it('applies on a non-cafe/qsr restro too, same as the plain Fast POS swap does', () => {
    const r = restro({ fastPos: true });
    r.settings = { fastOrderMode: 'takeaway', fastPos: { punchScreen: 'super' } };
    r.flags = { spotMapOrdering: true };
    const links = liveLinks(r);
    expect(links.find((l) => l.to === '/qsr-pos')?.label).toBe('Super Flash POS');
  });

  it('also renames the mobile bottom tab', () => {
    const tabs = buildBottomTabs(superFlashCafe(), 'owner');
    const entry = tabs.find((t) => t.to === '/qsr-pos');
    expect(entry?.label).toBe('Super Flash POS');
  });
});
