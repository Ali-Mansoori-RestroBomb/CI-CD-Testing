import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('../store/authStore.js', () => ({
  useAuthStore: Object.assign(
    (sel) => sel({ isGroup: () => true, user: { role: 'group_owner', groupId: 'g1' } }),
    { getState: () => ({ isGroup: () => true, user: { role: 'group_owner', groupId: 'g1' }, logout: vi.fn() }) }
  ),
}));

vi.mock('../api/group.js', () => ({
  getGroupMe: vi.fn().mockResolvedValue({ tier: 'owner', group: { id: 'g1', name: 'Chai Co' }, branches: [] }),
  getGroupBillsAttention: vi.fn().mockResolvedValue({ rows: [] }),
  groupBillsApiFor: vi.fn(),
}));

import GroupLayout from './GroupLayout.jsx';

describe('GroupLayout', () => {
  it('renders the group sidebar nav', async () => {
    render(<MemoryRouter initialEntries={["/group"]}><Routes><Route path="/group" element={<GroupLayout/>}><Route index element={<div>home</div>} /></Route></Routes></MemoryRouter>);
    expect(await screen.findByText('Reports')).toBeInTheDocument();
    expect(screen.getByText('Offers')).toBeInTheDocument();
    expect(screen.getByText('Branches')).toBeInTheDocument();
  });

  it('shows the Bills tab', async () => {
    render(<MemoryRouter initialEntries={["/group"]}><Routes><Route path="/group" element={<GroupLayout/>}><Route index element={<div>home</div>} /></Route></Routes></MemoryRouter>);
    expect(await screen.findByText('Bills')).toBeInTheDocument();
  });

  it('loads and shows the chain name from getGroupMe', async () => {
    render(<MemoryRouter initialEntries={["/group"]}><Routes><Route path="/group" element={<GroupLayout/>}><Route index element={<div>home</div>} /></Route></Routes></MemoryRouter>);
    expect((await screen.findAllByText('Chai Co')).length).toBeGreaterThan(0);
  });
});
