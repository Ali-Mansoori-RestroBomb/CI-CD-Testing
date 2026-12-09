/**
 * TDD test: collapsible sidebar sections (Task 2)
 *
 * AppLayout renders SidebarContent twice — once for the desktop aside
 * (always in DOM, hidden via CSS on mobile) and once for the mobile aside.
 * We target the first desktop aside via getAllByRole[0] to stay deterministic.
 *
 * Zustand authStore works without a Provider in test environments.
 * MemoryRouter is needed for NavLink / useNavigate / Outlet.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AppLayout from '../AppLayout.jsx';

const LS_KEY = 'tableos-sidebar-sections';

// Minimal sidebar groups sufficient for all assertions
const GROUPS = [
  {
    section: 'Live',
    links: [
      { to: '/dashboard', label: 'Dashboard' },
      { to: '/orders', label: 'Orders' },
    ],
  },
  {
    section: 'Business',
    links: [
      { to: '/inventory', label: 'Inventory' },
      { to: '/analytics', label: 'Analytics' },
    ],
  },
];

function renderSidebar() {
  return render(
    <MemoryRouter>
      <AppLayout sidebarGroups={GROUPS} brandName="TestBrand" />
    </MemoryRouter>,
  );
}

/**
 * AppLayout renders SidebarContent in two <aside> elements (desktop + mobile).
 * We always target the first one (desktop aside) for deterministic queries.
 */
function getDesktopSidebar() {
  const asides = document.querySelectorAll('aside');
  return asides[0]; // desktop aside is first in DOM order
}

beforeEach(() => {
  localStorage.clear();
});

describe('Sidebar collapsible sections', () => {
  it('renders section headers as buttons with aria-expanded="true" by default', () => {
    renderSidebar();

    const aside = getDesktopSidebar();
    const businessBtn = within(aside).getByRole('button', { name: /business/i });
    expect(businessBtn).toBeDefined();
    expect(businessBtn.getAttribute('aria-expanded')).toBe('true');

    const liveBtn = within(aside).getByRole('button', { name: /live/i });
    expect(liveBtn.getAttribute('aria-expanded')).toBe('true');
  });

  it('shows child links when section is open (default)', () => {
    renderSidebar();

    const aside = getDesktopSidebar();
    // "Inventory" belongs to "Business" section — should be visible
    const inventoryLink = within(aside).getByText('Inventory');
    expect(inventoryLink).toBeDefined();
  });

  it('hides child links and sets aria-expanded=false after clicking the section header', () => {
    renderSidebar();

    const aside = getDesktopSidebar();
    const businessBtn = within(aside).getByRole('button', { name: /business/i });

    // Confirm child visible before click
    expect(within(aside).getByText('Inventory')).toBeDefined();

    // Collapse the section
    fireEvent.click(businessBtn);

    // aria-expanded should now be false
    expect(businessBtn.getAttribute('aria-expanded')).toBe('false');

    // Child link should be absent from the desktop aside
    expect(within(aside).queryByText('Inventory')).toBeNull();
  });

  it('persists closed state to localStorage after toggle', () => {
    renderSidebar();

    const aside = getDesktopSidebar();
    const businessBtn = within(aside).getByRole('button', { name: /business/i });
    fireEvent.click(businessBtn);

    const stored = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    expect(stored['Business']).toBe(false);
  });

  it('restores persisted closed state on re-mount', () => {
    // Pre-seed localStorage with Business closed
    localStorage.setItem(LS_KEY, JSON.stringify({ Business: false }));

    renderSidebar();

    const aside = getDesktopSidebar();

    // Business header should start collapsed
    const businessBtn = within(aside).getByRole('button', { name: /business/i });
    expect(businessBtn.getAttribute('aria-expanded')).toBe('false');

    // Child should be absent
    expect(within(aside).queryByText('Inventory')).toBeNull();

    // Live section (not in stored value) should default to open
    const liveBtn = within(aside).getByRole('button', { name: /live/i });
    expect(liveBtn.getAttribute('aria-expanded')).toBe('true');
    expect(within(aside).getByText('Dashboard')).toBeDefined();
  });
});
