import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../api/group.js', () => ({
  listGroups: vi.fn().mockResolvedValue({ groups: [{ id: 'g1', name: 'Kebab Co', ownerEmail: 'g@x.com', branchCount: 3, isActive: true }] }),
  createGroup: vi.fn(),
  getGroup: vi.fn(),
  attachBranch: vi.fn(),
  updateBranchAccess: vi.fn(),
  detachBranch: vi.fn(),
  createGroupOwner: vi.fn(),
  updateGroupOwner: vi.fn(),
  deactivateGroupOwner: vi.fn(),
  reactivateGroupOwner: vi.fn(),
  resetGroupOwnerPassword: vi.fn(),
}));

vi.mock('../../api/axiosInstance.js', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: { restaurants: [] } }) },
}));

import GroupsPage from './GroupsPage.jsx';

describe('GroupsPage', () => {
  it('lists existing chains', async () => {
    render(<GroupsPage />);
    expect(await screen.findByText('Kebab Co')).toBeInTheDocument();
    expect(screen.getByText(/3/)).toBeInTheDocument();
  });
});
