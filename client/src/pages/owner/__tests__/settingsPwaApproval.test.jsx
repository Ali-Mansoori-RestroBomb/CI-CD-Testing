// client/src/pages/owner/__tests__/settingsPwaApproval.test.jsx
//
// TDD tests for pwaOrderApproval toggle on SettingsPage.
//   1. SettingsPage renders "Require approval for customer orders" checkbox
//      reflecting restaurant.settings.pwaOrderApproval.
//   2. Toggling it and saving issues PATCH /restaurants/me with
//      { settings: { pwaOrderApproval: true } }.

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
  default: ({ label, value, onChange, type, min, max, id }) => (
    <div>
      {label && <label htmlFor={id}>{label}</label>}
      <input id={id} type={type || 'text'} value={value ?? ''} onChange={onChange} min={min} max={max} />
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
describe('SettingsPage — pwaOrderApproval toggle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axios.patch.mockResolvedValue({ data: {} });
  });

  it('renders the "Require approval for customer orders" checkbox unchecked when pwaOrderApproval is false', () => {
    useRestaurant.mockReturnValue(makeRestaurant({ settings: { pwaOrderApproval: false } }));
    render(<SettingsPage />);

    const checkbox = screen.getByRole('checkbox', { name: /Require approval for customer orders/i });
    expect(checkbox).toBeInTheDocument();
    expect(checkbox).not.toBeChecked();
  });

  it('renders the checkbox checked when pwaOrderApproval is true', () => {
    useRestaurant.mockReturnValue(makeRestaurant({ settings: { pwaOrderApproval: true } }));
    render(<SettingsPage />);

    const checkbox = screen.getByRole('checkbox', { name: /Require approval for customer orders/i });
    expect(checkbox).toBeChecked();
  });

  it('PATCHes /restaurants/me with settings.pwaOrderApproval: true when toggled on', async () => {
    useRestaurant.mockReturnValue(makeRestaurant({ settings: { pwaOrderApproval: false } }));
    render(<SettingsPage />);

    const checkbox = screen.getByRole('checkbox', { name: /Require approval for customer orders/i });

    await act(async () => {
      fireEvent.click(checkbox);
    });

    await waitFor(() => {
      expect(axios.patch).toHaveBeenCalledWith(
        '/restaurants/me',
        expect.objectContaining({
          settings: expect.objectContaining({ pwaOrderApproval: true }),
        }),
      );
    });
  });

  it('PATCHes /restaurants/me with settings.pwaOrderApproval: false when toggled off', async () => {
    useRestaurant.mockReturnValue(makeRestaurant({ settings: { pwaOrderApproval: true } }));
    render(<SettingsPage />);

    const checkbox = screen.getByRole('checkbox', { name: /Require approval for customer orders/i });

    await act(async () => {
      fireEvent.click(checkbox);
    });

    await waitFor(() => {
      expect(axios.patch).toHaveBeenCalledWith(
        '/restaurants/me',
        expect.objectContaining({
          settings: expect.objectContaining({ pwaOrderApproval: false }),
        }),
      );
    });
  });

  it('does not render the toggle for cloud_kitchen segment', () => {
    useRestaurant.mockReturnValue(makeRestaurant({ segment: 'cloud_kitchen' }));
    render(<SettingsPage />);

    const checkbox = screen.queryByRole('checkbox', { name: /Require approval for customer orders/i });
    expect(checkbox).not.toBeInTheDocument();
  });
});
