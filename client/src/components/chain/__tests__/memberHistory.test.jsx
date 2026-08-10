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
