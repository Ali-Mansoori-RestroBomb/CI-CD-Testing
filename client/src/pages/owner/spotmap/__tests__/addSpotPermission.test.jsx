/**
 * #20 — "the Spot button in Spot Map is not functioning".
 *
 * It functioned; the caller was not allowed to use it. The spot map is visible to
 * owner, manager, supervisor AND cashier (requireTableMapOrBilling), but creating
 * a table is owner/manager only (requireOwnerOrManager on POST /tables). A
 * supervisor or cashier could therefore see "Add spot", fill in the modal, and get
 * a 403 — which reads as a dead button.
 *
 * Offering an action the signed-in user cannot perform is the bug, so the button
 * is now hidden for those roles rather than failing after the fact.
 */
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

import SpotGrid from '../SpotGrid.jsx';

const tables = [
  { _id: 't1', tableNumber: 1, name: 'Spot 1', isAc: false },
  { _id: 't2', tableNumber: 2, name: 'Spot 2', isAc: false },
];

const renderGrid = (canAddSpot) => render(
  <SpotGrid
    tables={tables}
    parkedCount={0}
    canAddSpot={canAddSpot}
    onTapSpot={vi.fn()}
    onAddSpot={vi.fn()}
    onOpenParked={vi.fn()}
    onDeleteSpot={vi.fn()}
  />
);

describe('Add spot visibility', () => {
  it('is shown to a role that may create tables', () => {
    renderGrid(true);
    expect(screen.getByRole('button', { name: /add spot/i })).toBeInTheDocument();
  });

  it('is HIDDEN from a role that would only get a 403', () => {
    renderGrid(false);
    expect(screen.queryByRole('button', { name: /add spot/i })).toBeNull();
  });

  it('defaults to shown, so existing owner/manager use is unchanged', () => {
    render(
      <SpotGrid
        tables={tables}
        parkedCount={0}
        onTapSpot={vi.fn()}
        onAddSpot={vi.fn()}
        onOpenParked={vi.fn()}
        onDeleteSpot={vi.fn()}
      />
    );
    expect(screen.getByRole('button', { name: /add spot/i })).toBeInTheDocument();
  });

  it('still shows Parked to everyone — viewing parked orders is not restricted', () => {
    renderGrid(false);
    expect(screen.getByRole('button', { name: /parked/i })).toBeInTheDocument();
  });
});
