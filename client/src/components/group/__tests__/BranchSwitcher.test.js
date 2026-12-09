import { describe, it, expect } from 'vitest';
import { switchableBranches } from '../BranchSwitcher.jsx';

const four = ['a', 'b', 'c', 'd'].map((id) => ({ restaurantId: id, name: id }));

describe('switchableBranches (9T-10)', () => {
  it('gives the chain owner every branch in the group', () => {
    expect(switchableBranches({ branches: four, member: null })).toHaveLength(4);
  });

  it('narrows a chain member to their own grant', () => {
    const out = switchableBranches({ branches: four, member: { branches: ['b', 'd'] } });
    expect(out.map((b) => b.restaurantId)).toEqual(['b', 'd']);
  });

  it('tolerates a missing payload', () => {
    expect(switchableBranches(undefined)).toEqual([]);
  });
});
