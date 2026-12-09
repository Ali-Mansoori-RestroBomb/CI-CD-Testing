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
    // Wording changed from "Inactive" to "Deactivated" — it is the result of
    // something the owner did, not a state that drifted into being. The
    // assertion's intent is unchanged: a member who cannot sign in must be
    // visibly marked, so nobody scans the list and assumes they still have access.
    expect(screen.getByText(/deactivated/i)).toBeInTheDocument();
  });

  test('calls the chain-console path when given one', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    render(<GroupMembersPanel basePath="/group" branches={[]} />);
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith('/group/members'));
  });

  test('defaults to the superadmin path, so that screen is untouched', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    render(<GroupMembersPanel groupId="g1" branches={[]} />);
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith('/superadmin/groups/g1/members'));
  });
});
