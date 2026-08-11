// A member must not be shown doors that will 403. Hiding is the honest
// behaviour; showing-and-failing teaches people the app is broken.

import { describe, test, expect } from 'vitest';
import { visibleNavFor } from '../GroupLayout.jsx';

describe('chain console nav', () => {
  test('the owner sees everything', () => {
    expect(visibleNavFor(null).map((i) => i.label)).toEqual([
      'Overview', 'Reports', 'Finance', 'Marketing', 'Offers', 'Branches', 'Team', 'History',
    ]);
  });

  test('a CFO sees finance but not offers', () => {
    const labels = visibleNavFor({ permissions: ['overview', 'finance', 'reports:expenses', 'branches:enter'] })
      .map((i) => i.label);
    expect(labels).toContain('Finance');
    expect(labels).toContain('Reports');
    expect(labels).not.toContain('Offers');
  });

  test('a CMO sees offers but not finance', () => {
    const labels = visibleNavFor({ permissions: ['overview', 'offers', 'offers:publish', 'reports:sales'] })
      .map((i) => i.label);
    expect(labels).toContain('Offers');
    expect(labels).not.toContain('Finance');
  });

  test('no branch-entry right means no Branches tab', () => {
    const labels = visibleNavFor({ permissions: ['overview'] }).map((i) => i.label);
    expect(labels).not.toContain('Branches');
  });

  test('a member with no ticks sees no tabs, not all of them', () => {
    // The nav must fail closed the same way the API does. Treating an empty
    // list as "unrestricted" is how a UI ends up contradicting its server.
    expect(visibleNavFor({ permissions: [] })).toEqual([]);
    expect(visibleNavFor({})).toEqual([]);
  });

  test('the tabs match the real preset boundaries, not hand-written guesses', () => {
    // These five lists are copied from server/src/config/groupRoles.js. If a
    // preset changes and this drifts, that is the signal to look.
    const forPreset = (perms) => visibleNavFor({ permissions: perms }).map((i) => i.label);

    expect(forPreset(['overview', 'reports', 'finance', 'finance:approve', 'offers', 'offers:publish', 'branches:enter']))
      .toEqual(['Overview', 'Reports', 'Finance', 'Offers', 'Branches']);   // CEO

    expect(forPreset(['overview', 'reports:sales', 'branches:enter']))
      .toEqual(['Overview', 'Reports', 'Branches']);                        // R&D — no Finance, no Offers
  });
});

describe('Team is the owner\'s alone', () => {
  test('the owner sees it', () => {
    expect(visibleNavFor(null).map((i) => i.label)).toContain('Team');
  });

  test('no executive sees it, whatever they hold', () => {
    // Owner-only is not a permission, so no tick list can reveal it. Showing a
    // tab that 403s reads as a broken app rather than a restricted one.
    const everything = ['overview', 'reports', 'finance', 'finance:approve', 'offers', 'offers:publish', 'branches:enter'];
    expect(visibleNavFor({ permissions: everything }).map((i) => i.label)).not.toContain('Team');
    expect(visibleNavFor({ permissions: [] }).map((i) => i.label)).not.toContain('Team');
  });
});

describe('before /group/me answers', () => {
  test('shows nothing rather than guessing', () => {
    // `undefined` = not answered yet, distinct from `null` = the owner.
    // Starting at null flashed the OWNER's full nav — Team included — at every
    // executive for one frame.
    expect(visibleNavFor(undefined)).toEqual([]);
  });

  test('null still means the owner, and still means everything', () => {
    expect(visibleNavFor(null).map((i) => i.label)).toContain('Team');
  });
});

test('History is owner-only too', () => {
  expect(visibleNavFor(null).map((i) => i.label)).toContain('History');
  const everything = ['overview', 'reports', 'finance', 'finance:approve', 'offers', 'offers:publish', 'branches:enter'];
  expect(visibleNavFor({ permissions: everything }).map((i) => i.label)).not.toContain('History');
});

test('a CMO sees Marketing; a CFO does not', () => {
  const cmo = ['overview', 'marketing', 'marketing:broadcast', 'offers'];
  expect(visibleNavFor({ permissions: cmo }).map((i) => i.label)).toContain('Marketing');

  const cfo = ['overview', 'finance', 'finance:approve', 'reports:expenses'];
  expect(visibleNavFor({ permissions: cfo }).map((i) => i.label)).not.toContain('Marketing');
});
