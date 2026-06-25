/**
 * TDD test: Order Supplies (POs + Suppliers) — Task 5
 *
 * Mocks:
 *   - react-router-dom: useNavigate, useLocation
 *   - api/axiosInstance.js: axios.get, axios.post, axios.patch, axios.delete
 *   - context/RestaurantContext.jsx: useRestaurant minimal
 *
 * Assertions:
 *   1. PO list renders with status badges (draft, sent, received)
 *   2. Create-PO form: "Add Item" adds a row, submit posts to /inventory/purchase-orders
 *   3. Receive flow: clicking Receive on a sent PO, confirming posts received qty
 *   4. Suppliers CRUD: list shows suppliers; Add Supplier posts to /inventory/suppliers
 *   5. prefillItems from route state appear as pre-populated PO item rows
 *   6. No emoji in rendered output
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

/* ─── mocks ──────────────────────────────────────────────────────────────── */

const mockNavigate = vi.fn();
let mockLocationState = {};

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => ({ state: mockLocationState }),
}));

const mockAxiosGet = vi.fn();
const mockAxiosPost = vi.fn();
const mockAxiosPatch = vi.fn();
const mockAxiosDelete = vi.fn();

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...args) => mockAxiosGet(...args),
    post: (...args) => mockAxiosPost(...args),
    patch: (...args) => mockAxiosPatch(...args),
    delete: (...args) => mockAxiosDelete(...args),
  },
}));

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'rest-1',
    name: 'Test Cafe',
    flags: {},
    plan: { tier: 'growth', isActive: true },
  }),
}));

/* ─── test data ──────────────────────────────────────────────────────────── */

const MOCK_POS = [
  {
    _id: 'po-1',
    poNumber: 'PO-0001',
    status: 'draft',
    supplierId: { _id: 'sup-1', name: 'ABC Supplies' },
    items: [{ ingredientId: { _id: 'ing-1', name: 'Flour' }, orderedQty: 10, unitCost: 20 }],
    totalAmount: 200,
  },
  {
    _id: 'po-2',
    poNumber: 'PO-0002',
    status: 'sent',
    supplierId: { _id: 'sup-2', name: 'XYZ Foods' },
    items: [{ ingredientId: { _id: 'ing-2', name: 'Sugar' }, orderedQty: 5, unitCost: 30 }],
    totalAmount: 150,
  },
  {
    _id: 'po-3',
    poNumber: 'PO-0003',
    status: 'received',
    supplierId: null,
    items: [],
    totalAmount: 0,
  },
];

const MOCK_INGREDIENTS = [
  { _id: 'ing-1', name: 'Flour', unit: 'kg' },
  { _id: 'ing-2', name: 'Sugar', unit: 'kg' },
];

const MOCK_SUPPLIERS = [
  { _id: 'sup-1', name: 'ABC Supplies', contactName: 'John', phone: '9999999999', leadTimeDays: 2 },
  { _id: 'sup-2', name: 'XYZ Foods', contactName: 'Jane', phone: '8888888888', leadTimeDays: 3 },
];

function setupMocks() {
  mockAxiosGet.mockImplementation((url) => {
    if (url.includes('purchase-orders')) return Promise.resolve({ data: { orders: MOCK_POS } });
    if (url.includes('ingredients')) return Promise.resolve({ data: MOCK_INGREDIENTS });
    if (url.includes('suppliers')) return Promise.resolve({ data: MOCK_SUPPLIERS });
    return Promise.resolve({ data: [] });
  });
  mockAxiosPost.mockResolvedValue({ data: {} });
  mockAxiosPatch.mockResolvedValue({ data: {} });
  mockAxiosDelete.mockResolvedValue({ data: {} });
}

/* ─── import under test (after mocks) ───────────────────────────────────── */

import OrderSupplies from '../OrderSupplies.jsx';

/* ─── setup ──────────────────────────────────────────────────────────────── */

beforeEach(() => {
  vi.clearAllMocks();
  mockLocationState = {};
  setupMocks();
});

/* ─── tests ─────────────────────────────────────────────────────────────── */

describe('OrderSupplies — Purchase Orders section', () => {
  it('renders PO list with PO numbers and status badges', async () => {
    render(<OrderSupplies />);
    await waitFor(() => {
      expect(screen.getByText('PO-0001')).toBeDefined();
    });
    expect(screen.getByText('PO-0002')).toBeDefined();
    expect(screen.getByText('PO-0003')).toBeDefined();
    expect(screen.getByText('draft')).toBeDefined();
    expect(screen.getByText('sent')).toBeDefined();
    expect(screen.getByText('received')).toBeDefined();
  });

  it('shows supplier name in PO list', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('ABC Supplies')).toBeDefined());
    expect(screen.getByText('XYZ Foods')).toBeDefined();
  });

  it('Add Item button adds a new item row to the create-PO form', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    // Open the create form
    const newPOBtn = screen.getByRole('button', { name: /new purchase order/i });
    fireEvent.click(newPOBtn);

    // Click Add Item
    const addItemBtn = screen.getByRole('button', { name: /add item/i });
    fireEvent.click(addItemBtn);

    // At least one ingredient select should be present
    const ingredientSelects = screen.getAllByRole('combobox');
    // Should have at least 2 selects: supplier + ingredient row
    expect(ingredientSelects.length).toBeGreaterThanOrEqual(2);
  });

  it('creates PO by posting to /inventory/purchase-orders', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: /new purchase order/i }));

    // Add an item row
    fireEvent.click(screen.getByRole('button', { name: /add item/i }));

    // Select ingredient in the item row
    const ingredientSelects = screen.getAllByRole('combobox');
    const ingredientSelect = ingredientSelects[ingredientSelects.length - 1];
    fireEvent.change(ingredientSelect, { target: { value: 'ing-1' } });

    // Set qty
    const qtyInputs = screen.getAllByPlaceholderText(/qty/i);
    fireEvent.change(qtyInputs[0], { target: { value: '5' } });

    // Submit
    fireEvent.click(screen.getByRole('button', { name: /create po/i }));

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/purchase-orders'),
        expect.objectContaining({
          items: expect.arrayContaining([
            expect.objectContaining({ ingredientId: 'ing-1', orderedQty: 5 }),
          ]),
        })
      );
    });
  });

  it('Receive action posts received quantities to /purchase-orders/:id/receive', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0002')).toBeDefined());

    // PO-0002 is "sent" so should have a Receive button
    const receiveBtn = screen.getByRole('button', { name: /receive/i });
    fireEvent.click(receiveBtn);

    // Confirm receive modal appears
    const confirmBtn = await waitFor(() => screen.getByRole('button', { name: /confirm received/i }));
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalledWith(
        expect.stringContaining('/purchase-orders/po-2/receive'),
        expect.objectContaining({
          items: expect.any(Array),
        })
      );
    });
  });
});

describe('OrderSupplies — Suppliers section', () => {
  it('renders supplier list with names', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    // Switch to Suppliers tab
    const suppliersTab = screen.getByRole('button', { name: /^suppliers$/i });
    fireEvent.click(suppliersTab);

    await waitFor(() => expect(screen.getByText('ABC Supplies')).toBeDefined());
    expect(screen.getByText('XYZ Foods')).toBeDefined();
  });

  it('Add Supplier form posts to /inventory/suppliers', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    // Switch to Suppliers tab first
    const suppliersTab = screen.getByRole('button', { name: /^suppliers$/i });
    fireEvent.click(suppliersTab);

    await waitFor(() => expect(screen.getByText('ABC Supplies')).toBeDefined());

    // Open add supplier form
    const addBtn = screen.getByRole('button', { name: /add supplier/i });
    fireEvent.click(addBtn);

    // Fill in supplier name (required)
    const nameInput = screen.getByLabelText(/supplier name/i);
    fireEvent.change(nameInput, { target: { value: 'New Vendor' } });

    // Submit
    const submitBtn = screen.getByRole('button', { name: /^add$/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/suppliers'),
        expect.objectContaining({ name: 'New Vendor' })
      );
    });
  });
});

describe('OrderSupplies — prefillItems from route state', () => {
  it('pre-populates PO create form with prefillItems from location state', async () => {
    mockLocationState = {
      prefillItems: [
        { ingredientId: 'ing-1', name: 'Flour', qty: 10 },
        { ingredientId: 'ing-2', name: 'Sugar', qty: 5 },
      ],
    };

    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    // With prefillItems, the create form should auto-open or show a banner
    // and item rows should be pre-populated with the ingredient names
    const body = document.body.textContent;
    expect(body).toContain('Flour');
    expect(body).toContain('Sugar');
  });
});

describe('OrderSupplies — no emoji', () => {
  it('contains no emoji characters in rendered output', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());
    const emojiRe = /[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]/u;
    expect(emojiRe.test(document.body.textContent)).toBe(false);
  });
});
