import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import CategoryColorsSettings from '../CategoryColorsSettings.jsx';
import DiscountPresetsSettings from '../DiscountPresetsSettings.jsx';
import UpiQrSettings from '../UpiQrSettings.jsx';
import ReceiptDesigner from '../ReceiptDesigner.jsx';
import FastKeysSettings from '../FastKeysSettings.jsx';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(),
    patch: vi.fn(),
  },
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: vi.fn((selector) =>
    selector({ user: { restaurantId: 'rest-123', role: 'owner' } })
  ),
}));

import axios from '../../../api/axiosInstance.js';

beforeEach(() => {
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// 1. CategoryColorsSettings
// ---------------------------------------------------------------------------
describe('CategoryColorsSettings', () => {
  it('renders color swatches for each fetched category (bare array response)', async () => {
    // Server returns a bare sorted array — not { categories: [...] }
    axios.get.mockResolvedValue({ data: ['Cold Drinks', 'Hot Drinks'] });

    render(
      <CategoryColorsSettings
        settings={{ categoryColors: {} }}
        onSave={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Hot Drinks')).toBeInTheDocument();
      expect(screen.getByText('Cold Drinks')).toBeInTheDocument();
    });

    // Each category should have 16 preset color swatch buttons
    const swatches = screen.getAllByRole('button', { name: /pick color/i });
    expect(swatches.length).toBe(32); // 2 categories × 16 swatches
  });

  it('offers a custom colour picker per category (for menus with many categories)', async () => {
    const onSave = vi.fn();
    axios.get.mockResolvedValue({ data: ['Hot Drinks', 'Cold Drinks'] });

    render(<CategoryColorsSettings settings={{ categoryColors: {} }} onSave={onSave} />);

    await waitFor(() => expect(screen.getByText('Hot Drinks')).toBeInTheDocument());

    // One custom <input type="color"> per category
    const custom = screen.getByLabelText(/custom color for Hot Drinks/i);
    expect(custom).toBeInTheDocument();
    fireEvent.change(custom, { target: { value: '#123456' } });
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        categoryColors: expect.objectContaining({ 'Hot Drinks': '#123456' }),
      })
    );
  });

  it('uses the real restaurantId in the API URL (not "me")', async () => {
    // Bare array — if component read res.data.categories this would yield [] and render
    // "No categories found", not the category names. Verifies the unwrap fix is in effect.
    axios.get.mockResolvedValue({ data: ['Beverages'] });

    render(
      <CategoryColorsSettings
        settings={{ categoryColors: {} }}
        onSave={vi.fn()}
      />
    );

    await waitFor(() => expect(screen.getByText('Beverages')).toBeInTheDocument());

    // URL must contain the real restaurantId, not the literal string "me"
    expect(axios.get).toHaveBeenCalledWith(
      expect.stringContaining('/restaurants/rest-123/menu/categories')
    );
  });

  it('calls onSave with categoryColors when a swatch is clicked', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    axios.get.mockResolvedValue({ data: ['Hot Drinks'] });

    render(<CategoryColorsSettings settings={{ categoryColors: {} }} onSave={onSave} />);

    await waitFor(() => expect(screen.getByText('Hot Drinks')).toBeInTheDocument());

    const firstSwatch = screen.getAllByRole('button', { name: /pick color/i })[0];
    await user.click(firstSwatch);

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        categoryColors: expect.objectContaining({ 'Hot Drinks': expect.stringMatching(/^#/) }),
      })
    );
  });
});

// ---------------------------------------------------------------------------
// 2. DiscountPresetsSettings
// ---------------------------------------------------------------------------
describe('DiscountPresetsSettings', () => {
  const seedDiscounts = [
    { name: 'Staff 10%', type: 'percent', value: 10, enabled: true },
    { name: 'Flat 50', type: 'flat', value: 50, enabled: false },
  ];

  it('renders existing discounts', () => {
    render(
      <DiscountPresetsSettings
        settings={{ discounts: seedDiscounts }}
        onSave={vi.fn()}
      />
    );

    expect(screen.getByDisplayValue('Staff 10%')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Flat 50')).toBeInTheDocument();
  });

  it('adds a new discount and calls onSave', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();

    render(<DiscountPresetsSettings settings={{ discounts: [] }} onSave={onSave} />);

    // Click add button
    const addBtn = screen.getByRole('button', { name: /add discount/i });
    await user.click(addBtn);

    // Fill in the new row's name field
    const nameInput = screen.getByPlaceholderText(/discount name/i);
    await user.clear(nameInput);
    await user.type(nameInput, 'Manager 20%');

    // Save
    const saveBtn = screen.getByRole('button', { name: /save/i });
    await user.click(saveBtn);

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        discounts: expect.arrayContaining([
          expect.objectContaining({ name: 'Manager 20%' }),
        ]),
      })
    );
  });
});

// ---------------------------------------------------------------------------
// 3. UpiQrSettings
// ---------------------------------------------------------------------------
describe('UpiQrSettings', () => {
  it('renders with existing upiId', () => {
    render(
      <UpiQrSettings
        restaurant={{ paymentConfig: { upiId: 'test@upi' } }}
        onSave={vi.fn()}
      />
    );

    expect(screen.getByDisplayValue('test@upi')).toBeInTheDocument();
  });

  it('calls onSave with updated upiId on submit', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();

    render(
      <UpiQrSettings
        restaurant={{ paymentConfig: { upiId: 'old@upi' } }}
        onSave={onSave}
      />
    );

    const input = screen.getByDisplayValue('old@upi');
    await user.clear(input);
    await user.type(input, 'new@upi');

    const saveBtn = screen.getByRole('button', { name: /save/i });
    await user.click(saveBtn);

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentConfig: expect.objectContaining({ upiId: 'new@upi' }),
      })
    );
  });
});

// ---------------------------------------------------------------------------
// 4. ReceiptDesigner
// ---------------------------------------------------------------------------
describe('ReceiptDesigner', () => {
  const billLayout = {
    showLogo: true,
    showGSTIN: false,
    showCustomerInfo: true,
    showCharges: true,
    showRoundOff: false,
    showUpiQr: false,
    businessName: 'Test Cafe',
    addressLine: '123 Street',
    customFooter: 'Thank you!',
  };

  it('renders a live preview element', () => {
    render(
      <ReceiptDesigner
        settings={{ billLayout }}
        restaurant={{ name: 'Test Cafe' }}
        onSave={vi.fn()}
      />
    );

    expect(screen.getByTestId('receipt-preview')).toBeInTheDocument();
  });

  it('calls onSave with updated billLayout when showUpiQr is toggled', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();

    render(
      <ReceiptDesigner
        settings={{ billLayout: { ...billLayout, showUpiQr: false } }}
        restaurant={{ name: 'Test Cafe' }}
        onSave={onSave}
      />
    );

    const checkbox = screen.getByLabelText(/show upi qr/i);
    await user.click(checkbox);

    // /^save$/ — LogoUpload adds a 'Save logo' button to this screen.
    const saveBtn = screen.getByRole('button', { name: /^save$/i });
    await user.click(saveBtn);

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({
          billLayout: expect.objectContaining({ showUpiQr: true }),
        }),
      })
    );
  });
});

// ---------------------------------------------------------------------------
// 5. FastKeysSettings
// ---------------------------------------------------------------------------
describe('FastKeysSettings', () => {
  const menuItems = [
    { _id: 'item1', name: 'Coffee' },
    { _id: 'item2', name: 'Tea' },
  ];

  it('renders menu item names', () => {
    render(
      <FastKeysSettings
        settings={{ fastKeys: {} }}
        menuItems={menuItems}
        onSave={vi.fn()}
      />
    );

    expect(screen.getByText('Coffee')).toBeInTheDocument();
    expect(screen.getByText('Tea')).toBeInTheDocument();
  });

  it('calls onSave with fastKeys when a key is typed and saved', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();

    render(
      <FastKeysSettings
        settings={{ fastKeys: {} }}
        menuItems={menuItems}
        onSave={onSave}
      />
    );

    // Find the key input for Coffee (first item)
    const keyInputs = screen.getAllByRole('textbox', { name: /keyboard shortcut/i });
    await user.type(keyInputs[0], 'c');

    const saveBtn = screen.getByRole('button', { name: /save/i });
    await user.click(saveBtn);

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        fastKeys: expect.objectContaining({ item1: 'c' }),
      })
    );
  });
});
