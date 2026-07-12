import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../api/group.js', () => ({
  getGroupOffers: vi.fn().mockResolvedValue({ branches: [
    { restaurantId:'r1', name:'Bandra', access:'full', offers:[{ id:'o1', label:'10% off', type:'percentage', value:10, isActive:true }] },
    { restaurantId:'r2', name:'Powai', access:'view', offers:[] },
  ] }),
  createGroupOffer: vi.fn(), toggleGroupOffers: vi.fn(),
  getGroupSummary: vi.fn().mockResolvedValue({ branches: [ { restaurantId:'r1', name:'Bandra', access:'full' }, { restaurantId:'r2', name:'Powai', access:'view' } ] }),
}));

import GroupOffers from './GroupOffers.jsx';

describe('GroupOffers', () => {
  it('lists live offers by branch', async () => {
    render(<GroupOffers/>);
    expect(await screen.findByText('10% off')).toBeInTheDocument();
    expect(screen.getByText('Bandra')).toBeInTheDocument();
  });
});
