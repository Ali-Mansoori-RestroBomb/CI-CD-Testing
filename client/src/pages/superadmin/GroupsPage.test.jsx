import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const mockGetGroup = vi.fn();
const mockAxiosGet = vi.fn();

vi.mock('../../api/group.js', () => ({
  listGroups: vi.fn().mockResolvedValue({ groups: [{ id: 'g1', name: 'Kebab Co', ownerEmail: 'g@x.com', branchCount: 3, isActive: true }] }),
  createGroup: vi.fn(),
  getGroup: (...args) => mockGetGroup(...args),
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
  default: { get: (...args) => mockAxiosGet(...args) },
}));

import GroupsPage from './GroupsPage.jsx';

describe('GroupsPage', () => {
  beforeEach(() => {
    mockGetGroup.mockReset().mockResolvedValue({ id: 'g1', name: 'Kebab Co', owner: {}, branches: [] });
    // Matches the real server envelope from listRestaurants: { items, total, page, limit }.
    mockAxiosGet.mockReset().mockResolvedValue({ data: { items: [], total: 0, page: 1, limit: 50 } });
  });

  it('lists existing chains', async () => {
    render(<GroupsPage />);
    expect(await screen.findByText('Kebab Co')).toBeInTheDocument();
    expect(screen.getByText(/3/)).toBeInTheDocument();
  });

  it('branch-attach search reads results from the paginated envelope, not a bare array', async () => {
    mockAxiosGet.mockResolvedValue({
      data: { items: [{ _id: 'r9', name: 'Found Cafe' }], total: 1, page: 1, limit: 50 },
    });
    render(<GroupsPage />);
    fireEvent.click(await screen.findByText('Kebab Co'));
    const input = await screen.findByPlaceholderText('Search restaurants to attach…');
    fireEvent.change(input, { target: { value: 'Found' } });
    // Regression guard: before the fix this read data.restaurants (undefined under the new
    // envelope) and silently resolved to [], so the search result never rendered.
    expect(await screen.findByText('Found Cafe')).toBeInTheDocument();
  });
});
