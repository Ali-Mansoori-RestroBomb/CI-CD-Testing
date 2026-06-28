import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import SettingsLayout from '../SettingsLayout.jsx';

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'r1',
    segment: 'restro',
    settings: {},
    plan: { tier: 'growth', isActive: true },
  }),
  useRefetchRestaurant: () => () => {},
}));

// Provide a stable, minimal registry so the test doesn't pull in heavy
// section components (ChargesSettings, PrinterModeSelector, etc.).
vi.mock('../settingsCategories.jsx', () => ({
  getVisibleCategories: () => [
    {
      id: 'general',
      label: 'General',
      icon: null,
      sections: [
        {
          id: 'business-type',
          label: 'Business type',
          render: () => <div>BusinessTypeContent</div>,
        },
      ],
    },
    {
      id: 'billing',
      label: 'Billing &amp; charges',
      icon: null,
      sections: [
        {
          id: 'charges',
          label: 'Charges &amp; bill layout',
          render: () => <div>ChargesContent</div>,
        },
      ],
    },
  ],
}));

vi.mock('../../../../components/ui/Card.jsx', () => ({
  default: ({ children }) => <div data-testid="card">{children}</div>,
}));

vi.mock('../../../../components/ui/PageHeader.jsx', () => ({
  default: ({ title }) => <h1>{title}</h1>,
}));

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { patch: vi.fn().mockResolvedValue({}) },
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/settings/:category" element={<SettingsLayout />} />
        <Route path="/settings" element={<SettingsLayout />} />
      </Routes>
    </MemoryRouter>,
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SettingsLayout', () => {
  it('renders all visible category labels in the rail at /settings/billing', () => {
    renderAt('/settings/billing');
    expect(screen.getByText('General')).toBeInTheDocument();
    // The mock uses HTML entities which RTL decodes for text matching
    expect(screen.getByText(/billing/i)).toBeInTheDocument();
  });

  it('marks the active category with aria-current="page"', () => {
    renderAt('/settings/billing');
    // All links in the rail
    const links = screen.getAllByRole('link');
    const billingLink = links.find((l) => /billing/i.test(l.textContent));
    expect(billingLink).toBeDefined();
    expect(billingLink).toHaveAttribute('aria-current', 'page');

    const generalLink = links.find((l) => /general/i.test(l.textContent));
    expect(generalLink).toBeDefined();
    expect(generalLink).not.toHaveAttribute('aria-current');
  });

  it('renders the active category sections with their labels', () => {
    renderAt('/settings/billing');
    // Section label rendered inside the Card
    expect(screen.getByText(/charges.*bill layout/i)).toBeInTheDocument();
  });

  it('redirects an unknown category to the first visible category', () => {
    renderAt('/settings/zzz');
    // After redirect to /settings/general the General link becomes active
    const links = screen.getAllByRole('link');
    const generalLink = links.find((l) => /general/i.test(l.textContent));
    expect(generalLink).toBeDefined();
    expect(generalLink).toHaveAttribute('aria-current', 'page');
    // And the General section content is visible
    expect(screen.getByText('Business type')).toBeInTheDocument();
  });
});
