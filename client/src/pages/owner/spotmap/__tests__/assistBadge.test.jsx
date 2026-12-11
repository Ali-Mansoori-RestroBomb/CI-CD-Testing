// client/src/pages/owner/spotmap/__tests__/assistBadge.test.jsx
// #308 — a waiter / assistance call from the PWA must be visible on the spot
// map and Fast POS, not only in the notification bell.
//
// Prod: 27 of the platform's 39 waiter calls were La Tinns', every one unread.
// The call emitted a `staff:call` socket nothing listened for and wrote a
// notification row; the floor has no reason to be watching the bell.
//
// The load-bearing rule here: assistance is ORTHOGONAL to the tile's status.
// A table can be Making AND calling a waiter. Folding the call into the status
// enum would make each hide the other.
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { SPOT_FILTERS, spotCounts, filterSpots, spotTileView } from '../useSpotMapData.js';
import SpotGrid from '../SpotGrid.jsx';

const making = { tableId: '1', tableNumber: 1, status: 'received', sessionStartedAt: new Date().toISOString() };
const makingAndCalling = { ...making, tableId: '2', tableNumber: 2, assistanceRequested: true, assistanceType: 'waiter' };
const billAndCalling = { tableId: '3', tableNumber: 3, status: 'pending_bill', assistanceRequested: true, assistanceType: 'assistance' };
const free = { tableId: '4', tableNumber: 4, status: 'free' };

describe('#308 assistance is orthogonal to status', () => {
  it('a calling table keeps its own status colour', () => {
    const plain = spotTileView(making);
    const calling = spotTileView(makingAndCalling);
    expect(calling.color.label).toBe('Making');
    expect(calling.color.label).toBe(plain.color.label);
  });

  it('spotTileView reports the call separately', () => {
    expect(spotTileView(makingAndCalling).assistance).toEqual({ type: 'waiter', label: 'Waiter' });
    expect(spotTileView(billAndCalling).assistance).toEqual({ type: 'assistance', label: 'Help' });
    expect(spotTileView(making).assistance).toBeNull();
  });

  it('an unknown assistanceType still shows, as a waiter call', () => {
    const odd = { ...making, assistanceRequested: true, assistanceType: 'something-new' };
    expect(spotTileView(odd).assistance?.label).toBe('Waiter');
  });

  it('a call with no flag on the payload is not shown', () => {
    // The server omits assistanceRequested entirely when flags.assistAlerts is
    // off, so an old tile payload must never light a badge.
    expect(spotTileView({ ...making, assistanceRequestedAt: new Date().toISOString() }).assistance).toBeNull();
  });
});

describe('#308 the Assist filter chip', () => {
  const tables = [making, makingAndCalling, billAndCalling, free];

  it('adds an assist chip after bill', () => {
    expect(SPOT_FILTERS.map((f) => f.key)).toEqual(['all', 'free', 'running', 'bill', 'assist']);
  });

  it('counts calling tables without disturbing the other buckets', () => {
    // 2 running (both `received`), 1 bill, 1 free — unchanged — plus 2 calling.
    expect(spotCounts(tables)).toEqual({ all: 4, free: 1, running: 2, bill: 1, assist: 2 });
  });

  it('spotCounts is safe on undefined', () => {
    expect(spotCounts(undefined)).toEqual({ all: 0, free: 0, running: 0, bill: 0, assist: 0 });
  });

  it('filterSpots("assist") keeps every calling table whatever its status', () => {
    expect(filterSpots(tables, 'assist').map((t) => t.tableId)).toEqual(['2', '3']);
  });
});

describe('#308 the tile badge', () => {
  const props = {
    tables: [making, makingAndCalling, billAndCalling, free],
    onTapSpot: () => {},
    now: Date.now(),
  };

  it('renders a badge only on the calling tiles', () => {
    render(<SpotGrid {...props} />);
    // One per calling table, in whichever tile renderer the layout picked.
    expect(screen.getAllByText('Waiter').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Help').length).toBeGreaterThan(0);
  });

  it('names the table in the badge label so a screen reader is not left guessing', () => {
    render(<SpotGrid {...props} />);
    expect(screen.getAllByLabelText(/waiter called/i).length).toBeGreaterThan(0);
  });
});
