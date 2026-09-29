import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import FastPosTogglesSection from '../FastPosTogglesSection.jsx';

const baseRestaurant = (over = {}) => ({
  settings: {
    fastOrderMode: 'takeaway',
    fastPos: { captureCustomer: true, showImages: false, showOffersOnSettle: true,
      tableTimeLimitMinutes: 30, prepBufferMinutes: 5, punchScreen: 'standard' },
    ...over,
  },
});

describe('FastPosTogglesSection — Super Flash POS radio', () => {
  let save;
  beforeEach(() => { save = vi.fn(() => Promise.resolve()); });

  it('shows the Super Flash POS radio when POS mode is Flash POS (takeaway)', () => {
    render(<FastPosTogglesSection restaurant={baseRestaurant()} save={save} refetch={vi.fn()} />);
    expect(screen.getByLabelText(/super flash pos/i)).toBeInTheDocument();
  });

  it('hides the Super Flash POS radio when POS mode is tables (dine_in)', () => {
    const r = baseRestaurant({ fastOrderMode: 'dine_in' });
    render(<FastPosTogglesSection restaurant={r} save={save} refetch={vi.fn()} />);
    expect(screen.queryByLabelText(/super flash pos/i)).not.toBeInTheDocument();
  });

  it('hides the Super Flash POS radio when POS mode is both', () => {
    const r = baseRestaurant({ fastOrderMode: 'both' });
    render(<FastPosTogglesSection restaurant={r} save={save} refetch={vi.fn()} />);
    expect(screen.queryByLabelText(/super flash pos/i)).not.toBeInTheDocument();
  });

  it('selecting it sends the FULL fastPos object with punchScreen changed, not a partial write', async () => {
    render(<FastPosTogglesSection restaurant={baseRestaurant()} save={save} refetch={vi.fn()} />);
    fireEvent.click(screen.getByLabelText(/super flash pos/i));
    await waitFor(() => expect(save).toHaveBeenCalledWith({
      settings: {
        fastPos: {
          captureCustomer: true, showImages: false, showOffersOnSettle: true,
          tableTimeLimitMinutes: 30, prepBufferMinutes: 5, punchScreen: 'super',
        },
      },
    }));
  });

  it('switching back to Flash POS (standard) round-trips punchScreen back to standard', async () => {
    const r = baseRestaurant({ fastPos: { captureCustomer: true, showImages: false,
      showOffersOnSettle: true, tableTimeLimitMinutes: 30, prepBufferMinutes: 5, punchScreen: 'super' } });
    render(<FastPosTogglesSection restaurant={r} save={save} refetch={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Standard'));
    await waitFor(() => expect(save).toHaveBeenCalledWith({
      settings: {
        fastPos: {
          captureCustomer: true, showImages: false, showOffersOnSettle: true,
          tableTimeLimitMinutes: 30, prepBufferMinutes: 5, punchScreen: 'standard',
        },
      },
    }));
  });
});
