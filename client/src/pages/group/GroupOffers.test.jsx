import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

vi.mock('../../api/group.js', () => ({
  getGroupOffers: vi.fn().mockResolvedValue({ branches: [
    { restaurantId:'r1', name:'Bandra', access:'full', offers:[{ id:'o1', label:'10% off', type:'percentage', value:10, isActive:true }] },
    { restaurantId:'r2', name:'Powai', access:'view', offers:[] },
  ] }),
  createGroupOffer: vi.fn(), toggleGroupOffers: vi.fn(),
  getGroupSummary: vi.fn().mockResolvedValue({ branches: [ { restaurantId:'r1', name:'Bandra', access:'full' }, { restaurantId:'r2', name:'Powai', access:'view' } ] }),
}));

import GroupOffers from './GroupOffers.jsx';
import { createGroupOffer } from '../../api/group.js';

describe('GroupOffers', () => {
  it('lists live offers by branch', async () => {
    render(<GroupOffers/>);
    expect(await screen.findByText('10% off')).toBeInTheDocument();
    expect(screen.getByText('Bandra')).toBeInTheDocument();
  });

  it('shows a success summary using array lengths after creating an offer', async () => {
    createGroupOffer.mockResolvedValueOnce({
      created: [{ restaurantId: 'r1', offerId: 'o9' }],
      skipped: [],
      failed: [],
    });

    render(<GroupOffers />);
    await screen.findByText('10% off');

    fireEvent.change(screen.getByPlaceholderText('e.g. Weekend 10% off'), { target: { value: 'Test offer' } });
    fireEvent.change(screen.getByPlaceholderText('10'), { target: { value: '15' } });
    const bandraCheckbox = screen.getByText('Bandra').closest('label').querySelector('input[type="checkbox"]');
    fireEvent.click(bandraCheckbox);

    fireEvent.click(screen.getByRole('button', { name: /create offer/i }));

    const success = await screen.findByText(/Created in 1/);
    expect(success).toBeInTheDocument();
    expect(success.textContent).not.toMatch(/skipped/);
    expect(success.textContent).not.toMatch(/failed/);
    expect(document.body.textContent).not.toMatch(/\[object Object\]/);
  });
});
