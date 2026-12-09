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

  /**
   * A captain gets no bottom bar, and the More sheet — which is where Log out
   * lives — opens only from that bar. Reported live at Jalaram: a captain on a
   * tablet had no way to sign out at all.
   */
  describe('menu trigger', () => {
    it('is absent by default, so roles with a bottom bar keep one way in', () => {
      renderBar('/dashboard');
      expect(screen.queryByRole('button', { name: 'Menu' })).not.toBeInTheDocument();
    });

    it('appears when onMenu is given, for the roles that have no bottom bar', () => {
      renderBar('/table-map', { onMenu: () => {} });
      expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
    });

    it('opens the sheet when tapped', async () => {
      const { default: userEvent } = await import('@testing-library/user-event');
      let opened = 0;
      renderBar('/table-map', { onMenu: () => { opened += 1; } });
      await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
      expect(opened).toBe(1);
    });

    it('is a 44px touch target — it is used on a tablet in a busy dining room', () => {
      renderBar('/table-map', { onMenu: () => {} });
      const btn = screen.getByRole('button', { name: 'Menu' });
      expect(btn.className).toMatch(/min-h-\[44px\]/);
      expect(btn.className).toMatch(/min-w-\[44px\]/);
    });
  });
});
