/**
 * Typing a URL the admin's permissions do not cover used to render the page
 * shell and fire its API calls, which the server refused with 403 — an empty
 * page plus error toasts. The layout now consults canAccess (the same registry
 * the sidebar reads) and redirects before the page mounts.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import SuperadminLayout from '../SuperadminLayout.jsx';
import { useAuthStore } from '../../store/authStore.js';

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname}</div>;
}

function renderAt(path, user) {
  useAuthStore.setState({ user });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/superadmin" element={<SuperadminLayout />}>
          <Route index element={<Where />} />
          <Route path="payments" element={<div>payments page</div>} />
          <Route path="restaurants/quick" element={<Where />} />
          <Route path="restaurants/:id" element={<div>restaurant detail</div>} />
          <Route path="alerts" element={<div>alerts page</div>} />
        </Route>
        <Route path="/superadmin/login" element={<div>login</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

const support = { id: 'a1', role: 'support', displayName: 'S', permissions: ['dashboard', 'alerts'] };

describe('SuperadminLayout route guard', () => {
  beforeEach(() => localStorage.clear());

  it('redirects a forbidden URL to the Command Center without mounting the page', () => {
    renderAt('/superadmin/payments', support);
    expect(screen.queryByText('payments page')).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/superadmin$/);
  });

  it('guards parameterised routes by their registry parent', () => {
    renderAt('/superadmin/restaurants/abc123', support);
    expect(screen.queryByText('restaurant detail')).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/superadmin$/);
  });

  it('renders a permitted page', () => {
    renderAt('/superadmin/alerts', support);
    expect(screen.getByText('alerts page')).toBeInTheDocument();
  });

  it('lets root through everywhere', () => {
    renderAt('/superadmin/payments', { id: 'r', role: 'root', displayName: 'R', permissions: [] });
    expect(screen.getByText('payments page')).toBeInTheDocument();
  });

  it('sends an admin without dashboard to their first reachable page', () => {
    renderAt('/superadmin', { id: 's', role: 'sales', displayName: 'S', permissions: ['onboarding'] });
    expect(screen.getByTestId('where')).toHaveTextContent('/superadmin/restaurants/quick');
  });

  it('shows a no-access notice instead of looping when nothing is reachable', () => {
    renderAt('/superadmin/payments', { id: 'n', role: 'support', displayName: 'N', permissions: [] });
    expect(screen.queryByText('payments page')).toBeNull();
    expect(screen.getByText(/no pages are enabled for your account/i)).toBeInTheDocument();
  });
});
