import { describe, it, expect } from 'vitest';
import { buildSidebarGroups } from '../OwnerLayout.jsx';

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
