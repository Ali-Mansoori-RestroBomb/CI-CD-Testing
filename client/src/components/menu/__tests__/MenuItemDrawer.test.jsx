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
  open: true, restaurant: { _id: 'r1', segment: 'restro', settings: {} },
  categories: ['Starters'], items: [], preparations: [], labels: {
    todaysSpecial: 'TS', chefSpecial: 'CS', prepTime: 'Prep', course: 'Course', station: 'Station',
    starters: 'Starters', mainCourse: 'Mains', riceBread: 'Rice/Bread', desserts: 'Desserts', beverages: 'Beverages',
  }, flags,
};

beforeEach(() => { axios.post.mockClear(); axios.patch.mockClear(); });

describe('MenuItemDrawer', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<MenuItemDrawer {...baseProps} open={false} mode="create" item={null} onClose={() => {}} onSaved={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it('creates a new item (POST) with the entered fields', async () => {
    const onSaved = vi.fn();
    render(<MenuItemDrawer {...baseProps} mode="create" item={null} onClose={() => {}} onSaved={onSaved} />);
    await userEvent.type(screen.getByLabelText(/category/i), 'Starters');
    await userEvent.type(screen.getByLabelText(/^name$/i), 'Paneer Tikka');
    await userEvent.type(screen.getByLabelText('Price (₹)'), '220');
    fireEvent.submit(screen.getByRole('button', { name: /^add$/i }).closest('form'));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const [url, payload] = axios.post.mock.calls[0];
    expect(url).toContain('/restaurants/r1/menu/items');
    expect(payload).toMatchObject({ name: 'Paneer Tikka', category: 'Starters', price: 220 });
    expect(onSaved).toHaveBeenCalled();
  });

  it('seeds fields in edit mode and PATCHes', async () => {
    const onSaved = vi.fn();
    const item = { _id: 'm1', name: 'Dal', category: 'Starters', price: 180, isVeg: true, priceVariants: [] };
    render(<MenuItemDrawer {...baseProps} mode="edit" item={item} onClose={() => {}} onSaved={onSaved} />);
    expect(screen.getByDisplayValue('Dal')).toBeInTheDocument();
    fireEvent.submit(screen.getByRole('button', { name: /^save$/i }).closest('form'));
    await waitFor(() => expect(axios.patch).toHaveBeenCalled());
    expect(axios.patch.mock.calls[0][0]).toContain('/menu/items/m1');
  });

  it('removing the last add-on group sends modifierGroups: [] (not omitted) on save', async () => {
    // Regression: the payload builder used to collapse an empty modifierGroups
    // array to `undefined`, which JSON.stringify drops from the request body
    // entirely — so removing the last group and saving looked successful (200)
    // but silently left the old group in place server-side, because the server
    // never received a modifierGroups key to act on.
    const onSaved = vi.fn();
    const item = {
      _id: 'm2', name: 'Omelette', category: 'Starters', price: 100, priceVariants: [],
      modifierGroups: [{
        id: 'g_existing', name: 'Extra', required: false, min: 0, max: 2,
        options: [{ id: 'opt_mayo', label: 'mayo', priceAdjust: 20 }],
      }],
    };
    render(<MenuItemDrawer {...baseProps} mode="edit" item={item} onClose={() => {}} onSaved={onSaved} />);
    await userEvent.click(screen.getByRole('button', { name: /remove group extra/i }));
    fireEvent.submit(screen.getByRole('button', { name: /^save$/i }).closest('form'));
    await waitFor(() => expect(axios.patch).toHaveBeenCalled());
    const payload = axios.patch.mock.calls[0][1];
    expect(payload).toHaveProperty('modifierGroups');
    expect(payload.modifierGroups).toEqual([]);
  });

  it('confirms discard on dirty close', async () => {
    const onClose = vi.fn();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<MenuItemDrawer {...baseProps} mode="create" item={null} onClose={onClose} onSaved={() => {}} />);
    await userEvent.type(screen.getByLabelText(/^name$/i), 'X');
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});

describe('the per-dish Station field is retired', () => {
  // A station now names the dishes it makes, from the Kitchen Stations editor.
  // Assigning from both ends is two mechanisms for one idea, and when they
  // disagreed nobody could tell which won. This end goes.
  const withStations = {
    ...baseProps,
    restaurant: {
      _id: 'r1', segment: 'restro',
      settings: { kitchen: { stations: [{ name: 'Tandoor', courseOrders: [1], chefCount: 2 }] } },
    },
  };

  it('offers no Station picker, even for an outlet that has stations', () => {
    // Queried by its visible text, not by label: the <label> was never associated
    // with the <select>, so getByLabelText finds nothing whether the field is
    // there or not and would pass against the un-removed field.
    render(<MenuItemDrawer {...withStations} mode="create" item={null} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.queryByText(/Station \(optional\)/)).toBeNull();
  });

  it('stops sending stationName when saving a dish that carried one', async () => {
    const item = { _id: 'm1', name: 'Dal', category: 'Starters', price: 180, priceVariants: [], stationName: 'Tandoor' };
    render(<MenuItemDrawer {...withStations} mode="edit" item={item} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.submit(screen.getByRole('button', { name: /^save$/i }).closest('form'));
    await waitFor(() => expect(axios.patch).toHaveBeenCalled());
    expect(axios.patch.mock.calls[0][1]).not.toHaveProperty('stationName');
  });
});
