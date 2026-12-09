// The Team screen's job is to answer "who can do what" without opening an
// editor. It used to answer with a count of branches, which answered nothing.
// These pin the translation from permission keys to something an owner reads.

import { describe, it, expect } from 'vitest';
import { accessAreas, canApproveExpenses, branchLabels } from '../accessSummary.js';

describe('accessAreas', () => {
  it('distinguishes a whole area from part of one', () => {
    const full = accessAreas(['finance']);
    expect(full).toHaveLength(1);
    expect(full[0].label).toBe('Finance');
    expect(full[0].full).toBe(true);

    const part = accessAreas(['finance:pnl']);
    expect(part[0].label).toBe('Finance');
    expect(part[0].full).toBe(false);
  });

  it('returns nothing for an executive with no ticks', () => {
    // Which is what "Nothing yet" on the row is derived from — an empty
    // console is a real state and the screen must be able to say so.
    expect(accessAreas([])).toEqual([]);
    expect(accessAreas(undefined)).toEqual([]);
  });

  it('lists every area a CFO-shaped tick list touches', () => {
    const cfo = ['overview', 'finance', 'finance:approve', 'reports:expenses', 'reports:sales', 'branches:enter'];
    const labels = accessAreas(cfo).map((a) => a.label);
    expect(labels).toContain('Chain overview');
    expect(labels).toContain('Finance');
    expect(labels).toContain('Reports');
    expect(labels).toContain('Branches');
    expect(labels).not.toContain('Chain offers');
  });
});

describe('canApproveExpenses', () => {
  it('is true for the explicit power and for the whole area', () => {
    expect(canApproveExpenses(['finance:approve'])).toBe(true);
    expect(canApproveExpenses(['finance'])).toBe(true);
  });

  it('is false for someone who can only READ finance', () => {
    // The distinction the badge exists to make: seeing the P&L is not the same
    // as being able to approve money out the door.
    expect(canApproveExpenses(['finance:pnl', 'finance:gst'])).toBe(false);
    expect(canApproveExpenses([])).toBe(false);
  });
});

describe('branchLabels', () => {
  const chain = [{ restaurantId: 'r1', name: 'Andheri' }, { restaurantId: 'r2', name: 'Bandra' }];

  it('resolves ids to names the owner recognises', () => {
    const out = branchLabels([{ restaurantId: 'r1', access: 'full' }], chain);
    expect(out[0].name).toBe('Andheri');
    expect(out[0].viewOnly).toBe(false);
  });

  it('marks view-only grants, because that is a different power', () => {
    const out = branchLabels([{ restaurantId: 'r2', access: 'view' }], chain);
    expect(out[0].viewOnly).toBe(true);
  });

  it('falls back to the id for a detached branch rather than rendering blank', () => {
    const out = branchLabels([{ restaurantId: 'gone', access: 'full' }], chain);
    expect(out[0].name).toBe('gone');
  });
});
