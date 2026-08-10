import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

import MemberHistory from '../MemberHistory.jsx';

vi.mock('../../../api/group.js', () => ({
  getChainHistory: vi.fn(() => Promise.resolve({
    entries: [
      { _id: '1', action: 'member.updated', at: '2026-08-11T09:00:00Z',
        actor: { kind: 'owner', name: 'Owner Name', title: 'Owner' },
        target: { type: 'member', label: 'Asha Nair (CFO)' },
        changes: { added: [], removed: ['finance:approve'] } },
      { _id: '2', action: 'member.created', at: '2026-08-01T09:00:00Z',
        actor: { kind: 'superadmin', name: 'Root Admin', title: 'root' },
        target: { type: 'member', label: 'Asha Nair (CFO)' } },
    ],
  })),
}));

describe('MemberHistory', () => {
  beforeEach(() => vi.clearAllMocks());

  test('names what changed, not just that something did', async () => {
    render(<MemberHistory memberId="m1" />);
    await waitFor(() => expect(screen.getByText(/finance:approve/)).toBeInTheDocument());
  });

  test('shows when it was US, so a support action is not mistaken for their own', async () => {
    render(<MemberHistory memberId="m1" />);
    await waitFor(() => expect(screen.getByText(/Root Admin/)).toBeInTheDocument());
    expect(screen.getByText(/RestroBomb support/i)).toBeInTheDocument();
  });

  test('an empty history says so rather than rendering nothing', async () => {
    const { getChainHistory } = await import('../../../api/group.js');
    getChainHistory.mockResolvedValueOnce({ entries: [] });
    render(<MemberHistory memberId="m1" />);
    await waitFor(() => expect(screen.getByText(/No changes recorded/i)).toBeInTheDocument());
  });
});

describe('branch grants are visible, not silent', () => {
  test('a widened branch grant does not render identically to a rename', async () => {
    // The Critical from the final review: the diff landed in the database and
    // a DB-level test pinned it, but AccessChange read only changes.added and
    // changes.removed — so on the screen the owner actually looks at, widening
    // a branch view->full and handing over `cash` was byte-identical to "their
    // details were updated".
    const { getChainHistory } = await import('../../../api/group.js');
    getChainHistory.mockResolvedValueOnce({
      entries: [{
        _id: 'b1', action: 'member.updated', at: '2026-08-11T10:00:00Z',
        actor: { kind: 'owner', name: 'Owner Name', title: 'Owner' },
        target: { type: 'member', label: 'Asha Nair (CFO)' },
        changes: {
          branches: {
            changed: [{
              restaurantId: 'r1', name: 'Andheri',
              access: { from: 'view', to: 'full' },
              permissions: { added: ['cash'], removed: [] },
            }],
          },
        },
      }],
    });
    render(<MemberHistory memberId="m1" />);
    await waitFor(() => expect(screen.getByText('Andheri')).toBeInTheDocument());
    expect(screen.getByText(/view/)).toBeInTheDocument();
    expect(screen.getByText(/full/)).toBeInTheDocument();
    expect(screen.getByText('cash')).toBeInTheDocument();
  });

  test('the stored branch name is preferred over the live list', async () => {
    // A detached branch must still read as its name, which is why the name is
    // denormalised onto the row beside the id.
    const { getChainHistory } = await import('../../../api/group.js');
    getChainHistory.mockResolvedValueOnce({
      entries: [{
        _id: 'b2', action: 'member.updated', at: '2026-08-11T10:00:00Z',
        actor: { kind: 'owner', name: 'Owner Name' },
        target: { type: 'member', label: 'Asha Nair (CFO)' },
        changes: { branches: { removed: [{ restaurantId: 'gone-id', name: 'Closed Branch' }] } },
      }],
    });
    render(<MemberHistory memberId="m1" branches={[]} />);
    await waitFor(() => expect(screen.getByText('Closed Branch')).toBeInTheDocument());
    expect(screen.queryByText('gone-id')).not.toBeInTheDocument();
  });
});
