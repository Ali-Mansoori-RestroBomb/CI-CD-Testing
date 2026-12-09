/**
 * TDD test: desktop mini-rail collapse (Task 3)
 *
 * AppLayout renders the desktop aside first in DOM order (always mounted,
 * hidden on mobile via CSS). We scope all assertions to asides[0] via
 * document.querySelectorAll('aside')[0] — same pattern as sidebarSections.test.jsx.
 *
 * The collapse toggle button carries:
 *   - aria-label="Collapse sidebar" when expanded
 *   - aria-label="Expand sidebar" when collapsed
 *
 * When collapsed:
 *   - desktop aside has class `w-16` (the mini-rail width)
 *   - nav link text labels are hidden (rendered via a <span> that is visually/
 *     DOM-hidden — queryByText returns null inside the aside)
 *   - each nav item retains its icon + title/aria-label matching the label
 *   - localStorage key 'tableos-sidebar-collapsed' is set to 'true'
 *
 * Re-mount with the key set → starts collapsed.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AppLayout from '../AppLayout.jsx';

const LS_COLLAPSE_KEY = 'tableos-sidebar-collapsed';
const LS_SECTIONS_KEY = 'tableos-sidebar-sections';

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
      { to: '/analytics', label: 'Analytics' },
    ],
  },
];

function renderLayout() {
  return render(
    <MemoryRouter>
      <AppLayout sidebarGroups={GROUPS} brandName="TestBrand" />
    </MemoryRouter>,
  );
}

function getDesktopAside() {
  const asides = document.querySelectorAll('aside');
  return asides[0]; // desktop aside is first in DOM order
}

beforeEach(() => {
  localStorage.clear();
});

describe('Desktop sidebar collapse toggle', () => {
  it('renders the collapse toggle button with aria-label="Collapse sidebar" when expanded', () => {
    renderLayout();
    const aside = getDesktopAside();
    const toggle = within(aside).getByRole('button', { name: 'Collapse sidebar' });
    expect(toggle).toBeDefined();
  });

  it('shows the Dashboard nav label text when expanded (default)', () => {
    renderLayout();
    const aside = getDesktopAside();
    // Label text must be present in the desktop aside
    expect(within(aside).getByText('Dashboard')).toBeDefined();
  });

  it('clicking the toggle collapses the sidebar to w-16 rail and hides label text', () => {
    renderLayout();
    const aside = getDesktopAside();

    // Verify label visible before click
    expect(within(aside).getByText('Dashboard')).toBeDefined();

    // Click collapse
    const toggle = within(aside).getByRole('button', { name: 'Collapse sidebar' });
    fireEvent.click(toggle);

    // aside must carry the rail width class
    expect(aside.classList.contains('w-16')).toBe(true);

    // Label text must no longer be in the aside
    expect(within(aside).queryByText('Dashboard')).toBeNull();
  });

  it('after collapse the toggle aria-label switches to "Expand sidebar"', () => {
    renderLayout();
    const aside = getDesktopAside();
    const toggle = within(aside).getByRole('button', { name: 'Collapse sidebar' });
    fireEvent.click(toggle);
    // The same button now reads "Expand sidebar"
    expect(within(aside).getByRole('button', { name: 'Expand sidebar' })).toBeDefined();
  });

  it('nav link icon title/aria-label remains "Dashboard" after collapse', () => {
    renderLayout();
    const aside = getDesktopAside();
    const toggle = within(aside).getByRole('button', { name: 'Collapse sidebar' });
    fireEvent.click(toggle);

    // Icon wrapper (NavLink or its container) should carry aria-label="Dashboard"
    // OR the svg <title> element contains "Dashboard"
    // We check for the NavLink's aria-label attribute
    const link = within(aside).getByRole('link', { name: 'Dashboard' });
    expect(link).toBeDefined();
  });

  it('persists sidebarCollapsed=true to localStorage on toggle', () => {
    renderLayout();
    const aside = getDesktopAside();
    const toggle = within(aside).getByRole('button', { name: 'Collapse sidebar' });
    fireEvent.click(toggle);

    expect(localStorage.getItem(LS_COLLAPSE_KEY)).toBe('true');
  });

  it('re-mount with persisted collapsed state starts in rail mode', () => {
    localStorage.setItem(LS_COLLAPSE_KEY, 'true');
    renderLayout();

    const aside = getDesktopAside();

    // Must already be in rail width
    expect(aside.classList.contains('w-16')).toBe(true);

    // Label must be hidden
    expect(within(aside).queryByText('Dashboard')).toBeNull();

    // Toggle button reads "Expand sidebar"
    expect(within(aside).getByRole('button', { name: 'Expand sidebar' })).toBeDefined();
  });

  it('clicking Expand sidebar restores full width and label text', () => {
    localStorage.setItem(LS_COLLAPSE_KEY, 'true');
    renderLayout();

    const aside = getDesktopAside();
    const toggle = within(aside).getByRole('button', { name: 'Expand sidebar' });
    fireEvent.click(toggle);

    // Should no longer be rail width
    expect(aside.classList.contains('w-16')).toBe(false);

    // Label should be back
    expect(within(aside).getByText('Dashboard')).toBeDefined();

    // localStorage should now be 'false'
    expect(localStorage.getItem(LS_COLLAPSE_KEY)).toBe('false');
  });

  it('rail mode shows icons for accordion-closed sections (closed+rail = still reachable)', () => {
    // Pre-seed: "Business" section is accordion-CLOSED AND sidebar is rail-collapsed.
    // Without the fix, the Business icon(s) would be invisible and unreachable.
    localStorage.setItem(LS_SECTIONS_KEY, JSON.stringify({ Business: false }));
    localStorage.setItem(LS_COLLAPSE_KEY, 'true');
    renderLayout();

    const aside = getDesktopAside();

    // Must be in rail mode
    expect(aside.classList.contains('w-16')).toBe(true);

    // The "Analytics" link belongs to the "Business" section, which is accordion-closed.
    // Its icon-only link must still exist in the rail — aria-label="Analytics" on the NavLink.
    const analyticsLink = within(aside).getByRole('link', { name: 'Analytics' });
    expect(analyticsLink).toBeDefined();
  });
});
