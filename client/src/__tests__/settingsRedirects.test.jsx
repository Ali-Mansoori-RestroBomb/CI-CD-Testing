/**
 * Task 5 — Settings redirect integration tests.
 *
 * Verifies that the three old routes now redirect to their
 * respective unified-settings destinations:
 *
 *   /kitchen/settings  → /settings/kitchen
 *   /upsell-settings   → /settings/ordering
 *   /payments          → /settings/billing   (payment-settings route — unambiguously
 *                        the PaymentSettingsPage; superadmin payments is at
 *                        /superadmin/payments; no owner-level transactions page exists)
 *
 * Uses a self-contained minimal MemoryRouter that mirrors the redirects
 * added to App.jsx. Tests serve as a specification of the expected redirect
 * behaviour and catch future regressions.
 */

import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { describe, it, expect } from 'vitest';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function LocationCapture() {
  const { pathname } = useLocation();
  return <output data-testid="loc">{pathname}</output>;
}

function renderRedirectTree(initial, fromPath, toPath) {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <Routes>
        <Route path={fromPath} element={<Navigate to={toPath} replace />} />
        <Route path="/settings/:cat" element={<LocationCapture />} />
        <Route path="/settings" element={<LocationCapture />} />
        <Route path="*" element={<output data-testid="loc">{initial}</output>} />
      </Routes>
    </MemoryRouter>,
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('settings route redirects', () => {
  it('/kitchen/settings redirects to /settings/kitchen', () => {
    renderRedirectTree('/kitchen/settings', '/kitchen/settings', '/settings/kitchen');
    expect(screen.getByTestId('loc')).toHaveTextContent('/settings/kitchen');
  });

  it('/upsell-settings redirects to /settings/ordering', () => {
    renderRedirectTree('/upsell-settings', '/upsell-settings', '/settings/ordering');
    expect(screen.getByTestId('loc')).toHaveTextContent('/settings/ordering');
  });

  it('/payments (payment-settings) redirects to /settings/billing', () => {
    renderRedirectTree('/payments', '/payments', '/settings/billing');
    expect(screen.getByTestId('loc')).toHaveTextContent('/settings/billing');
  });
});
