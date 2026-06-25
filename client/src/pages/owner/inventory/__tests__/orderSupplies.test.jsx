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
  { _id: 'ing-1', name: 'Flour', unit: 'kg', supplierId: 'sup-1' },
  { _id: 'ing-2', name: 'Sugar', unit: 'kg', supplierId: null },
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

/* ─── WhatsApp helpers unit tests ────────────────────────────────────────── */

import { normalizeWaPhone, buildPoWhatsAppText } from '../OrderSupplies.jsx';

describe('normalizeWaPhone', () => {
  it('strips country prefix and spaces from +91 number', () => {
    expect(normalizeWaPhone('+91 98765 43210')).toBe('919876543210');
  });

  it('prepends 91 to bare 10-digit Indian number', () => {
    expect(normalizeWaPhone('9876543210')).toBe('919876543210');
  });

  it('drops leading 0 and prepends 91 for 0-prefixed 10-digit number', () => {
    expect(normalizeWaPhone('098765 43210')).toBe('919876543210');
  });

  it('keeps number as-is when already 11+ digits', () => {
    expect(normalizeWaPhone('919876543210')).toBe('919876543210');
  });

  it('returns null for empty string', () => {
    expect(normalizeWaPhone('')).toBeNull();
  });

  it('returns null for null/undefined', () => {
    expect(normalizeWaPhone(null)).toBeNull();
    expect(normalizeWaPhone(undefined)).toBeNull();
  });

  it('returns null for fewer than 10 usable digits', () => {
    expect(normalizeWaPhone('12345')).toBeNull();
  });
});

describe('OrderSupplies — WhatsApp link in PO list', () => {
  it('renders a wa.me anchor for a PO whose supplier has a phone', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    // PO-0001 maps to sup-1 (ABC Supplies, phone: 9999999999)
    // normalizeWaPhone('9999999999') → '919999999999'
    const links = document.querySelectorAll('a[href^="https://wa.me/"]');
    expect(links.length).toBeGreaterThan(0);

    const firstLink = links[0];
    expect(firstLink.href).toContain('https://wa.me/919999999999');
    // The encoded text must contain the item name and quantity
    const decoded = decodeURIComponent(firstLink.href);
    expect(decoded).toContain('Flour');
    expect(decoded).toContain('10');
  });

  it('shows the disabled hint span (no wa.me anchor) when supplier has no phone', async () => {
    // Override MOCK_SUPPLIERS to have sup-1 with no phone
    mockAxiosGet.mockImplementation((url) => {
      if (url.includes('purchase-orders'))
        return Promise.resolve({
          data: {
            orders: [
              {
                _id: 'po-nophone',
                poNumber: 'PO-NOPHONE',
                status: 'draft',
                supplierId: { _id: 'sup-nophone', name: 'No Phone Vendor' },
                items: [{ ingredientId: { _id: 'ing-1', name: 'Flour' }, orderedQty: 3, unitCost: 10 }],
                totalAmount: 30,
              },
            ],
          },
        });
      if (url.includes('ingredients')) return Promise.resolve({ data: MOCK_INGREDIENTS });
      if (url.includes('suppliers'))
        return Promise.resolve({
          data: [{ _id: 'sup-nophone', name: 'No Phone Vendor', contactName: '', phone: '', leadTimeDays: 1 }],
        });
      return Promise.resolve({ data: [] });
    });

    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-NOPHONE')).toBeDefined());

    // No wa.me anchor should be rendered
    const links = document.querySelectorAll('a[href^="https://wa.me/"]');
    expect(links.length).toBe(0);

    // The disabled hint span should be present with the correct title
    const hint = document.querySelector('[title*="Add a phone number for No Phone Vendor"]');
    expect(hint).not.toBeNull();
  });
});

/* ─── Feature A — Ingredient checklist in supplier form ──────────────────── */

describe('OrderSupplies — Feature A: ingredient checklist in supplier form', () => {
  it('renders the ingredient checklist in the Add Supplier drawer', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    // Switch to Suppliers tab
    fireEvent.click(screen.getByRole('button', { name: /^suppliers$/i }));
    await waitFor(() => expect(screen.getByText('ABC Supplies')).toBeDefined());

    // Open Add Supplier form
    fireEvent.click(screen.getByRole('button', { name: /add supplier/i }));

    // Both ingredient names should appear as checkboxes inside the drawer
    await waitFor(() => {
      expect(screen.getByLabelText(/Assign Flour to this supplier/i)).toBeDefined();
    });
    expect(screen.getByLabelText(/Assign Sugar to this supplier/i)).toBeDefined();
  });

  it('pre-checks ingredients whose supplierId matches the supplier being edited', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    // Switch to Suppliers tab
    fireEvent.click(screen.getByRole('button', { name: /^suppliers$/i }));
    await waitFor(() => expect(screen.getByText('ABC Supplies')).toBeDefined());

    // Edit ABC Supplies (sup-1) — Flour (ing-1) has supplierId: 'sup-1' in mock data
    const editBtns = screen.getAllByRole('button', { name: /edit/i });
    fireEvent.click(editBtns[0]); // first supplier row = ABC Supplies

    await waitFor(() => {
      const flourCheckbox = screen.getByLabelText(/Assign Flour to this supplier/i);
      expect(flourCheckbox.checked).toBe(true);
    });

    const sugarCheckbox = screen.getByLabelText(/Assign Sugar to this supplier/i);
    expect(sugarCheckbox.checked).toBe(false);
  });

  it('PATCHes newly-checked ingredient with supplierId on save', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: /^suppliers$/i }));
    await waitFor(() => expect(screen.getByText('ABC Supplies')).toBeDefined());

    // Edit ABC Supplies — Flour already checked; check Sugar too
    const editBtns = screen.getAllByRole('button', { name: /edit/i });
    fireEvent.click(editBtns[0]);

    await waitFor(() => {
      expect(screen.getByLabelText(/Assign Flour to this supplier/i)).toBeDefined();
    });

    const sugarCheckbox = screen.getByLabelText(/Assign Sugar to this supplier/i);
    fireEvent.click(sugarCheckbox); // now checked

    // Submit
    fireEvent.click(screen.getByRole('button', { name: /^update$/i }));

    await waitFor(() => {
      // Should PATCH ing-2 with the supplier id
      expect(mockAxiosPatch).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/ingredients/ing-2'),
        { supplierId: 'sup-1' }
      );
    });
  });

  it('PATCHes unchecked ingredient with supplierId: null on save', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: /^suppliers$/i }));
    await waitFor(() => expect(screen.getByText('ABC Supplies')).toBeDefined());

    // Edit ABC Supplies — Flour is checked; uncheck it
    const editBtns = screen.getAllByRole('button', { name: /edit/i });
    fireEvent.click(editBtns[0]);

    await waitFor(() => {
      expect(screen.getByLabelText(/Assign Flour to this supplier/i)).toBeDefined();
    });

    const flourCheckbox = screen.getByLabelText(/Assign Flour to this supplier/i);
    fireEvent.click(flourCheckbox); // now unchecked

    // Submit
    fireEvent.click(screen.getByRole('button', { name: /^update$/i }));

    await waitFor(() => {
      expect(mockAxiosPatch).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/ingredients/ing-1'),
        { supplierId: null }
      );
    });
  });
});

/* ─── Feature B — "Add this supplier's items" autofill button ─────────────── */

describe('OrderSupplies — Feature B: autofill PO items from supplier', () => {
  it('appends supplier ingredient rows when "Add this supplier\'s items" is clicked', async () => {
    // Override ingredients so ing-1 is mapped to sup-1
    mockAxiosGet.mockImplementation((url) => {
      if (url.includes('purchase-orders')) return Promise.resolve({ data: { orders: MOCK_POS } });
      if (url.includes('ingredients'))
        return Promise.resolve({
          data: [
            { _id: 'ing-1', name: 'Flour', unit: 'kg', supplierId: 'sup-1' },
            { _id: 'ing-2', name: 'Sugar', unit: 'kg', supplierId: null },
          ],
        });
      if (url.includes('suppliers')) return Promise.resolve({ data: MOCK_SUPPLIERS });
      return Promise.resolve({ data: [] });
    });

    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    // Open create PO form
    fireEvent.click(screen.getByRole('button', { name: /new purchase order/i }));

    // Select supplier sup-1 (ABC Supplies)
    const supplierSelect = screen.getAllByRole('combobox')[0];
    fireEvent.change(supplierSelect, { target: { value: 'sup-1' } });

    // "Add this supplier's items" button should appear and be enabled
    const autofillBtn = await waitFor(() =>
      screen.getByRole('button', { name: /add this supplier.s items/i })
    );
    expect(autofillBtn.disabled).toBe(false);

    fireEvent.click(autofillBtn);

    // Flour row should appear in the items list
    await waitFor(() => {
      const selects = screen.getAllByRole('combobox');
      // We expect an ingredient select with ing-1 pre-selected
      const hasFlour = selects.some((s) => s.value === 'ing-1');
      expect(hasFlour).toBe(true);
    });
  });

  it('disables the autofill button when the supplier has no mapped ingredients', async () => {
    // Override ingredients so none are mapped to sup-1
    mockAxiosGet.mockImplementation((url) => {
      if (url.includes('purchase-orders')) return Promise.resolve({ data: { orders: MOCK_POS } });
      if (url.includes('ingredients'))
        return Promise.resolve({
          data: [
            { _id: 'ing-1', name: 'Flour', unit: 'kg', supplierId: null },
            { _id: 'ing-2', name: 'Sugar', unit: 'kg', supplierId: null },
          ],
        });
      if (url.includes('suppliers')) return Promise.resolve({ data: MOCK_SUPPLIERS });
      return Promise.resolve({ data: [] });
    });

    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: /new purchase order/i }));

    // Select supplier sup-1
    const supplierSelect = screen.getAllByRole('combobox')[0];
    fireEvent.change(supplierSelect, { target: { value: 'sup-1' } });

    const autofillBtn = await waitFor(() =>
      screen.getByRole('button', { name: /add this supplier.s items/i })
    );
    expect(autofillBtn.disabled).toBe(true);

    // Hint text should appear
    expect(screen.getByText(/No ingredients assigned to this supplier yet/i)).toBeDefined();
  });
});

/* ─── Feature C — post-create WhatsApp CTA banner ────────────────────────── */

describe('OrderSupplies — Feature C: post-create WhatsApp CTA banner', () => {
  it('shows a wa.me CTA after creating a PO whose supplier has a phone', async () => {
    // Mock the POST to return a created PO with supplier info
    mockAxiosPost.mockImplementation((url) => {
      if (url.includes('purchase-orders')) {
        return Promise.resolve({
          data: {
            order: {
              _id: 'po-new',
              poNumber: 'PO-0099',
              supplierId: { _id: 'sup-1', name: 'ABC Supplies' },
              items: [{ ingredientId: 'ing-1', ingredientName: 'Flour', orderedQty: 5, unitCost: 0 }],
              totalAmount: 0,
              status: 'draft',
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    // Open form and create a PO
    fireEvent.click(screen.getByRole('button', { name: /new purchase order/i }));

    // Select supplier
    const supplierSelect = screen.getAllByRole('combobox')[0];
    fireEvent.change(supplierSelect, { target: { value: 'sup-1' } });

    // Add one item
    fireEvent.click(screen.getByRole('button', { name: /add item/i }));
    const ingredientSelects = screen.getAllByRole('combobox');
    fireEvent.change(ingredientSelects[ingredientSelects.length - 1], { target: { value: 'ing-1' } });

    // Submit
    fireEvent.click(screen.getByRole('button', { name: /create po/i }));

    // The banner with a wa.me link should appear
    await waitFor(() => {
      const links = document.querySelectorAll('a[href^="https://wa.me/919999999999"]');
      expect(links.length).toBeGreaterThan(0);
    });

    // Banner should contain "PO-0099 created"
    expect(screen.getByText(/PO-0099 created/i)).toBeDefined();
  });

  it('shows an "add phone number" hint in the banner when supplier has no phone', async () => {
    // Mock the POST to return a created PO with a supplier that has no phone
    mockAxiosGet.mockImplementation((url) => {
      if (url.includes('purchase-orders')) return Promise.resolve({ data: { orders: MOCK_POS } });
      if (url.includes('ingredients')) return Promise.resolve({ data: MOCK_INGREDIENTS });
      if (url.includes('suppliers'))
        return Promise.resolve({
          data: [{ _id: 'sup-nophone', name: 'No Phone Vendor', phone: '', leadTimeDays: 1 }],
        });
      return Promise.resolve({ data: [] });
    });
    mockAxiosPost.mockImplementation((url) => {
      if (url.includes('purchase-orders')) {
        return Promise.resolve({
          data: {
            order: {
              _id: 'po-np',
              poNumber: 'PO-0042',
              supplierId: { _id: 'sup-nophone', name: 'No Phone Vendor' },
              items: [],
              totalAmount: 0,
              status: 'draft',
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: /new purchase order/i }));

    const supplierSelect = screen.getAllByRole('combobox')[0];
    fireEvent.change(supplierSelect, { target: { value: 'sup-nophone' } });

    fireEvent.click(screen.getByRole('button', { name: /create po/i }));

    await waitFor(() => {
      expect(screen.getByText(/Add a phone number for No Phone Vendor/i)).toBeDefined();
    });

    // No wa.me link in the banner
    const links = document.querySelectorAll('a[href^="https://wa.me/"]');
    expect(links.length).toBe(0);
  });
});
