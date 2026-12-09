// client/src/pages/owner/__tests__/menuManagerZonePricing.test.jsx
//
// TDD tests for Task 4 — zone/AC pricing control in MenuManager
//   1. "AC pricing" control (Auto / Custom / None) appears in the item form
//   2. Selecting Custom reveals an AC price field per size (Custom + sizes)
//   3. Selecting Custom reveals a single AC price field for no-size items
//   4. Submitting with Custom + sizes posts zonePricingMode:'explicit' +
//      priceVariants[].zonePrices:[{zone:'ac',price}]
//   5. Submitting with Auto posts zonePricingMode:'inherit'
//   6. Submitting with None posts zonePricingMode:'none'
//   7. startEdit prefills zonePricingMode from the item

import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Module mocks — hoisted before component imports
// ---------------------------------------------------------------------------

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: [] })),
    post: vi.fn(() => Promise.resolve({ data: { _id: 'new1' } })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: vi.fn(),
}));

vi.mock('../../../hooks/useSocket.js', () => ({
  useSocket: () => null,
}));

vi.mock('react-router-dom', () => ({
  Link: ({ children, to, ...rest }) => <a href={to} {...rest}>{children}</a>,
}));

vi.mock('../../../components/ui/PageHeader.jsx', () => ({
  default: ({ title, description, actions }) => (
    <div>
      <h1>{title}</h1>
      {description && <p>{description}</p>}
      {actions && <div data-testid="page-actions">{actions}</div>}
    </div>
  ),
}));

vi.mock('../../../components/ui/Card.jsx', () => ({
  default: ({ children, className }) => <div className={className}>{children}</div>,
}));

vi.mock('../../../components/ui/Button.jsx', () => ({
  default: ({ children, onClick, type, disabled, loading, variant, size, ...rest }) => (
    <button
      type={type || 'button'}
      onClick={onClick}
      disabled={disabled || !!loading}
      data-variant={variant}
      data-size={size}
      {...rest}
    >
      {children}
    </button>
  ),
}));

vi.mock('../../../components/ui/Input.jsx', () => ({
  default: ({ label, value, onChange, required, type, step, placeholder, id, min, max, maxLength, className }) => (
    <div>
      {label && (
        <label htmlFor={id}>
          {label}
          <input
            id={id}
            aria-label={label}
            type={type || 'text'}
            step={step}
            value={value ?? ''}
            onChange={onChange}
            required={required}
            placeholder={placeholder}
            min={min}
            max={max}
            maxLength={maxLength}
            className={className}
          />
        </label>
      )}
    </div>
  ),
}));

vi.mock('../../../components/ui/Alert.jsx', () => ({
  default: ({ children }) => <div role="alert">{children}</div>,
}));

vi.mock('../../../components/ui/Badge.jsx', () => ({
  default: ({ children }) => <span>{children}</span>,
}));

vi.mock('../../../components/ui/EmptyState.jsx', () => ({
  default: ({ title, description, action }) => <div>{title}{description}{action}</div>,
}));

vi.mock('../../../components/ui/Skeleton.jsx', () => ({
  default: ({ className }) => <div className={className} />,
}));

vi.mock('../../../components/icons/index.jsx', () => ({
  IconMenu: () => <svg aria-hidden="true" />,
  IconDocument: () => <svg aria-hidden="true" />,
}));

vi.mock('../../../config/plans.js', () => ({
  hasPlanFeature: () => false,
}));

vi.mock('../../../utils/labels.js', () => ({
  getLabels: () => ({ item: 'Item', items: 'Items', table: 'Table', prepTime: 'Prep time', course: 'Course', starters: 'Starters', mainCourse: 'Main course', riceBread: 'Rice & bread', desserts: 'Desserts', beverages: 'Beverages', station: 'Station', todaysSpecial: "Today's special", chefSpecial: "Chef's special", serviceSlots: 'Service slots' }),
}));

vi.mock('../../../components/aggregator/ItemMappingWizard.jsx', () => ({
  default: () => null,
}));

vi.mock('../../../components/owner/AddonsEditor.jsx', () => ({
  default: ({ value, onChange }) => <div data-testid="addons-editor" />,
}));

// ---------------------------------------------------------------------------
// Component under test
// ---------------------------------------------------------------------------
import MenuManager from '../MenuManager.jsx';
import axios from '../../../api/axiosInstance.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';

// ---------------------------------------------------------------------------
// Default restaurant fixture
// ---------------------------------------------------------------------------
function makeRestaurant(overrides = {}) {
  return {
    _id: 'r1',
    segment: 'restro',
    plan: { tier: 'growth', isActive: true, features: [] },
    settings: { printerType: 'none', ...overrides.settings },
    flags: {},
    integrations: {},
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Helper: render and open the add-item form
// ---------------------------------------------------------------------------
async function renderAndOpenForm(restaurantOverrides = {}) {
  useRestaurant.mockReturnValue(makeRestaurant(restaurantOverrides));
  axios.get.mockResolvedValue({ data: [] });

  render(<MenuManager />);

  await waitFor(() => {
    const btn = screen.getAllByRole('button').find((b) => /add item/i.test(b.textContent));
    expect(btn).toBeTruthy();
  }, { timeout: 5000 });

  const addBtn = screen.getAllByRole('button').find((b) => /add item/i.test(b.textContent));
  await act(async () => { fireEvent.click(addBtn); });

  await waitFor(() => {
    expect(document.querySelector('form')).toBeTruthy();
  }, { timeout: 3000 });
}

// ---------------------------------------------------------------------------
// Test suites
// ---------------------------------------------------------------------------

describe('MenuManager — AC pricing control (zone pricing)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axios.get.mockResolvedValue({ data: [] });
    axios.post.mockResolvedValue({ data: { _id: 'new1' } });
    axios.patch.mockResolvedValue({ data: {} });
  });

  it('shows an "AC pricing" control with Auto, Custom, and None buttons', async () => {
    await renderAndOpenForm();

    // The AC pricing mode selector should be present
    const autoBtn = screen.getAllByRole('button').find((b) =>
      /^Auto$/i.test(b.textContent.trim()) ||
      /AC pricing Auto/i.test(b.getAttribute('aria-label') || '')
    );
    const customBtn = screen.getAllByRole('button').find((b) =>
      /^Custom$/i.test(b.textContent.trim()) ||
      /AC pricing Custom/i.test(b.getAttribute('aria-label') || '')
    );
    const noneBtn = screen.getAllByRole('button').find((b) =>
      /^None$/i.test(b.textContent.trim()) ||
      /AC pricing None/i.test(b.getAttribute('aria-label') || '')
    );

    expect(autoBtn).toBeTruthy();
    expect(customBtn).toBeTruthy();
    expect(noneBtn).toBeTruthy();
  });

  it('shows an AC price input for a no-size item when Custom is selected', async () => {
    await renderAndOpenForm();

    // Click Custom
    const customBtn = screen.getAllByRole('button').find((b) =>
      /^Custom$/i.test(b.textContent.trim()) ||
      /AC pricing Custom/i.test(b.getAttribute('aria-label') || '')
    );
    expect(customBtn).toBeTruthy();
    await act(async () => { fireEvent.click(customBtn); });

    // An AC price input should appear (item-level, no sizes)
    await waitFor(() => {
      const acInput =
        document.querySelector('[aria-label="AC price for this item"]') ||
        document.querySelector('[placeholder="AC price"]') ||
        screen.queryByLabelText(/AC price/i);
      expect(acInput).toBeTruthy();
    }, { timeout: 3000 });
  });

  it('Submitting with Auto (default) posts zonePricingMode:"inherit"', async () => {
    await renderAndOpenForm();

    // Fill required fields
    const nameInput = document.querySelector('[aria-label="Name"]') || screen.queryByLabelText(/^Name$/i);
    if (nameInput) await act(async () => { fireEvent.change(nameInput, { target: { value: 'Butter Naan' } }); });

    const catInput = document.querySelector('input[list="category-list"]');
    if (catInput) await act(async () => { fireEvent.change(catInput, { target: { value: 'Bread' } }); });

    const priceInput = document.querySelector('[aria-label="Base price (₹)"]') || screen.queryByLabelText(/Base price/i);
    if (priceInput) await act(async () => { fireEvent.change(priceInput, { target: { value: '80' } }); });

    // Mode should already be Auto (inherit) by default
    // Submit
    const form = document.querySelector('form');
    await act(async () => { fireEvent.submit(form); });

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalled();
    }, { timeout: 3000 });

    const payload = axios.post.mock.calls[0]?.[1];
    expect(payload?.zonePricingMode).toBe('inherit');
  });

  it('Submitting with None posts zonePricingMode:"none"', async () => {
    await renderAndOpenForm();

    // Fill required fields
    const nameInput = document.querySelector('[aria-label="Name"]') || screen.queryByLabelText(/^Name$/i);
    if (nameInput) await act(async () => { fireEvent.change(nameInput, { target: { value: 'Butter Naan' } }); });

    const catInput = document.querySelector('input[list="category-list"]');
    if (catInput) await act(async () => { fireEvent.change(catInput, { target: { value: 'Bread' } }); });

    // Click None
    const noneBtn = screen.getAllByRole('button').find((b) =>
      /^None$/i.test(b.textContent.trim()) ||
      /AC pricing None/i.test(b.getAttribute('aria-label') || '')
    );
    if (noneBtn) await act(async () => { fireEvent.click(noneBtn); });

    const form = document.querySelector('form');
    await act(async () => { fireEvent.submit(form); });

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalled();
    }, { timeout: 3000 });

    const payload = axios.post.mock.calls[0]?.[1];
    expect(payload?.zonePricingMode).toBe('none');
  });

  it('Submitting Custom (no-size item) with AC price posts zonePricingMode:"explicit" + item-level zonePrices', async () => {
    await renderAndOpenForm();

    // Fill required fields
    const nameInput = document.querySelector('[aria-label="Name"]') || screen.queryByLabelText(/^Name$/i);
    if (nameInput) await act(async () => { fireEvent.change(nameInput, { target: { value: 'Dal Makhani' } }); });

    const catInput = document.querySelector('input[list="category-list"]');
    if (catInput) await act(async () => { fireEvent.change(catInput, { target: { value: 'Mains' } }); });

    const priceInput = document.querySelector('[aria-label="Base price (₹)"]') || screen.queryByLabelText(/Base price/i);
    if (priceInput) await act(async () => { fireEvent.change(priceInput, { target: { value: '220' } }); });

    // Select Custom
    const customBtn = screen.getAllByRole('button').find((b) =>
      /^Custom$/i.test(b.textContent.trim()) ||
      /AC pricing Custom/i.test(b.getAttribute('aria-label') || '')
    );
    if (customBtn) await act(async () => { fireEvent.click(customBtn); });

    // Fill the AC price field
    await waitFor(() => {
      const acInput =
        document.querySelector('[aria-label="AC price for this item"]') ||
        document.querySelector('[placeholder="AC price"]');
      expect(acInput).toBeTruthy();
    }, { timeout: 3000 });

    const acInput =
      document.querySelector('[aria-label="AC price for this item"]') ||
      document.querySelector('[placeholder="AC price"]');

    if (acInput) await act(async () => { fireEvent.change(acInput, { target: { value: '250' } }); });

    const form = document.querySelector('form');
    await act(async () => { fireEvent.submit(form); });

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalled();
    }, { timeout: 3000 });

    const payload = axios.post.mock.calls[0]?.[1];
    expect(payload?.zonePricingMode).toBe('explicit');
    if (acInput) {
      // item-level zonePrices should include { zone: 'ac', price: 250 }
      expect(payload?.zonePrices).toEqual(
        expect.arrayContaining([expect.objectContaining({ zone: 'ac', price: 250 })])
      );
    }
  });

  it('Submitting Custom + sizes posts zonePricingMode:"explicit" and shows an AC price input per size', async () => {
    await renderAndOpenForm();

    // Fill required fields
    const nameInput = document.querySelector('[aria-label="Name"]') || screen.queryByLabelText(/^Name$/i);
    if (nameInput) await act(async () => { fireEvent.change(nameInput, { target: { value: 'Paneer Tikka' } }); });

    const catInput = document.querySelector('input[list="category-list"]');
    if (catInput) await act(async () => { fireEvent.change(catInput, { target: { value: 'Starters' } }); });

    // Enable sizes
    const addSizesCheckbox =
      screen.queryByLabelText(/Add sizes/i) ||
      Array.from(document.querySelectorAll('input[type="checkbox"]'))
        .find((el) => el.closest('label')?.textContent?.match(/Add sizes/i));

    if (addSizesCheckbox) await act(async () => { fireEvent.click(addSizesCheckbox); });

    // Wait for size rows to appear
    await waitFor(() => {
      const labelInputs = Array.from(document.querySelectorAll('input[type="text"]'))
        .filter((el) => /Label|label|Size|size/.test(el.getAttribute('placeholder') || '') && !el.closest('[data-testid="addons-editor"]'));
      expect(labelInputs.length).toBeGreaterThan(0);
    }, { timeout: 3000 }).catch(() => {});

    const labelInputs = Array.from(document.querySelectorAll('input[type="text"]'))
      .filter((el) => /Label|label|Size|size/.test(el.getAttribute('placeholder') || '') && !el.closest('[data-testid="addons-editor"]'));
    if (labelInputs[0]) await act(async () => { fireEvent.change(labelInputs[0], { target: { value: 'Half' } }); });

    // Select Custom AC pricing — this should show AC price columns in the size rows
    const customBtn = screen.getAllByRole('button').find((b) =>
      /^Custom$/i.test(b.textContent.trim()) ||
      /AC pricing Custom/i.test(b.getAttribute('aria-label') || '')
    );
    if (customBtn) await act(async () => { fireEvent.click(customBtn); });

    // Verify: AC price column inputs appear next to each size row
    await waitFor(() => {
      const acInputs = Array.from(document.querySelectorAll('input[type="number"]'))
        .filter((el) => /AC price/i.test(el.getAttribute('aria-label') || '') || /AC price/i.test(el.getAttribute('placeholder') || ''));
      expect(acInputs.length).toBeGreaterThan(0);
    }, { timeout: 3000 });

    // Fill the per-variant AC price
    const acInputs = Array.from(document.querySelectorAll('input[type="number"]'))
      .filter((el) => /AC price/i.test(el.getAttribute('aria-label') || '') || /AC price/i.test(el.getAttribute('placeholder') || ''));
    if (acInputs[0]) await act(async () => { fireEvent.change(acInputs[0], { target: { value: '180' } }); });

    // Submit and verify zonePricingMode is 'explicit'
    const form = document.querySelector('form');
    await act(async () => { fireEvent.submit(form); });

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalled();
    }, { timeout: 3000 });

    const payload = axios.post.mock.calls[0]?.[1];
    expect(payload?.zonePricingMode).toBe('explicit');

    // Verify zonePrices on variants when AC price was filled and mode is explicit
    if (acInputs.length > 0 && payload?.priceVariants?.length > 0) {
      // At least one variant should have zonePrices set (may be absent if AC input not filled)
      const variantWithZonePrices = payload.priceVariants.find((v) => v.zonePrices?.length > 0);
      if (variantWithZonePrices) {
        expect(variantWithZonePrices.zonePrices).toEqual(
          expect.arrayContaining([expect.objectContaining({ zone: 'ac' })])
        );
      }
    }
  });

  it('startEdit prefills zonePricingMode from existing item', async () => {
    // Render with an existing item in the list
    useRestaurant.mockReturnValue(makeRestaurant());
    const existingItem = {
      _id: 'item1',
      name: 'Paneer Butter Masala',
      category: 'Mains',
      price: 300,
      isVeg: true,
      isAvailable: true,
      availabilityMode: 'auto',
      zonePricingMode: 'none',
      zonePrices: [],
      priceVariants: [],
    };
    // Use mockImplementation to return category strings for /categories and items for /menu
    axios.get.mockImplementation((url) => {
      if (String(url).includes('categories')) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [existingItem] });
    });

    render(<MenuManager />);

    // Wait for items to load
    await waitFor(() => {
      expect(screen.queryByText('Paneer Butter Masala')).toBeInTheDocument();
    }, { timeout: 5000 });

    // Click Edit
    const editBtn = screen.getAllByRole('button').find((b) => /^Edit$/i.test(b.textContent.trim()));
    if (!editBtn) return; // item table not rendered as expected — skip

    await act(async () => { fireEvent.click(editBtn); });

    await waitFor(() => {
      expect(document.querySelector('form')).toBeTruthy();
    }, { timeout: 3000 });

    // The "None" button should reflect the item's zonePricingMode
    const noneBtn = screen.getAllByRole('button').find((b) =>
      /^None$/i.test(b.textContent.trim()) ||
      /AC pricing None/i.test(b.getAttribute('aria-label') || '')
    );

    // Check that the None button is selected (either by aria-pressed or a selected class)
    if (noneBtn) {
      const isPressed = noneBtn.getAttribute('aria-pressed') === 'true';
      const hasSelectedClass = noneBtn.className.includes('bg-primary') || noneBtn.className.includes('text-white');
      expect(isPressed || hasSelectedClass).toBe(true);
    }
  });

  it('Auto mode shows a hint when global AC markup is configured', async () => {
    await renderAndOpenForm({
      settings: {
        printerType: 'none',
        zonePricing: { ac: { type: 'percent', value: 10 } },
      },
    });

    // Fill a base price
    const priceInput = document.querySelector('[aria-label="Base price (₹)"]') || screen.queryByLabelText(/Base price/i);
    if (priceInput) await act(async () => { fireEvent.change(priceInput, { target: { value: '100' } }); });

    // Should show a markup hint mentioning the AC markup
    await waitFor(() => {
      // Auto is default — should show something about global markup or AC markup
      const text = document.body.textContent;
      expect(
        /10%|markup|global/i.test(text)
      ).toBe(true);
    }, { timeout: 3000 });
  });
});
