/**
 * The Blog CMS pages (Task 12) are otherwise unreachable from the
 * superadmin dashboard unless something links to them. The nav entry must
 * be visible to `root` AND to an admin holding only the `content`
 * permission.
 *
 * The client never learns an admin's permission array — superadminLogin's
 * `user` response carries only `role` (see auth.controller.js), and an
 * admin with the `content` permission always has role `support` or `sales`
 * (Admin.js's role enum is only root/support/sales; content/content_publish
 * are members of the separate `permissions` array). So the only thing a nav
 * gate could check client-side is `role`, and every one of the three
 * superadmin roles already sees this base link list unconditionally — which
 * is exactly why gating this entry on a client-side permission read would
 * be wrong twice over: it would exclude root (whose JWT permission list is
 * a stale hardcoded one that omits `content`/`content_publish`), and the
 * data to check it against isn't even sent to the browser.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import SuperadminLayout from '../SuperadminLayout.jsx';
import { useAuthStore } from '../../store/authStore.js';

function renderAs(role) {
  useAuthStore.setState({ user: { id: 'a1', role, displayName: 'Admin' } });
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

describe('SuperadminLayout — Website nav entries', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('is visible to root', () => {
    renderAs('root');
    expect(within(desktopSidebar()).getByRole('link', { name: 'Blog Posts' })).toHaveAttribute(
      'href',
      '/superadmin/blog',
    );
  });

  // A `content`-only admin's role is `support` or `sales` (Admin.js has no
  // separate role for it) — this is the closest the client can get to that
  // admin, since it never sees the permissions array itself.
  it('is visible to a support-role admin (the role a content-only writer holds)', () => {
    renderAs('support');
    expect(within(desktopSidebar()).getByRole('link', { name: 'Blog Posts' })).toHaveAttribute(
      'href',
      '/superadmin/blog',
    );
  });

  it('is visible to a sales-role admin too', () => {
    renderAs('sales');
    expect(within(desktopSidebar()).getByRole('link', { name: 'Blog Posts' })).toHaveAttribute(
      'href',
      '/superadmin/blog',
    );
  });

  it.each(['root', 'support', 'sales'])('shows Static Pages to %s', (role) => {
    renderAs(role);
    expect(within(desktopSidebar()).getByRole('link', { name: 'Static Pages' })).toHaveAttribute(
      'href',
      '/superadmin/pages',
    );
  });
});
