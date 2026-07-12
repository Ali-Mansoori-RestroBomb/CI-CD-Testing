import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../api/group.js', () => ({
  getGroupMe: vi.fn().mockResolvedValue({
    group: { id: 'g1', name: 'Kebab Co' },
    branches: [
      { restaurantId: 'r1', name: 'Branch A', access: 'full' },
      { restaurantId: 'r2', name: 'Branch B', access: 'view' },
    ],
  }),
  getGroupSummary: vi.fn().mockResolvedValue({
    date: '2026-07-12',
    totals: { sales: 500, orders: 2, avgOrderValue: 250, branchCount: 2 },
    branches: [
      { restaurantId: 'r1', name: 'Branch A', city: 'Mumbai', access: 'full', sales: 300, orders: 1, trendPct: 10, live: true },
      { restaurantId: 'r2', name: 'Branch B', city: 'Pune', access: 'view', sales: 200, orders: 1, trendPct: -5, live: true },
    ],
    topItems: [{ name: 'X', qty: 2, sales: 500 }],
  }),
  enterBranchApi: vi.fn(),
}));

vi.mock('../../store/authStore.js', () => ({
  useAuthStore: Object.assign(() => ({}), {
    getState: () => ({ user: { groupId: 'g1' }, enterBranchSession: vi.fn() }),
  }),
}));

import GroupHome from './GroupHome.jsx';

describe('GroupHome', () => {
  beforeEach(() => localStorage.clear());

  it('renders consolidated KPIs and branch cards', async () => {
    render(
      <MemoryRouter>
        <GroupHome />
      </MemoryRouter>
    );
    expect(await screen.findByRole('heading', { name: 'Branch A' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Branch B' })).toBeInTheDocument();
    expect(screen.getByText(/View only/i)).toBeInTheDocument();
    expect(screen.getByText('Kebab Co')).toBeInTheDocument();
    expect(screen.getByText(/Today across 2 branches/i)).toBeInTheDocument();
  });
});
