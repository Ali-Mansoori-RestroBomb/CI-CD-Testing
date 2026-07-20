/**
 * Task 4 — Remaining inline section components (TDD: write test first, then implement).
 *
 * Smoke-renders each of the 6 new sections with a mocked restaurant prop.
 * Verifies primary controls are present and API interactions are wired correctly.
 *
 * Sections under test:
 *   FastPosTogglesSection  — two checkboxes; save calls save() with both flags
 *   ZonePricingSection     — AC markup checkbox renders
 *   DeliveryAreaSection    — radius / pincode controls render
 *   BrowserPushSection     — enable push button renders
 *   ActiveSessionsSection  — loads sessions via getSessions(); lists them
 *   CurrentPlanSection     — shows the plan name from getSegmentPlanName()
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// ---------------------------------------------------------------------------
// Module mocks — hoisted by vitest (ESM-safe)
// ---------------------------------------------------------------------------

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    patch: vi.fn().mockResolvedValue({}),
    post: vi.fn().mockResolvedValue({}),
    get: vi.fn().mockResolvedValue({ data: [] }),
    delete: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../../../../api/sessions.js', () => ({
  getSessions: vi.fn().mockResolvedValue([
    {
      sessionId: 'sess1',
      userId: 'u1',
      userName: 'Sahil Shah',
      userRole: 'owner',
      browser: 'Chrome',
      deviceType: 'desktop',
      ip: '127.0.0.1',
      lastActive: new Date().toISOString(),
      isCurrentSession: false,
    },
  ]),
  revokeSession: vi.fn().mockResolvedValue({}),
}));

vi.mock('../../../../utils/ownerPush.js', () => ({
  isPushSupported: vi.fn().mockReturnValue(true),
  getNotificationPermission: vi.fn().mockReturnValue('default'),
  subscribeForNewOrderNotifications: vi.fn().mockResolvedValue({ ok: true }),
  OWNER_PUSH_DEVICE_OK_KEY: 'rb-dashboard-push-device-ok',
}));

import FastPosTogglesSection from '../sections/FastPosTogglesSection.jsx';
import ZonePricingSection from '../sections/ZonePricingSection.jsx';
import DeliveryAreaSection from '../sections/DeliveryAreaSection.jsx';
import BrowserPushSection from '../sections/BrowserPushSection.jsx';
import ActiveSessionsSection from '../sections/ActiveSessionsSection.jsx';
import CurrentPlanSection from '../sections/CurrentPlanSection.jsx';
import FastKeysSection from '../sections/FastKeysSection.jsx';

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const baseRestaurant = {
  _id: 'r1',
  segment: 'restro',
  plan: { tier: 'growth', isActive: true },
  settings: {
    fastPos: { captureCustomer: true, showImages: false },
    zonePricing: { ac: null },
    deliveryEnabled: true,
    deliveryAreaMode: 'radius',
    deliveryRadius: 5,
    outsideRadiusPolicy: 'block',
    deliveryCharge: 0,
    deliveryBufferMinutes: 20,
    minutesPerKm: 4,
    serviceablePinCodes: [],
  },
  location: { coordinates: [] },
};

// ---------------------------------------------------------------------------
// FastPosTogglesSection
// ---------------------------------------------------------------------------

describe('FastPosTogglesSection', () => {
  let save, notify, refetch;

  beforeEach(() => {
    save = vi.fn().mockResolvedValue(undefined);
    notify = vi.fn();
    refetch = vi.fn();
  });

  it('renders the toggle checkboxes (capture customer, images, offers-on-settle)', () => {
    render(
      <FastPosTogglesSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={refetch}
      />,
    );
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(3);
    expect(screen.getByLabelText(/show offers on the settle sheet/i)).toBeChecked(); // default on
  });

  it('toggling offers-on-settle saves the full fastPos object with showOffersOnSettle=false', () => {
    render(
      <FastPosTogglesSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={refetch}
      />,
    );
    fireEvent.click(screen.getByLabelText(/show offers on the settle sheet/i));
    expect(save).toHaveBeenCalledWith({
      settings: { fastPos: expect.objectContaining({ showOffersOnSettle: false, captureCustomer: expect.any(Boolean) }) },
    });
  });

  it('captureCustomer checkbox is checked based on restaurant prop', () => {
    render(
      <FastPosTogglesSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={refetch}
      />,
    );
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes[0]).toBeChecked();   // captureCustomer = true
    expect(checkboxes[1]).not.toBeChecked(); // showImages = false
  });

  it('toggling captureCustomer calls save with both fastPos flags', async () => {
    render(
      <FastPosTogglesSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={refetch}
      />,
    );
    const [captureCheckbox] = screen.getAllByRole('checkbox');
    fireEvent.click(captureCheckbox);

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({
          fastPos: expect.objectContaining({
            captureCustomer: false,
            showImages: false,
          }),
        }),
      }),
    );
  });

  it('toggling showImages calls save with both fastPos flags', async () => {
    render(
      <FastPosTogglesSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={refetch}
      />,
    );
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[1]); // showImages toggle

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({
          fastPos: expect.objectContaining({
            captureCustomer: true,
            showImages: true,
          }),
        }),
      }),
    );
  });

  it('shows descriptive label text for both toggles', () => {
    render(
      <FastPosTogglesSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={refetch}
      />,
    );
    expect(screen.getByText(/capture customer name/i)).toBeInTheDocument();
    expect(screen.getByText(/show item images/i)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// ZonePricingSection
// ---------------------------------------------------------------------------

describe('ZonePricingSection', () => {
  let save, notify, refetch;

  beforeEach(() => {
    save = vi.fn().mockResolvedValue(undefined);
    notify = vi.fn();
    refetch = vi.fn();
  });

  it('renders the Enable AC markup checkbox', () => {
    render(
      <ZonePricingSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={refetch}
      />,
    );
    expect(screen.getByRole('checkbox')).toBeInTheDocument();
  });

  it('AC markup checkbox is unchecked when zonePricing.ac is null', () => {
    render(
      <ZonePricingSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={refetch}
      />,
    );
    expect(screen.getByRole('checkbox')).not.toBeChecked();
  });

  it('shows type and value inputs when AC is enabled', () => {
    const r = {
      ...baseRestaurant,
      settings: { ...baseRestaurant.settings, zonePricing: { ac: { type: 'percent', value: 10 } } },
    };
    render(
      <ZonePricingSection restaurant={r} save={save} notify={notify} refetch={refetch} />,
    );
    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(screen.getByRole('group')).toBeInTheDocument(); // type button group
  });

  it('renders the Save AC markup button', () => {
    render(
      <ZonePricingSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={refetch}
      />,
    );
    expect(screen.getByRole('button', { name: /save ac markup/i })).toBeInTheDocument();
  });

  it('clicking Save AC markup calls save with the AC payload', async () => {
    const r = {
      ...baseRestaurant,
      settings: { ...baseRestaurant.settings, zonePricing: { ac: { type: 'percent', value: 10 } } },
    };
    render(
      <ZonePricingSection restaurant={r} save={save} notify={notify} refetch={refetch} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /save ac markup/i }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({
          zonePricing: expect.objectContaining({
            ac: expect.objectContaining({ type: 'percent', value: 10 }),
          }),
        }),
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// DeliveryAreaSection
// ---------------------------------------------------------------------------

describe('DeliveryAreaSection', () => {
  let notify, refetch;

  beforeEach(() => {
    notify = vi.fn();
    refetch = vi.fn();
  });

  it('renders the delivery area mode buttons', () => {
    render(
      <DeliveryAreaSection
        restaurant={baseRestaurant}
        refetch={refetch}
        notify={notify}
      />,
    );
    expect(screen.getByRole('button', { name: /radius/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /pin codes/i })).toBeInTheDocument();
  });

  it('shows delivery radius input in radius mode', () => {
    render(
      <DeliveryAreaSection
        restaurant={baseRestaurant}
        refetch={refetch}
        notify={notify}
      />,
    );
    expect(screen.getByLabelText(/delivery radius/i)).toBeInTheDocument();
  });

  it('renders the Save delivery settings button', () => {
    render(
      <DeliveryAreaSection
        restaurant={baseRestaurant}
        refetch={refetch}
        notify={notify}
      />,
    );
    expect(screen.getByRole('button', { name: /save delivery/i })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// BrowserPushSection
// ---------------------------------------------------------------------------

describe('BrowserPushSection', () => {
  let notify, refetch;

  beforeEach(() => {
    notify = vi.fn();
    refetch = vi.fn();
  });

  it('renders the enable notifications button when push is supported', () => {
    render(
      <BrowserPushSection
        restaurant={baseRestaurant}
        refetch={refetch}
        notify={notify}
      />,
    );
    expect(
      screen.getByRole('button', { name: /enable new order notifications/i }),
    ).toBeInTheDocument();
  });

  it('shows current permission status text', () => {
    render(
      <BrowserPushSection
        restaurant={baseRestaurant}
        refetch={refetch}
        notify={notify}
      />,
    );
    expect(screen.getByText(/permission/i)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// ActiveSessionsSection
// ---------------------------------------------------------------------------

describe('ActiveSessionsSection', () => {
  it('renders without crashing', () => {
    render(<ActiveSessionsSection restaurant={baseRestaurant} />);
    // Initial loading state or sessions list
    expect(document.body).not.toBeEmptyDOMElement();
  });

  it('loads and lists active sessions', async () => {
    render(<ActiveSessionsSection restaurant={baseRestaurant} />);
    // Wait for getSessions to resolve
    await waitFor(() => {
      expect(screen.getByText(/sahil shah/i)).toBeInTheDocument();
    });
  });

  it('shows the Remove button for non-current sessions', async () => {
    render(<ActiveSessionsSection restaurant={baseRestaurant} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /remove/i })).toBeInTheDocument();
    });
  });
});

// ---------------------------------------------------------------------------
// CurrentPlanSection
// ---------------------------------------------------------------------------

describe('CurrentPlanSection', () => {
  it('renders the plan name', () => {
    render(<CurrentPlanSection restaurant={baseRestaurant} />);
    // getSegmentPlanName({ segment: 'restro', plan: { tier: 'growth' } }) → 'Restaurant Growth'
    expect(screen.getByText(/growth/i)).toBeInTheDocument();
  });

  it('shows (inactive) when plan is not active', () => {
    const r = { ...baseRestaurant, plan: { tier: 'growth', isActive: false } };
    render(<CurrentPlanSection restaurant={r} />);
    expect(screen.getByText(/inactive/i)).toBeInTheDocument();
  });

  it('handles missing restaurant gracefully', () => {
    render(<CurrentPlanSection restaurant={null} />);
    expect(screen.getByText(/unknown/i)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// FastKeysSection
// ---------------------------------------------------------------------------

describe('FastKeysSection', () => {
  let save;

  beforeEach(() => {
    save = vi.fn().mockResolvedValue(undefined);
    // axios.get mock is set globally as vi.fn().mockResolvedValue({ data: [] })
    // Override it per test where we need menu items.
  });

  it('does NOT show "No menu items found" when menu items are returned', async () => {
    const axios = (await import('../../../../api/axiosInstance.js')).default;
    axios.get.mockResolvedValueOnce({
      data: [
        { _id: 'item1', name: 'Espresso' },
        { _id: 'item2', name: 'Latte' },
      ],
    });

    render(
      <FastKeysSection
        save={save}
        restaurant={{ _id: 'r1', settings: { fastKeys: {} } }}
      />,
    );

    await waitFor(() => {
      expect(screen.queryByText(/no menu items found/i)).not.toBeInTheDocument();
    });
  });

  it('renders a key-assignment row for each fetched menu item', async () => {
    const axios = (await import('../../../../api/axiosInstance.js')).default;
    axios.get.mockResolvedValueOnce({
      data: [
        { _id: 'item1', name: 'Espresso' },
        { _id: 'item2', name: 'Latte' },
      ],
    });

    render(
      <FastKeysSection
        save={save}
        restaurant={{ _id: 'r1', settings: { fastKeys: {} } }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Espresso')).toBeInTheDocument();
      expect(screen.getByText('Latte')).toBeInTheDocument();
    });

    // FastKeysSettings renders one textbox per item for the key assignment
    const inputs = screen.getAllByRole('textbox', { name: /keyboard shortcut/i });
    expect(inputs).toHaveLength(2);
  });

  it('fetches from the correct endpoint using restaurantId', async () => {
    const axios = (await import('../../../../api/axiosInstance.js')).default;
    axios.get.mockResolvedValueOnce({
      data: [{ _id: 'item1', name: 'Cappuccino' }],
    });

    render(
      <FastKeysSection
        save={save}
        restaurant={{ _id: 'rest-42', settings: {} }}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText('Cappuccino')).toBeInTheDocument(),
    );

    expect(axios.get).toHaveBeenCalledWith(
      expect.stringContaining('/restaurants/rest-42/menu/items'),
    );
  });
});
