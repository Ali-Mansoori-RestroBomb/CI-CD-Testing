// The Kitchen Stations editor must not hide behind the rail toggle.
//
// Stations drive the printer routing and every kitchen board now, but the only UI
// for creating one sat inside `{railEnabled && (…)}` — so an owner who had not
// turned on Smart KOT Rail could not define a station at all, and had no way to
// discover that the rail toggle was what was hiding it.
//
// Auto-fire delay stays gated: it is the wait before firing the next WAVE, and
// waves only exist in rail mode.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const patch = vi.fn(() => Promise.resolve({ data: {} }));
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    patch: (...a) => patch(...a),
    get: () => Promise.resolve({ data: {} }),
    post: () => Promise.resolve({ data: {} }),
  },
}));

import KitchenAbsorbedSection from '../sections/KitchenAbsorbedSection.jsx';

const store = (kitchen) => ({ settings: { kitchen: { mode: 'kds', autoFireBufferMinutes: 3, stations: [], ...kitchen } } });
const show = (kitchen) => render(<KitchenAbsorbedSection restaurant={store(kitchen)} refetch={vi.fn()} notify={vi.fn()} />);

// Exact match: the card's own title. A loose regex also catches the description
// paragraph ("Define your kitchen stations…") and reports an ambiguous match.
const stationsCard = () => screen.queryByText('Kitchen Stations');
const autoFireCard = () => screen.queryByText('Auto-fire delay');

beforeEach(() => patch.mockClear());

describe('Kitchen Stations is always reachable', () => {
  it('shows with the rail OFF — the case that was impossible', () => {
    show({ railModeEnabled: false });
    expect(stationsCard()).toBeTruthy();
  });

  it('still shows with the rail ON', () => {
    show({ railModeEnabled: true });
    expect(stationsCard()).toBeTruthy();
  });

  it('shows on a printed-tickets-only outlet', () => {
    // kot_only has no board at all, but its stations still route KOTs to printers.
    show({ mode: 'kot_only', railModeEnabled: false });
    expect(stationsCard()).toBeTruthy();
  });

  it('offers the presets so an owner can start from one', () => {
    show({ railModeEnabled: false });
    expect(screen.getByText(/presets:/i)).toBeTruthy();
  });

  it('lists the stations already defined', () => {
    show({ railModeEnabled: false, stations: [{ name: 'Coffee', courseOrders: [5], chefCount: 1 }] });
    expect(screen.getByText('Coffee')).toBeTruthy();
  });
});

describe('Auto-fire delay stays a rail setting', () => {
  it('is hidden when the rail is off', () => {
    show({ railModeEnabled: false });
    expect(autoFireCard()).toBeNull();
  });

  it('appears when the rail is on', () => {
    show({ railModeEnabled: true });
    expect(autoFireCard()).toBeTruthy();
  });
});
