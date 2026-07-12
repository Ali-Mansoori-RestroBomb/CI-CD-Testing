import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('../store/authStore.js', () => ({
  useAuthStore: Object.assign(
    (sel) => sel({ isGroup: () => true, group: { name: 'Chai Co' }, user: { role: 'group_owner', groupId: 'g1' } }),
    { getState: () => ({ isGroup: () => true, group: { name: 'Chai Co' }, user: { role: 'group_owner', groupId: 'g1' }, logout: vi.fn() }) }
  ),
}));

import GroupLayout from './GroupLayout.jsx';

describe('GroupLayout', () => {
  it('renders the group sidebar nav', () => {
    render(<MemoryRouter initialEntries={["/group"]}><Routes><Route path="/group" element={<GroupLayout/>}><Route index element={<div>home</div>} /></Route></Routes></MemoryRouter>);
    expect(screen.getByText('Reports')).toBeInTheDocument();
    expect(screen.getByText('Offers')).toBeInTheDocument();
    expect(screen.getByText('Branches')).toBeInTheDocument();
  });
});
