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
  { _id: 'ing-1', name: 'Flour', unit: 'kg', supplierId: 'sup-1', costPerUnit: 120 },
  { _id: 'ing-2', name: 'Sugar', unit: 'kg', supplierId: null, costPerUnit: 0 },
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

// BUG-017 (bug tracker): "Creating multiple Orders simultaneously from Restock" —
// "Click on Start Order, Will Automatically select the items and supplier and
// Create All Order. Actual: These functionality is not working and UI is
// flickered." Root cause: onGroupDone (fired after EACH group's PO posts, not
// just the last) called the section's fetchAll(), which sets loading:true and
// unmounts BatchDraftPanel entirely (its parent early-returns a skeleton while
// loading) — the panel's per-group progress lives in useState(() => ...), so
// remounting resets every group back to "not done", and the still-running
// createAll loop (in the now-orphaned old component instance) keeps going
// invisibly while the visible, freshly-mounted panel looks like nothing
// happened. On a >1-supplier batch, this can plausibly read as "did nothing"
// or duplicate a PO if the confused owner clicks Create all again.
describe('OrderSupplies — batch panel: Create all across multiple suppliers', () => {
  it('creates a PO for every group, not just the first', async () => {
    mockLocationState = {
      prefillItems: [
        { ingredientId: 'ing-1', name: 'Flour', qty: 10 }, // groups under ABC Supplies
        { ingredientId: 'ing-2', name: 'Sugar', qty: 5 },  // no supplierId — its own group
      ],
    };

    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('Create all')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Create all'));

    await waitFor(() => {
      const poPosts = mockAxiosPost.mock.calls.filter(([url]) => url.includes('purchase-orders'));
      expect(poPosts).toHaveLength(2);
    });
  });

  it('does not re-fetch (and so does not flicker/unmount the panel) between groups mid-batch', async () => {
    mockLocationState = {
      prefillItems: [
        { ingredientId: 'ing-1', name: 'Flour', qty: 10 },
        { ingredientId: 'ing-2', name: 'Sugar', qty: 5 },
      ],
    };

    // Control the first PO's POST so we can inspect state strictly BETWEEN
    // group 0 finishing and group 1 starting — the exact window in which the
    // old code's onGroupDone => fetchAll() unmounted and reset the panel.
    let resolveFirstPost;
    const firstPostGate = new Promise((r) => { resolveFirstPost = r; });
    let postCount = 0;
    mockAxiosPost.mockImplementation((url) => {
      if (url.includes('purchase-orders')) {
        postCount += 1;
        if (postCount === 1) return firstPostGate.then(() => ({ data: { order: { _id: 'po-new-1', poNumber: 'PO-0004' } } }));
        return Promise.resolve({ data: { order: { _id: 'po-new-2', poNumber: 'PO-0005' } } });
      }
      return Promise.resolve({ data: {} });
    });

    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('Create all')).toBeInTheDocument());

    const getCallsBefore = mockAxiosGet.mock.calls.length;
    fireEvent.click(screen.getByText('Create all'));

    resolveFirstPost();
    // Let the first group's promise chain (setGroupStates + onGroupDone) settle.
    await waitFor(() => expect(postCount).toBeGreaterThanOrEqual(1));
    await new Promise((r) => setTimeout(r, 0));

    // The bug: onGroupDone called fetchAll() (3 more GETs) after EVERY group,
    // not just the last — which is what unmounted/reset the panel mid-batch.
    // In this test both groups finish inside the same wait window, so ONE
    // legitimate refresh (onAllDone, once, at the true end) is expected and
    // fine; the bug multiplied that by the group count instead.
    expect(mockAxiosGet.mock.calls.length).toBe(getCallsBefore + 3);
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

  it('9 Teas #22: autofilled rows left blank are NOT sent — the PO holds only what was ordered', async () => {
    mockAxiosGet.mockImplementation((url) => {
      if (url.includes('purchase-orders')) return Promise.resolve({ data: { orders: MOCK_POS } });
      if (url.includes('ingredients'))
        return Promise.resolve({
          data: [
            { _id: 'ing-1', name: 'Flour', unit: 'kg', supplierId: 'sup-1' },
            { _id: 'ing-2', name: 'Sugar', unit: 'kg', supplierId: 'sup-1' },
            { _id: 'ing-3', name: 'Salt', unit: 'kg', supplierId: 'sup-1' },
          ],
        });
      if (url.includes('suppliers')) return Promise.resolve({ data: MOCK_SUPPLIERS });
      return Promise.resolve({ data: [] });
    });
    mockAxiosPost.mockResolvedValue({ data: {} });

    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: /new purchase order/i }));
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'sup-1' } });
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /add this supplier.s items/i })));

    const qtyInputs = await waitFor(() => {
      const els = screen.getAllByLabelText(/ordered quantity/i);
      expect(els.length).toBe(3);
      return els;
    });
    // Owner orders only Sugar.
    fireEvent.change(qtyInputs[1], { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /^create po$/i }));

    await waitFor(() => {
      const poPosts = mockAxiosPost.mock.calls.filter(([url]) => url.includes('purchase-orders'));
      expect(poPosts.length).toBe(1);
      expect(poPosts[0][1].items).toEqual([
        expect.objectContaining({ ingredientId: 'ing-2', orderedQty: 5 }),
      ]);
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

/* ─── Task 8 — Receive in purchase units ─────────────────────────────────── */

describe('ReceiveModal — purchase-unit toggle', () => {
  /**
   * PO with one item whose ingredient has purchase.stockPerUnit: 9.6
   * (i.e. 1 box = 9.6 kg).  The modal should:
   *   - show a purchase-unit toggle ("boxes" / "kg")
   *   - default to the purchase unit
   *   - show a live preview "= 19.2 kg" when qty is 2
   *   - POST { ingredientId, receivedQty: 2, receivedUnit: 'purchase' }
   */
  function setupPackSizeMocks() {
    const poWithPack = [
      {
        _id: 'po-pack',
        poNumber: 'PO-PACK',
        status: 'sent',
        supplierId: null,
        items: [
          {
            ingredientId: { _id: 'ing-box', name: 'Milk Powder' },
            orderedQty: 3,
            unitCost: 500,
          },
        ],
        totalAmount: 1500,
      },
    ];
    const ingredientWithPack = [
      {
        _id: 'ing-box',
        name: 'Milk Powder',
        unit: 'kg',
        supplierId: null,
        costPerUnit: 0,
        purchase: { unit: 'boxes', stockPerUnit: 9.6, packLabel: '9.6 kg/box' },
      },
    ];

    mockAxiosGet.mockImplementation((url) => {
      if (url.includes('purchase-orders'))
        return Promise.resolve({ data: { orders: poWithPack } });
      if (url.includes('ingredients'))
        return Promise.resolve({ data: ingredientWithPack });
      if (url.includes('suppliers')) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    mockAxiosPost.mockResolvedValue({ data: {} });
  }

  it('shows a purchase-unit toggle for an item that has purchase.stockPerUnit', async () => {
    setupPackSizeMocks();
    render(<OrderSupplies />);

    await waitFor(() => expect(screen.getByText('PO-PACK')).toBeDefined());

    // Click Receive on the sent PO
    const receiveBtn = screen.getByRole('button', { name: /receive/i });
    fireEvent.click(receiveBtn);

    // The modal should show the unit toggle (purchase unit label "boxes")
    await waitFor(() => {
      const body = document.body.textContent;
      expect(body).toContain('boxes');
    });
  });

  it('9 Teas #12: dialog is height-capped, item list scrolls, Confirm stays outside the scroll region', async () => {
    setupPackSizeMocks();
    render(<OrderSupplies />);

    await waitFor(() => expect(screen.getByText('PO-PACK')).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: /receive/i }));

    const dialog = await waitFor(() => screen.getByRole('dialog', { name: /receive items/i }));
    expect(dialog.className).toMatch(/max-h-/);
    expect(dialog.className).toMatch(/flex-col/);

    const row = screen.getByLabelText(/Received qty for Milk Powder/i);
    const scroller = row.closest('.overflow-y-auto');
    expect(scroller).not.toBeNull();
    expect(dialog.contains(scroller)).toBe(true);

    const confirm = screen.getByRole('button', { name: /confirm received/i });
    expect(scroller.contains(confirm)).toBe(false);
  });

  it('receiving 2 (in purchase units) shows "= 19.2 kg" conversion preview', async () => {
    setupPackSizeMocks();
    render(<OrderSupplies />);

    await waitFor(() => expect(screen.getByText('PO-PACK')).toBeDefined());

    const receiveBtn = screen.getByRole('button', { name: /receive/i });
    fireEvent.click(receiveBtn);

    // Wait for modal
    await waitFor(() => screen.getByRole('button', { name: /confirm received/i }));

    // Set received qty to 2
    const qtyInput = screen.getByLabelText(/Received qty for Milk Powder/i);
    fireEvent.change(qtyInput, { target: { value: '2' } });

    // Preview should show converted amount
    await waitFor(() => {
      const body = document.body.textContent;
      expect(body).toContain('19.2');
    });
  });

  it('confirms with receivedUnit: "purchase" in the POST payload', async () => {
    setupPackSizeMocks();
    render(<OrderSupplies />);

    await waitFor(() => expect(screen.getByText('PO-PACK')).toBeDefined());

    const receiveBtn = screen.getByRole('button', { name: /receive/i });
    fireEvent.click(receiveBtn);

    await waitFor(() => screen.getByRole('button', { name: /confirm received/i }));

    // Set qty to 2 (default unit is purchase unit = boxes)
    const qtyInput = screen.getByLabelText(/Received qty for Milk Powder/i);
    fireEvent.change(qtyInput, { target: { value: '2' } });

    // Confirm
    fireEvent.click(screen.getByRole('button', { name: /confirm received/i }));

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalledWith(
        expect.stringContaining('/purchase-orders/po-pack/receive'),
        expect.objectContaining({
          items: expect.arrayContaining([
            expect.objectContaining({
              ingredientId: 'ing-box',
              receivedQty: 2,
              receivedUnit: 'purchase',
            }),
          ]),
        })
      );
    });
  });

  it('posts WITHOUT receivedUnit for a line whose ingredient has no pack size', async () => {
    // Standard mock (ing-2/Sugar has no purchase field)
    render(<OrderSupplies />);

    await waitFor(() => expect(screen.getByText('PO-0002')).toBeDefined());

    const receiveBtn = screen.getByRole('button', { name: /receive/i });
    fireEvent.click(receiveBtn);

    await waitFor(() => screen.getByRole('button', { name: /confirm received/i }));

    fireEvent.click(screen.getByRole('button', { name: /confirm received/i }));

    await waitFor(() => {
      const call = mockAxiosPost.mock.calls.find((c) =>
        c[0].includes('/purchase-orders/po-2/receive')
      );
      expect(call).toBeDefined();
      const item = call[1].items[0];
      expect(item.ingredientId).toBe('ing-2');
      // Must NOT include receivedUnit
      expect(item.receivedUnit).toBeUndefined();
    });
  });

  it('receiving 2 in whole-number purchase units (stockPerUnit:10) shows "20" not "2"', async () => {
    // Ingredient with integer stockPerUnit: 2 boxes × 10 kg/box = 20 kg
    const poWithIntPack = [
      {
        _id: 'po-int',
        poNumber: 'PO-INT',
        status: 'sent',
        supplierId: null,
        items: [
          {
            ingredientId: { _id: 'ing-int', name: 'Rice Bags' },
            orderedQty: 5,
            unitCost: 200,
          },
        ],
        totalAmount: 1000,
      },
    ];
    const ingredientWithIntPack = [
      {
        _id: 'ing-int',
        name: 'Rice Bags',
        unit: 'kg',
        supplierId: null,
        costPerUnit: 0,
        purchase: { unit: 'boxes', stockPerUnit: 10, packLabel: '10 kg/box' },
      },
    ];

    mockAxiosGet.mockImplementation((url) => {
      if (url.includes('purchase-orders'))
        return Promise.resolve({ data: { orders: poWithIntPack } });
      if (url.includes('ingredients'))
        return Promise.resolve({ data: ingredientWithIntPack });
      if (url.includes('suppliers')) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    mockAxiosPost.mockResolvedValue({ data: {} });

    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-INT')).toBeDefined());

    const receiveBtn = screen.getByRole('button', { name: /receive/i });
    fireEvent.click(receiveBtn);

    await waitFor(() => screen.getByRole('button', { name: /confirm received/i }));

    // Set received qty to 2
    const qtyInput = screen.getByLabelText(/Received qty for Rice Bags/i);
    fireEvent.change(qtyInput, { target: { value: '2' } });

    // Preview must show "20" (2 × 10), not "2"
    await waitFor(() => {
      const body = document.body.textContent;
      expect(body).toContain('20');
      // Confirm it's not the broken "2 kg" (i.e. the number before the unit is 20, not 2)
      expect(body).toMatch(/=\s*20\s*kg/);
    });

    // POST payload must be { ingredientId, receivedQty: 2, receivedUnit: 'purchase' }
    fireEvent.click(screen.getByRole('button', { name: /confirm received/i }));

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalledWith(
        expect.stringContaining('/purchase-orders/po-int/receive'),
        expect.objectContaining({
          items: expect.arrayContaining([
            expect.objectContaining({
              ingredientId: 'ing-int',
              receivedQty: 2,
              receivedUnit: 'purchase',
            }),
          ]),
        })
      );
    });
  });
});

/* ─── groupPrefillBySupplier unit tests ──────────────────────────────────── */

import { groupPrefillBySupplier } from '../OrderSupplies.jsx';

describe('groupPrefillBySupplier', () => {
  const ingredientsForGroup = [
    { _id: 'ing-a', name: 'Tomatoes', unit: 'kg', supplierId: { _id: 'sup-a', name: 'Supplier A' } },
    { _id: 'ing-b', name: 'Cheese', unit: 'kg', supplierId: 'sup-b' },
    { _id: 'ing-c', name: 'Basil', unit: 'g', supplierId: null },
  ];
  const suppliersForGroup = [
    { _id: 'sup-a', name: 'Supplier A' },
    { _id: 'sup-b', name: 'Supplier B' },
  ];

  it('groups items into one group per unique supplier + one no-supplier group', () => {
    const prefill = [
      { ingredientId: 'ing-a', name: 'Tomatoes', qty: 5 },
      { ingredientId: 'ing-b', name: 'Cheese', qty: 2 },
      { ingredientId: 'ing-c', name: 'Basil', qty: 10 },
    ];
    const groups = groupPrefillBySupplier(prefill, ingredientsForGroup, suppliersForGroup);
    expect(groups).toHaveLength(3);

    const supAGroup = groups.find((g) => g.supplierId === 'sup-a');
    const supBGroup = groups.find((g) => g.supplierId === 'sup-b');
    const noSupGroup = groups.find((g) => g.supplierId === null);

    expect(supAGroup).toBeDefined();
    expect(supAGroup.supplierName).toBe('Supplier A');
    expect(supAGroup.items).toHaveLength(1);
    expect(supAGroup.items[0].name).toBe('Tomatoes');

    expect(supBGroup).toBeDefined();
    expect(supBGroup.supplierName).toBe('Supplier B');
    expect(supBGroup.items).toHaveLength(1);
    expect(supBGroup.items[0].name).toBe('Cheese');

    expect(noSupGroup).toBeDefined();
    expect(noSupGroup.supplierName).toBe('No supplier');
    expect(noSupGroup.items).toHaveLength(1);
    expect(noSupGroup.items[0].name).toBe('Basil');
  });

  it('puts items with unrecognised ingredientId into the no-supplier group', () => {
    const prefill = [{ ingredientId: 'ing-unknown', name: 'Mystery', qty: 1 }];
    const groups = groupPrefillBySupplier(prefill, ingredientsForGroup, suppliersForGroup);
    expect(groups).toHaveLength(1);
    expect(groups[0].supplierId).toBeNull();
    expect(groups[0].items[0].name).toBe('Mystery');
  });

  it('returns a single group when all items share one supplier', () => {
    const prefill = [
      { ingredientId: 'ing-a', name: 'Tomatoes', qty: 3 },
    ];
    const groups = groupPrefillBySupplier(prefill, ingredientsForGroup, suppliersForGroup);
    expect(groups).toHaveLength(1);
    expect(groups[0].supplierId).toBe('sup-a');
  });

  it('places the null (no-supplier) group last', () => {
    const prefill = [
      { ingredientId: 'ing-c', name: 'Basil', qty: 1 },
      { ingredientId: 'ing-a', name: 'Tomatoes', qty: 2 },
    ];
    const groups = groupPrefillBySupplier(prefill, ingredientsForGroup, suppliersForGroup);
    expect(groups[groups.length - 1].supplierId).toBeNull();
  });
});

/* ─── Batch draft panel (prefill grouped by supplier) ────────────────────── */

describe('OrderSupplies — batch draft panel (prefill grouped by supplier)', () => {
  function setupMultiSupplierMocks() {
    mockAxiosGet.mockImplementation((url) => {
      if (url.includes('purchase-orders')) return Promise.resolve({ data: { orders: [] } });
      if (url.includes('ingredients'))
        return Promise.resolve({
          data: [
            { _id: 'ing-a', name: 'Tomatoes', unit: 'kg', supplierId: { _id: 'sup-a', name: 'Supplier A' } },
            { _id: 'ing-b', name: 'Cheese', unit: 'kg', supplierId: 'sup-b' },
            { _id: 'ing-c', name: 'Basil', unit: 'g', supplierId: null },
          ],
        });
      if (url.includes('suppliers'))
        return Promise.resolve({
          data: [
            { _id: 'sup-a', name: 'Supplier A', phone: '9111111111', leadTimeDays: 1 },
            { _id: 'sup-b', name: 'Supplier B', phone: '9222222222', leadTimeDays: 2 },
          ],
        });
      return Promise.resolve({ data: [] });
    });
    mockAxiosPost.mockResolvedValue({ data: { order: { _id: 'po-new', poNumber: 'PO-NEW', status: 'draft', items: [] } } });
  }

  it('renders 3 cards when prefillItems span supplier A, supplier B, and no-supplier', async () => {
    setupMultiSupplierMocks();
    mockLocationState = {
      prefillItems: [
        { ingredientId: 'ing-a', name: 'Tomatoes', qty: 5 },
        { ingredientId: 'ing-b', name: 'Cheese', qty: 2 },
        { ingredientId: 'ing-c', name: 'Basil', qty: 10 },
      ],
    };

    render(<OrderSupplies />);

    // Wait for batch panel to appear
    await waitFor(() => {
      expect(screen.getByText('Supplier A')).toBeDefined();
    });
    expect(screen.getByText('Supplier B')).toBeDefined();
    // No-supplier card
    expect(screen.getByText('No supplier')).toBeDefined();
  });

  it('POSTs 3 purchase orders when "Create all" is clicked; A+B include supplierId, no-supplier does not', async () => {
    setupMultiSupplierMocks();
    mockLocationState = {
      prefillItems: [
        { ingredientId: 'ing-a', name: 'Tomatoes', qty: 5 },
        { ingredientId: 'ing-b', name: 'Cheese', qty: 2 },
        { ingredientId: 'ing-c', name: 'Basil', qty: 10 },
      ],
    };

    render(<OrderSupplies />);

    await waitFor(() => {
      expect(screen.getByText('Supplier A')).toBeDefined();
    });

    const createAllBtn = screen.getByRole('button', { name: /create all/i });
    fireEvent.click(createAllBtn);

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalledTimes(3);
    });

    const calls = mockAxiosPost.mock.calls.filter((c) =>
      c[0].includes('/inventory/purchase-orders')
    );
    expect(calls).toHaveLength(3);

    // Supplier A call must have supplierId: 'sup-a' and Tomatoes
    const callA = calls.find((c) => c[1].supplierId === 'sup-a');
    expect(callA).toBeDefined();
    expect(callA[1].items).toEqual(
      expect.arrayContaining([expect.objectContaining({ ingredientId: 'ing-a' })])
    );

    // Supplier B call must have supplierId: 'sup-b' and Cheese
    const callB = calls.find((c) => c[1].supplierId === 'sup-b');
    expect(callB).toBeDefined();
    expect(callB[1].items).toEqual(
      expect.arrayContaining([expect.objectContaining({ ingredientId: 'ing-b' })])
    );

    // No-supplier call must NOT have supplierId
    const callNoSup = calls.find((c) => !c[1].supplierId);
    expect(callNoSup).toBeDefined();
    expect(callNoSup[1].items).toEqual(
      expect.arrayContaining([expect.objectContaining({ ingredientId: 'ing-c' })])
    );
  });

  it('editing a qty before clicking Create PO is reflected in the POSTed orderedQty', async () => {
    setupMultiSupplierMocks();
    mockLocationState = {
      prefillItems: [
        { ingredientId: 'ing-a', name: 'Tomatoes', qty: 5 },
      ],
    };

    render(<OrderSupplies />);

    await waitFor(() => {
      expect(screen.getByText('Supplier A')).toBeDefined();
    });

    // Find the qty input for Tomatoes and change it to 99
    const qtyInput = screen.getByLabelText(/Quantity for Tomatoes/i);
    fireEvent.change(qtyInput, { target: { value: '99' } });

    // Click the "Create PO" button for Supplier A's card
    const createPoBtn = screen.getByRole('button', { name: /Create PO for Supplier A/i });
    fireEvent.click(createPoBtn);

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/purchase-orders'),
        expect.objectContaining({
          supplierId: 'sup-a',
          items: expect.arrayContaining([
            expect.objectContaining({ ingredientId: 'ing-a', orderedQty: 99 }),
          ]),
        })
      );
    });
  });
});

/* ─── Last-price autofill — create-PO form ───────────────────────────────── */

describe('OrderSupplies — last-price autofill in create-PO form', () => {
  it('selecting an ingredient with costPerUnit:120 autofills unit cost to 120', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    // Open the create form
    fireEvent.click(screen.getByRole('button', { name: /new purchase order/i }));

    // Add an item row
    fireEvent.click(screen.getByRole('button', { name: /add item/i }));

    // Select Flour (ing-1) which has costPerUnit: 120
    const ingredientSelects = screen.getAllByRole('combobox');
    const ingredientSelect = ingredientSelects[ingredientSelects.length - 1];
    fireEvent.change(ingredientSelect, { target: { value: 'ing-1' } });

    // The unit cost input should now be '120'
    const unitCostInput = screen.getByLabelText(/unit cost/i);
    expect(unitCostInput.value).toBe('120');
  });

  it('does not overwrite a unit cost the user already entered when selecting an ingredient', async () => {
    render(<OrderSupplies />);
    await waitFor(() => expect(screen.getByText('PO-0001')).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: /new purchase order/i }));
    fireEvent.click(screen.getByRole('button', { name: /add item/i }));

    // Manually type a unit cost first
    const unitCostInput = screen.getByLabelText(/unit cost/i);
    fireEvent.change(unitCostInput, { target: { value: '50' } });

    // Now select Flour (ing-1) which has costPerUnit: 120
    const ingredientSelects = screen.getAllByRole('combobox');
    const ingredientSelect = ingredientSelects[ingredientSelects.length - 1];
    fireEvent.change(ingredientSelect, { target: { value: 'ing-1' } });

    // The existing value (50) must NOT be overwritten
    expect(unitCostInput.value).toBe('50');
  });
});

/* ─── Last-price autofill — batch panel (prefill flow) ───────────────────── */

describe('OrderSupplies — last-price autofill in batch panel', () => {
  function setupBatchWithPricedIngredients() {
    mockAxiosGet.mockImplementation((url) => {
      if (url.includes('purchase-orders')) return Promise.resolve({ data: { orders: [] } });
      if (url.includes('ingredients'))
        return Promise.resolve({
          data: [
            { _id: 'ing-p', name: 'Paneer', unit: 'kg', supplierId: 'sup-p', costPerUnit: 80 },
          ],
        });
      if (url.includes('suppliers'))
        return Promise.resolve({
          data: [
            { _id: 'sup-p', name: 'Dairy Farm', phone: '9100000001', leadTimeDays: 1 },
          ],
        });
      return Promise.resolve({ data: [] });
    });
    mockAxiosPost.mockResolvedValue({
      data: { order: { _id: 'po-batch', poNumber: 'PO-BATCH', status: 'draft', items: [] } },
    });
  }

  it('batch panel item shows 80 as unit cost when ingredient.costPerUnit is 80', async () => {
    setupBatchWithPricedIngredients();
    mockLocationState = {
      prefillItems: [{ ingredientId: 'ing-p', name: 'Paneer', qty: 3 }],
    };

    render(<OrderSupplies />);

    await waitFor(() => expect(screen.getByText('Dairy Farm')).toBeDefined());

    // The unit cost input for Paneer should be pre-filled with 80
    const unitCostInput = screen.getByLabelText(/Unit cost for Paneer/i);
    expect(unitCostInput.value).toBe('80');
  });

  it('creating the batch PO POSTs unitCost:80 for the Paneer item', async () => {
    setupBatchWithPricedIngredients();
    mockLocationState = {
      prefillItems: [{ ingredientId: 'ing-p', name: 'Paneer', qty: 3 }],
    };

    render(<OrderSupplies />);

    await waitFor(() => expect(screen.getByText('Dairy Farm')).toBeDefined());

    const createPoBtn = screen.getByRole('button', { name: /Create PO for Dairy Farm/i });
    fireEvent.click(createPoBtn);

    await waitFor(() => {
      expect(mockAxiosPost).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/purchase-orders'),
        expect.objectContaining({
          supplierId: 'sup-p',
          items: expect.arrayContaining([
            expect.objectContaining({ ingredientId: 'ing-p', unitCost: 80 }),
          ]),
        })
      );
    });
  });
});
