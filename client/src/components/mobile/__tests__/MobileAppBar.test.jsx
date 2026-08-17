import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MobileAppBar from '../MobileAppBar.jsx';

const groups = [{ section: 'Live', links: [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/orders', label: 'Orders' },
  { to: '/menu', label: 'Menu' },
] }];

const renderBar = (path, props = {}) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <MobileAppBar brandName="9 Teas" sidebarGroups={groups} {...props} />
    </MemoryRouter>
  );

describe('MobileAppBar', () => {
  it('shows the matched page title for the active route', () => {
    renderBar('/orders');
    expect(screen.getByText('Orders')).toBeInTheDocument();
  });
  it('matches the longest prefix for nested routes', () => {
    renderBar('/menu/intelligence'); // not a sidebar link → falls back to nearest prefix /menu
    expect(screen.getByText('Menu')).toBeInTheDocument();
  });
  it('falls back to brand name when no route matches', () => {
    renderBar('/totally-unknown');
    expect(screen.getByText('9 Teas')).toBeInTheDocument();
  });
  it('renders the actions slot', () => {
    renderBar('/dashboard', { actions: <button>Bell</button> });
    expect(screen.getByRole('button', { name: 'Bell' })).toBeInTheDocument();
  });
});
