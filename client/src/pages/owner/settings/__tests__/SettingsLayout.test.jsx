import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
      label: 'Billing & charges',
      icon: null,
      sections: [
        {
          id: 'charges',
          label: 'Charges & bill layout',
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

// ---------------------------------------------------------------------------
// Rail search — via SettingsLayout (mock categories: General, Billing)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Task 7 — Mobile list→detail responsive behavior
// ---------------------------------------------------------------------------

describe('SettingsLayout responsive — mobile list→detail', () => {
  it('on /settings (no category param) rail wrapper does NOT have hidden class', () => {
    const { container } = renderAt('/settings');
    const railWrapper = container.querySelector('[data-testid="settings-rail-wrapper"]');
    expect(railWrapper).toBeTruthy();
    expect(railWrapper.className).not.toContain('hidden');
  });

  it('on /settings/:category the rail wrapper has hidden md:flex classes', () => {
    const { container } = renderAt('/settings/billing');
    const railWrapper = container.querySelector('[data-testid="settings-rail-wrapper"]');
    expect(railWrapper).toBeTruthy();
    expect(railWrapper.className).toContain('hidden');
    expect(railWrapper.className).toContain('md:flex');
  });

  it('on /settings/:category shows a Back link pointing to /settings with md:hidden class', () => {
    renderAt('/settings/billing');
    // The Back control should be a link
    const backLinks = screen.getAllByRole('link').filter((l) => /back/i.test(l.textContent));
    expect(backLinks.length).toBeGreaterThan(0);
    const backLink = backLinks[0];
    expect(backLink).toHaveAttribute('href', '/settings');
    // Must be hidden on desktop only
    expect(backLink.className).toContain('md:hidden');
  });

  it('on /settings/:category the Back link contains an SVG arrow', () => {
    const { container } = renderAt('/settings/billing');
    const backLinks = Array.from(container.querySelectorAll('a[href="/settings"]'));
    expect(backLinks.length).toBeGreaterThan(0);
    const backLink = backLinks[0];
    expect(backLink.querySelector('svg')).toBeTruthy();
  });

  it('on /settings (no param) the content wrapper carries hidden class on mobile', () => {
    const { container } = renderAt('/settings');
    const contentWrapper = container.querySelector('[data-testid="settings-content-wrapper"]');
    expect(contentWrapper).toBeTruthy();
    expect(contentWrapper.className).toContain('hidden');
  });

  it('on /settings/:category the content wrapper does not carry top-level hidden class', () => {
    const { container } = renderAt('/settings/billing');
    const contentWrapper = container.querySelector('[data-testid="settings-content-wrapper"]');
    expect(contentWrapper).toBeTruthy();
    // visible on all breakpoints — not hidden at the base
    expect(contentWrapper.className.split(' ').filter((c) => c === 'hidden')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Rail search — via SettingsLayout (mock categories: General, Billing)
// ---------------------------------------------------------------------------

describe('SettingsLayout rail search', () => {
  it('renders a search input in the rail', () => {
    renderAt('/settings/general');
    expect(screen.getByPlaceholderText('Search settings…')).toBeInTheDocument();
  });

  it('filtering by category label hides non-matching categories', async () => {
    const user = userEvent.setup();
    renderAt('/settings/general');

    const input = screen.getByPlaceholderText('Search settings…');
    await user.type(input, 'billing');

    // Billing link should remain
    const links = screen.getAllByRole('link');
    const billingLink = links.find((l) => /billing/i.test(l.textContent));
    expect(billingLink).toBeDefined();

    // General link should be filtered out
    const generalLink = links.find((l) => /^general$/i.test(l.textContent));
    expect(generalLink).toBeUndefined();
  });

  it('shows "No settings match" when nothing matches', async () => {
    const user = userEvent.setup();
    renderAt('/settings/general');

    const input = screen.getByPlaceholderText('Search settings…');
    await user.type(input, 'xxxxxxxxxxx');

    expect(screen.getByText('No settings match')).toBeInTheDocument();
    // No category links remain (the mobile "Back" nav control is not a category link)
    const categoryLinks = screen.queryAllByRole('link').filter((l) => !/back/i.test(l.textContent));
    expect(categoryLinks).toHaveLength(0);
  });

  it('restores all categories when query is cleared', async () => {
    const user = userEvent.setup();
    renderAt('/settings/general');

    const input = screen.getByPlaceholderText('Search settings…');
    await user.type(input, 'billing');
    // Clear
    await user.clear(input);

    const links = screen.getAllByRole('link');
    expect(links.find((l) => /^general$/i.test(l.textContent))).toBeDefined();
    expect(links.find((l) => /billing/i.test(l.textContent))).toBeDefined();
  });
});
