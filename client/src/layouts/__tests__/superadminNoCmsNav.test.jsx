/**
 * The website CMS moved to its own app (cms-app/, cms.restrobomb.com) so the
 * SEO team never loads the platform admin. The superadmin dashboard must not
 * link to it, for any admin role.
 * Spec: docs/superpowers/specs/2026-09-20-cms-app-design.md
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import SuperadminLayout from '../SuperadminLayout.jsx';
import { useAuthStore } from '../../store/authStore.js';

// Nav is permission-filtered (config/superadminNav.js); root sees everything,
// support and sales see only what they hold. `dashboard` keeps the
// not-vacuous check below meaningful for every role.
const PERMISSIONS = {
  root: [],
  support: ['dashboard', 'restaurants', 'support_queue', 'support_chat', 'complaints', 'alerts'],
  sales: ['dashboard', 'onboarding', 'leads'],
};

function renderAs(role) {
  useAuthStore.setState({ user: { id: 'a1', role, displayName: 'Admin', permissions: PERMISSIONS[role] } });
  return render(
    <MemoryRouter initialEntries={['/superadmin']}>
      <Routes>
        <Route path="/superadmin" element={<SuperadminLayout />}>
          <Route index element={<div>dashboard</div>} />
        </Route>
        <Route path="/superadmin/login" element={<div>login</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

function desktopSidebar() {
  return document.querySelectorAll('aside')[0];
}

describe('SuperadminLayout — no website CMS', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it.each(['root', 'support', 'sales'])('shows %s no Blog Posts or Static Pages link', (role) => {
    renderAs(role);
    const nav = desktopSidebar();
    // Not vacuous: the sidebar rendered.
    expect(within(nav).getByRole('link', { name: 'Command Center' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Blog Posts' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Static Pages' })).toBeNull();
  });
});
