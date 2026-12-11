// A station can claim whole menu categories and individual dishes, not just courses.
//
// A course is useless on most cafe menus — nearly every dish is course 5, so a
// course-only station cannot tell a latte from a sandwich. These pin the picker
// and, just as importantly, that opening a station to edit it does not quietly
// drop what it already claimed.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const patch = vi.fn(() => Promise.resolve({ data: {} }));
const MENU = [
  { _id: 'm1', name: 'Latte', category: 'Hot Coffee' },
  { _id: 'm2', name: 'Cold Brew', category: 'Cold Coffee' },
  { _id: 'm3', name: 'Club Sandwich', category: 'Sandwiches' },
];
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    patch: (...a) => patch(...a),
    get: (url) => Promise.resolve({ data: url.includes('/menu/items') ? MENU : {} }),
    post: () => Promise.resolve({ data: {} }),
  },
}));

import KitchenAbsorbedSection from '../sections/KitchenAbsorbedSection.jsx';

const show = (stations = []) => render(
  <KitchenAbsorbedSection
    restaurant={{
      _id: 'r1',
      flags: { kitchenBoardV2: true },
      settings: { kitchen: { mode: 'kds', railModeEnabled: false, autoFireBufferMinutes: 3, stations } },
    }}
    refetch={vi.fn()}
    notify={vi.fn()}
  />,
);

/** The stations array as it would be sent to the server right now. */
const savedStations = () => patch.mock.calls.at(-1)[1].settings.kitchen.stations;

beforeEach(() => patch.mockClear());

describe('picking what a station makes', () => {
  it('offers the menu categories once the form is open', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByText('+ Add Station'));
    expect(await screen.findByRole('button', { name: 'Hot Coffee' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sandwiches' })).toBeTruthy();
  });

  it('offers individual dishes, filtered by a search box', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByText('+ Add Station'));
    expect(await screen.findByRole('button', { name: /Latte/ })).toBeTruthy();

    await user.type(screen.getByPlaceholderText(/search dishes/i), 'sand');
    expect(screen.queryByRole('button', { name: /Latte/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Club Sandwich/ })).toBeTruthy();
  });

  it('saves the categories and dishes that were ticked', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByText('+ Add Station'));
    await user.type(screen.getByLabelText(/station name/i), 'Coffee');
    await user.click(await screen.findByRole('button', { name: 'Hot Coffee' }));
    await user.click(screen.getByRole('button', { name: /Club Sandwich/ }));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(screen.getByRole('button', { name: /save kitchen settings/i }));

    const [station] = savedStations();
    expect(station.name).toBe('Coffee');
    expect(station.categories).toEqual(['Hot Coffee']);
    expect(station.menuItemIds).toEqual(['m3']);
  });

  it('keeps courses working alongside them — the three are additive', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByText('+ Add Station'));
    await user.type(screen.getByLabelText(/station name/i), 'Coffee');
    await user.click(screen.getByRole('button', { name: 'Beverages' }));
    await user.click(await screen.findByRole('button', { name: 'Hot Coffee' }));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(screen.getByRole('button', { name: /save kitchen settings/i }));

    const [station] = savedStations();
    expect(station.courseOrders).toEqual([5]);
    expect(station.categories).toEqual(['Hot Coffee']);
  });

  it('says what each station claims in its row', async () => {
    show([{ name: 'Coffee', courseOrders: [], chefCount: 1, categories: ['Hot Coffee'], menuItemIds: ['m3'] }]);
    expect(await screen.findByText(/Hot Coffee/)).toBeTruthy();
    expect(screen.getByText(/1 dish/)).toBeTruthy();
  });
});

describe('editing a station does not throw away what it already had', () => {
  // saveStation rebuilt the entry from three fields, so every key it did not know
  // about vanished on save — including the printer the owner mapped in the KOT
  // routing screen, which has no other UI here to put it back.
  const existing = [{
    name: 'Coffee', courseOrders: [5], chefCount: 1,
    printerKey: 'kot-coffee', categories: ['Hot Coffee'], menuItemIds: ['m1'],
  }];

  it('keeps the printer mapping through an edit', async () => {
    const user = userEvent.setup();
    show(existing);
    await user.click(screen.getByText('Edit'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: /save kitchen settings/i }));
    expect(savedStations()[0].printerKey).toBe('kot-coffee');
  });

  it('keeps the categories and dishes through an edit', async () => {
    const user = userEvent.setup();
    show(existing);
    await user.click(screen.getByText('Edit'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: /save kitchen settings/i }));
    expect(savedStations()[0].categories).toEqual(['Hot Coffee']);
    expect(savedStations()[0].menuItemIds).toEqual(['m1']);
  });

  it('lets an edit actually remove a category', async () => {
    const user = userEvent.setup();
    show(existing);
    await user.click(screen.getByText('Edit'));
    await user.click(await screen.findByRole('button', { name: 'Hot Coffee' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: /save kitchen settings/i }));
    expect(savedStations()[0].categories).toEqual([]);
  });
});
