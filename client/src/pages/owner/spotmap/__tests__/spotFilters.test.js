import { describe, it, expect } from 'vitest';
import { SPOT_FILTERS, spotCounts, filterSpots } from '../useSpotMapData.js';

const tables = [
  { tableId: '1' },                        // no status → free
  { tableId: '2', status: 'free' },
  { tableId: '3', status: 'received' },    // running
  { tableId: '4', status: 'preparing' },   // running
  { tableId: '5', status: 'ready' },       // running
  { tableId: '6', status: 'pending_bill' },// bill
];

describe('spot filters', () => {
  it('SPOT_FILTERS is [all, free, running, bill, assist]', () => {
    // #308 added `assist`. Unlike the others it does not match on a status —
    // a calling table keeps the status it already had — so it cuts across them.
    expect(SPOT_FILTERS.map((f) => f.key)).toEqual(['all', 'free', 'running', 'bill', 'assist']);
  });
  it('spotCounts tallies each bucket', () => {
    expect(spotCounts(tables)).toEqual({ all: 6, free: 2, running: 3, bill: 1, assist: 0 });
  });
  it('spotCounts is safe on empty/undefined', () => {
    expect(spotCounts(undefined)).toEqual({ all: 0, free: 0, running: 0, bill: 0, assist: 0 });
  });
  it('filterSpots("free") keeps only free/no-status tables', () => {
    expect(filterSpots(tables, 'free').map((t) => t.tableId)).toEqual(['1', '2']);
  });
  it('filterSpots("running") keeps received/preparing/ready', () => {
    expect(filterSpots(tables, 'running').map((t) => t.tableId)).toEqual(['3', '4', '5']);
  });
  it('filterSpots("bill") keeps pending_bill', () => {
    expect(filterSpots(tables, 'bill').map((t) => t.tableId)).toEqual(['6']);
  });
  it('filterSpots("all") and unknown key return everything', () => {
    expect(filterSpots(tables, 'all')).toHaveLength(6);
    expect(filterSpots(tables, 'nope')).toHaveLength(6);
  });
});
