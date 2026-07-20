import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

let role = 'owner';
vi.mock('../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { role } }) }));

import ReportsLayout from './ReportsLayout.jsx';

const renderLayout = () => render(<MemoryRouter initialEntries={['/reports/sales']}><ReportsLayout /></MemoryRouter>);

describe('ReportsLayout — Master Register tab visibility', () => {
  it('owner sees the Master Register tab', () => {
    role = 'owner';
    renderLayout();
    expect(screen.getByText('Master Register')).toBeInTheDocument();
  });
  it('manager sees it too', () => {
    role = 'manager';
    renderLayout();
    expect(screen.getByText('Master Register')).toBeInTheDocument();
  });
  it('accountant does NOT see it (other tabs unaffected)', () => {
    role = 'accountant';
    renderLayout();
    expect(screen.queryByText('Master Register')).not.toBeInTheDocument();
    expect(screen.getByText('Sales')).toBeInTheDocument();
    expect(screen.getByText('P&L')).toBeInTheDocument();
  });
});
