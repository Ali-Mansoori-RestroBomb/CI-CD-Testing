import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import AppLayout from '../AppLayout.jsx';
import { useUiStore } from '../../../store/uiStore.js';

afterEach(() => useUiStore.setState({ bottomNavHidden: false }));

const groups = [{ section: 'Live', links: [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/orders', label: 'Orders' },
] }];
const tabs = [{ to: '/dashboard', label: 'Home' }, { to: '/orders', label: 'Orders' }];

function renderLayout(extra = {}) {
  return render(
    <MemoryRouter initialEntries={['/orders']}>
      <Routes>
        <Route element={<AppLayout sidebarGroups={groups} bottomTabs={tabs} {...extra} />}>
          <Route path="/orders" element={<div>orders page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe('AppLayout mobile shell', () => {
  it('renders the bottom nav tabs', () => {
    renderLayout();
    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /more/i })).toBeInTheDocument();
  });
  it('opens the More sheet listing full nav when More is tapped', () => {
    renderLayout();
    fireEvent.click(screen.getByRole('button', { name: /more/i }));
    expect(screen.getByText('Menu')).toBeInTheDocument(); // MoreSheet title
  });
  it('no longer renders the old in-content "Menu" trigger button', () => {
    renderLayout();
    // The old button had accessible name "Open menu"; it must be gone.
    expect(screen.queryByLabelText('Open menu')).not.toBeInTheDocument();
  });
  it('hides the bottom nav when a POS flow owns the bottom (bottomNavHidden)', () => {
    useUiStore.setState({ bottomNavHidden: true });
    renderLayout();
    expect(screen.queryByRole('button', { name: /more/i })).not.toBeInTheDocument();
  });
  it('renders no bottom bar when bottomTabs is empty', () => {
    render(
      <MemoryRouter initialEntries={['/orders']}>
        <Routes>
          <Route element={<AppLayout sidebarGroups={groups} bottomTabs={[]} />}>
            <Route path="/orders" element={<div>orders</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    expect(screen.queryByRole('button', { name: /more/i })).not.toBeInTheDocument();
  });

  /**
   * Reported live at Jalaram: a captain on a tablet had no way to sign out.
   * Captains (and kitchen screens) get no bottom bar, and the More sheet — the
   * only place Log out is rendered on mobile — opened solely from that bar, so
   * the account was stranded on the device.
   */
  describe('roles with no bottom bar can still reach the nav and Log out', () => {
    const renderNoTabs = () => render(
      <MemoryRouter initialEntries={['/orders']}>
        <Routes>
          <Route element={<AppLayout sidebarGroups={groups} bottomTabs={[]} />}>
            <Route path="/orders" element={<div>orders</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    it('the top bar carries a menu trigger', () => {
      renderNoTabs();
      expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
    });

    it('that trigger opens the More sheet, which offers Log out', () => {
      renderNoTabs();
      // The desktop sidebar is always in the DOM (hidden by a md: breakpoint
      // jsdom does not apply), so count the Log out buttons rather than
      // querying for one: opening the sheet must add its own.
      const before = screen.getAllByRole('button', { name: /log out/i }).length;
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      const after = screen.getAllByRole('button', { name: /log out/i }).length;
      expect(after).toBe(before + 1);
    });

    it('roles that DO have a bottom bar get no duplicate trigger up top', () => {
      renderLayout();
      expect(screen.queryByRole('button', { name: 'Menu' })).not.toBeInTheDocument();
    });
  });
});
