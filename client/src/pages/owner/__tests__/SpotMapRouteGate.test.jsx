import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
let flags = {};
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => ({ flags }) }));
import SpotMapRouteGate from '../SpotMapRouteGate.jsx';

describe('SpotMapRouteGate', () => {
  it('renders legacy when flag off', () => {
    flags = { spotMapOrdering: false };
    render(<SpotMapRouteGate legacy={<div>LEGACY</div>} spotMap={<div>SPOTMAP</div>} />);
    expect(screen.getByText('LEGACY')).toBeInTheDocument();
  });
  it('renders spotMap when flag on', () => {
    flags = { spotMapOrdering: true };
    render(<SpotMapRouteGate legacy={<div>LEGACY</div>} spotMap={<div>SPOTMAP</div>} />);
    expect(screen.getByText('SPOTMAP')).toBeInTheDocument();
  });
});
