/**
 * TDD test: Packaging Rules editor screen — Task 9
 *
 * Mocks:
 *   - react-router-dom: useNavigate
 *   - api/inventory.js: listPackagingRules, createPackagingRule,
 *                        updatePackagingRule, deletePackagingRule
 *   - api/axiosInstance.js: GET /inventory/ingredients
 *   - context/RestaurantContext.jsx: useRestaurant returns minimal restaurant
 *
 * Assertions:
 *   1. Lists existing rules (name, scope label, ingredient summary)
 *   2. Add-rule with scope "By order type" + match delivery + item row
 *      POSTs { scope:'order_type', match:'delivery', items:[{ingredientId,quantity:2}] }
 *   3. Toggling active calls updatePackagingRule (PATCH)
 *   4. Delete calls deletePackagingRule
 *   5. Home tile "Packaging" navigates to /inventory/packaging
 *   6. No emoji characters in rendered output
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

/* ─── mocks ──────────────────────────────────────────────────────────────── */

const mockNavigate = vi.fn();

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

const mockListPackagingRules   = vi.fn();
const mockCreatePackagingRule  = vi.fn(() => Promise.resolve({ data: {} }));
const mockUpdatePackagingRule  = vi.fn(() => Promise.resolve({ data: {} }));
const mockDeletePackagingRule  = vi.fn(() => Promise.resolve({ data: {} }));
const mockGetDashboard         = vi.fn(() => Promise.resolve({ data: {} }));

vi.mock('../../../../api/inventory.js', () => ({
  listPackagingRules:  (...a) => mockListPackagingRules(...a),
  createPackagingRule: (...a) => mockCreatePackagingRule(...a),
  updatePackagingRule: (...a) => mockUpdatePackagingRule(...a),
  deletePackagingRule: (...a) => mockDeletePackagingRule(...a),
  getDashboard:        (...a) => mockGetDashboard(...a),
}));

// axiosInstance used to fetch ingredients
const mockAxiosGet = vi.fn();
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: (...a) => mockAxiosGet(...a) },
}));

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'rest-1', name: 'Test Cafe', flags: {} }),
}));

/* ─── test data ──────────────────────────────────────────────────────────── */

const MOCK_INGREDIENTS = [
  { _id: 'ing-1', name: 'Paper Bag', unit: 'pcs', isPackaging: true },
  { _id: 'ing-2', name: 'Straw', unit: 'pcs', isPackaging: true },
  { _id: 'ing-3', name: 'Tomato Puree', unit: 'kg', isPackaging: false },
];

const MOCK_RULES = [
  {
    _id: 'rule-1',
    name: 'Delivery bag',
    scope: 'order_type',
    match: 'delivery',
    items: [{ ingredientId: { _id: 'ing-1', name: 'Paper Bag', unit: 'pcs' }, quantity: 1 }],
    active: true,
  },
];

/* ─── setup ──────────────────────────────────────────────────────────────── */

beforeEach(() => {
  mockNavigate.mockClear();
  mockListPackagingRules.mockClear();
  mockCreatePackagingRule.mockClear();
  mockUpdatePackagingRule.mockClear();
  mockDeletePackagingRule.mockClear();

  mockListPackagingRules.mockResolvedValue({ data: MOCK_RULES });
  mockAxiosGet.mockImplementation((url) => {
    if (url.includes('/inventory/ingredients')) {
      return Promise.resolve({ data: MOCK_INGREDIENTS });
    }
    return Promise.reject(new Error(`Unexpected GET: ${url}`));
  });
});

/* ─── test subjects ──────────────────────────────────────────────────────── */

import PackagingRules from '../PackagingRules.jsx';
import InventoryHome from '../InventoryHome.jsx';

/* ─── tests — PackagingRules screen ─────────────────────────────────────── */

describe('PackagingRules — list', () => {
  it('renders the rule name', async () => {
    render(<PackagingRules />);
    await waitFor(() => {
      expect(screen.getByText('Delivery bag')).toBeDefined();
    });
  });

  it('shows the scope label for each rule', async () => {
    render(<PackagingRules />);
    await waitFor(() => {
      // "By order type" is the label for scope:'order_type'
      expect(screen.getByText(/by order type/i)).toBeDefined();
    });
  });

  it('shows "No packaging rules yet" when the list is empty', async () => {
    mockListPackagingRules.mockResolvedValueOnce({ data: [] });
    render(<PackagingRules />);
    await waitFor(() => {
      expect(screen.getByText(/no packaging rules yet/i)).toBeDefined();
    });
  });
});

describe('PackagingRules — add rule form (scope: order_type)', () => {
  it('POSTs correct body when adding a rule with scope=order_type', async () => {
    render(<PackagingRules />);
    await waitFor(() => screen.getByText('Delivery bag'));

    // Open add-rule form
    fireEvent.click(screen.getByRole('button', { name: /add rule/i }));

    await waitFor(() => {
      // name field
      expect(screen.getByLabelText(/rule name/i)).toBeDefined();
    });

    // Fill name
    fireEvent.change(screen.getByLabelText(/rule name/i), {
      target: { value: 'Counter box' },
    });

    // Set scope to order_type
    fireEvent.change(screen.getByLabelText(/scope/i), {
      target: { value: 'order_type' },
    });

    // match dropdown should appear; set to delivery
    await waitFor(() => {
      expect(screen.getByLabelText(/order type/i)).toBeDefined();
    });
    fireEvent.change(screen.getByLabelText(/order type/i), {
      target: { value: 'delivery' },
    });

    // Wait for ingredient row controls
    await waitFor(() => {
      expect(screen.getByLabelText(/ingredient/i)).toBeDefined();
    });

    // Pick ingredient and set quantity
    fireEvent.change(screen.getByLabelText(/ingredient/i), {
      target: { value: 'ing-1' },
    });
    fireEvent.change(screen.getByLabelText(/quantity/i), {
      target: { value: '2' },
    });

    // Submit
    fireEvent.click(screen.getByRole('button', { name: /save rule/i }));

    await waitFor(() => {
      expect(mockCreatePackagingRule).toHaveBeenCalledWith(
        'rest-1',
        expect.objectContaining({
          name: 'Counter box',
          scope: 'order_type',
          match: 'delivery',
          items: expect.arrayContaining([
            expect.objectContaining({ ingredientId: 'ing-1', quantity: 2 }),
          ]),
        })
      );
    });
  });
});

describe('PackagingRules — toggle active', () => {
  it('calls updatePackagingRule when toggling active state', async () => {
    render(<PackagingRules />);
    await waitFor(() => screen.getByText('Delivery bag'));

    // Find the active toggle for rule-1 (currently active=true, so the toggle should flip it)
    const toggle = screen.getByRole('checkbox', { name: /toggle active/i });
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mockUpdatePackagingRule).toHaveBeenCalledWith(
        'rest-1',
        'rule-1',
        expect.objectContaining({ active: false })
      );
    });
  });
});

describe('PackagingRules — delete', () => {
  it('calls deletePackagingRule when delete button is clicked', async () => {
    render(<PackagingRules />);
    await waitFor(() => screen.getByText('Delivery bag'));

    fireEvent.click(screen.getByRole('button', { name: /delete/i }));

    await waitFor(() => {
      expect(mockDeletePackagingRule).toHaveBeenCalledWith('rest-1', 'rule-1');
    });
  });
});

describe('PackagingRules — no emoji', () => {
  it('contains no emoji characters in rendered output', async () => {
    const { container } = render(<PackagingRules />);
    await waitFor(() => screen.getByText('Delivery bag'));
    const emojiRe = /[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]/u;
    expect(emojiRe.test(container.textContent)).toBe(false);
  });
});

/* ─── tests — InventoryHome tile ─────────────────────────────────────────── */

describe('InventoryHome — Packaging tile', () => {
  it('renders a "Packaging" tile', async () => {
    render(<InventoryHome />);
    await waitFor(() => {
      expect(screen.getByText('Packaging')).toBeDefined();
    });
  });

  it('clicking "Packaging" tile navigates to /inventory/packaging', async () => {
    render(<InventoryHome />);
    await waitFor(() => screen.getByText('Packaging'));
    fireEvent.click(
      screen.getByText('Packaging').closest('[role="button"], button, [data-tile]') ||
        screen.getByText('Packaging').parentElement
    );
    expect(mockNavigate).toHaveBeenCalledWith('/inventory/packaging');
  });
});
