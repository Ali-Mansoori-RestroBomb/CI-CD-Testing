import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockUser = { role: 'support', permissions: ['dashboard', 'restaurants', 'complaints', 'alerts', 'support_queue'] };

vi.mock('../store/authStore.js', () => ({
  useAuthStore: (selector) => selector({ user: mockUser, logout: vi.fn() }),
}));
vi.mock('../store/uiStore.js', () => ({
  useUiStore: (selector) => selector({ bottomNavHidden: false }),
}));
vi.mock('../components/ProtectedSuperadmin.jsx', () => ({
  default: ({ children }) => <>{children}</>,
}));

import SuperadminLayout from './SuperadminLayout.jsx';

describe('SuperadminLayout', () => {
  it('renders grouped, role-filtered navigation', async () => {
    render(<MemoryRouter><SuperadminLayout /></MemoryRouter>);
    expect(await screen.findByText('Support')).toBeInTheDocument();
    expect(screen.getByText('Stores')).toBeInTheDocument();
    expect(screen.queryByText('Payments')).not.toBeInTheDocument();
    expect(screen.queryByText('Money')).not.toBeInTheDocument();
  });
});
