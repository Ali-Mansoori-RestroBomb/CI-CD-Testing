// The client's copy of the role matrix must be the server's copy.
//
// The panel pre-selects from this file; the server enforces from its own. If
// they drift, the screen shows access the server refuses — the worst possible
// failure for a permissions UI, because it looks correct.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROLE_MATRIX, permissionsForRole } from '../roleMatrix.js';

describe('roleMatrix mirror', () => {
  it('is byte-for-byte identical to the server copy', () => {
    // cwd is the client package root when vitest runs.
    const mine = readFileSync(resolve(process.cwd(), 'src/config/roleMatrix.js'), 'utf8');
    const theirs = readFileSync(resolve(process.cwd(), '../server/src/config/roleMatrix.js'), 'utf8');
    expect(mine.replace(/\r\n/g, '\n')).toBe(theirs.replace(/\r\n/g, '\n'));
  });

  it('gives a kitchen member orders but not money', () => {
    const perms = permissionsForRole('kitchen');
    expect(perms).toContain('orders');
    expect(perms).not.toContain('cash');
    expect(perms).not.toContain('inventory');
  });

  it('gives an accountant reports and cash, not orders', () => {
    const perms = permissionsForRole('accountant');
    expect(perms.some((p) => p.startsWith('reports'))).toBe(true);
    expect(perms).toContain('cash');
    expect(perms.some((p) => p.startsWith('orders'))).toBe(false);
  });

  it('only a manager administers the team', () => {
    expect(ROLE_MATRIX.team.manager).toBe('full');
    expect(ROLE_MATRIX.team.kitchen).toBe('none');
    expect(ROLE_MATRIX.team.cashier).toBe('none');
  });

  it('returns nothing for an unknown role rather than throwing', () => {
    expect(permissionsForRole('no-such-role')).toEqual([]);
  });
});
