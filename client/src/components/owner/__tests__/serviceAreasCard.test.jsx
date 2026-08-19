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
    expect(await screen.findByText('AC Hall 1')).toBeTruthy();
    expect(screen.getByText('AC Hall 2')).toBeTruthy();
    expect(screen.getAllByText('AC Hall 1')).toHaveLength(1);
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
