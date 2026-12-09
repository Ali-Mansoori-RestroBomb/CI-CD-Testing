// Tests for Task 7: price-change (happy-hour) builder + Active hours window
// TDD: write failing tests first, then implement
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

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

// Mock plans
vi.mock('../../../config/plans.js', () => ({
  hasPlanFeature: vi.fn().mockReturnValue(false),
}));

// Mock AIOffersCard
vi.mock('../../../components/owner/AIOffersCard.jsx', () => ({
  default: () => null,
}));

import axios from '../../../api/axiosInstance.js';

const NOW = Date.now();
const YESTERDAY = new Date(NOW - 86400000).toISOString();
const TOMORROW = new Date(NOW + 86400000).toISOString();

const MENU_ITEMS = [
  { _id: 'item-1', id: 'item-1', name: 'Cappuccino', price: 180 },
  { _id: 'item-2', id: 'item-2', name: 'Latte', price: 220 },
  { _id: 'item-3', id: 'item-3', name: 'Espresso', price: 120 },
];

// A price_override offer stored in DB
const PRICE_OVERRIDE_OFFER = {
  _id: 'offer-po-1',
  label: 'Happy Hour Prices',
  type: 'price_override',
  isActive: true,
  startAt: YESTERDAY,
  endAt: TOMORROW,
  priceOverrides: [
    { itemId: 'item-1', newPrice: 150 },
    { itemId: 'item-2', newPrice: 180 },
  ],
  comboItems: [],
};

// A percentage offer with active hours window + days
const WINDOWED_OFFER = {
  _id: 'offer-win-1',
  label: 'Happy Hour Discount',
  type: 'percentage',
  value: 20,
  isActive: true,
  startAt: YESTERDAY,
  endAt: TOMORROW,
  dailyWindow: { start: 960, end: 1080 }, // 16:00–18:00
  days: [1, 2, 3, 4, 5], // Mon–Fri
  comboItems: [],
};

// A price_override offer with a daily window
const PRICE_OVERRIDE_WITH_WINDOW = {
  _id: 'offer-po-win-1',
  label: 'Evening Price Special',
  type: 'price_override',
  isActive: true,
  startAt: YESTERDAY,
  endAt: TOMORROW,
  priceOverrides: [{ itemId: 'item-1', newPrice: 150 }],
  dailyWindow: { start: 960, end: 1080 },
  days: [],
  comboItems: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  axios.get.mockImplementation((url) => {
    if (url.includes('/offers')) return Promise.resolve({ data: { offers: [PRICE_OVERRIDE_OFFER, WINDOWED_OFFER] } });
    if (url.includes('/banners')) return Promise.resolve({ data: { banners: [] } });
    if (url === '/restaurants/me') return Promise.resolve({ data: { _id: 'rest-1', plan: {} } });
    if (url.includes('/menu/items')) return Promise.resolve({ data: { items: MENU_ITEMS } });
    return Promise.resolve({ data: {} });
  });
  axios.post.mockResolvedValue({ data: {} });
  axios.patch.mockResolvedValue({ data: {} });
});

// ─── Part 1: Price-change type + builder ─────────────────────────────────────

describe('Price change (happy hour) offer type', () => {
  it('shows "Price change (happy hour)" in the type select', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    await waitFor(() => screen.getByLabelText('Type'));
    const typeSelect = screen.getByLabelText('Type');

    // The option should exist in the select
    const options = Array.from(typeSelect.options).map((o) => o.text);
    expect(options).toContain('Price change (happy hour)');
  });

  it('hides value/code/minOrder when type is price_override', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    await waitFor(() => screen.getByLabelText('Type'));
    const typeSelect = screen.getByLabelText('Type');
    fireEvent.change(typeSelect, { target: { value: 'price_override' } });

    // Value, Code inputs should not be shown
    await waitFor(() => {
      expect(screen.queryByLabelText(/Value \(%\)/i)).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/Value \(₹\)/i)).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/Code/i)).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/Min order/i)).not.toBeInTheDocument();
    });
  });

  it('shows the price-override builder (dish + new price rows) for price_override type', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    await waitFor(() => screen.getByLabelText('Type'));
    const typeSelect = screen.getByLabelText('Type');
    fireEvent.change(typeSelect, { target: { value: 'price_override' } });

    // Builder section should appear with an "Add dish" button/control
    await waitFor(() => {
      expect(screen.getByText(/Price overrides/i)).toBeInTheDocument();
      // There should be a way to add rows
      expect(screen.getAllByText(/Add dish/i).length).toBeGreaterThan(0);
    });
  });

  it('posts type:price_override + priceOverrides when submitting the builder', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    await waitFor(() => screen.getByLabelText('Type'));

    // Fill label
    const labelInput = screen.getByPlaceholderText(/e.g. 20% off above/i);
    fireEvent.change(labelInput, { target: { value: 'Happy Hour Prices' } });

    // Select price_override type
    const typeSelect = screen.getByLabelText('Type');
    fireEvent.change(typeSelect, { target: { value: 'price_override' } });

    // Fill start/end
    await waitFor(() => screen.getByLabelText('Start'));
    const startInput = screen.getByLabelText('Start');
    const endInput = screen.getByLabelText('End');
    fireEvent.change(startInput, { target: { value: '2026-01-01T00:00' } });
    fireEvent.change(endInput, { target: { value: '2026-12-31T23:59' } });

    // Add a dish row — select Cappuccino
    const addDishSelect = screen.getByLabelText(/Add dish to override/i);
    fireEvent.change(addDishSelect, { target: { value: 'item-1' } });

    // The row should appear; set new price
    await waitFor(() => {
      expect(screen.getByDisplayValue('Cappuccino')).toBeInTheDocument();
    });

    // Set new price for item-1 (find the new price input by label or placeholder)
    const newPriceInput = screen.getByLabelText(/new price for Cappuccino/i);
    fireEvent.change(newPriceInput, { target: { value: '150' } });

    // Submit
    const submitBtns = screen.getAllByRole('button', { name: /Add offer/i });
    fireEvent.click(submitBtns[submitBtns.length - 1]);

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/offers'),
        expect.objectContaining({
          type: 'price_override',
          priceOverrides: expect.arrayContaining([
            expect.objectContaining({ itemId: 'item-1', newPrice: 150 }),
          ]),
        }),
      );
    });

    // Should NOT include value, code, minOrderAmount
    const call = axios.post.mock.calls[0][1];
    expect(call.value).toBeUndefined();
    expect(call.code).toBeUndefined();
  });

  it('drops rows with no dish or zero price on submit', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    await waitFor(() => screen.getByLabelText('Type'));
    const typeSelect = screen.getByLabelText('Type');
    fireEvent.change(typeSelect, { target: { value: 'price_override' } });

    const labelInput = screen.getByPlaceholderText(/e.g. 20% off above/i);
    fireEvent.change(labelInput, { target: { value: 'Test' } });

    await waitFor(() => screen.getByLabelText('Start'));
    fireEvent.change(screen.getByLabelText('Start'), { target: { value: '2026-01-01T00:00' } });
    fireEvent.change(screen.getByLabelText('End'), { target: { value: '2026-12-31T23:59' } });

    // Add item-1 with price 0 (empty → should be dropped)
    const addDishSelect = screen.getByLabelText(/Add dish to override/i);
    fireEvent.change(addDishSelect, { target: { value: 'item-1' } });

    // Don't set a price (default is empty/0)
    // Add item-2 with a real price
    fireEvent.change(addDishSelect, { target: { value: 'item-2' } });
    const priceInput2 = screen.getByLabelText(/new price for Latte/i);
    fireEvent.change(priceInput2, { target: { value: '180' } });

    const submitBtns = screen.getAllByRole('button', { name: /Add offer/i });
    fireEvent.click(submitBtns[submitBtns.length - 1]);

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/offers'),
        expect.objectContaining({
          type: 'price_override',
          priceOverrides: [expect.objectContaining({ itemId: 'item-2', newPrice: 180 })],
        }),
      );
    });
    // item-1 with zero/empty price should be dropped
    const call = axios.post.mock.calls[0][1];
    expect(call.priceOverrides.some((r) => r.itemId === 'item-1')).toBe(false);
  });

  it('prefills price-override rows when editing a price_override offer', async () => {
    axios.get.mockImplementation((url) => {
      if (url.includes('/offers')) return Promise.resolve({ data: { offers: [PRICE_OVERRIDE_OFFER] } });
      if (url.includes('/banners')) return Promise.resolve({ data: { banners: [] } });
      if (url === '/restaurants/me') return Promise.resolve({ data: { _id: 'rest-1', plan: {} } });
      if (url.includes('/menu/items')) return Promise.resolve({ data: { items: MENU_ITEMS } });
      return Promise.resolve({ data: {} });
    });

    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getByText('Happy Hour Prices'));

    const editBtn = screen.getByRole('button', { name: /Edit offer Happy Hour Prices/i });
    fireEvent.click(editBtn);

    // Should prefill Cappuccino at 150 and Latte at 180
    await waitFor(() => {
      expect(screen.getByDisplayValue('Cappuccino')).toBeInTheDocument();
      expect(screen.getByDisplayValue('Latte')).toBeInTheDocument();
      expect(screen.getByDisplayValue('150')).toBeInTheDocument();
      expect(screen.getByDisplayValue('180')).toBeInTheDocument();
    });
  });
});

// ─── Part 2: Active hours (all types) ────────────────────────────────────────

describe('Active hours section (time + days)', () => {
  it('shows an "Active hours" optional section in the offer form for percentage type', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    await waitFor(() => {
      expect(screen.getByText(/Active hours/i)).toBeInTheDocument();
    });
  });

  it('shows Active hours for price_override type too', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    await waitFor(() => screen.getByLabelText('Type'));
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'price_override' } });

    await waitFor(() => {
      expect(screen.getByText(/Active hours/i)).toBeInTheDocument();
    });
  });

  it('posts dailyWindow and days when time + days are filled', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    await waitFor(() => screen.getByLabelText('Type'));

    // Fill label
    fireEvent.change(screen.getByPlaceholderText(/e.g. 20% off above/i), {
      target: { value: 'Happy Hour Deal' },
    });

    // Fill start/end
    await waitFor(() => screen.getByLabelText('Start'));
    fireEvent.change(screen.getByLabelText('Start'), { target: { value: '2026-01-01T00:00' } });
    fireEvent.change(screen.getByLabelText('End'), { target: { value: '2026-12-31T23:59' } });

    // Enable active hours
    const activeHoursToggle = screen.getByRole('checkbox', { name: /Set active hours/i });
    fireEvent.click(activeHoursToggle);

    // Set from/to time
    await waitFor(() => {
      expect(screen.getByLabelText('From')).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '16:00' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '18:00' } });

    // Toggle weekday buttons: Mon(1), Tue(2), Wed(3), Thu(4), Fri(5)
    // First deselect "Every day" (all) by clicking individual days
    // Day toggles: assume they render as buttons with text Mon/Tue/etc
    const monBtn = screen.getByRole('button', { name: /^Mon$/i });
    const tueBtn = screen.getByRole('button', { name: /^Tue$/i });
    const wedBtn = screen.getByRole('button', { name: /^Wed$/i });
    const thuBtn = screen.getByRole('button', { name: /^Thu$/i });
    const friBtn = screen.getByRole('button', { name: /^Fri$/i });

    // Clicking individual days when "every day" mode → switches to custom
    fireEvent.click(monBtn);
    fireEvent.click(tueBtn);
    fireEvent.click(wedBtn);
    fireEvent.click(thuBtn);
    fireEvent.click(friBtn);

    // Submit (percentage type, value=10 by default)
    const submitBtns = screen.getAllByRole('button', { name: /Add offer/i });
    fireEvent.click(submitBtns[submitBtns.length - 1]);

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/offers'),
        expect.objectContaining({
          dailyWindow: { start: 960, end: 1080 }, // 16:00=960min, 18:00=1080min
          days: expect.arrayContaining([1, 2, 3, 4, 5]),
        }),
      );
    });
    const call = axios.post.mock.calls[0][1];
    expect(call.days).toHaveLength(5);
  });

  it('omits dailyWindow and days when Active hours section is not enabled', async () => {
    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getAllByText('Add discount offer'));
    fireEvent.click(screen.getAllByText('Add discount offer')[0]);

    await waitFor(() => screen.getByLabelText('Type'));

    fireEvent.change(screen.getByPlaceholderText(/e.g. 20% off above/i), {
      target: { value: 'Simple Deal' },
    });
    await waitFor(() => screen.getByLabelText('Start'));
    fireEvent.change(screen.getByLabelText('Start'), { target: { value: '2026-01-01T00:00' } });
    fireEvent.change(screen.getByLabelText('End'), { target: { value: '2026-12-31T23:59' } });

    // Do NOT enable active hours toggle
    const submitBtns = screen.getAllByRole('button', { name: /Add offer/i });
    fireEvent.click(submitBtns[submitBtns.length - 1]);

    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const call = axios.post.mock.calls[0][1];
    expect(call.dailyWindow).toBeUndefined();
    expect(call.days).toBeUndefined();
  });

  it('prefills active hours from offer.dailyWindow and offer.days when editing', async () => {
    axios.get.mockImplementation((url) => {
      if (url.includes('/offers')) return Promise.resolve({ data: { offers: [WINDOWED_OFFER] } });
      if (url.includes('/banners')) return Promise.resolve({ data: { banners: [] } });
      if (url === '/restaurants/me') return Promise.resolve({ data: { _id: 'rest-1', plan: {} } });
      if (url.includes('/menu/items')) return Promise.resolve({ data: { items: MENU_ITEMS } });
      return Promise.resolve({ data: {} });
    });

    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getByText('Happy Hour Discount'));
    const editBtn = screen.getByRole('button', { name: /Edit offer Happy Hour Discount/i });
    fireEvent.click(editBtn);

    // The active hours section should be expanded/filled with 16:00–18:00
    await waitFor(() => {
      // Time inputs should be prefilled
      expect(screen.getByDisplayValue('16:00')).toBeInTheDocument();
      expect(screen.getByDisplayValue('18:00')).toBeInTheDocument();
    });

    // Mon–Fri day toggles should be active
    const monBtn = screen.getByRole('button', { name: /^Mon$/i });
    expect(monBtn.getAttribute('aria-pressed') === 'true' || monBtn.className.includes('bg-orange')).toBeTruthy();
  });
});

// ─── Part 3: Card rendering ──────────────────────────────────────────────────

describe('OffersPage card rendering', () => {
  it('renders price_override card showing override rows (Cappuccino ₹180 → ₹150)', async () => {
    axios.get.mockImplementation((url) => {
      if (url.includes('/offers')) return Promise.resolve({ data: { offers: [PRICE_OVERRIDE_OFFER] } });
      if (url.includes('/banners')) return Promise.resolve({ data: { banners: [] } });
      if (url === '/restaurants/me') return Promise.resolve({ data: { _id: 'rest-1', plan: {} } });
      if (url.includes('/menu/items')) return Promise.resolve({ data: { items: MENU_ITEMS } });
      return Promise.resolve({ data: {} });
    });

    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getByText('Happy Hour Prices'));

    // Should show override rows: Cappuccino ₹180 → ₹150
    expect(screen.getAllByText(/Cappuccino/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/₹180/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/₹150/i).length).toBeGreaterThan(0);
    // Arrow indicator
    expect(screen.getAllByText(/→/).length).toBeGreaterThan(0);
  });

  it('renders a windowed offer card showing daily window text "4:00 PM––6:00 PM"', async () => {
    axios.get.mockImplementation((url) => {
      if (url.includes('/offers')) return Promise.resolve({ data: { offers: [WINDOWED_OFFER] } });
      if (url.includes('/banners')) return Promise.resolve({ data: { banners: [] } });
      if (url === '/restaurants/me') return Promise.resolve({ data: { _id: 'rest-1', plan: {} } });
      if (url.includes('/menu/items')) return Promise.resolve({ data: { items: MENU_ITEMS } });
      return Promise.resolve({ data: {} });
    });

    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getByText('Happy Hour Discount'));

    // Should show window time string somewhere on the card
    // Look for "4 PM" or "4:00 PM" etc.
    const windowTexts = screen.queryAllByText(/4.*PM/i);
    expect(windowTexts.length).toBeGreaterThan(0);
  });

  it('renders "Daily" when no specific days are set on windowed offer', async () => {
    const dailyOffer = {
      ...WINDOWED_OFFER,
      days: [],
      _id: 'offer-daily',
      label: 'Daily Special',
    };
    axios.get.mockImplementation((url) => {
      if (url.includes('/offers')) return Promise.resolve({ data: { offers: [dailyOffer] } });
      if (url.includes('/banners')) return Promise.resolve({ data: { banners: [] } });
      if (url === '/restaurants/me') return Promise.resolve({ data: { _id: 'rest-1', plan: {} } });
      if (url.includes('/menu/items')) return Promise.resolve({ data: { items: MENU_ITEMS } });
      return Promise.resolve({ data: {} });
    });

    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getByText('Daily Special'));

    // Should include "Daily" somewhere in the card
    expect(screen.getAllByText(/Daily/i).length).toBeGreaterThan(0);
  });

  it('renders day abbreviations (Mon–Fri) when days are set', async () => {
    axios.get.mockImplementation((url) => {
      if (url.includes('/offers')) return Promise.resolve({ data: { offers: [WINDOWED_OFFER] } });
      if (url.includes('/banners')) return Promise.resolve({ data: { banners: [] } });
      if (url === '/restaurants/me') return Promise.resolve({ data: { _id: 'rest-1', plan: {} } });
      if (url.includes('/menu/items')) return Promise.resolve({ data: { items: MENU_ITEMS } });
      return Promise.resolve({ data: {} });
    });

    const { default: OffersPage } = await import('../OffersPage.jsx');
    render(<OffersPage />);

    await waitFor(() => screen.getByText('Happy Hour Discount'));

    // Mon-Fri window should render abbreviated days
    expect(screen.getByText(/Mon.*Fri|Mon-Fri|Mon–Fri/i)).toBeInTheDocument();
  });
});
