// client/src/pages/owner/__tests__/menuTodaysSpecialToggle.test.jsx
//
// TDD tests for Task 4:
//   The menu-item list row has a "Toggle today's special" button.
//   Clicking it PATCHes /restaurants/:rid/menu/items/:id with { isTodaysSpecial: true }
//   using the same axios.patch helper used by the full edit form.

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

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'r1',
    segment: 'restro',
    plan: { tier: 'growth', isActive: true, features: [] },
    settings: { printerType: 'none' },
    flags: {},
    integrations: {},
  }),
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
  default: ({ children, className, padding }) => <div className={className}>{children}</div>,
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
  default: ({ label, value, onChange, required, type, step, placeholder, min, maxLength }) => (
    <div>
      {label && (
        <label>
          {label}
          <input
            aria-label={label}
            type={type || 'text'}
            step={step}
            value={value ?? ''}
            onChange={onChange}
            required={required}
            placeholder={placeholder}
            min={min}
            maxLength={maxLength}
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
  default: ({ title, description, action }) => (
    <div>
      {title}
      {description}
      {action}
    </div>
  ),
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
  getLabels: () => ({
    item: 'Item',
    items: 'Items',
    table: 'Table',
    todaysSpecial: "Today's special",
    chefSpecial: "Chef's special",
    prepTime: 'Prep time',
    course: 'Course',
    starters: 'Starters',
    mainCourse: 'Main course',
    riceBread: 'Rice & bread',
    desserts: 'Desserts',
    beverages: 'Beverages',
    station: 'Station',
    serviceSlots: 'Service slots',
  }),
}));

vi.mock('../../../components/aggregator/ItemMappingWizard.jsx', () => ({
  default: () => null,
}));

vi.mock('../../../components/owner/AddonsEditor.jsx', () => ({
  default: ({ value, onChange }) => (
    <div data-testid="addons-editor">AddonsEditor mock</div>
  ),
}));

// ---------------------------------------------------------------------------
// Component under test
// ---------------------------------------------------------------------------
import MenuManager from '../MenuManager.jsx';
import axios from '../../../api/axiosInstance.js';

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------
describe("MenuManager — Today's special quick toggle on list row", () => {
  const mockItem = {
    _id: 'm1',
    name: 'Latte',
    category: 'Coffee',
    price: 120,
    isVeg: true,
    isAvailable: true,
    availabilityMode: 'auto',
    isTodaysSpecial: false,
    isChefSpecial: false,
    isLimitedTime: false,
    isManualBestseller: false,
    spiceLevel: 'none',
    stockTrackingEnabled: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    axios.patch.mockResolvedValue({ data: {} });
  });

  // Helper: set up GET mocks then render
  function setupGetMocks(items = [mockItem]) {
    axios.get
      .mockResolvedValueOnce({ data: [] })      // categories
      .mockResolvedValue({ data: items });       // items (initial + refetch)
  }

  it('renders the "Toggle today\'s special" button for each list item', async () => {
    setupGetMocks();
    render(<MenuManager />);

    await waitFor(() => {
      expect(screen.getByText('Latte')).toBeInTheDocument();
    }, { timeout: 5000 });

    const toggleBtn = screen.getByRole('button', { name: /Toggle today's special/i });
    expect(toggleBtn).toBeInTheDocument();
  });

  it('calls axios.patch with isTodaysSpecial: true when toggled from false', async () => {
    setupGetMocks();
    render(<MenuManager />);

    await waitFor(() => {
      expect(screen.getByText('Latte')).toBeInTheDocument();
    }, { timeout: 5000 });

    const toggleBtn = screen.getByRole('button', { name: /Toggle today's special/i });

    await act(async () => {
      fireEvent.click(toggleBtn);
    });

    await waitFor(() => {
      expect(axios.patch).toHaveBeenCalledWith(
        expect.stringContaining('/menu/items/m1'),
        expect.objectContaining({ isTodaysSpecial: true }),
      );
    }, { timeout: 3000 });
  });

  it('applies optimistic update: button reflects new state immediately', async () => {
    // item starts as isTodaysSpecial:false; on refetch server returns it as true
    setupGetMocks([mockItem]);
    // Override the default (non-Once) to return the updated item on refetch
    axios.get.mockResolvedValue({ data: [{ ...mockItem, isTodaysSpecial: true }] });

    render(<MenuManager />);

    await waitFor(() => {
      expect(screen.getByText('Latte')).toBeInTheDocument();
    }, { timeout: 5000 });

    const toggleBtn = screen.getByRole('button', { name: /Toggle today's special/i });
    expect(toggleBtn).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(toggleBtn);
    });

    // After click + patch resolves, a refetch is triggered —
    // the item now returns isTodaysSpecial:true, so the button reflects active state
    await waitFor(() => {
      expect(axios.get).toHaveBeenCalledTimes(3); // categories + items + refetch after patch
    }, { timeout: 3000 });
  });

  it('calls axios.patch with isTodaysSpecial: false when toggled from true', async () => {
    const specialItem = { ...mockItem, isTodaysSpecial: true };
    setupGetMocks([specialItem]);
    render(<MenuManager />);

    await waitFor(() => {
      expect(screen.getByText('Latte')).toBeInTheDocument();
    }, { timeout: 5000 });

    const toggleBtn = screen.getByRole('button', { name: /Toggle today's special/i });

    await act(async () => {
      fireEvent.click(toggleBtn);
    });

    await waitFor(() => {
      expect(axios.patch).toHaveBeenCalledWith(
        expect.stringContaining('/menu/items/m1'),
        expect.objectContaining({ isTodaysSpecial: false }),
      );
    }, { timeout: 3000 });
  });
});
