import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: {} })), patch: vi.fn(() => Promise.resolve({ data: {} })) },
}));
import axios from '../../../api/axiosInstance.js';
import MenuItemDrawer from '../MenuItemDrawer.jsx';

const flags = { isCafe: false, isCafeOrQsr: false, isRestroLike: true, isCloudKitchen: false, canInventory: false, canFixedCombo: false };
const baseProps = {
  open: true, restaurant: { _id: 'r1', segment: 'restro', settings: { deliveryEnabled: true } },
  categories: ['Starters'], items: [], preparations: [], labels: {
    todaysSpecial: 'TS', chefSpecial: 'CS', prepTime: 'Prep', course: 'Course', station: 'Station',
    starters: 'Starters', mainCourse: 'Mains', riceBread: 'Rice/Bread', desserts: 'Desserts', beverages: 'Beverages',
  }, flags,
};

const noop = () => {};

// Hoisted rather than inline: the drawer re-seeds its form whenever the `item`
// identity changes, so a literal in JSX would re-run that effect every render.
const PLAIN_ITEM = { _id: 'm1', name: 'Old Item', category: 'Starters', price: 100 };
const RESTRICTED_ITEM = {
  _id: 'm2', name: 'Sizzler', category: 'Starters', price: 580,
  serviceTypes: ['takeaway', 'delivery'],
};
beforeEach(() => { axios.post.mockClear(); axios.patch.mockClear(); });

/**
 * Reveal the "where it's sold" panel.
 *
 * Idempotent on purpose: the drawer opens this section itself in EDIT mode
 * (MenuItemDrawer.jsx:179), so an unconditional click would close it and the
 * toggles would vanish.
 */
async function openVisibility() {
  if (screen.queryByText('Available for')) return;
  await userEvent.click(screen.getByRole('button', { name: /where it's sold/i }));
}

describe('service type toggles', () => {
  it('offers all three, all ticked, for a new item', async () => {
    render(<MenuItemDrawer {...baseProps} mode="create" item={null} onClose={noop} onSaved={noop} />);
    await openVisibility();
    for (const label of ['Dine-in', 'Takeaway', 'Delivery']) {
      expect(screen.getByLabelText(label)).toBeChecked();
    }
  });

  it('sends serviceTypes: null when all three stay ticked', async () => {
    // An unrestricted item must keep NO field, not a full array — otherwise
    // "absent means all three" quietly becomes "absent OR full array".
    render(<MenuItemDrawer {...baseProps} mode="create" item={null} onClose={noop} onSaved={noop} />);
    await userEvent.type(screen.getByLabelText(/category/i), 'Starters');
    await userEvent.type(screen.getByLabelText(/^name$/i), 'Pav Bhaji');
    await userEvent.type(screen.getByLabelText('Price (₹)'), '120');
    fireEvent.submit(screen.getByRole('button', { name: /^add$/i }).closest('form'));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1].serviceTypes).toBeNull();
  });

  it('sends the subset when one is unticked', async () => {
    render(<MenuItemDrawer {...baseProps} mode="create" item={null} onClose={noop} onSaved={noop} />);
    await userEvent.type(screen.getByLabelText(/category/i), 'Starters');
    await userEvent.type(screen.getByLabelText(/^name$/i), 'Sizzler');
    await userEvent.type(screen.getByLabelText('Price (₹)'), '580');
    await openVisibility();
    await userEvent.click(screen.getByLabelText('Dine-in'));
    fireEvent.submit(screen.getByRole('button', { name: /^add$/i }).closest('form'));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1].serviceTypes).toEqual(['takeaway', 'delivery']);
  });

  it('keeps canonical order however the boxes are clicked', async () => {
    // Rebuilt from SERVICE_TYPES rather than appended, so re-ticking Dine-in
    // last does not store it last.
    render(<MenuItemDrawer {...baseProps} mode="create" item={null} onClose={noop} onSaved={noop} />);
    await userEvent.type(screen.getByLabelText(/category/i), 'Starters');
    await userEvent.type(screen.getByLabelText(/^name$/i), 'Thali');
    await userEvent.type(screen.getByLabelText('Price (₹)'), '200');
    await openVisibility();
    await userEvent.click(screen.getByLabelText('Dine-in'));   // off
    await userEvent.click(screen.getByLabelText('Delivery'));  // off
    await userEvent.click(screen.getByLabelText('Dine-in'));   // back on, last
    fireEvent.submit(screen.getByRole('button', { name: /^add$/i }).closest('form'));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1].serviceTypes).toEqual(['dine_in', 'takeaway']);
  });

  it('an existing item with no serviceTypes shows every box ticked', async () => {
    render(
      <MenuItemDrawer
        {...baseProps}
        mode="edit"
        item={PLAIN_ITEM}
        onClose={noop}
        onSaved={noop}
      />
    );
    await openVisibility();
    for (const label of ['Dine-in', 'Takeaway', 'Delivery']) {
      expect(screen.getByLabelText(label)).toBeChecked();
    }
  });

  it('an existing restricted item shows only its own channels', async () => {
    render(
      <MenuItemDrawer
        {...baseProps}
        mode="edit"
        item={RESTRICTED_ITEM}
        onClose={noop}
        onSaved={noop}
      />
    );
    await openVisibility();
    expect(screen.getByLabelText('Dine-in')).not.toBeChecked();
    expect(screen.getByLabelText('Takeaway')).toBeChecked();
    expect(screen.getByLabelText('Delivery')).toBeChecked();
  });

  it('blocks saving when none are ticked, and says what to do instead', async () => {
    render(<MenuItemDrawer {...baseProps} mode="create" item={null} onClose={noop} onSaved={noop} />);
    await openVisibility();
    for (const label of ['Dine-in', 'Takeaway', 'Delivery']) {
      await userEvent.click(screen.getByLabelText(label));
    }
    expect(screen.getByRole('button', { name: /^add$/i })).toBeDisabled();
    expect(screen.getByText(/mark it unavailable instead/i)).toBeInTheDocument();
  });

  // Kill your cravings has settings.deliveryEnabled false — asking its owner
  // about delivery is noise, and a delivery box they can untick would quietly
  // configure a channel they do not run.
  describe('a store that does not offer delivery', () => {
    const noDelivery = {
      ...baseProps,
      restaurant: { _id: 'r2', segment: 'cafe', settings: { deliveryEnabled: false } },
    };

    it('offers only Dine-in and Takeaway', async () => {
      render(<MenuItemDrawer {...noDelivery} mode="create" item={null} onClose={noop} onSaved={noop} />);
      await openVisibility();
      expect(screen.getByLabelText('Dine-in')).toBeInTheDocument();
      expect(screen.getByLabelText('Takeaway')).toBeInTheDocument();
      expect(screen.queryByLabelText('Delivery')).toBeNull();
    });

    it('still stores an unrestricted item as null', async () => {
      render(<MenuItemDrawer {...noDelivery} mode="create" item={null} onClose={noop} onSaved={noop} />);
      await userEvent.type(screen.getByLabelText(/category/i), 'Starters');
      await userEvent.type(screen.getByLabelText(/^name$/i), 'Pav Bhaji');
      await userEvent.type(screen.getByLabelText('Price (₹)'), '120');
      fireEvent.submit(screen.getByRole('button', { name: /^add$/i }).closest('form'));
      await waitFor(() => expect(axios.post).toHaveBeenCalled());
      expect(axios.post.mock.calls[0][1].serviceTypes).toBeNull();
    });

    it('mirrors delivery onto takeaway, so enabling delivery later needs no rework', async () => {
      // Untick Dine-in: the dish is packed-only, and delivery follows takeaway.
      render(<MenuItemDrawer {...noDelivery} mode="create" item={null} onClose={noop} onSaved={noop} />);
      await userEvent.type(screen.getByLabelText(/category/i), 'Starters');
      await userEvent.type(screen.getByLabelText(/^name$/i), 'Sizzler');
      await userEvent.type(screen.getByLabelText('Price (₹)'), '580');
      await openVisibility();
      await userEvent.click(screen.getByLabelText('Dine-in'));
      fireEvent.submit(screen.getByRole('button', { name: /^add$/i }).closest('form'));
      await waitFor(() => expect(axios.post).toHaveBeenCalled());
      expect(axios.post.mock.calls[0][1].serviceTypes).toEqual(['takeaway', 'delivery']);
    });

    it('drops delivery with takeaway, so a dine-in-only dish never leaks out', async () => {
      render(<MenuItemDrawer {...noDelivery} mode="create" item={null} onClose={noop} onSaved={noop} />);
      await userEvent.type(screen.getByLabelText(/category/i), 'Starters');
      await userEvent.type(screen.getByLabelText(/^name$/i), 'Thali');
      await userEvent.type(screen.getByLabelText('Price (₹)'), '200');
      await openVisibility();
      await userEvent.click(screen.getByLabelText('Takeaway'));
      fireEvent.submit(screen.getByRole('button', { name: /^add$/i }).closest('form'));
      await waitFor(() => expect(axios.post).toHaveBeenCalled());
      expect(axios.post.mock.calls[0][1].serviceTypes).toEqual(['dine_in']);
    });
  });
});
