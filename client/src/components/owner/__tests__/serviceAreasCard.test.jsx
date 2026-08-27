// An owner should never type an area name: it must match Table.floorOrWing exactly
// or it routes nothing, so the list is seeded from the tables themselves.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const patch = vi.fn(() => Promise.resolve({ data: {} }));
const TABLES = [
  { _id: 't1', tableNumber: 1, floorOrWing: 'AC Hall 1' },
  { _id: 't2', tableNumber: 2, floorOrWing: 'AC Hall 1' },
  { _id: 't3', tableNumber: 3, floorOrWing: 'AC Hall 2' },
  { _id: 't4', tableNumber: 4 },
];
// Tables for the "fresh outlet" case below: none of them carry a floorOrWing at
// all. Keyed off the restaurant id in the request URL so the "has areas" and
// "has no areas" cases stay genuinely distinct mocked responses, rather than one
// fixture that always has areas regardless of which case is under test.
const NO_AREA_TABLES = [
  { _id: 't5', tableNumber: 5 },
  { _id: 't6', tableNumber: 6 },
];
vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    patch: (...a) => patch(...a),
    get: (url) => Promise.resolve({
      data: { tables: url.includes('r-empty') ? NO_AREA_TABLES : TABLES },
    }),
    post: () => Promise.resolve({ data: {} }),
  },
}));

import ServiceAreasCard from '../ServiceAreasCard.jsx';

const restaurant = (serviceAreas = []) => ({
  _id: 'r1',
  flags: { areaPrinterRouting: true },
  settings: {
    serviceAreas,
    kitchen: { stations: [{ name: 'Kitchen', courseOrders: [2], chefCount: 2 }] },
  },
});

const show = (areas) => render(
  <ServiceAreasCard restaurant={restaurant(areas)} onSaved={vi.fn()} />,
);

beforeEach(() => patch.mockClear());

describe('ServiceAreasCard', () => {
  it('lists every area the outlet\'s tables mention, without duplicates', async () => {
    show();
    expect(await screen.findByRole('heading', { name: 'AC Hall 1' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'AC Hall 2' })).toBeTruthy();
    expect(screen.getAllByRole('heading', { name: 'AC Hall 1' })).toHaveLength(1);
  });

  it('offers bill and kitchen printers plus every station', async () => {
    show();
    const select = await screen.findByLabelText('Bill printer for AC Hall 1');
    const options = [...select.querySelectorAll('option')].map((o) => o.textContent);
    expect(options).toContain('Counter / bill');
    expect(options).toContain('Main kitchen KOT');
    expect(options).toContain('Kitchen');
  });

  it('saves the chosen printers for an area', async () => {
    const user = userEvent.setup();
    show();
    const select = await screen.findByLabelText('Bill printer for AC Hall 1');
    await user.selectOptions(select, 'kot-kitchen');
    await user.click(screen.getByRole('button', { name: /save service areas/i }));

    await waitFor(() => expect(patch).toHaveBeenCalled());
    const sent = patch.mock.calls.at(-1)[1].settings.serviceAreas;
    expect(sent.find((a) => a.name === 'AC Hall 1').billPrinterKey).toBe('kot-kitchen');
  });

  it('shows an area already configured with its saved printer selected', async () => {
    show([{ name: 'AC Hall 1', billPrinterKey: 'kot-kitchen' }]);
    const select = await screen.findByLabelText('Bill printer for AC Hall 1');
    expect(select.value).toBe('kot-kitchen');
  });

  it('explains itself when no table has an area yet', async () => {
    // RULING (deviates from the brief): the brief's version of this test relied
    // on the module-level axios mock, which always returns tables WITH a
    // floorOrWing — so it would pass whether or not the empty state existed.
    // Here the restaurant id 'r-empty' drives the mock's `get` to a fixture of
    // tables that carry no floorOrWing at all, so this genuinely exercises the
    // "no areas found" branch and fails without it.
    render(
      <ServiceAreasCard restaurant={{ ...restaurant(), _id: 'r-empty' }} onSaved={vi.fn()} />,
    );
    // Tables without floorOrWing contribute nothing, so a fresh outlet sees guidance
    // rather than an empty box with a Save button.
    expect(await screen.findByText(/set a floor or wing on your tables/i)).toBeTruthy();
  });
});

/**
 * Counters can never be discovered from the tables.
 *
 * Every counter order in the product is assigned the outlet's single counter-type
 * table, so "Main counter", "Farsan counter" and "Toy shop" have no distinct
 * floorOrWing to be derived from — they have to be nameable by hand. And an area
 * needs a printer key of its own to point at, which only exists once the area does.
 */
describe('adding an area that no table can supply', () => {
  it('lets an area be added by name', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('heading', { name: 'AC Hall 1' });

    await user.type(screen.getByLabelText(/add a service area/i), 'Farsan counter');
    await user.click(screen.getByRole('button', { name: /^add area$/i }));

    expect(screen.getByRole('heading', { name: 'Farsan counter' })).toBeTruthy();
  });

  it('saves a hand-added area alongside the derived ones', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('heading', { name: 'AC Hall 1' });

    await user.type(screen.getByLabelText(/add a service area/i), 'Toy shop');
    await user.click(screen.getByRole('button', { name: /^add area$/i }));
    await user.click(screen.getByRole('button', { name: /save service areas/i }));

    const names = patch.mock.calls.at(-1)[1].settings.serviceAreas.map((a) => a.name);
    expect(names).toContain('Toy shop');
    expect(names).toContain('AC Hall 1');
  });

  it('will not add a blank or duplicate area', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('heading', { name: 'AC Hall 1' });
    const input = screen.getByLabelText(/add a service area/i);

    await user.click(screen.getByRole('button', { name: /^add area$/i }));
    expect(screen.queryAllByRole('heading', { name: 'AC Hall 1' })).toHaveLength(1);

    await user.type(input, '  AC Hall 1  ');
    await user.click(screen.getByRole('button', { name: /^add area$/i }));
    expect(screen.queryAllByRole('heading', { name: 'AC Hall 1' })).toHaveLength(1);
  });

  it('offers each area its own printer, not just stations', async () => {
    // Without an area key there is nothing to point a hall printer at.
    show();
    const select = await screen.findByLabelText('Bill printer for AC Hall 1');
    const values = [...select.querySelectorAll('option')].map((o) => o.value);
    expect(values).toContain('area-ac-hall-1');
    expect(values).toContain('kot-kitchen');
  });

  it('offers a newly added area its own printer immediately', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('heading', { name: 'AC Hall 1' });

    await user.type(screen.getByLabelText(/add a service area/i), 'Toy shop');
    await user.click(screen.getByRole('button', { name: /^add area$/i }));

    const select = screen.getByLabelText('Bill printer for Toy shop');
    const values = [...select.querySelectorAll('option')].map((o) => o.value);
    expect(values).toContain('area-toy-shop');
  });
});
