import { describe, it, expect } from 'vitest';
import { buildSidebarGroups } from '../../../layouts/OwnerLayout.jsx';
import { ICON_MAP } from '../AppLayout.jsx';

/**
 * Every nav link that appears in the sidebar must resolve to a real SVG icon.
 * We use buildSidebarGroups (same pattern as navNoSpotMap.test.jsx — no DOM
 * render needed) and walk all links, checking ICON_MAP has an entry for each.
 *
 * We use the Growth-plan restro segment because it shows the most items:
 * all feature-gated links are included and no segment hides apply.
 */
describe('Sidebar icon coverage', () => {
  const fullRestaurant = {
    _id: 'test-restro-id',
    segment: 'restro',
    // task-7 review, Minor 6: without this, the new flag filter in
    // buildSidebarGroups removes /ops before this test ever gets to check it
    // has an icon — the guard silently stopped covering the one link it was
    // just extended for. Every other flag-gated link this suite is meant to
    // cover should get the same treatment as new ones are added.
    // BUG-007: /waitlist shipped with no icon because this fixture never
    // switched its flag on, so the guard never saw the link.
    flags: { ops: true, cafeWaitlist: true },
    plan: {
      tier: 'Growth',
      isActive: true,
      features: {
        brainAsk: true,
        menuMatrix: true,
        inventory: true,
        analytics: true,
        upsell: true,
        delivery: true,
        push: true,
        decisionTree: true,
        buildYourCombo: true,
        aggregatorSync: true,
        onlinePayments: true,
        roomService: true,
        fastPos: true,
        waitlist: true,
      },
    },
    integrations: {},
  };

  it('every sidebar nav link has a real icon in ICON_MAP', () => {
    const groups = buildSidebarGroups(fullRestaurant, 'owner');

    const missingIcons = [];
    for (const group of groups) {
      for (const link of group.links) {
        const icon = ICON_MAP[link.to];
        if (!icon) {
          missingIcons.push(link.to);
        }
      }
    }

    if (missingIcons.length > 0) {
      throw new Error(
        `The following nav routes have no icon in ICON_MAP:\n${missingIcons.map((r) => `  ${r}`).join('\n')}`
      );
    }

    // Sanity: we must have checked at least 10 links (Growth plan restro shows many)
    const totalLinks = groups.reduce((acc, g) => acc + g.links.length, 0);
    expect(totalLinks).toBeGreaterThan(10);
  });
});
