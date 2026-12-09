// Tests for OffersPage redesign: getOfferStatus logic + rendered card/badge
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { getOfferStatus } from '../OffersPage.jsx';

// Mock axios
vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

// Mock auth store
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'rest-1' } }),
}));

// Mock plans - no AI card
vi.mock('../../../config/plans.js', () => ({
  hasPlanFeature: vi.fn().mockReturnValue(false),
}));

// Mock AIOffersCard so it doesn't render
vi.mock('../../../components/owner/AIOffersCard.jsx', () => ({
  default: () => null,
}));

import axios from '../../../api/axiosInstance.js';

const NOW = Date.now();
const YESTERDAY = new Date(NOW - 86400000).toISOString();
const TOMORROW = new Date(NOW + 86400000).toISOString();
const TWO_WEEKS_AGO = new Date(NOW - 14 * 86400000).toISOString();
const NEXT_WEEK = new Date(NOW + 7 * 86400000).toISOString();

const ACTIVE_OFFER = {
  _id: 'offer-1',
  label: 'Weekend Special',
  type: 'percentage',
  value: 25,
  isActive: true,
  startAt: YESTERDAY,
  endAt: TOMORROW,
  code: 'WKND25',
  maxUses: null,
  usageCount: 5,
  comboItems: [],
};

const EXPIRED_OFFER = {
  _id: 'offer-2',
  label: 'Old Deal',
  type: 'fixed',
  value: 50,
  isActive: true,
  startAt: TWO_WEEKS_AGO,
  endAt: YESTERDAY,
  code: null,
  maxUses: null,
  usageCount: 0,
  comboItems: [],
};

const SCHEDULED_OFFER = {
  _id: 'offer-3',
  label: 'Upcoming Flash',
  type: 'percentage',
  value: 30,
  isActive: true,
  startAt: TOMORROW,
  endAt: NEXT_WEEK,
  code: 'FLASH30',
  comboItems: [],
};

const INACTIVE_OFFER = {
  _id: 'offer-4',
  label: 'Disabled Deal',
  type: 'fixed',
  value: 20,
  isActive: false,
  startAt: YESTERDAY,
  endAt: TOMORROW,
  comboItems: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  axios.get.mockImplementation((url) => {
    if (url.includes('/offers')) return Promise.resolve({ data: { offers: [ACTIVE_OFFER, EXPIRED_OFFER] } });
    if (url.includes('/banners')) return Promise.resolve({ data: { banners: [] } });
    if (url === '/restaurants/me') return Promise.resolve({ data: { _id: 'rest-1', plan: {} } });
    if (url.includes('/menu/items')) return Promise.resolve({ data: { items: [] } });
    return Promise.resolve({ data: {} });
  });
});

// Unit tests for getOfferStatus
describe('getOfferStatus', () => {
  it('returns Active for an in-window active offer', () => {
    const status = getOfferStatus(ACTIVE_OFFER);
    expect(status.label).toBe('Active');
    expect(status.variant).toBe('success');
  });

  it('returns Expired for an offer past its endAt', () => {
    const status = getOfferStatus(EXPIRED_OFFER);
    expect(status.label).toBe('Expired');
    expect(status.variant).toBe('neutral');
  });

  it('returns Scheduled for an offer starting in the future', () => {
    const status = getOfferStatus(SCHEDULED_OFFER);
    expect(status.label).toBe('Scheduled');
    expect(status.variant).toBe('warning');
  });

  it('returns Inactive when isActive is false', () => {
    const status = getOfferStatus(INACTIVE_OFFER);
    expect(status.label).toBe('Inactive');
    expect(status.variant).toBe('neutral');
  });
});

// Render tests for the redesigned card
describe('OffersPage rendered cards', () => {
  it('renders an active offer card with label, value, and Active badge', async () => {
    const OffersPage = (await import('../OffersPage.jsx')).default;
    render(<OffersPage />);

    await waitFor(() => {
      expect(screen.getByText('Weekend Special')).toBeInTheDocument();
    });

    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText(/25% off/i)).toBeInTheDocument();
  });

  it('renders an expired offer with Expired badge', async () => {
    const OffersPage = (await import('../OffersPage.jsx')).default;
    render(<OffersPage />);

    await waitFor(() => {
      expect(screen.getByText('Old Deal')).toBeInTheDocument();
    });

    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(screen.getByText(/₹50 off/i)).toBeInTheDocument();
  });

  it('renders the promo code chip for the active offer', async () => {
    const OffersPage = (await import('../OffersPage.jsx')).default;
    render(<OffersPage />);

    await waitFor(() => {
      expect(screen.getByText('WKND25')).toBeInTheDocument();
    });
  });
});
