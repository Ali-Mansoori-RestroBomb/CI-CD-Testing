/**
 * TDD test: Inventory Reports — Task 7
 *
 * Mocks:
 *   - api/axiosInstance.js: axios.get resolves with a stock-report payload
 *   - context/RestaurantContext.jsx: useRestaurant returns minimal restaurant
 *   - react-router-dom: useNavigate (no navigation required but component may use it)
 *
 * Assertions:
 *   - Period select renders with Daily/Monthly/Yearly options
 *   - Date input renders
 *   - Fetch is triggered on mount (axios.get called with correct path)
 *   - Changing period re-triggers fetch
 *   - Movement table renders with all expected column headers
 *   - Table shows ingredient rows
 *   - Totals row is present
 *   - Export CSV button is present
 *   - Clicking Export CSV triggers downloadCsv (no-throw)
 *   - Stock-value summary line is visible
 *   - No emoji characters in rendered output
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// --- mocks ---

const { mockGet } = vi.hoisted(() => ({
  mockGet: vi.fn(),
}));

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: mockGet,
    post: vi.fn(),
    patch: vi.fn(),
  },
}));

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'rest-abc',
    name: 'Test Kitchen',
    flags: {},
  }),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }) => <a href={to}>{children}</a>,
}));

// Suppress happy-dom URL.createObjectURL not available warnings
if (typeof URL.createObjectURL === 'undefined') {
  URL.createObjectURL = vi.fn(() => 'blob:mock');
  URL.revokeObjectURL = vi.fn();
}

// --- sample data ---

const MOCK_REPORT = {
  rows: [
    {
      ingredientId: 'ing-1',
      name: 'Tomato',
      unit: 'kg',
      opening: 10,
      purchased: 5,
      produced: 0,
      received: 5,
      consumed: 4,
      wasted: 1,
      adjusted: 0,
      closing: 10,
      currentStock: 10.5,
      variance: 0.5,
    },
    {
      ingredientId: 'ing-2',
      name: 'Onion',
      unit: 'kg',
      opening: 8,
      purchased: 3,
      produced: 0,
      received: 3,
      consumed: 2,
      wasted: 0,
      adjusted: 0,
      closing: 9,
      currentStock: 9,
      variance: 0,
    },
  ],
  totals: {
    received: 8,
    consumed: 6,
    wasted: 1,
    adjusted: 0,
  },
  timezone: 'Asia/Kolkata',
};

// --- import after mocks ---

import InventoryReports from '../InventoryReports.jsx';

// ---------------------------------------------------------------------------

beforeEach(() => {
  mockGet.mockClear();
  mockGet.mockResolvedValue({ data: MOCK_REPORT });
});

describe('InventoryReports', () => {
  it('renders the period select with Daily/Monthly/Yearly options', async () => {
    render(<InventoryReports />);
    await waitFor(() => expect(mockGet).toHaveBeenCalled());

    const select = screen.getByRole('combobox', { name: /period/i });
    expect(select).toBeDefined();

    const options = Array.from(select.querySelectorAll('option')).map((o) => o.textContent);
    expect(options).toContain('Daily');
    expect(options).toContain('Monthly');
    expect(options).toContain('Yearly');
  });

  it('renders the date input', async () => {
    const { container } = render(<InventoryReports />);
    await waitFor(() => expect(mockGet).toHaveBeenCalled());

    // Date inputs (type=date/month/number) don't have ARIA "textbox" role
    // — query by selector directly
    const dateInput = container.querySelector('input[type="date"], input[type="month"], input[type="number"]');
    expect(dateInput).not.toBeNull();
  });

  it('calls axios.get with the stock-report endpoint on mount', async () => {
    render(<InventoryReports />);
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));

    const [url] = mockGet.mock.calls[0];
    expect(url).toContain('stock-report');
  });

  it('table renders with Ingredient, Received, Consumed, Wasted, Closing column headers', async () => {
    const { container } = render(<InventoryReports />);
    await waitFor(() => screen.getByText('Tomato'));

    // Check th elements directly — "ingredient" text may also appear in rows
    const headers = Array.from(container.querySelectorAll('th')).map((h) => h.textContent.trim().toLowerCase());
    expect(headers.some((h) => h.includes('ingredient'))).toBe(true);
    expect(headers.some((h) => h.includes('received'))).toBe(true);
    expect(headers.some((h) => h.includes('consumed'))).toBe(true);
    expect(headers.some((h) => h.includes('wasted'))).toBe(true);
    expect(headers.some((h) => h.includes('closing'))).toBe(true);
  });

  it('table renders both ingredient rows', async () => {
    render(<InventoryReports />);
    await waitFor(() => {
      expect(screen.getByText('Tomato')).toBeDefined();
      expect(screen.getByText('Onion')).toBeDefined();
    });
  });

  it('renders a totals row', async () => {
    const { container } = render(<InventoryReports />);
    await waitFor(() => screen.getByText('Tomato'));

    // tfoot should exist with a "Total" label cell
    const tfoot = container.querySelector('tfoot');
    expect(tfoot).not.toBeNull();
    expect(tfoot.textContent).toMatch(/total/i);
  });

  it('Export CSV button is present and enabled when rows exist', async () => {
    render(<InventoryReports />);
    await waitFor(() => screen.getByText('Tomato'));

    const csvBtn = screen.getByRole('button', { name: /export csv/i });
    expect(csvBtn).toBeDefined();
    expect(csvBtn.disabled).toBe(false);
  });

  it('clicking Export CSV does not throw', async () => {
    render(<InventoryReports />);
    await waitFor(() => screen.getByText('Tomato'));

    const csvBtn = screen.getByRole('button', { name: /export csv/i });
    expect(() => fireEvent.click(csvBtn)).not.toThrow();
  });

  it('CSV export neutralizes formula-injection in an item name (CWE-1236)', async () => {
    mockGet.mockResolvedValue({
      data: { ...MOCK_REPORT, rows: [{ name: '=cmd|"/c calc"!A1', unit: 'kg', opening: 1, purchased: 0, produced: 0, received: 0, consumed: 0, wasted: 0, adjusted: 0, closing: 1, liveStock: 1, variance: 0 }] },
    });
    const origBlob = global.Blob;
    let csvBody = '';
    global.Blob = vi.fn((parts) => { csvBody = (parts || []).join(''); return new origBlob(parts); });
    try {
      render(<InventoryReports />);
      await waitFor(() => screen.getByText(/=cmd/));
      fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
      // The malicious name must be neutralized with a leading quote so a
      // spreadsheet does not execute it as a formula.
      expect(csvBody).toMatch(/'=cmd/);
      expect(csvBody).not.toMatch(/(^|,|")=cmd/);
    } finally {
      global.Blob = origBlob;
    }
  });

  it('shows a stock-value summary line when data is present', async () => {
    render(<InventoryReports />);
    await waitFor(() => screen.getByText('Tomato'));

    // Summary could be "2 ingredients", "period", or "received=..." — look for the ingredient count
    const summary = screen.getByText(/2\s*ingredient/i);
    expect(summary).toBeDefined();
  });

  it('changing period re-triggers the fetch', async () => {
    render(<InventoryReports />);
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));

    const select = screen.getByRole('combobox', { name: /period/i });
    fireEvent.change(select, { target: { value: 'monthly' } });

    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
  });

  it('contains no emoji characters in rendered output', async () => {
    const { container } = render(<InventoryReports />);
    await waitFor(() => screen.getByText('Tomato'));

    const emojiRe = /[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]/u;
    expect(emojiRe.test(container.textContent)).toBe(false);
  });
});
