/**
 * Task 5 — Absorbed sections TDD smoke tests.
 *
 * TDD: these are written BEFORE the sections are implemented.
 * They will FAIL (RED) while the section stubs return null,
 * then PASS (GREEN) once the real bodies are in place.
 *
 * Sections under test:
 *   KitchenAbsorbedSection — "Enable takeaway" toggle + "Smart KOT Rail" toggle
 *   PaymentSection          — plan-gate or form renders (save button present)
 *   UpsellSection           — "Enable upselling" toggle present
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn().mockResolvedValue({ data: [] }),
    patch: vi.fn().mockResolvedValue({}),
  },
}));

// ---------------------------------------------------------------------------
// Imports (after mocks so vitest hoists them correctly)
// ---------------------------------------------------------------------------

import KitchenAbsorbedSection from '../sections/KitchenAbsorbedSection.jsx';
import PaymentSection from '../sections/PaymentSection.jsx';
import UpsellSection from '../sections/UpsellSection.jsx';

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const baseRestaurant = {
  _id: 'r1',
  segment: 'restro',
  plan: { tier: 'growth', isActive: true },
  settings: {
    takeawayEnabled: false,
    kitchen: { railModeEnabled: false, autoFireBufferMinutes: 3, stations: [] },
    upsell: { enabled: false, aggressiveness: 'moderate', maxSuggestionsPerOrder: 2 },
  },
};

const baseProps = {
  restaurant: baseRestaurant,
  refetch: vi.fn(),
  notify: vi.fn(),
  save: vi.fn(),
};

// ---------------------------------------------------------------------------
// KitchenAbsorbedSection
// ---------------------------------------------------------------------------

describe('KitchenAbsorbedSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders without crashing', () => {
    render(
      <MemoryRouter>
        <KitchenAbsorbedSection {...baseProps} />
      </MemoryRouter>,
    );
    expect(document.body).not.toBeEmptyDOMElement();
  });

  it('renders the "Enable takeaway" switch', () => {
    render(
      <MemoryRouter>
        <KitchenAbsorbedSection {...baseProps} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('switch', { name: /takeaway/i })).toBeInTheDocument();
  });

  it('renders the "Smart KOT Rail" switch', () => {
    render(
      <MemoryRouter>
        <KitchenAbsorbedSection {...baseProps} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('switch', { name: /smart kot rail/i })).toBeInTheDocument();
  });

  it('renders a Save button', () => {
    render(
      <MemoryRouter>
        <KitchenAbsorbedSection {...baseProps} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: /save/i })).toBeInTheDocument();
  });

  it('hides Smart KOT Rail and the auto-fire buffer input once flags.unifiedKds is on — they moved to Kitchen display', () => {
    const unifiedKdsRestaurant = { ...baseRestaurant, flags: { unifiedKds: true } };
    render(
      <MemoryRouter>
        <KitchenAbsorbedSection {...baseProps} restaurant={unifiedKdsRestaurant} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('switch', { name: /smart kot rail/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/auto-fire delay/i)).not.toBeInTheDocument();
  });

  it('renders the "How the kitchen works" radio when flags.unifiedKds is not on', () => {
    render(
      <MemoryRouter>
        <KitchenAbsorbedSection {...baseProps} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/how the kitchen works/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^kitchen display$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/printed tickets only/i)).toBeInTheDocument();
  });

  it('hides the "How the kitchen works" radio once flags.unifiedKds is on — it moved to Kitchen display\'s own switch', () => {
    const unifiedKdsRestaurant = { ...baseRestaurant, flags: { unifiedKds: true } };
    render(
      <MemoryRouter>
        <KitchenAbsorbedSection {...baseProps} restaurant={unifiedKdsRestaurant} />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/how the kitchen works/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^kitchen display$/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/printed tickets only/i)).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// PaymentSection
// ---------------------------------------------------------------------------

describe('PaymentSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders without crashing', () => {
    render(
      <MemoryRouter>
        <PaymentSection {...baseProps} />
      </MemoryRouter>,
    );
    expect(document.body).not.toBeEmptyDOMElement();
  });

  it('renders a save button once loaded (Growth plan → no plan gate)', async () => {
    render(
      <MemoryRouter>
        <PaymentSection {...baseProps} />
      </MemoryRouter>,
    );
    // Wait for the axios.get('/restaurants/me/payment-config') to resolve
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /save payment/i })).toBeInTheDocument();
    });
  });

  it('renders upgrade notice when plan does not have onlinePayments', () => {
    const starterRestaurant = {
      ...baseRestaurant,
      plan: { tier: 'starter', isActive: true },
    };
    render(
      <MemoryRouter>
        <PaymentSection {...baseProps} restaurant={starterRestaurant} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/growth/i)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// UpsellSection
// ---------------------------------------------------------------------------

describe('UpsellSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders without crashing', () => {
    render(
      <MemoryRouter>
        <UpsellSection {...baseProps} />
      </MemoryRouter>,
    );
    expect(document.body).not.toBeEmptyDOMElement();
  });

  it('renders the "Enable upselling" switch', () => {
    render(
      <MemoryRouter>
        <UpsellSection {...baseProps} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('switch', { name: /upsell/i })).toBeInTheDocument();
  });

  it('renders the Save button', () => {
    render(
      <MemoryRouter>
        <UpsellSection {...baseProps} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: /save upsell/i })).toBeInTheDocument();
  });

  it('renders aggressiveness options', () => {
    render(
      <MemoryRouter>
        <UpsellSection {...baseProps} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('radio', { name: /subtle/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /moderate/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /active/i })).toBeInTheDocument();
  });
});
