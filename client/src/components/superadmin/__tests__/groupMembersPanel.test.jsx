import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

import GroupMembersPanel from '../GroupMembersPanel.jsx';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() =>
      Promise.resolve({
        data: {
          members: [
            { _id: 'm1', name: 'Asha', title: 'CFO', email: 'cfo@nineteas.com', isActive: true, branches: [] },
            { _id: 'm2', name: 'Vik', title: 'CMO', email: 'cmo@nineteas.com', isActive: false, branches: [] },
          ],
        },
      })
    ),
  },
}));

describe('GroupMembersPanel', () => {
  beforeEach(() => vi.clearAllMocks());

  test('lists members with their titles', async () => {
    render(<GroupMembersPanel groupId="g1" branches={[]} />);
    await waitFor(() => expect(screen.getByText('Asha')).toBeInTheDocument());
    expect(screen.getByText('CFO')).toBeInTheDocument();
    expect(screen.getByText('CMO')).toBeInTheDocument();
  });

  test('marks a deactivated member so nobody assumes they still have access', async () => {
    render(<GroupMembersPanel groupId="g1" branches={[]} />);
    await waitFor(() => expect(screen.getByText('Vik')).toBeInTheDocument());
    expect(screen.getByText(/inactive/i)).toBeInTheDocument();
  });
});
