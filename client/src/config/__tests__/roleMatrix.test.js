// The client's copy of the role matrix must be the server's copy.
//
// The panel pre-selects from this file; the server enforces from its own. If
// they drift, the screen shows access the server refuses — the worst possible
// failure for a permissions UI, because it looks correct.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROLE_MATRIX, FEATURE_MATRIX, permissionsForRole } from '../roleMatrix.js';

describe('roleMatrix mirror', () => {
  it('is byte-for-byte identical to the server copy', () => {
    // cwd is the client package root when vitest runs.
    const mine = readFileSync(resolve(process.cwd(), 'src/config/roleMatrix.js'), 'utf8');
    const theirs = readFileSync(resolve(process.cwd(), '../server/src/config/roleMatrix.js'), 'utf8');
    expect(mine.replace(/\r\n/g, '\n')).toBe(theirs.replace(/\r\n/g, '\n'));
  });

  it('gives a kitchen member orders but not money', () => {
    const perms = permissionsForRole('kitchen');
    expect(perms.some((p) => p.startsWith('orders'))).toBe(true);
    expect(perms.some((p) => p.startsWith('cash'))).toBe(false);
    expect(perms.some((p) => p.startsWith('inventory'))).toBe(false);
  });

  it('gives an accountant reports and cash, not orders', () => {
    const perms = permissionsForRole('accountant');
    expect(perms.some((p) => p.startsWith('reports'))).toBe(true);
    expect(perms.some((p) => p.startsWith('cash'))).toBe(true);
    expect(perms.some((p) => p.startsWith('orders'))).toBe(false);
  });

  it('grants only the FEATURES a role really reaches', () => {
    // A captain does room service and nothing else in Orders. Granting the
    // whole area would over-state it; None would under-state it.
    expect(permissionsForRole('captain')).toEqual(['orders:room-service']);
  });

  it('only a manager administers the team', () => {
    // Manager runs staff but only READS custom roles (writing is owner-only),
    // so the area rolls up to 'choose' rather than 'full'.
    expect(FEATURE_MATRIX.team.staff.manager).toBe('full');
    expect(ROLE_MATRIX.team.kitchen).toBe('none');
    expect(ROLE_MATRIX.team.cashier).toBe('none');
  });

  it('returns nothing for an unknown role rather than throwing', () => {
    expect(permissionsForRole('no-such-role')).toEqual([]);
  });
});
