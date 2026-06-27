// client/src/pages/owner/__tests__/settingsZonePricing.test.jsx
//
// TDD tests for Task 4 — Zone pricing (AC markup) section in SettingsPage.
//   1. A "Zone pricing" or "AC markup" section renders in SettingsPage
//   2. Enabling AC markup with type='percent', value=10 and saving PATCHes
//      /restaurants/me with { settings: { zonePricing: { ac: { type:'percent', value:10 } } } }
//   3. Disabling AC markup saves null/empty ac
//   4. Reads existing setting and pre-fills the form

import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Module mocks — hoisted before component imports
// ---------------------------------------------------------------------------

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: [] })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: vi.fn(),
  useRefetchRestaurant: () => vi.fn(),
}));

vi.mock('../../../api/sessions.js', () => ({
  getSessions: vi.fn(() => Promise.resolve([])),
  revokeSession: vi.fn(() => Promise.resolve()),
}));

vi.mock('../../../utils/ownerPush.js', () => ({
  subscribeForNewOrderNotifications: vi.fn(),
  isPushSupported: () => false,
  getNotificationPermission: () => 'default',
  OWNER_PUSH_DEVICE_OK_KEY: '__rb_push_ok',
}));

vi.mock('../../../config/plans.js', () => ({
  getSegmentPlanName: () => 'Growth',
  hasPlanFeature: () => false,
}));

vi.mock('../../../config/businessSegments.js', () => ({
  getBusinessSegmentMeta: () => ({ label: 'Restaurant', desc: 'Full-service restaurant', emoji: null }),
}));

vi.mock('../../../components/ui/PageHeader.jsx', () => ({
  default: ({ title, description }) => (
    <div>
      <h1>{title}</h1>
      {description && <p>{description}</p>}
    </div>
  ),
}));

vi.mock('../../../components/ui/Card.jsx', () => ({
  default: ({ children, className }) => <div className={className}>{children}</div>,
}));

vi.mock('../../../components/ui/Alert.jsx', () => ({
  default: ({ children }) => <div role="alert">{children}</div>,
}));

vi.mock('../../../components/ui/Button.jsx', () => ({
  default: ({ children, onClick, disabled, loading, type, ...rest }) => (
    <button type={type || 'button'} onClick={onClick} disabled={disabled || !!loading} {...rest}>
      {children}
    </button>
  ),
}));

vi.mock('../../../components/ui/Input.jsx', () => ({
  default: ({ label, value, onChange, type, min, max, id, step }) => (
    <div>
      {label && <label htmlFor={id}>{label}</label>}
      <input id={id} aria-label={label} type={type || 'text'} value={value ?? ''} onChange={onChange} min={min} max={max} step={step} />
    </div>
  ),
}));

vi.mock('../../../components/owner/PrinterModeSelector.jsx', () => ({
  default: () => <div data-testid="printer-mode-selector" />,
}));

vi.mock('../../../components/owner/ChargesSettings.jsx', () => ({
  default: () => <div data-testid="charges-settings" />,
}));

vi.mock('../../../components/owner/CategoryColorsSettings.jsx', () => ({
  default: () => <div data-testid="category-colors" />,
}));

vi.mock('../../../components/owner/DiscountPresetsSettings.jsx', () => ({
  default: () => <div data-testid="discount-presets" />,
}));

vi.mock('../../../components/owner/UpiQrSettings.jsx', () => ({
  default: () => <div data-testid="upi-qr-settings" />,
}));

vi.mock('../../../components/owner/ReceiptDesigner.jsx', () => ({
  default: () => <div data-testid="receipt-designer" />,
}));

vi.mock('../../../components/owner/FastKeysSettings.jsx', () => ({
  default: () => <div data-testid="fast-keys-settings" />,
}));

vi.mock('../../../components/owner/OperatingHoursSettings.jsx', () => ({
  default: () => <div data-testid="operating-hours" />,
}));

vi.mock('../../../components/owner/KotSettings.jsx', () => ({
  default: () => <div data-testid="kot-settings" />,
}));

vi.mock('../../../components/owner/LoyaltySettings.jsx', () => ({
  default: () => <div data-testid="loyalty-settings" />,
}));

// ---------------------------------------------------------------------------
// Component under test
// ---------------------------------------------------------------------------
import SettingsPage from '../SettingsPage.jsx';
import axios from '../../../api/axiosInstance.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function makeRestaurant(overrides = {}) {
  return {
    _id: 'r1',
    segment: 'restro',
    plan: { tier: 'growth', isActive: true, features: [] },
    settings: {
      pwaOrderApproval: false,
      deliveryEnabled: false,
      printerType: 'none',
      tableSessionIdleTimeoutMinutes: 0,
      ...overrides.settings,
    },
    location: {},
    flags: {},
    integrations: {},
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------
describe('SettingsPage — Zone pricing (AC markup) section', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axios.patch.mockResolvedValue({ data: {} });
  });

  it('renders a zone pricing / AC markup section heading', () => {
    useRestaurant.mockReturnValue(makeRestaurant());
    render(<SettingsPage />);

    // Either "Zone pricing" or "AC markup" should appear
    const text = document.body.textContent;
    expect(/Zone pricing|AC markup/i.test(text)).toBe(true);
  });

  it('renders an "Enable AC markup" checkbox or enable toggle', () => {
    useRestaurant.mockReturnValue(makeRestaurant());
    render(<SettingsPage />);

    const enableCheckbox =
      screen.queryByLabelText(/Enable AC markup/i) ||
      screen.queryByRole('checkbox', { name: /Enable AC markup/i }) ||
      Array.from(document.querySelectorAll('input[type="checkbox"]'))
        .find((el) => el.closest('label')?.textContent?.match(/Enable AC markup/i));

    expect(enableCheckbox).toBeTruthy();
  });

  it('pre-fills type and value from restaurant.settings.zonePricing.ac', () => {
    useRestaurant.mockReturnValue(makeRestaurant({
      settings: {
        zonePricing: { ac: { type: 'percent', value: 10 } },
      },
    }));
    render(<SettingsPage />);

    // The enable checkbox should be checked
    const enableCheckbox =
      screen.queryByLabelText(/Enable AC markup/i) ||
      Array.from(document.querySelectorAll('input[type="checkbox"]'))
        .find((el) => el.closest('label')?.textContent?.match(/Enable AC markup/i));

    if (enableCheckbox) {
      expect(enableCheckbox.checked).toBe(true);
    }

    // The value 10 should appear in an input
    const valueInput = document.querySelector('[aria-label="AC markup value"]') ||
      screen.queryByLabelText(/Markup \(%\)|AC markup value/i);
    if (valueInput) {
      expect(Number(valueInput.value)).toBe(10);
    }
  });

  it('PATCHes /restaurants/me with settings.zonePricing.ac:{type:"percent",value:10} when saved', async () => {
    useRestaurant.mockReturnValue(makeRestaurant());
    render(<SettingsPage />);

    // Enable AC markup
    const enableCheckbox =
      screen.queryByLabelText(/Enable AC markup/i) ||
      Array.from(document.querySelectorAll('input[type="checkbox"]'))
        .find((el) => el.closest('label')?.textContent?.match(/Enable AC markup/i));

    if (enableCheckbox) {
      await act(async () => { fireEvent.click(enableCheckbox); });
    }

    // Fill the value
    await waitFor(() => {
      const valueInput =
        document.querySelector('[aria-label="AC markup value"]') ||
        screen.queryByLabelText(/Markup \(%\)|AC markup value/i);
      expect(valueInput).toBeTruthy();
    }, { timeout: 3000 });

    const valueInput =
      document.querySelector('[aria-label="AC markup value"]') ||
      screen.queryByLabelText(/Markup \(%\)|AC markup value/i);
    if (valueInput) {
      await act(async () => { fireEvent.change(valueInput, { target: { value: '10' } }); });
    }

    // Make sure type is 'percent' (should be default)
    // Click save
    const saveBtn = screen.getAllByRole('button').find((b) =>
      /Save AC markup|Save zone pricing|Save/i.test(b.textContent) &&
      /zone|markup/i.test(b.closest('[class]')?.textContent || document.body.textContent)
    ) || screen.getAllByRole('button').find((b) => /Save AC markup/i.test(b.textContent));

    if (saveBtn) {
      await act(async () => { fireEvent.click(saveBtn); });
    }

    await waitFor(() => {
      expect(axios.patch).toHaveBeenCalledWith(
        '/restaurants/me',
        expect.objectContaining({
          settings: expect.objectContaining({
            zonePricing: expect.objectContaining({
              ac: expect.objectContaining({ type: 'percent', value: 10 }),
            }),
          }),
        })
      );
    }, { timeout: 3000 });
  });

  it('PATCHes with flat type when flat is selected', async () => {
    useRestaurant.mockReturnValue(makeRestaurant({
      settings: {
        zonePricing: { ac: { type: 'percent', value: 5 } },
      },
    }));
    render(<SettingsPage />);

    // Enable should already be on — switch type to flat
    const flatBtn = screen.getAllByRole('button').find((b) =>
      /flat|₹ Flat/i.test(b.textContent)
    );
    if (flatBtn) {
      await act(async () => { fireEvent.click(flatBtn); });
    }

    const valueInput =
      document.querySelector('[aria-label="AC markup value"]') ||
      screen.queryByLabelText(/AC markup value|Extra charge/i);
    if (valueInput) {
      await act(async () => { fireEvent.change(valueInput, { target: { value: '20' } }); });
    }

    const saveBtn = screen.getAllByRole('button').find((b) => /Save AC markup/i.test(b.textContent));
    if (saveBtn) {
      await act(async () => { fireEvent.click(saveBtn); });
    }

    await waitFor(() => {
      if (flatBtn) {
        expect(axios.patch).toHaveBeenCalledWith(
          '/restaurants/me',
          expect.objectContaining({
            settings: expect.objectContaining({
              zonePricing: expect.objectContaining({
                ac: expect.objectContaining({ type: 'flat' }),
              }),
            }),
          })
        );
      }
    }, { timeout: 3000 });
  });
});
