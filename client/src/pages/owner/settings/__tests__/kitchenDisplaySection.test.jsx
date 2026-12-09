// The one "Kitchen display" settings page — every KDS board option in one place.
// Spec: docs/superpowers/specs/2026-10-07-unified-kds-design.md §2.3
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const patch = vi.fn(() => Promise.resolve({ data: {} }));
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    patch: (...a) => patch(...a),
    get: () => Promise.resolve({ data: {} }),
    post: () => Promise.resolve({ data: {} }),
  },
}));

import KitchenDisplaySection from '../sections/KitchenDisplaySection.jsx';

beforeEach(() => patch.mockClear());

function kitchenPayload() {
  return patch.mock.calls[0][1].settings.kitchen;
}

const withEverything = {
  settings: {
    kitchen: {
      mode: 'kds',
      railModeEnabled: false,
      autoFireBufferMinutes: 3,
      stations: [{ name: 'Tandoor', courseOrders: [1], chefCount: 2 }],
      kds: {
        readyClearMinutes: 3,
        batchSameItems: false,
        stationSplit: true,
        serveStep: false,
      },
    },
  },
};

describe('KitchenDisplaySection', () => {
  it('shows every KDS setting with current values', () => {
    render(<KitchenDisplaySection restaurant={withEverything} refetch={vi.fn()} notify={vi.fn()} />);

    expect(screen.getByRole('switch', { name: /kitchen display/i })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText(/ready disappears after/i)).toHaveValue(3);
    expect(screen.getByRole('switch', { name: /batch same items/i })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: /course rail/i })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: /serve step/i })).toHaveAttribute('aria-checked', 'false');
  });

  it('the unpaid ring is off until turned on, and saves only its own key', async () => {
    render(<KitchenDisplaySection restaurant={withEverything} refetch={vi.fn()} notify={vi.fn()} />);
    const sw = screen.getByRole('switch', { name: /ring around unpaid/i });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(sw);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/restaurants/me', { settings: { kitchen: { kds: { unpaidRing: true } } } }));
  });

  it('ticket colours are off, with no pickers, until turned on', async () => {
    render(<KitchenDisplaySection restaurant={withEverything} refetch={vi.fn()} notify={vi.fn()} />);
    expect(screen.getByRole('switch', { name: /ticket colours/i })).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('button', { name: /dine-in: green/i })).toBeNull();
    await userEvent.click(screen.getByRole('switch', { name: /ticket colours/i }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/restaurants/me', { settings: { kitchen: { kds: { ticketColors: { enabled: true } } } } }));
    expect(screen.getByRole('button', { name: /dine-in: blue/i })).toHaveAttribute('aria-pressed', 'true');
  });

  it('picking a colour saves only that bucket', async () => {
    const r = { ...withEverything, settings: { kitchen: { ...withEverything.settings.kitchen, kds: { ...withEverything.settings.kitchen.kds, ticketColors: { enabled: true } } } } };
    render(<KitchenDisplaySection restaurant={r} refetch={vi.fn()} notify={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /takeaway: green/i }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/restaurants/me', { settings: { kitchen: { kds: { ticketColors: { takeaway: 'green' } } } } }));
    expect(screen.getByRole('button', { name: /takeaway: green/i })).toHaveAttribute('aria-pressed', 'true');
  });

  it('turning batching on saves settings.kitchen.kds.batchSameItems only', async () => {
    render(<KitchenDisplaySection restaurant={withEverything} refetch={vi.fn()} notify={vi.fn()} />);
    await userEvent.click(screen.getByRole('switch', { name: /batch same items/i }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(patch).toHaveBeenCalledWith('/restaurants/me', {
      settings: { kitchen: { kds: { batchSameItems: true } } },
    });
  });

  it('rail toggle saves railModeEnabled and shows the gap input when on', async () => {
    render(<KitchenDisplaySection restaurant={withEverything} refetch={vi.fn()} notify={vi.fn()} />);
    expect(screen.queryByLabelText(/gap between courses/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: /course rail/i }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(patch).toHaveBeenCalledWith('/restaurants/me', {
      settings: { kitchen: { railModeEnabled: true } },
    });
    expect(screen.getByLabelText(/gap between courses/i)).toBeInTheDocument();
  });

  it('Split by station is hidden when the store has no stations', () => {
    const noStations = {
      settings: {
        kitchen: {
          mode: 'kds',
          stations: [],
          kds: { readyClearMinutes: 3, batchSameItems: false, stationSplit: true, serveStep: false },
        },
      },
    };
    render(<KitchenDisplaySection restaurant={noStations} refetch={vi.fn()} notify={vi.fn()} />);
    expect(screen.queryByRole('switch', { name: /split by station/i })).not.toBeInTheDocument();
  });

  it('shows Split by station when the store has stations', () => {
    render(<KitchenDisplaySection restaurant={withEverything} refetch={vi.fn()} notify={vi.fn()} />);
    expect(screen.getByRole('switch', { name: /split by station/i })).toBeInTheDocument();
  });

  it('ready minutes outside 1-60 is not sent and shows a message', async () => {
    render(<KitchenDisplaySection restaurant={withEverything} refetch={vi.fn()} notify={vi.fn()} />);
    const input = screen.getByLabelText(/ready disappears after/i);
    fireEvent.change(input, { target: { value: '65' } });
    fireEvent.blur(input);
    await waitFor(() => expect(screen.getByText(/between 1 and 60/i)).toBeInTheDocument());
    expect(patch).not.toHaveBeenCalled();
  });

  it('hides the ready-minutes row when Serve step is on', () => {
    const serveStepOn = {
      settings: {
        kitchen: {
          mode: 'kds',
          stations: [],
          kds: { readyClearMinutes: 3, batchSameItems: false, stationSplit: true, serveStep: true },
        },
      },
    };
    render(<KitchenDisplaySection restaurant={serveStepOn} refetch={vi.fn()} notify={vi.fn()} />);
    expect(screen.queryByLabelText(/ready disappears after/i)).not.toBeInTheDocument();
  });

  it('reverts ready-minutes to the stored value when the save fails', async () => {
    patch.mockRejectedValueOnce({ response: { data: { error: 'Save failed' } } });
    const notify = vi.fn();
    render(<KitchenDisplaySection restaurant={withEverything} refetch={vi.fn()} notify={notify} />);
    const input = screen.getByLabelText(/ready disappears after/i);
    fireEvent.change(input, { target: { value: '45' } });
    fireEvent.blur(input);
    await waitFor(() => expect(patch).toHaveBeenCalled());
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', 'Save failed'));
    expect(input).toHaveValue(3);
  });

  it('KDS off saves mode kot_only', async () => {
    render(<KitchenDisplaySection restaurant={withEverything} refetch={vi.fn()} notify={vi.fn()} />);
    await userEvent.click(screen.getByRole('switch', { name: /kitchen display/i }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(kitchenPayload().mode).toBe('kot_only');
  });
});
